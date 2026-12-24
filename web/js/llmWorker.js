// MAJORIS 2.0 — Off-Main-Thread Local LLM Web Worker (WebLLM WebGPU + Transformers.js WASM).
// Isolates model loading, shader compilation, tokenization, and autoregressive decoding completely
// off the 60 FPS Arc-Reactor UI thread with real abort propagation and clean memory disposal.

export const LLM_CDN = Object.freeze({
  webllm: 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.79/+esm',
  transformers: 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1/dist/transformers.min.js',
});

export const CACHE_BUCKET_PATTERN = /webllm|transformers|huggingface|mlc|onnx/i;

export function selectWasmThreadCount(crossOriginIsolated = false, hardwareConcurrency = 2) {
  if (!crossOriginIsolated) return 1;
  const cores = Number.isFinite(hardwareConcurrency) ? hardwareConcurrency : 2;
  return Math.max(1, Math.min(4, Math.floor(cores)));
}

export async function probeWorkerCapabilities(
  nav = typeof navigator !== 'undefined' ? navigator : null,
  coi = Boolean(globalThis.crossOriginIsolated),
) {
  let webgpu = false;
  let shaderF16 = false;
  let adapterInfo = null;

  if (nav?.gpu && typeof nav.gpu.requestAdapter === 'function') {
    try {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) {
        webgpu = true;
        shaderF16 = Boolean(adapter.features?.has?.('shader-f16'));
        adapterInfo = adapter.info?.description || adapter.info?.architecture || null;
      }
    } catch {
      webgpu = false;
    }
  }

  const deviceMemoryGB = typeof nav?.deviceMemory === 'number' && Number.isFinite(nav.deviceMemory)
    ? nav.deviceMemory
    : null;
  const cores = typeof nav?.hardwareConcurrency === 'number' && Number.isFinite(nav.hardwareConcurrency)
    ? nav.hardwareConcurrency
    : 2;
  const wasmThreads = selectWasmThreadCount(Boolean(coi), cores);

  return {
    webgpu,
    shaderF16,
    adapterInfo,
    deviceMemoryGB,
    cores,
    crossOriginIsolated: Boolean(coi),
    wasmThreads,
  };
}

export function createLlmWorkerHandler({
  postMessage = () => {},
  importWebLLM = () => import(LLM_CDN.webllm),
  importTransformers = () => import(LLM_CDN.transformers),
  navigatorImpl = typeof navigator !== 'undefined' ? navigator : null,
  cachesImpl = typeof caches !== 'undefined' ? caches : null,
  crossOriginIsolated = Boolean(globalThis.crossOriginIsolated),
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
} = {}) {
  let mlcEngine = null;
  let hfPipeline = null;
  let hfModule = null;
  let loadedModelId = null;
  let loadedRuntime = null;

  let loadGen = 0;
  let activeLoad = null; // { id, gen }
  let activeGen = null;  // { id, aborted, stoppingCriteria }
  const abortedIds = new Set();

  async function unloadActiveEngine() {
    if (activeGen) {
      activeGen.aborted = true;
      try { activeGen.stoppingCriteria?.interrupt?.(); } catch { /* ignore */ }
      try { mlcEngine?.interruptGenerate?.(); } catch { /* ignore */ }
    }

    const oldMlc = mlcEngine;
    const oldHf = hfPipeline;
    mlcEngine = null;
    hfPipeline = null;
    hfModule = null;
    loadedModelId = null;
    loadedRuntime = null;

    if (oldMlc && typeof oldMlc.unload === 'function') {
      try { await oldMlc.unload(); } catch { /* ignore */ }
    }
    if (oldHf && typeof oldHf.dispose === 'function') {
      try { await oldHf.dispose(); } catch { /* ignore */ }
    }
  }

  async function handleLoad(msg) {
    const { id, modelId, runtime = 'auto' } = msg;
    const myGen = ++loadGen;
    activeLoad = { id, gen: myGen };

    const isAborted = () => abortedIds.has(id) || myGen !== loadGen;

    try {
      const caps = await probeWorkerCapabilities(navigatorImpl, crossOriginIsolated);
      if (isAborted()) {
        postMessage({ id, type: 'aborted', targetId: id, reason: 'Load cancelled' });
        return;
      }

      const requestedRuntime = runtime === 'auto'
        ? (caps.webgpu ? 'webgpu' : 'wasm')
        : runtime;

      if (requestedRuntime === 'webgpu' && !caps.webgpu) {
        postMessage({
          id,
          type: 'error',
          code: 'WEBGPU_UNAVAILABLE',
          message: 'WebGPU adapter unavailable on this device.',
        });
        return;
      }

      const targetModelId = modelId || (
        requestedRuntime === 'webgpu'
          ? 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC'
          : 'onnx-community/Qwen2.5-0.5B-Instruct'
      );

      // Already loaded with exact same model & runtime
      if (loadedModelId === targetModelId && loadedRuntime === requestedRuntime && (mlcEngine || hfPipeline)) {
        postMessage({ id, type: 'progress', progress: 1, pct: 100, text: `Ready · ${targetModelId}` });
        postMessage({ id, type: 'loaded', modelId: targetModelId, runtime: requestedRuntime, cached: true });
        return;
      }

      // Free any prior engine before loading the new model
      await unloadActiveEngine();
      if (isAborted()) {
        postMessage({ id, type: 'aborted', targetId: id, reason: 'Load cancelled' });
        return;
      }

      postMessage({
        id,
        type: 'progress',
        progress: 0.02,
        pct: 2,
        text: `Initializing ${requestedRuntime.toUpperCase()} runtime (${targetModelId})…`,
      });

      if (requestedRuntime === 'webgpu') {
        const webllm = await importWebLLM();
        if (isAborted()) {
          postMessage({ id, type: 'aborted', targetId: id, reason: 'Load cancelled' });
          return;
        }
        const engine = await webllm.CreateMLCEngine(targetModelId, {
          initProgressCallback: (report) => {
            if (isAborted()) return;
            const prog = typeof report?.progress === 'number'
              ? Math.max(0, Math.min(1, report.progress))
              : 0.1;
            const pct = Math.round(prog * 100);
            postMessage({
              id,
              type: 'progress',
              progress: prog,
              pct,
              text: report?.text || `Loading ${pct}%`,
            });
          },
        });

        if (isAborted()) {
          try { await engine?.unload?.(); } catch { /* ignore */ }
          postMessage({ id, type: 'aborted', targetId: id, reason: 'Load cancelled' });
          return;
        }

        mlcEngine = engine;
        loadedModelId = targetModelId;
        loadedRuntime = 'webgpu';
        postMessage({ id, type: 'progress', progress: 1, pct: 100, text: `Ready · ${targetModelId}` });
        postMessage({ id, type: 'loaded', modelId: targetModelId, runtime: 'webgpu' });
        return;
      }

      // Universal WASM path (@huggingface/transformers@3.5.1)
      const tf = await importTransformers();
      if (isAborted()) {
        postMessage({ id, type: 'aborted', targetId: id, reason: 'Load cancelled' });
        return;
      }

      tf.env = tf.env || {};
      tf.env.allowLocalModels = false;
      tf.env.backends = tf.env.backends || {};
      tf.env.backends.onnx = tf.env.backends.onnx || {};
      tf.env.backends.onnx.wasm = tf.env.backends.onnx.wasm || {};
      tf.env.backends.onnx.wasm.numThreads = selectWasmThreadCount(crossOriginIsolated, caps.cores);
      tf.env.backends.onnx.wasm.proxy = false;

      const fileProgress = new Map();
      let maxReportedProgress = 0.02;

      const pipe = await tf.pipeline('text-generation', targetModelId, {
        dtype: 'q4',
        device: 'wasm',
        progress_callback: (info) => {
          if (isAborted() || !info) return;
          const fileKey = info.file || 'weights';
          if (typeof info.loaded === 'number' && typeof info.total === 'number' && info.total > 0) {
            fileProgress.set(fileKey, { loaded: info.loaded, total: info.total });
            let sumLoaded = 0;
            let sumTotal = 0;
            for (const entry of fileProgress.values()) {
              sumLoaded += entry.loaded;
              sumTotal += entry.total;
            }
            const ratio = sumTotal > 0 ? Math.min(0.99, sumLoaded / sumTotal) : maxReportedProgress;
            maxReportedProgress = Math.max(maxReportedProgress, ratio);
          } else if (typeof info.progress === 'number') {
            const ratio = Math.min(0.99, Math.max(0, info.progress > 1 ? info.progress / 100 : info.progress));
            maxReportedProgress = Math.max(maxReportedProgress, ratio);
          }
          const pct = Math.round(maxReportedProgress * 100);
          postMessage({
            id,
            type: 'progress',
            progress: maxReportedProgress,
            pct,
            file: fileKey,
            text: `Downloading ${fileKey} (${pct}%)`,
          });
        },
      });

      if (isAborted()) {
        try { await pipe?.dispose?.(); } catch { /* ignore */ }
        postMessage({ id, type: 'aborted', targetId: id, reason: 'Load cancelled' });
        return;
      }

      hfModule = tf;
      hfPipeline = pipe;
      loadedModelId = targetModelId;
      loadedRuntime = 'wasm';
      postMessage({ id, type: 'progress', progress: 1, pct: 100, text: `Ready · ${targetModelId}` });
      postMessage({ id, type: 'loaded', modelId: targetModelId, runtime: 'wasm' });
    } catch (err) {
      if (isAborted()) {
        postMessage({ id, type: 'aborted', targetId: id, reason: 'Load cancelled' });
      } else {
        postMessage({
          id,
          type: 'error',
          code: 'LOAD_FAILED',
          message: err?.message || String(err),
        });
      }
    } finally {
      if (activeLoad?.id === id) activeLoad = null;
      abortedIds.delete(id);
    }
  }

  async function handleGenerate(msg) {
    const { id, messages, maxTokens = 768, temperature = 0.45 } = msg;

    if (!loadedModelId || (!mlcEngine && !hfPipeline)) {
      postMessage({
        id,
        type: 'error',
        code: 'NOT_LOADED',
        message: 'Local browser neural model is not loaded yet.',
      });
      return;
    }

    if (activeGen) {
      postMessage({
        id,
        type: 'error',
        code: 'BUSY',
        message: 'Another local LLM generation is already in progress.',
      });
      return;
    }

    const genState = { id, aborted: false, stoppingCriteria: null };
    activeGen = genState;
    const t0 = now();
    let full = '';
    let tokenCount = 0;

    try {
      if (loadedRuntime === 'webgpu' && mlcEngine) {
        const stream = await mlcEngine.chat.completions.create({
          messages,
          temperature,
          max_tokens: maxTokens,
          stream: true,
        });

        for await (const chunk of stream) {
          if (genState.aborted) break;
          const delta = chunk?.choices?.[0]?.delta?.content || '';
          if (delta) {
            full += delta;
            tokenCount += 1;
            const elapsedSec = Math.max(0.05, (now() - t0) / 1000);
            const tokPerSec = Math.round(tokenCount / elapsedSec);
            postMessage({ id, type: 'token', delta, full, tokPerSec });
          }
        }

        const durationMs = Math.max(1, Math.round(now() - t0));
        if (genState.aborted) {
          postMessage({ id, type: 'aborted', targetId: id, text: full.trim(), tokenCount, durationMs });
          return;
        }

        const tokPerSec = Math.round(tokenCount / Math.max(0.05, durationMs / 1000));
        postMessage({
          id,
          type: 'done',
          text: full.trim(),
          tokPerSec,
          durationMs,
          tokenCount,
          modelId: loadedModelId,
          runtime: loadedRuntime,
        });
        return;
      }

      if (loadedRuntime === 'wasm' && hfPipeline) {
        const stoppingCriteria = hfModule?.InterruptableStoppingCriteria
          ? new hfModule.InterruptableStoppingCriteria()
          : null;
        genState.stoppingCriteria = stoppingCriteria;

        let streamer = null;
        if (hfModule?.TextStreamer && hfPipeline.tokenizer) {
          streamer = new hfModule.TextStreamer(hfPipeline.tokenizer, {
            skip_prompt: true,
            skip_special_tokens: true,
            callback_function: (delta) => {
              if (genState.aborted || !delta) return;
              full += delta;
              tokenCount += 1;
              const elapsedSec = Math.max(0.05, (now() - t0) / 1000);
              const tokPerSec = Math.round(tokenCount / elapsedSec);
              postMessage({ id, type: 'token', delta, full, tokPerSec });
            },
          });
        }

        const out = await hfPipeline(messages, {
          max_new_tokens: Math.min(384, maxTokens),
          temperature,
          do_sample: temperature > 0,
          ...(streamer ? { streamer } : {}),
          ...(stoppingCriteria ? { stopping_criteria: [stoppingCriteria] } : {}),
        });

        const durationMs = Math.max(1, Math.round(now() - t0));
        if (genState.aborted) {
          postMessage({ id, type: 'aborted', targetId: id, text: full.trim(), tokenCount, durationMs });
          return;
        }

        const generated = out?.[0]?.generated_text;
        const last = Array.isArray(generated) ? generated[generated.length - 1]?.content : String(generated || '');
        const text = (full || String(last || '')).trim();
        if (!full && text) {
          tokenCount = Math.max(1, text.split(/\s+/).length);
          postMessage({ id, type: 'token', delta: text, full: text, tokPerSec: Math.round(tokenCount / Math.max(0.05, durationMs / 1000)) });
        }

        const tokPerSec = Math.round(Math.max(1, tokenCount) / Math.max(0.05, durationMs / 1000));
        postMessage({
          id,
          type: 'done',
          text,
          tokPerSec,
          durationMs,
          tokenCount,
          modelId: loadedModelId,
          runtime: loadedRuntime,
        });
        return;
      }

      postMessage({
        id,
        type: 'error',
        code: 'NOT_LOADED',
        message: 'No active local browser inference runtime.',
      });
    } catch (err) {
      const durationMs = Math.max(1, Math.round(now() - t0));
      if (genState.aborted) {
        postMessage({ id, type: 'aborted', targetId: id, text: full.trim(), tokenCount, durationMs });
      } else {
        postMessage({
          id,
          type: 'error',
          code: 'GENERATE_FAILED',
          message: err?.message || String(err),
        });
      }
    } finally {
      if (activeGen === genState) activeGen = null;
    }
  }

  function handleAbort(msg) {
    const { id, targetId } = msg;
    const resolvedTarget = targetId ?? activeGen?.id ?? activeLoad?.id ?? null;

    if (activeGen && (targetId === undefined || targetId === null || activeGen.id === targetId)) {
      activeGen.aborted = true;
      try { activeGen.stoppingCriteria?.interrupt?.(); } catch { /* ignore */ }
      try { mlcEngine?.interruptGenerate?.(); } catch { /* ignore */ }
    }

    if (activeLoad && (targetId === undefined || targetId === null || activeLoad.id === targetId)) {
      abortedIds.add(activeLoad.id);
      loadGen += 1;
    }

    postMessage({ id, type: 'abort_ack', targetId: resolvedTarget });
  }

  async function handlePurge(msg) {
    const { id } = msg;
    await unloadActiveEngine();
    const deletedCaches = [];
    if (cachesImpl && typeof cachesImpl.keys === 'function' && typeof cachesImpl.delete === 'function') {
      try {
        const keys = await cachesImpl.keys();
        for (const k of keys) {
          if (CACHE_BUCKET_PATTERN.test(k)) {
            await cachesImpl.delete(k);
            deletedCaches.push(k);
          }
        }
      } catch { /* ignore cache purge errors */ }
    }
    postMessage({ id, type: 'purged', deletedCaches });
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    const { id, type } = msg;

    if (type === 'probe') {
      const capabilities = await probeWorkerCapabilities(navigatorImpl, crossOriginIsolated);
      postMessage({ id, type: 'probe_result', capabilities });
      return;
    }

    if (type === 'load') {
      await handleLoad(msg);
      return;
    }

    if (type === 'generate') {
      await handleGenerate(msg);
      return;
    }

    if (type === 'abort') {
      handleAbort(msg);
      return;
    }

    if (type === 'unload') {
      await unloadActiveEngine();
      postMessage({ id, type: 'unloaded' });
      return;
    }

    if (type === 'purge') {
      await handlePurge(msg);
      return;
    }

    postMessage({
      id,
      type: 'error',
      code: 'UNKNOWN_TYPE',
      message: `Unknown LLM worker message type: ${String(type)}`,
    });
  }

  return {
    handleMessage,
    getInternalState: () => ({
      loadedModelId,
      loadedRuntime,
      hasMlc: Boolean(mlcEngine),
      hasHf: Boolean(hfPipeline),
      generating: Boolean(activeGen),
      loading: Boolean(activeLoad),
    }),
  };
}

// Self-register ONLY inside a real Dedicated Web Worker (zero side effects in Node 22 or main thread).
const isDedicatedWorker =
  typeof self !== 'undefined' &&
  typeof self.postMessage === 'function' &&
  typeof WorkerGlobalScope !== 'undefined' &&
  self instanceof WorkerGlobalScope;

if (isDedicatedWorker) {
  const handler = createLlmWorkerHandler({
    postMessage: (msg) => self.postMessage(msg),
  });
  self.addEventListener('message', (event) => {
    handler.handleMessage(event.data);
  });
}

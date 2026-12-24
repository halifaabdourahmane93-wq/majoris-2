// MAJORIS 2.0 — Off-Thread In-Browser Neural LLM Engine (100% Local, Zero Server, Zero API Key).
// Delegates WebLLM (WebGPU) and Transformers.js (WASM) execution to web/js/llmWorker.js so the
// 60 FPS Arc-Reactor HUD never drops frames, with real AbortSignal cancellation, crash recovery,
// Cache API auto-restore, and automatic WebGPU -> WASM fallback.

const STORAGE_LAST_MODEL = 'majoris_v2_last_llm_model';
const CACHE_CHECK_RE = /webllm|transformers|huggingface|mlc/i;
const CACHE_PURGE_RE = /webllm|transformers|huggingface|mlc|onnx/i;
const DEFAULT_WASM_MODEL = 'onnx-community/Qwen2.5-0.5B-Instruct';
const DEFAULT_WEBGPU_MODEL = 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC';
const LIGHT_WEBGPU_MODEL = 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC';

export const BROWSER_MODELS = [
  {
    id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
    label: 'Qwen 2.5 1.5B (Bilingual EN/FR · WebGPU · ~1.0 GB)',
    runtime: 'webgpu',
    sizeMB: 1020,
    minMemoryGB: 6,
    bilingual: true,
  },
  {
    id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
    label: 'Llama 3.2 1B (Fast · WebGPU · ~700 MB)',
    runtime: 'webgpu',
    sizeMB: 700,
    minMemoryGB: 4,
    bilingual: true,
  },
  {
    id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
    label: 'Qwen 2.5 0.5B (Ultra-Light · WebGPU · ~420 MB)',
    runtime: 'webgpu',
    sizeMB: 420,
    minMemoryGB: 3,
    bilingual: true,
  },
  {
    id: 'onnx-community/Qwen2.5-0.5B-Instruct',
    label: 'Qwen 2.5 0.5B (Universal CPU/WASM · ~390 MB)',
    runtime: 'wasm',
    sizeMB: 390,
    minMemoryGB: 2,
    bilingual: true,
  },
];

function createAbortError(message = 'Operation aborted') {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function createStorageAdapter(storageImpl) {
  if (storageImpl && typeof storageImpl.getItem === 'function') return storageImpl;
  try {
    if (typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch { /* private browsing */ }
  const mem = new Map();
  return {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, String(v)); },
    removeItem: (k) => { mem.delete(k); },
  };
}

export class NeuralEngine {
  constructor({
    workerFactory = null,
    workerUrl = null,
    cachesImpl = null,
    navigatorImpl = null,
    storageImpl = null,
    abortGraceMs = 3500,
    loadTimeoutMs = 0,
    streamStallMs = 45000,
  } = {}) {
    this._workerFactory = typeof workerFactory === 'function' ? workerFactory : null;
    this._workerUrl = workerUrl || new URL('./llmWorker.js', import.meta.url);
    this._caches = cachesImpl !== null ? cachesImpl : (typeof caches !== 'undefined' ? caches : null);
    this._navigator = navigatorImpl !== null ? navigatorImpl : (typeof navigator !== 'undefined' ? navigator : null);
    this._storage = createStorageAdapter(storageImpl);
    this._abortGraceMs = Math.max(10, Number(abortGraceMs) || 3500);
    this._loadTimeoutMs = Math.max(0, Number(loadTimeoutMs) || 0);
    this._streamStallMs = Math.max(100, Number(streamStallMs) || 45000);

    this.status = 'idle'; // 'idle' | 'loading' | 'ready' | 'error'
    this.runtime = null;  // 'webgpu' | 'wasm' | null
    this.modelId = null;
    this.progress = 0;
    this.statusText = 'Not loaded';
    this.lastError = null;
    this.capabilities = null;

    this._worker = null;
    this._reqSeq = 0;
    this._activeLoad = null;   // { id, requestedModelId, targetModelId, promise, resolve, reject, onProgress, cleanup, aborted }
    this._activeGen = null;    // { id, resolve, reject, onToken, aborted, stallTimer, cleanup }
    this._pendingRpc = new Map(); // id -> { resolve, reject, timer }
    this._abortGraceTimers = new Map(); // targetId -> timer
  }

  get isReady() {
    return this.status === 'ready' && Boolean(this.modelId && this._worker);
  }

  get activeModel() {
    return this.modelId;
  }

  get backend() {
    return this.runtime;
  }

  get hasWebGPU() {
    if (this.capabilities) return this.capabilities.webgpu;
    return Boolean(this._navigator?.gpu);
  }

  getStatus() {
    return {
      status: this.status,
      ready: this.isReady,
      generating: Boolean(this._activeGen && !this._activeGen.aborted),
      modelId: this.modelId,
      activeModel: this.modelId,
      runtime: this.runtime,
      backend: this.runtime,
      progress: this.progress,
      pct: Math.round(this.progress * 100),
      statusText: this.statusText,
      lastError: this.lastError,
      workerActive: Boolean(this._worker),
      capabilities: this.capabilities,
    };
  }

  async probeCapabilities({ force = false } = {}) {
    if (this.capabilities && !force) return this.capabilities;

    const nav = this._navigator;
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
    const crossOriginIsolated = Boolean(globalThis.crossOriginIsolated);
    const workerSupported = Boolean(this._workerFactory || typeof Worker !== 'undefined');

    let recommendedRuntime = 'wasm';
    let recommendedModelId = DEFAULT_WASM_MODEL;
    let memoryConstrained = false;

    if (webgpu) {
      if (deviceMemoryGB === null || deviceMemoryGB > 4) {
        recommendedRuntime = 'webgpu';
        recommendedModelId = DEFAULT_WEBGPU_MODEL;
      } else if (deviceMemoryGB > 2) {
        recommendedRuntime = 'webgpu';
        recommendedModelId = LIGHT_WEBGPU_MODEL;
        memoryConstrained = true;
      } else {
        recommendedRuntime = 'wasm';
        recommendedModelId = DEFAULT_WASM_MODEL;
        memoryConstrained = true;
      }
    } else if (deviceMemoryGB !== null && deviceMemoryGB <= 4) {
      memoryConstrained = true;
    }

    this.capabilities = {
      webgpu,
      shaderF16,
      adapterInfo,
      deviceMemoryGB,
      cores,
      crossOriginIsolated,
      workerSupported,
      memoryConstrained,
      recommendedRuntime,
      recommendedModelId,
    };
    return this.capabilities;
  }

  async hasCachedWeights() {
    const cacheStore = this._caches;
    if (!cacheStore || typeof cacheStore.keys !== 'function') return false;
    try {
      const keys = await cacheStore.keys();
      const matching = keys.filter((k) => CACHE_CHECK_RE.test(k));
      if (!matching.length) return false;
      if (typeof cacheStore.open !== 'function') return true;
      for (const name of matching) {
        try {
          const bucket = await cacheStore.open(name);
          const entries = await bucket.keys();
          if (entries && entries.length > 0) return true;
        } catch { /* check next bucket */ }
      }
      return false;
    } catch {
      return false;
    }
  }

  async #detectCachedBucketRuntime() {
    const cacheStore = this._caches;
    if (!cacheStore || typeof cacheStore.keys !== 'function') return null;
    try {
      const keys = await cacheStore.keys();
      let hasWebllm = false;
      let hasTransformers = false;
      for (const name of keys) {
        if (!CACHE_CHECK_RE.test(name)) continue;
        let nonEmpty = true;
        if (typeof cacheStore.open === 'function') {
          try {
            const bucket = await cacheStore.open(name);
            const entries = await bucket.keys();
            nonEmpty = Boolean(entries && entries.length > 0);
          } catch {
            nonEmpty = false;
          }
        }
        if (!nonEmpty) continue;
        if (/webllm|mlc/i.test(name)) hasWebllm = true;
        if (/transformers|huggingface/i.test(name)) hasTransformers = true;
      }
      if (hasWebllm) return 'webgpu';
      if (hasTransformers) return 'wasm';
      return null;
    } catch {
      return null;
    }
  }

  async autoRestoreCached(onProgress = null) {
    if (this.isReady) {
      return {
        restored: true,
        alreadyReady: true,
        modelId: this.modelId,
        runtime: this.runtime,
      };
    }

    const cached = await this.hasCachedWeights();
    if (!cached) {
      return { restored: false, reason: 'no_cache' };
    }

    const caps = await this.probeCapabilities();
    let persisted = null;
    try {
      persisted = this._storage.getItem(STORAGE_LAST_MODEL);
    } catch { /* ignore */ }

    let targetModelId = '';
    if (persisted) {
      const meta = BROWSER_MODELS.find((m) => m.id === persisted);
      if (!meta || meta.runtime === 'wasm' || caps.webgpu) {
        targetModelId = persisted;
      }
    }

    if (!targetModelId) {
      const bucketRuntime = await this.#detectCachedBucketRuntime();
      if (bucketRuntime === 'webgpu' && caps.webgpu) {
        targetModelId = caps.recommendedModelId;
      } else {
        targetModelId = DEFAULT_WASM_MODEL;
      }
    }

    try {
      await this.loadModel(targetModelId, onProgress);
      return {
        restored: true,
        alreadyReady: false,
        modelId: this.modelId,
        runtime: this.runtime,
      };
    } catch (err) {
      return {
        restored: false,
        reason: err?.message || String(err),
      };
    }
  }

  #ensureWorker() {
    if (this._worker) return this._worker;
    if (this._workerFactory) {
      this._worker = this._workerFactory();
    } else if (typeof Worker !== 'undefined') {
      this._worker = new Worker(this._workerUrl, { type: 'module' });
    } else {
      throw new Error('Web Worker API is unavailable in this environment.');
    }

    const onMessage = (event) => this.#handleWorkerMessage(event?.data ?? event);
    const onError = (err) => this.#handleWorkerCrash(err?.message || 'LLM worker crashed');

    if (typeof this._worker.addEventListener === 'function') {
      this._worker.addEventListener('message', onMessage);
      this._worker.addEventListener('error', onError);
      this._worker.addEventListener('messageerror', () => this.#handleWorkerCrash('LLM worker message serialization error'));
    } else {
      this._worker.onmessage = onMessage;
      this._worker.onerror = onError;
    }

    return this._worker;
  }

  #clearAbortGraceTimer(targetId) {
    if (targetId === undefined || targetId === null) {
      for (const timer of this._abortGraceTimers.values()) clearTimeout(timer);
      this._abortGraceTimers.clear();
      return;
    }
    const timer = this._abortGraceTimers.get(targetId);
    if (timer) {
      clearTimeout(timer);
      this._abortGraceTimers.delete(targetId);
    }
  }

  #terminateWorker({ resetStatus = true, statusText = 'Worker stopped', reason = null } = {}) {
    this.#clearAbortGraceTimer();
    const w = this._worker;
    this._worker = null;
    if (w) {
      try { w.terminate?.(); } catch { /* ignore */ }
    }
    const termErr = reason || createAbortError(statusText || 'Worker terminated');
    if (this._activeLoad) {
      const load = this._activeLoad;
      this._activeLoad = null;
      load.cleanup?.();
      load.reject(termErr);
    }
    if (this._activeGen) {
      const gen = this._activeGen;
      this._activeGen = null;
      gen.cleanup?.();
      gen.reject(termErr);
    }
    for (const [id, pending] of this._pendingRpc) {
      clearTimeout(pending.timer);
      pending.reject(termErr);
      this._pendingRpc.delete(id);
    }
    if (resetStatus) {
      this.status = 'idle';
      this.modelId = null;
      this.runtime = null;
      this.progress = 0;
      this.statusText = statusText;
    }
  }

  #handleWorkerCrash(message) {
    const err = new Error(message || 'LLM worker crashed');
    this.lastError = err.message;
    this.#terminateWorker({ resetStatus: false, reason: err });
    this.status = 'error';
    this.modelId = null;
    this.runtime = null;
    this.progress = 0;
    this.statusText = 'Worker crashed — ready to reload';

    if (this._activeLoad) {
      const load = this._activeLoad;
      this._activeLoad = null;
      load.cleanup?.();
      load.reject(err);
    }

    if (this._activeGen) {
      const gen = this._activeGen;
      this._activeGen = null;
      gen.cleanup?.();
      gen.reject(err);
    }

    for (const [id, pending] of this._pendingRpc) {
      clearTimeout(pending.timer);
      pending.reject(err);
      this._pendingRpc.delete(id);
    }
  }

  #handleWorkerMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    const { id, type } = msg;

    // Clear abort-grace watchdog as soon as worker cleanly finishes/aborts that request
    if (type === 'aborted' || type === 'done' || type === 'loaded') {
      this.#clearAbortGraceTimer(msg.targetId ?? id);
    }

    if (type === 'abort_ack') {
      return;
    }

    // Pending RPC (probe, unload, purge)
    if (this._pendingRpc.has(id)) {
      const pending = this._pendingRpc.get(id);
      this._pendingRpc.delete(id);
      clearTimeout(pending.timer);
      if (type === 'error') {
        pending.reject(new Error(msg.message || 'Worker RPC error'));
      } else {
        pending.resolve(msg);
      }
      return;
    }

    // Active load lifecycle
    if (this._activeLoad && this._activeLoad.id === id) {
      const load = this._activeLoad;
      if (type === 'progress') {
        if (load.aborted) return;
        const prog = typeof msg.progress === 'number' ? Math.max(0, Math.min(1, msg.progress)) : this.progress;
        this.progress = prog;
        this.statusText = msg.text || `Loading ${Math.round(prog * 100)}%`;
        load.onProgress?.({
          progress: prog,
          pct: msg.pct ?? Math.round(prog * 100),
          text: this.statusText,
          file: msg.file,
        });
        return;
      }

      if (type === 'loaded') {
        this._activeLoad = null;
        load.cleanup?.();
        this.status = 'ready';
        this.modelId = msg.modelId;
        this.runtime = msg.runtime;
        this.progress = 1;
        this.lastError = null;
        this.statusText = `Ready · ${msg.modelId}`;
        try {
          this._storage.setItem(STORAGE_LAST_MODEL, msg.modelId);
        } catch { /* ignore storage failure */ }
        load.onProgress?.({ progress: 1, pct: 100, text: this.statusText });
        load.resolve(true);
        return;
      }

      if (type === 'aborted') {
        this._activeLoad = null;
        load.cleanup?.();
        if (!load.aborted) {
          this.status = this.modelId ? 'ready' : 'idle';
          this.statusText = 'Load cancelled';
          load.reject(createAbortError('Model load aborted'));
        }
        return;
      }

      if (type === 'error') {
        this._activeLoad = null;
        load.cleanup?.();
        const err = new Error(msg.message || 'Failed to load model');
        err.code = msg.code || 'LOAD_FAILED';
        this.lastError = err.message;
        this.status = 'error';
        this.progress = 0;
        this.statusText = `Load failed: ${err.message}`;
        load.onProgress?.({ progress: 0, pct: 0, text: this.statusText, error: err.message });
        load.reject(err);
        return;
      }
    }

    // Active generation lifecycle
    if (this._activeGen && this._activeGen.id === id) {
      const gen = this._activeGen;
      if (type === 'token') {
        if (gen.aborted) return;
        gen.resetStall?.();
        gen.onToken?.(msg.delta || '', msg.full || '', msg.tokPerSec || 0);
        return;
      }

      if (type === 'done') {
        this._activeGen = null;
        gen.cleanup?.();
        if (gen.aborted) return;
        gen.resolve({
          text: msg.text || '',
          tokPerSec: msg.tokPerSec || 0,
          durationMs: msg.durationMs || 0,
          tokenCount: msg.tokenCount || 0,
          modelId: msg.modelId || this.modelId,
          runtime: msg.runtime || this.runtime,
        });
        return;
      }

      if (type === 'aborted') {
        this._activeGen = null;
        gen.cleanup?.();
        if (!gen.aborted) {
          gen.reject(createAbortError('Generation aborted'));
        }
        return;
      }

      if (type === 'error') {
        this._activeGen = null;
        gen.cleanup?.();
        if (!gen.aborted) {
          const err = new Error(msg.message || 'Generation failed');
          err.code = msg.code || 'GENERATE_FAILED';
          gen.reject(err);
        }
      }
    }
  }

  #sendRpc(payload, timeoutMs = 4000) {
    if (!this._worker) return Promise.resolve(null);
    const id = ++this._reqSeq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pendingRpc.delete(id);
        reject(new Error(`Worker RPC timed out (${payload.type})`));
      }, timeoutMs);
      timer.unref?.();
      this._pendingRpc.set(id, { resolve, reject, timer });
      try {
        this._worker.postMessage({ ...payload, id });
      } catch (err) {
        clearTimeout(timer);
        this._pendingRpc.delete(id);
        reject(err);
      }
    });
  }

  #normalizeLoadArgs(onProgressOrOpts) {
    if (typeof onProgressOrOpts === 'function') {
      return { onProgress: onProgressOrOpts, signal: null };
    }
    if (onProgressOrOpts && typeof onProgressOrOpts === 'object') {
      return {
        onProgress: typeof onProgressOrOpts.onProgress === 'function' ? onProgressOrOpts.onProgress : null,
        signal: onProgressOrOpts.signal || null,
      };
    }
    return { onProgress: null, signal: null };
  }

  async #dispatchWorkerLoad(targetModelId, targetRuntime, { onProgress, signal }) {
    if (signal?.aborted) {
      throw createAbortError('Model load aborted');
    }

    const worker = this.#ensureWorker();
    const id = ++this._reqSeq;

    this.status = 'loading';
    this.progress = 0.02;
    this.lastError = null;
    this.statusText = `Initializing ${targetRuntime.toUpperCase()} runtime (${targetModelId})…`;
    onProgress?.({ progress: 0.02, pct: 2, text: this.statusText });

    let loadResolve;
    let loadReject;
    const promise = new Promise((resolve, reject) => {
      loadResolve = resolve;
      loadReject = reject;
    });

    let loadTimer = null;
    const onSignalAbort = () => {
      if (this._activeLoad?.id === id) {
        this.#abortLoad(id);
      }
    };

    const cleanup = () => {
      if (loadTimer) {
        clearTimeout(loadTimer);
        loadTimer = null;
      }
      signal?.removeEventListener?.('abort', onSignalAbort);
    };

    if (this._loadTimeoutMs > 0) {
      loadTimer = setTimeout(() => {
        if (this._activeLoad?.id === id) {
          this.#handleWorkerCrash(`Model load timed out after ${this._loadTimeoutMs}ms`);
        }
      }, this._loadTimeoutMs);
      loadTimer.unref?.();
    }

    signal?.addEventListener?.('abort', onSignalAbort, { once: true });

    this._activeLoad = {
      id,
      targetModelId,
      targetRuntime,
      promise,
      resolve: loadResolve,
      reject: loadReject,
      onProgress,
      cleanup,
      aborted: false,
    };

    try {
      worker.postMessage({ id, type: 'load', modelId: targetModelId, runtime: targetRuntime });
    } catch (err) {
      this._activeLoad = null;
      cleanup();
      this.status = 'error';
      this.lastError = err.message;
      throw err;
    }

    return promise;
  }

  async loadModel(requestedModelId = '', onProgressOrOpts = null) {
    const { onProgress, signal } = this.#normalizeLoadArgs(onProgressOrOpts);
    if (signal?.aborted) {
      throw createAbortError('Model load aborted');
    }
    const startAbortEpoch = this._abortEpoch || 0;

    const caps = await this.probeCapabilities();
    if (signal?.aborted || (this._abortEpoch || 0) !== startAbortEpoch) {
      throw createAbortError('Model load aborted');
    }
    const autoMode = !requestedModelId;
    const chosenId = requestedModelId || caps.recommendedModelId;
    const meta = BROWSER_MODELS.find((m) => m.id === chosenId);

    let targetRuntime;
    let targetModelId;
    if (meta) {
      if (meta.runtime === 'webgpu' && caps.webgpu) {
        targetRuntime = 'webgpu';
        targetModelId = meta.id;
      } else {
        targetRuntime = 'wasm';
        targetModelId = meta.runtime === 'wasm' ? meta.id : DEFAULT_WASM_MODEL;
      }
    } else {
      targetRuntime = /mlc$/i.test(chosenId) && caps.webgpu ? 'webgpu' : 'wasm';
      targetModelId = chosenId;
    }

    // Coalesce concurrent identical load requests
    if (this._activeLoad) {
      if (this._activeLoad.targetModelId === targetModelId && this._activeLoad.targetRuntime === targetRuntime) {
        return this._activeLoad.promise;
      }
      this.#abortLoad(this._activeLoad.id);
    }

    try {
      return await this.#dispatchWorkerLoad(targetModelId, targetRuntime, { onProgress, signal });
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) throw err;
      // Automatic WebGPU -> WASM resilience when in auto mode
      if (autoMode && targetRuntime === 'webgpu') {
        onProgress?.({
          progress: 0.04,
          pct: 4,
          text: 'WebGPU load failed — falling back to universal WASM runtime…',
        });
        return await this.#dispatchWorkerLoad(DEFAULT_WASM_MODEL, 'wasm', { onProgress, signal });
      }
      throw err;
    }
  }

  // Backwards-compatible wrapper for web/js/main.js:429
  async load(requestedModelId = '', optsOrFn = {}) {
    return this.loadModel(requestedModelId, optsOrFn);
  }

  async generateStream(messages, { signal = null, onToken = null, maxTokens = 768, temperature = 0.45 } = {}) {
    if (signal?.aborted) {
      throw createAbortError('Generation aborted before start');
    }
    if (!this.isReady) {
      throw new Error('Local browser neural model is not loaded yet.');
    }
    if (this._activeGen && !this._activeGen.aborted) {
      throw new Error('Another local LLM generation is already active.');
    }

    const id = ++this._reqSeq;

    return new Promise((resolve, reject) => {
      let stallTimer = null;

      const resetStall = () => {
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = setTimeout(() => {
          if (this._activeGen?.id === id) {
            this.#abortGeneration(id, 'Generation stalled');
          }
        }, this._streamStallMs);
        stallTimer.unref?.();
      };

      const onSignalAbort = () => {
        if (this._activeGen?.id === id) {
          this.#abortGeneration(id, 'Generation aborted by caller');
        }
      };

      const cleanup = () => {
        if (stallTimer) {
          clearTimeout(stallTimer);
          stallTimer = null;
        }
        signal?.removeEventListener?.('abort', onSignalAbort);
      };

      this._activeGen = {
        id,
        resolve,
        reject,
        onToken,
        aborted: false,
        resetStall,
        cleanup,
      };

      signal?.addEventListener?.('abort', onSignalAbort, { once: true });
      resetStall();

      try {
        // Keep this.status === 'ready' so isReady stays true while streaming tokens
        this._worker.postMessage({
          id,
          type: 'generate',
          messages,
          maxTokens,
          temperature,
        });
      } catch (err) {
        this._activeGen = null;
        cleanup();
        reject(err);
      }
    });
  }

  // Backwards-compatible wrapper for web/js/localBrain.js & main.js
  async streamChat({ messages, onToken = null, maxTokens = 768, temperature = 0.45, signal = null } = {}) {
    return this.generateStream(messages, { signal, onToken, maxTokens, temperature });
  }

  #armAbortGraceWatchdog(targetId) {
    this.#clearAbortGraceTimer(targetId);
    const timer = setTimeout(() => {
      this._abortGraceTimers.delete(targetId);
      // Worker ignored abort (e.g. hung inside tight WASM loop) -> hard-terminate to halt CPU burn
      this.#terminateWorker({ resetStatus: true, statusText: 'Worker recycled after abort' });
    }, this._abortGraceMs);
    timer.unref?.();
    this._abortGraceTimers.set(targetId, timer);
  }

  #abortGeneration(targetId, reason = 'Generation aborted') {
    const gen = this._activeGen;
    if (!gen || gen.id !== targetId || gen.aborted) return;
    gen.aborted = true;
    this._activeGen = null;
    gen.cleanup?.();

    if (this._worker) {
      try {
        this._worker.postMessage({ id: ++this._reqSeq, type: 'abort', targetId });
      } catch { /* ignore */ }
      this.#armAbortGraceWatchdog(targetId);
    }

    gen.reject(createAbortError(reason));
  }

  #abortLoad(targetId, reason = 'Model load aborted') {
    const load = this._activeLoad;
    if (!load || load.id !== targetId || load.aborted) return;
    load.aborted = true;
    this._activeLoad = null;
    load.cleanup?.();
    this.status = this.modelId ? 'ready' : 'idle';
    this.statusText = 'Load cancelled';

    if (this._worker) {
      try {
        this._worker.postMessage({ id: ++this._reqSeq, type: 'abort', targetId });
      } catch { /* ignore */ }
      this.#armAbortGraceWatchdog(targetId);
    }

    load.reject(createAbortError(reason));
  }

  abort() {
    this._abortEpoch = (this._abortEpoch || 0) + 1;
    if (this._activeGen) {
      this.#abortGeneration(this._activeGen.id, 'Generation aborted');
    }
    if (this._activeLoad) {
      this.#abortLoad(this._activeLoad.id, 'Model load aborted');
    }
  }

  async unload() {
    this.abort();
    if (this._worker) {
      try {
        await this.#sendRpc({ type: 'unload' }, 2500);
      } catch {
        this.#terminateWorker({ resetStatus: false });
      }
    }
    this.#clearAbortGraceTimer();
    this.status = 'idle';
    this.modelId = null;
    this.runtime = null;
    this.progress = 0;
    this.statusText = 'Unloaded';
  }

  async purgeCache() {
    await this.unload();
    this.#terminateWorker({ resetStatus: false });

    const cacheStore = this._caches;
    if (cacheStore && typeof cacheStore.keys === 'function' && typeof cacheStore.delete === 'function') {
      try {
        const keys = await cacheStore.keys();
        for (const k of keys) {
          if (CACHE_PURGE_RE.test(k)) {
            await cacheStore.delete(k);
          }
        }
      } catch { /* ignore */ }
    }

    try {
      this._storage.removeItem(STORAGE_LAST_MODEL);
    } catch { /* ignore */ }

    this.status = 'idle';
    this.modelId = null;
    this.runtime = null;
    this.progress = 0;
    this.lastError = null;
    this.statusText = 'Cache cleared';
  }

  terminate() {
    this.abort();
    this.#terminateWorker({ resetStatus: true, statusText: 'Terminated' });
  }
}

// Backwards-compatible alias for web/js/main.js
export { NeuralEngine as BrowserNeuralLLM };

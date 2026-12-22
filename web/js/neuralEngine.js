// MAJORIS 2.0 — Real On-Device In-Browser Neural LLM Engine (100% Local, Zero Server, Zero API Key).
// Tier 1 (WebGPU): @mlc-ai/web-llm running Qwen2.5-1.5B-Instruct / Llama-3.2-1B-Instruct at 30-80 tok/s locally on GPU.
// Tier 2 (Universal WASM): @huggingface/transformers v3 running onnx-community/Qwen2.5-0.5B-Instruct on CPU/mobile.
// Model weights are cached permanently in browser CacheStorage/IndexedDB for offline execution after first download.

export const BROWSER_MODELS = [
  {
    id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
    label: 'Qwen 2.5 1.5B (Bilingual EN/FR · WebGPU · ~1.0 GB)',
    runtime: 'webgpu',
  },
  {
    id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
    label: 'Llama 3.2 1B (Fast · WebGPU · ~700 MB)',
    runtime: 'webgpu',
  },
  {
    id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
    label: 'Qwen 2.5 0.5B (Ultra-Light · WebGPU · ~420 MB)',
    runtime: 'webgpu',
  },
  {
    id: 'onnx-community/Qwen2.5-0.5B-Instruct',
    label: 'Qwen 2.5 0.5B (Universal CPU/WASM · ~390 MB)',
    runtime: 'wasm',
  },
];

export class BrowserNeuralLLM {
  constructor() {
    this.status = 'idle'; // 'idle' | 'loading' | 'ready' | 'error'
    this.runtime = null; // 'webgpu' | 'wasm'
    this.modelId = null;
    this.mlcEngine = null;
    this.hfPipeline = null;
    this.progress = 0;
    this.statusText = 'Not loaded';
  }

  get hasWebGPU() {
    return typeof navigator !== 'undefined' && Boolean(navigator.gpu);
  }

  get isReady() {
    return this.status === 'ready' && Boolean(this.mlcEngine || this.hfPipeline);
  }

  async load(requestedModelId = '', { onProgress } = {}) {
    if (this.status === 'loading') return false;
    const chosenId = requestedModelId || (this.hasWebGPU ? 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC' : 'onnx-community/Qwen2.5-0.5B-Instruct');
    const meta = BROWSER_MODELS.find((m) => m.id === chosenId) || BROWSER_MODELS[0];
    const useWebGPU = meta.runtime === 'webgpu' && this.hasWebGPU;

    this.status = 'loading';
    this.progress = 0.02;
    this.modelId = useWebGPU ? chosenId : 'onnx-community/Qwen2.5-0.5B-Instruct';
    onProgress?.({ progress: 0.02, text: `Initializing ${useWebGPU ? 'WebGPU' : 'WASM'} runtime (${this.modelId})…` });

    try {
      if (useWebGPU) {
        const webllm = await import('https://esm.run/@mlc-ai/web-llm');
        this.mlcEngine = await webllm.CreateMLCEngine(this.modelId, {
          initProgressCallback: (report) => {
            this.progress = typeof report.progress === 'number' ? report.progress : this.progress;
            this.statusText = report.text || `Loading ${Math.round(this.progress * 100)}%`;
            onProgress?.({ progress: this.progress, text: this.statusText });
          },
        });
        this.runtime = 'webgpu';
      } else {
        const tf = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3');
        tf.env.allowLocalModels = false;
        this.hfPipeline = await tf.pipeline('text-generation', this.modelId, {
          dtype: 'q4',
          device: this.hasWebGPU ? 'webgpu' : 'wasm',
          progress_callback: (info) => {
            if (info && typeof info.progress === 'number') {
              this.progress = Math.min(0.99, info.progress / 100);
              this.statusText = `Downloading ${info.file || 'weights'} (${Math.round(info.progress)}%)`;
              onProgress?.({ progress: this.progress, text: this.statusText });
            }
          },
        });
        this.runtime = 'wasm';
      }

      this.status = 'ready';
      this.progress = 1;
      this.statusText = `Ready · ${this.modelId}`;
      onProgress?.({ progress: 1, text: this.statusText });
      return true;
    } catch (err) {
      this.status = 'error';
      this.statusText = `Load failed: ${err.message}`;
      onProgress?.({ progress: 0, text: this.statusText, error: err.message });
      throw err;
    }
  }

  async streamChat({ messages, onToken, maxTokens = 768, temperature = 0.45 }) {
    if (!this.isReady) throw new Error('Local browser neural model is not loaded yet.');

    if (this.runtime === 'webgpu' && this.mlcEngine) {
      const stream = await this.mlcEngine.chat.completions.create({
        messages,
        temperature,
        max_tokens: maxTokens,
        stream: true,
      });
      let full = '';
      for await (const chunk of stream) {
        const delta = chunk.choices?.[0]?.delta?.content || '';
        if (delta) {
          full += delta;
          onToken?.(delta, full);
        }
      }
      return full.trim();
    }

    if (this.runtime === 'wasm' && this.hfPipeline) {
      const out = await this.hfPipeline(messages, {
        max_new_tokens: Math.min(384, maxTokens),
        temperature,
        do_sample: true,
      });
      const generated = out?.[0]?.generated_text;
      const last = Array.isArray(generated) ? generated[generated.length - 1]?.content : String(generated || '');
      const text = String(last || '').trim();
      onToken?.(text, text);
      return text;
    }

    throw new Error('No active local browser inference runtime.');
  }

  async purgeCache() {
    this.mlcEngine = null;
    this.hfPipeline = null;
    this.status = 'idle';
    this.progress = 0;
    this.statusText = 'Cache cleared';
    if ('caches' in window) {
      const keys = await caches.keys();
      for (const k of keys) {
        if (/webllm|transformers|huggingface|mlc|onnx/i.test(k)) {
          await caches.delete(k);
        }
      }
    }
  }
}

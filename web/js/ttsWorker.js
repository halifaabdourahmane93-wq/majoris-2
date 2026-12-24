// MAJORIS 2.0 — Off-Main-Thread Neural TTS Web Worker (Piper VITS ONNX + Optional Studio Kokoro-82M).
// Runs ONNX inference and eSpeak-NG phonemization completely off the UI thread, persists weights
// atomically in Cache API (iOS Safari & Chrome compatible), enforces bounded LRU session memory
// with explicit session.release() and tensor.dispose(), and transfers 16-bit PCM RIFF/WAVE buffers.

export const CACHE_NAME = 'majoris-neural-voices-v1';

export const TTS_CDN = Object.freeze({
  ortEsm: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/esm/ort.wasm.min.js',
  ortWasmPaths: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/',
  piperWasmEsm: 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/+esm',
  piperPhonemizeWasm: 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.wasm',
  piperPhonemizeData: 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.data',
  kokoroEsm: 'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js',
  hfVoiceBase: 'https://huggingface.co/diffusionstudio/piper-voices/resolve/main',
});

export const PIPER_VOICES = Object.freeze({
  'en_GB-alan-medium': Object.freeze({
    id: 'en_GB-alan-medium',
    lang: 'en',
    label: 'Alan (British Male · Medium)',
    relPath: 'en/en_GB/alan/medium/en_GB-alan-medium.onnx',
    espeakVoice: 'en-gb-x-rp',
    defaultSampleRate: 22050,
  }),
  'fr_FR-tom-medium': Object.freeze({
    id: 'fr_FR-tom-medium',
    lang: 'fr',
    label: 'Tom (French Male · Medium)',
    relPath: 'fr/fr_FR/tom/medium/fr_FR-tom-medium.onnx',
    espeakVoice: 'fr',
    defaultSampleRate: 44100,
  }),
  'fr_FR-siwis-medium': Object.freeze({
    id: 'fr_FR-siwis-medium',
    lang: 'fr',
    label: 'Siwis (French Female · Medium)',
    relPath: 'fr/fr_FR/siwis/medium/fr_FR-siwis-medium.onnx',
    espeakVoice: 'fr',
    defaultSampleRate: 22050,
  }),
  'en_US-ryan-high': Object.freeze({
    id: 'en_US-ryan-high',
    lang: 'en',
    label: 'Ryan (US Male · High)',
    relPath: 'en/en_US/ryan/high/en_US-ryan-high.onnx',
    espeakVoice: 'en-us',
    defaultSampleRate: 22050,
  }),
});

export const KOKORO_VOICES = Object.freeze([
  'af_heart',
  'af_bella',
  'af_nicole',
  'bf_emma',
  'am_michael',
  'am_fenrir',
  'am_puck',
  'bm_george',
  'bm_fable',
  'bm_lewis',
  'bm_daniel',
]);

const PHONEMIZER_RECYCLE_LIMIT = 128;

function clamp(val, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function writeAscii(view, offset, str) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

/**
 * Encode Float32 PCM samples in [-1, 1] into a standard 44-byte header 16-bit linear PCM RIFF/WAVE ArrayBuffer.
 * Universally decodable by AudioContext.decodeAudioData on Safari, iOS WebKit, Chrome, and Firefox.
 */
export function encodeWav16(pcmFloat32, sampleRate = 22050, numChannels = 1) {
  const samples = pcmFloat32 instanceof Float32Array ? pcmFloat32 : Float32Array.from(pcmFloat32 || []);
  const rawSr = Number(sampleRate);
  const sr = Number.isFinite(rawSr) && rawSr > 0 ? Math.max(8000, Math.min(192000, Math.round(rawSr))) : 22050;
  const rawCh = Number(numChannels);
  const ch = Number.isFinite(rawCh) && rawCh > 0 ? Math.max(1, Math.min(2, Math.round(rawCh))) : 1;
  const bitsPerSample = 16;
  const blockAlign = ch * (bitsPerSample / 8);
  const byteRate = sr * blockAlign;
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (linear PCM)
  view.setUint16(22, ch, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    view.setInt16(offset, Math.max(-32768, Math.min(32767, int16)), true);
    offset += 2;
  }

  return buffer;
}

/**
 * Bounded LRU cache for ONNX InferenceSession entries.
 * Explicitly calls await entry.session.release() on eviction or manual release.
 */
export class LruSessionCache {
  constructor(maxSize = 2) {
    this.maxSize = Math.max(1, Math.floor(Number(maxSize) || 2));
    this._map = new Map();
  }

  get size() {
    return this._map.size;
  }

  has(id) {
    return this._map.has(id);
  }

  keys() {
    return [...this._map.keys()];
  }

  get(id) {
    if (!this._map.has(id)) return undefined;
    const entry = this._map.get(id);
    this._map.delete(id);
    this._map.set(id, entry);
    return entry;
  }

  async set(id, entry) {
    if (this._map.has(id)) {
      const prev = this._map.get(id);
      this._map.delete(id);
      if (prev && prev !== entry && typeof prev.session?.release === 'function') {
        try { await prev.session.release(); } catch { /* ignore release failure */ }
      }
    }
    while (this._map.size >= this.maxSize) {
      const oldestKey = this._map.keys().next().value;
      const evicted = this._map.get(oldestKey);
      this._map.delete(oldestKey);
      if (evicted && typeof evicted.session?.release === 'function') {
        try { await evicted.session.release(); } catch { /* ignore release failure */ }
      }
    }
    // Re-check in case a concurrent set(id, ...) inserted while awaiting release()
    if (this._map.has(id)) {
      const racePrev = this._map.get(id);
      this._map.delete(id);
      if (racePrev && racePrev !== entry && typeof racePrev.session?.release === 'function') {
        try { await racePrev.session.release(); } catch { /* ignore release failure */ }
      }
    }
    this._map.set(id, entry);
    return entry;
  }

  async release(id) {
    if (!this._map.has(id)) return false;
    const entry = this._map.get(id);
    this._map.delete(id);
    if (entry && typeof entry.session?.release === 'function') {
      try {
        await entry.session.release();
      } catch { /* ignore release failure */ }
    }
    return true;
  }

  async releaseAll() {
    const entries = [...this._map.values()];
    this._map.clear();
    for (const entry of entries) {
      if (entry && typeof entry.session?.release === 'function') {
        try {
          await entry.session.release();
        } catch { /* ignore release failure */ }
      }
    }
  }
}

export function getPiperVoiceUrls(voiceId) {
  const meta = PIPER_VOICES[voiceId];
  if (!meta) throw new Error(`Unknown Piper voice ID: ${voiceId}`);
  const onnxUrl = `${TTS_CDN.hfVoiceBase}/${meta.relPath}`;
  const configUrl = `${onnxUrl}.json`;
  return { meta, onnxUrl, configUrl };
}

function concatUint8Arrays(chunks, totalLength) {
  const merged = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Create a testable, dependency-injectable TTS worker runtime.
 * Used directly by the dedicated Web Worker and by Node 22 unit tests.
 */
export function createTtsWorkerRuntime({
  postMessage = () => {},
  fetchImpl = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
  cachesImpl = typeof caches !== 'undefined' ? caches : null,
  navigatorImpl = typeof navigator !== 'undefined' ? navigator : null,
  crossOriginIsolated = Boolean(globalThis.crossOriginIsolated),
  importOrt = () => import(TTS_CDN.ortEsm),
  importPiperWasm = () => import(TTS_CDN.piperWasmEsm),
  importKokoro = () => import(TTS_CDN.kokoroEsm),
  now = () => Date.now(),
  maxSessions = null,
} = {}) {
  const deviceMemoryGB = typeof navigatorImpl?.deviceMemory === 'number' && Number.isFinite(navigatorImpl.deviceMemory)
    ? navigatorImpl.deviceMemory
    : 8;
  const lowMem = deviceMemoryGB <= 4;
  const resolvedMaxSessions = maxSessions !== null ? maxSessions : (lowMem ? 1 : 2);
  const sessions = new LruSessionCache(resolvedMaxSessions);

  let ortModule = null;
  let createPiperPhonemizeFn = null;
  let phonemizerInstance = null;
  let phonemizerCalls = 0;
  let currentPrint = null;
  let currentErr = null;
  let kokoroTts = null;
  let kokoroMeta = null;
  let queue = Promise.resolve();

  function emitProgress(voiceId, loaded, total) {
    const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
    postMessage({ type: 'progress', voiceId, loaded, total, pct });
  }

  async function openVoiceCache() {
    const store = cachesImpl || (typeof caches !== 'undefined' ? caches : null);
    if (!store || typeof store.open !== 'function') return null;
    try {
      if (typeof caches !== 'undefined' && store === caches) {
        return await caches.open(CACHE_NAME);
      }
      return await store.open(CACHE_NAME);
    } catch {
      return null;
    }
  }

  async function fetchCachedArrayBuffer(url, { voiceId = '', contentType = 'application/octet-stream', onProgress = null } = {}) {
    const cache = await openVoiceCache();
    if (cache) {
      try {
        const hit = await cache.match(url);
        if (hit && hit.ok) {
          const buf = await hit.arrayBuffer();
          if (buf && buf.byteLength > 0) {
            onProgress?.(buf.byteLength, buf.byteLength);
            return buf;
          }
        }
      } catch { /* cache read miss/error -> network fetch */ }
    }

    if (!fetchImpl) throw new Error(`Fetch unavailable to download ${url}`);
    const res = await fetchImpl(url, { mode: 'cors' });
    if (!res || !res.ok) {
      throw new Error(`HTTP ${res?.status || 'ERR'} fetching ${url}`);
    }

    const headerLen = Number(res.headers?.get?.('Content-Length') || 0);
    const total = Number.isFinite(headerLen) && headerLen > 0 ? headerLen : 0;
    let merged;

    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let loaded = 0;
      let lastEmitTs = 0;
      let lastEmitPct = -1;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          const u8 = value instanceof Uint8Array ? value : new Uint8Array(value);
          chunks.push(u8);
          loaded += u8.byteLength;
          const t = now();
          const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
          if (t - lastEmitTs >= 65 || pct - lastEmitPct >= 1 || (total > 0 && loaded >= total)) {
            lastEmitTs = t;
            lastEmitPct = pct;
            if (onProgress) onProgress(loaded, total);
            else if (voiceId) emitProgress(voiceId, loaded, total);
          }
        }
      }

      if ((total > 0 && loaded !== total) || loaded <= 0) {
        throw new Error(`Incomplete download for ${url} (${loaded}/${total || '?'} bytes)`);
      }
      merged = concatUint8Arrays(chunks, loaded);
    } else {
      const ab = await res.arrayBuffer();
      if (!ab || ab.byteLength <= 0) {
        throw new Error(`Empty response for ${url}`);
      }
      if (total > 0 && ab.byteLength !== total) {
        throw new Error(`Incomplete download for ${url} (${ab.byteLength}/${total} bytes)`);
      }
      merged = new Uint8Array(ab);
      if (onProgress) onProgress(merged.byteLength, merged.byteLength);
      else if (voiceId) emitProgress(voiceId, merged.byteLength, merged.byteLength);
    }

    if (cache) {
      const resp = new Response(merged.slice().buffer, {
        status: 200,
        headers: {
          'Content-Type': contentType || res.headers?.get?.('Content-Type') || 'application/octet-stream',
          'Content-Length': String(merged.byteLength),
        },
      });
      // Strictly awaited atomic Cache API write (iOS Safari & Chrome compatible)
      await cache.put(url, resp);
    }

    return merged.buffer;
  }

  async function ensureOrt() {
    if (ortModule) return ortModule;
    const mod = await importOrt();
    const ort = mod?.InferenceSession ? mod : (mod?.default || mod);
    if (!ort?.InferenceSession || !ort?.Tensor) {
      throw new Error('Failed to initialize onnxruntime-web runtime.');
    }
    ort.env = ort.env || {};
    ort.env.wasm = ort.env.wasm || {};
    ort.env.wasm.wasmPaths = TTS_CDN.ortWasmPaths;
    const cores = typeof navigatorImpl?.hardwareConcurrency === 'number' && Number.isFinite(navigatorImpl.hardwareConcurrency)
      ? navigatorImpl.hardwareConcurrency
      : 2;
    ort.env.wasm.numThreads = crossOriginIsolated ? Math.max(1, Math.min(4, Math.floor(cores))) : 1;
    ort.env.wasm.simd = true;
    ort.env.wasm.proxy = false;
    ortModule = ort;
    return ortModule;
  }

  async function ensurePhonemizerAssets(voiceId = '', progressTracker = null) {
    const wasmBuf = await fetchCachedArrayBuffer(TTS_CDN.piperPhonemizeWasm, {
      voiceId,
      contentType: 'application/wasm',
      onProgress: progressTracker ? (loaded, total) => progressTracker('phonemizeWasm', loaded, total) : null,
    });
    const dataBuf = await fetchCachedArrayBuffer(TTS_CDN.piperPhonemizeData, {
      voiceId,
      contentType: 'application/octet-stream',
      onProgress: progressTracker ? (loaded, total) => progressTracker('phonemizeData', loaded, total) : null,
    });
    return { wasmBuf, dataBuf };
  }

  async function ensurePhonemizer() {
    if (phonemizerInstance && phonemizerCalls < PHONEMIZER_RECYCLE_LIMIT) {
      return phonemizerInstance;
    }
    phonemizerInstance = null;
    phonemizerCalls = 0;

    if (!createPiperPhonemizeFn) {
      const mod = await importPiperWasm();
      createPiperPhonemizeFn = mod?.default || mod?.createPiperPhonemize || mod;
      if (typeof createPiperPhonemizeFn !== 'function') {
        throw new Error('Failed to load @diffusionstudio/piper-wasm phonemizer factory.');
      }
    }

    const { wasmBuf, dataBuf } = await ensurePhonemizerAssets();
    // Pass wasmBinary & getPreloadedPackage from Cache API; do not hold dataBuf permanently after init.
    const localData = dataBuf;
    phonemizerInstance = await createPiperPhonemizeFn({
      wasmBinary: new Uint8Array(wasmBuf),
      getPreloadedPackage: () => localData.slice(0),
      print: (line) => {
        if (currentPrint) currentPrint(line);
      },
      printErr: (line) => {
        if (currentErr) currentErr(line);
      },
      locateFile: (p) => p,
    });
    return phonemizerInstance;
  }

  async function phonemizeText(text, config, fallbackEspeakVoice = 'en-us') {
    const trimmed = String(text || '').trim();
    if (!trimmed) return [];
    const espeakVoice = config?.espeak?.voice || fallbackEspeakVoice;
    const maxSymbol = Math.max(1, Number(config?.num_symbols || 256) - 1);

    try {
      const mod = await ensurePhonemizer();
      const stdoutLines = [];
      const stderrLines = [];
      currentPrint = (line) => stdoutLines.push(String(line));
      currentErr = (line) => stderrLines.push(String(line));
      try {
        mod.callMain([
          '-l',
          espeakVoice,
          '--input',
          JSON.stringify([{ text: trimmed }]),
          '--espeak_data',
          '/espeak-ng-data',
        ]);
      } finally {
        currentPrint = null;
        currentErr = null;
      }
      phonemizerCalls += 1;

      const ids = [];
      for (const line of stdoutLines) {
        const s = line.trim();
        if (!s.startsWith('{')) continue;
        try {
          const parsed = JSON.parse(s);
          if (Array.isArray(parsed.phoneme_ids)) {
            for (const rawId of parsed.phoneme_ids) {
              const id = Number(rawId);
              if (Number.isInteger(id) && id >= 0 && id <= maxSymbol) {
                ids.push(id);
              }
            }
          }
        } catch { /* ignore non-JSON stdout line */ }
      }
      if (!ids.length) {
        const errHint = stderrLines.filter(Boolean).slice(0, 2).join('; ');
        throw new Error(`Phonemizer returned empty phoneme IDs${errHint ? `: ${errHint}` : ''}`);
      }
      return ids;
    } catch (err) {
      // Force recycle on error to avoid corrupted Emscripten state.
      phonemizerInstance = null;
      phonemizerCalls = 0;
      throw err;
    }
  }

  async function ensurePiperSession(voiceId) {
    const cached = sessions.get(voiceId);
    if (cached) return cached;

    const { meta, onnxUrl, configUrl } = getPiperVoiceUrls(voiceId);
    const ort = await ensureOrt();

    const configBuf = await fetchCachedArrayBuffer(configUrl, {
      voiceId,
      contentType: 'application/json',
    });
    const config = JSON.parse(new TextDecoder().decode(configBuf));

    const modelBuf = await fetchCachedArrayBuffer(onnxUrl, {
      voiceId,
      contentType: 'application/octet-stream',
    });

    const session = await ort.InferenceSession.create(new Uint8Array(modelBuf), {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });

    const entry = { voiceId, meta, config, session };
    await sessions.set(voiceId, entry);
    return entry;
  }

  async function downloadPiperVoice(voiceId) {
    const { onnxUrl, configUrl } = getPiperVoiceUrls(voiceId);

    const totals = { config: 0, onnx: 0, phonemizeWasm: 0, phonemizeData: 0 };
    const loadeds = { config: 0, onnx: 0, phonemizeWasm: 0, phonemizeData: 0 };
    const reportCombined = (part, loaded, total) => {
      loadeds[part] = loaded;
      totals[part] = Math.max(totals[part], total || loaded);
      const sumLoaded = loadeds.config + loadeds.onnx + loadeds.phonemizeWasm + loadeds.phonemizeData;
      const sumTotal = totals.config + totals.onnx + totals.phonemizeWasm + totals.phonemizeData;
      emitProgress(voiceId, sumLoaded, sumTotal);
    };

    await fetchCachedArrayBuffer(configUrl, {
      voiceId,
      contentType: 'application/json',
      onProgress: (loaded, total) => reportCombined('config', loaded, total),
    });
    await fetchCachedArrayBuffer(onnxUrl, {
      voiceId,
      contentType: 'application/octet-stream',
      onProgress: (loaded, total) => reportCombined('onnx', loaded, total),
    });
    await ensurePhonemizerAssets(voiceId, reportCombined);
    emitProgress(voiceId, 1, 1);
  }

  async function listCachedVoices() {
    const voices = [];
    let kokoroCached = false;
    const cache = await openVoiceCache();
    if (cache) {
      for (const voiceId of Object.keys(PIPER_VOICES)) {
        try {
          const { onnxUrl, configUrl } = getPiperVoiceUrls(voiceId);
          const [onnxHit, cfgHit] = await Promise.all([cache.match(onnxUrl), cache.match(configUrl)]);
          if (onnxHit && onnxHit.ok && cfgHit && cfgHit.ok) {
            voices.push(voiceId);
          }
        } catch { /* ignore individual cache lookup error */ }
      }
    }

    if (cachesImpl && typeof cachesImpl.keys === 'function') {
      try {
        const names = await cachesImpl.keys();
        if (names.some((n) => /kokoro/i.test(n))) {
          kokoroCached = true;
        }
      } catch { /* ignore */ }
    }

    return { voices, kokoroCached };
  }

  async function loadKokoroEngine() {
    if (kokoroTts && kokoroMeta) return { tts: kokoroTts, ...kokoroMeta };

    let gpuAdapter = null;
    try {
      if (navigatorImpl?.gpu && typeof navigatorImpl.gpu.requestAdapter === 'function') {
        gpuAdapter = await navigatorImpl.gpu.requestAdapter();
      }
    } catch {
      gpuAdapter = null;
    }

    const device = gpuAdapter && !lowMem ? 'webgpu' : 'wasm';
    const dtype = device === 'webgpu' ? 'fp32' : 'q8';

    const mod = await importKokoro();
    const KokoroTTS = mod?.KokoroTTS || mod?.default?.KokoroTTS;
    if (!KokoroTTS || typeof KokoroTTS.from_pretrained !== 'function') {
      throw new Error('Failed to load kokoro-js@1.2.1 runtime.');
    }

    if (mod?.env?.backends?.onnx?.wasm) {
      const cores = typeof navigatorImpl?.hardwareConcurrency === 'number' ? navigatorImpl.hardwareConcurrency : 2;
      mod.env.backends.onnx.wasm.numThreads = crossOriginIsolated ? Math.max(1, Math.min(4, Math.floor(cores))) : 1;
      mod.env.backends.onnx.wasm.proxy = false;
    }

    const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
      dtype,
      device,
      progress_callback: (info) => {
        if (!info) return;
        const loaded = Number(info.loaded || 0);
        const total = Number(info.total || 0);
        const pct = typeof info.progress === 'number'
          ? Math.min(100, Math.round(info.progress))
          : (total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0);
        postMessage({ type: 'progress', voiceId: 'kokoro-82m', loaded, total, pct });
      },
    });

    const voices = tts.voices ? Object.keys(tts.voices) : [...KOKORO_VOICES];
    kokoroTts = tts;
    kokoroMeta = { device, dtype, voices };
    return { tts, device, dtype, voices };
  }

  async function synthesizePiper({ voiceId, text, speed = 1.0, speakerId = 0 }) {
    const ort = await ensureOrt();
    const entry = await ensurePiperSession(voiceId);
    const { config, meta, session } = entry;
    const phonemeIds = await phonemizeText(text, config, meta.espeakVoice);

    const clampedSpeed = clamp(speed, 0.5, 2.0);
    const noiseScale = Number(config?.inference?.noise_scale ?? 0.667);
    const baseLengthScale = Number(config?.inference?.length_scale ?? 1.0);
    const lengthScale = baseLengthScale / clampedSpeed;
    const noiseW = Number(config?.inference?.noise_w ?? 0.8);

    const inputTensor = new ort.Tensor(
      'int64',
      BigInt64Array.from(phonemeIds, (id) => BigInt(id)),
      [1, phonemeIds.length],
    );
    const lengthsTensor = new ort.Tensor(
      'int64',
      BigInt64Array.from([BigInt(phonemeIds.length)]),
      [1],
    );
    const scalesTensor = new ort.Tensor(
      'float32',
      Float32Array.from([noiseScale, lengthScale, noiseW]),
      [3],
    );

    const feeds = {
      input: inputTensor,
      input_lengths: lengthsTensor,
      scales: scalesTensor,
    };

    const isMultiSpeaker = Number(config?.num_speakers || 1) > 1
      || Object.keys(config?.speaker_id_map || {}).length > 0;
    let sidTensor = null;
    if (isMultiSpeaker) {
      sidTensor = new ort.Tensor('int64', BigInt64Array.from([BigInt(Number(speakerId) || 0)]), [1]);
      feeds.sid = sidTensor;
    }

    let outputMap = null;
    try {
      outputMap = await session.run(feeds);
      const outTensor = outputMap?.output || Object.values(outputMap || {})[0];
      if (!outTensor?.data) {
        throw new Error(`ONNX session returned empty audio tensor for ${voiceId}`);
      }
      // Read sample rate dynamically from .onnx.json (fr_FR-tom-medium is 44100 Hz; others 22050 Hz)
      const sampleRate = Number(config?.audio?.sample_rate) || meta.defaultSampleRate || 22050;
      const wavBuffer = encodeWav16(outTensor.data, sampleRate, 1);
      return {
        engine: 'piper',
        voiceId,
        sampleRate,
        appliedSpeed: clampedSpeed,
        wavBuffer,
      };
    } finally {
      try { inputTensor.dispose?.(); } catch { /* ignore */ }
      try { lengthsTensor.dispose?.(); } catch { /* ignore */ }
      try { scalesTensor.dispose?.(); } catch { /* ignore */ }
      try { sidTensor?.dispose?.(); } catch { /* ignore */ }
      if (outputMap && typeof outputMap === 'object') {
        for (const tensor of Object.values(outputMap)) {
          try { tensor?.dispose?.(); } catch { /* ignore */ }
        }
      }
    }
  }

  async function synthesizeKokoro({ voiceId, text, speed = 1.0, lang = 'en' }) {
    // Kokoro-82M ships English voices only; route French requests automatically to Piper FR.
    if (lang === 'fr') {
      return synthesizePiper({ voiceId: 'fr_FR-tom-medium', text, speed });
    }

    const { tts, voices } = await loadKokoroEngine();
    const clampedSpeed = clamp(speed, 0.5, 2.0);
    const validVoice = voices.includes(voiceId)
      ? voiceId
      : (voices.includes('bm_george') ? 'bm_george' : (voices[0] || 'af_heart'));

    const out = await tts.generate(String(text || '').trim(), {
      voice: validVoice,
      speed: clampedSpeed,
    });
    if (!out?.audio) {
      throw new Error('Kokoro-82M returned empty audio output.');
    }
    const sampleRate = Number(out.sampling_rate) || 24000;
    const wavBuffer = encodeWav16(out.audio, sampleRate, 1);
    return {
      engine: 'kokoro',
      voiceId: validVoice,
      sampleRate,
      appliedSpeed: clampedSpeed,
      wavBuffer,
    };
  }

  async function processMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    const { id, type } = msg;

    try {
      if (type === 'status') {
        postMessage({
          id,
          type: 'status',
          ok: true,
          loadedSessions: sessions.keys(),
          phonemizerCalls,
          kokoroLoaded: Boolean(kokoroTts),
          maxSessions: resolvedMaxSessions,
          lowMem,
        });
        return;
      }

      if (type === 'listCached') {
        const { voices, kokoroCached } = await listCachedVoices();
        postMessage({ id, type: 'cached', voices, kokoroCached });
        return;
      }

      if (type === 'download') {
        const voiceId = msg.voiceId || 'en_GB-alan-medium';
        await downloadPiperVoice(voiceId);
        postMessage({ id, type: 'downloaded', voiceId, cached: true });
        return;
      }

      if (type === 'loadKokoro') {
        const { device, dtype, voices } = await loadKokoroEngine();
        postMessage({ id, type: 'kokoroReady', device, dtype, voices });
        return;
      }

      if (type === 'synthesize') {
        const engine = msg.engine === 'kokoro' ? 'kokoro' : 'piper';
        const res = engine === 'kokoro'
          ? await synthesizeKokoro({
              voiceId: msg.voiceId || 'bm_george',
              text: msg.text,
              speed: msg.speed ?? 1.0,
              lang: msg.lang || 'en',
            })
          : await synthesizePiper({
              voiceId: msg.voiceId || (msg.lang === 'fr' ? 'fr_FR-tom-medium' : 'en_GB-alan-medium'),
              text: msg.text,
              speed: msg.speed ?? 1.0,
              speakerId: msg.speakerId ?? 0,
            });
        postMessage(
          {
            id,
            type: 'audio',
            engine: res.engine,
            voiceId: res.voiceId,
            sampleRate: res.sampleRate,
            appliedSpeed: res.appliedSpeed,
            wavBuffer: res.wavBuffer,
          },
          [res.wavBuffer],
        );
        return;
      }

      if (type === 'release') {
        if (msg.voiceId) await sessions.release(msg.voiceId);
        else await sessions.releaseAll();
        postMessage({ id, type: 'released', voiceId: msg.voiceId || null });
        return;
      }

      if (type === 'purge') {
        await sessions.releaseAll();
        phonemizerInstance = null;
        phonemizerCalls = 0;
        kokoroTts = null;
        kokoroMeta = null;
        if (cachesImpl && typeof cachesImpl.delete === 'function') {
          try {
            await cachesImpl.delete(CACHE_NAME);
          } catch { /* ignore */ }
        }
        postMessage({ id, type: 'purged', ok: true });
        return;
      }

      postMessage({ id, type: 'error', message: `Unsupported TTS worker message type: ${String(type)}` });
    } catch (err) {
      postMessage({
        id,
        type: 'error',
        voiceId: msg.voiceId || null,
        message: err?.message || String(err),
      });
    }
  }

  function handleMessage(msg) {
    queue = queue.then(() => processMessage(msg));
    return queue;
  }

  return {
    sessions,
    handleMessage,
    getState: () => ({
      loadedSessions: sessions.keys(),
      phonemizerCalls,
      kokoroLoaded: Boolean(kokoroTts),
      maxSessions: resolvedMaxSessions,
      lowMem,
    }),
  };
}

// Self-register ONLY inside a Dedicated Web Worker (100% side-effect free in Node 22).
const isDedicatedWorker =
  typeof self !== 'undefined' &&
  typeof self.addEventListener === 'function' &&
  typeof self.postMessage === 'function' &&
  typeof window === 'undefined';

if (isDedicatedWorker) {
  const runtime = createTtsWorkerRuntime({
    postMessage: (msg, transfer) => (transfer ? self.postMessage(msg, transfer) : self.postMessage(msg)),
  });
  self.addEventListener('message', (event) => {
    runtime.handleMessage(event.data);
  });
}

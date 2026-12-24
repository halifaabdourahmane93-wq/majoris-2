// MAJORIS 2.0 — Milestone M3 Deterministic Unit & Integration Test Suite (Node 22, Zero Network).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  CACHE_NAME,
  TTS_CDN,
  PIPER_VOICES,
  KOKORO_VOICES,
  encodeWav16,
  LruSessionCache,
  createTtsWorkerRuntime,
} from '../web/js/ttsWorker.js';

import {
  VoiceEngine,
  MajorisVoice,
  detectLang as detectLangFromVoice,
  cleanTextForSpeech,
  cleanTextForNaturalSpeech,
  splitSpeakableSentences,
  parseVoiceCommand,
} from '../web/js/voice.js';

import {
  LLM_CDN,
  selectWasmThreadCount,
  probeWorkerCapabilities,
  createLlmWorkerHandler,
} from '../web/js/llmWorker.js';

import {
  NeuralEngine,
  BrowserNeuralLLM,
  BROWSER_MODELS,
} from '../web/js/neuralEngine.js';

import {
  LocalBrain,
  BrowserBrain,
  BUILTIN_WORKFLOWS,
  detectLang as detectLangFromLocalBrain,
  safeMathEval,
} from '../web/js/localBrain.js';

// ---------------------------------------------------------------------------
// Deterministic In-Memory Test Doubles (CacheStorage, Storage, AudioContext, Worker)
// ---------------------------------------------------------------------------
function createMemoryCacheStorage(initialBuckets = {}) {
  const buckets = new Map();
  for (const [name, entries] of Object.entries(initialBuckets)) {
    const map = new Map(Object.entries(entries));
    buckets.set(name, map);
  }
  const putCalls = [];

  return {
    putCalls,
    async keys() {
      return [...buckets.keys()];
    },
    async open(name) {
      if (!buckets.has(name)) buckets.set(name, new Map());
      const map = buckets.get(name);
      return {
        async match(url) {
          const entry = map.get(String(url));
          if (!entry) return undefined;
          const bytes = entry instanceof Uint8Array ? entry : new Uint8Array(entry);
          return new Response(bytes.slice().buffer, { status: 200 });
        },
        async put(url, response) {
          const ab = await response.arrayBuffer();
          map.set(String(url), new Uint8Array(ab));
          putCalls.push({ cache: name, url: String(url), bytes: ab.byteLength });
        },
        async keys() {
          return [...map.keys()].map((u) => ({ url: u }));
        },
      };
    },
    async delete(name) {
      return buckets.delete(name);
    },
  };
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    _map: map,
  };
}

function createMockAudioContext({ initialState = 'running', resumeSucceeds = true, playDurationMs = 15 } = {}) {
  const events = { silentUnlockPlayed: 0, decodedCount: 0, stoppedSources: 0, playedRates: [] };
  const activeTimers = new Set();

  const ctx = {
    state: initialState,
    currentTime: 0,
    destination: { kind: 'destination' },
    onstatechange: null,
    events,
    async resume() {
      if (!resumeSucceeds) {
        const err = new Error('Autoplay policy blocked AudioContext');
        err.name = 'NotAllowedError';
        throw err;
      }
      ctx.state = 'running';
      ctx.onstatechange?.();
    },
    createGain() {
      return {
        gain: { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect(target) { return target; },
        disconnect() {},
      };
    },
    createAnalyser() {
      return {
        fftSize: 256,
        smoothingTimeConstant: 0.78,
        connect(target) { return target; },
        disconnect() {},
        getByteFrequencyData(arr) { arr.fill(88); },
        getByteTimeDomainData(arr) { arr.fill(160); },
      };
    },
    createBuffer(channels, length, sampleRate) {
      return { channels, length, sampleRate, duration: length / sampleRate };
    },
    async decodeAudioData(ab) {
      events.decodedCount += 1;
      return { byteLength: ab.byteLength, duration: playDurationMs / 1000 };
    },
    createBufferSource() {
      let timer = null;
      const src = {
        buffer: null,
        playbackRate: { value: 1, setValueAtTime(v) { this.value = v; } },
        onended: null,
        connect(target) { return target; },
        disconnect() {},
        start() {
          if (src.buffer?.length === 1) {
            events.silentUnlockPlayed += 1;
            return;
          }
          events.playedRates.push(src.playbackRate.value);
          timer = setTimeout(() => {
            activeTimers.delete(timer);
            src.onended?.();
          }, playDurationMs);
          activeTimers.add(timer);
        },
        stop() {
          events.stoppedSources += 1;
          if (timer) {
            clearTimeout(timer);
            activeTimers.delete(timer);
            timer = null;
          }
        },
      };
      return src;
    },
    cleanup() {
      for (const t of activeTimers) clearTimeout(t);
      activeTimers.clear();
    },
  };

  return ctx;
}

function createInMemoryWorkerFromHandler(createHandlerFn) {
  const listeners = new Map();
  let terminated = false;

  const worker = {
    terminated: false,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    postMessage(msg) {
      if (terminated) return;
      queueMicrotask(() => {
        if (!terminated) handler.handleMessage(msg);
      });
    },
    terminate() {
      terminated = true;
      worker.terminated = true;
    },
    emitError(message) {
      for (const fn of listeners.get('error') || []) fn({ message });
    },
  };

  const handler = createHandlerFn((msg) => {
    if (terminated) return;
    queueMicrotask(() => {
      if (terminated) return;
      for (const fn of listeners.get('message') || []) fn({ data: msg });
    });
  });

  return { worker, handler };
}

function makeFakeWavBuffer(sampleRate = 22050) {
  return encodeWav16(new Float32Array([0, 0.25, -0.25, 0.5, -0.5, 0.1, -0.1, 0]), sampleRate, 1);
}

// ===========================================================================
// GROUP 1: Pure Recursive-Descent safeMathEval (Arithmetic, Precedence & Security)
// ===========================================================================
test('Group 1: safeMathEval evaluates arithmetic, precedence, associativity, unary ops, constants & functions', () => {
  assert.equal(safeMathEval('2 + 3 * 4'), 14);
  assert.equal(safeMathEval('(2 + 3) * 4'), 20);
  assert.equal(safeMathEval('10 - 3 - 2'), 5);
  assert.equal(safeMathEval('24 / 6 / 2'), 2);
  assert.equal(safeMathEval('17 % 5'), 2);
  assert.equal(safeMathEval('2 ^ 3 ^ 2'), 512);
  assert.equal(safeMathEval('2 ** 3 ** 2'), 512);

  assert.equal(safeMathEval('-5 + 3'), -2);
  assert.equal(safeMathEval('--5'), 5);
  assert.equal(safeMathEval('3 * -2'), -6);
  assert.equal(safeMathEval('-2 ^ 2'), -4);
  assert.equal(safeMathEval('(-2) ^ 2'), 4);
  assert.equal(safeMathEval('2 ^ -3'), 0.125);
  assert.ok(Object.is(safeMathEval('-0 * 5'), 0));

  assert.equal(safeMathEval('.5 * 4'), 2);
  assert.equal(safeMathEval('1e3 + 2.5e2'), 1250);
  assert.equal(safeMathEval('12 × 8'), 96);
  assert.equal(safeMathEval('20 ÷ 4'), 5);
  assert.ok(Math.abs(safeMathEval('2 * π') - 2 * Math.PI) < 1e-12);

  assert.ok(Math.abs(safeMathEval('pi') - Math.PI) < 1e-12);
  assert.ok(Math.abs(safeMathEval('e') - Math.E) < 1e-12);
  assert.equal(safeMathEval('sqrt(16)'), 4);
  assert.equal(safeMathEval('abs(-7)'), 7);
  assert.ok(Math.abs(safeMathEval('sin(pi / 2)') - 1) < 1e-12);
  assert.equal(safeMathEval('cos(0)'), 1);
  assert.equal(safeMathEval('tan(0)'), 0);
  assert.ok(Math.abs(safeMathEval('log(e)') - 1) < 1e-12);
  assert.ok(Math.abs(safeMathEval('ln(e)') - 1) < 1e-12);
  assert.equal(safeMathEval('log10(1000)'), 3);
  assert.equal(safeMathEval('log2(8)'), 3);
  assert.equal(safeMathEval('log(8, 2)'), 3);
  assert.equal(safeMathEval('exp(0)'), 1);
  assert.equal(safeMathEval('floor(3.9)'), 3);
  assert.equal(safeMathEval('ceil(3.1)'), 4);
  assert.equal(safeMathEval('round(3.5)'), 4);
  assert.equal(safeMathEval('pow(2, 10)'), 1024);
  assert.equal(safeMathEval('min(9, 2, -3)'), -3);
  assert.equal(safeMathEval('max(9, 2, -3)'), 9);
  assert.equal(safeMathEval('(12 * 12) + sqrt(16)'), 148);
});

test('Group 1b: safeMathEval rejects code injection, prototype access, division by zero, DoS nesting & static Function/eval check', () => {
  const maliciousOrInvalid = [
    'process.exit(1)',
    'globalThis',
    'window.alert(1)',
    'eval("1")',
    'new Function("return 1")()',
    'constructor',
    'constructor.constructor("return 1")()',
    'toString()',
    'valueOf',
    '__proto__',
    '1 / 0',
    '0 / 0',
    '10 % 0',
    'sqrt(-1)',
    'log(-1)',
    '9 ^ 9 ^ 9',
    '',
    '   ',
    '1 + ',
    '(1 + 2',
    '1, 2',
    '1; 2',
    'sin',
    'sin()',
    'sin(1, 2)',
    'pi()',
    '1.2.3',
    '1 + '.repeat(200) + '1',
    '('.repeat(60) + '1' + ')'.repeat(60),
    '-'.repeat(60) + '1',
  ];

  for (const expr of maliciousOrInvalid) {
    assert.throws(() => safeMathEval(expr), `Expected safeMathEval(${JSON.stringify(expr)}) to throw`);
  }

  const localBrainSrc = fs.readFileSync(path.resolve('web/js/localBrain.js'), 'utf8');
  assert.ok(!/\bnew\s+Function\b/.test(localBrainSrc), 'localBrain.js must never use new Function');
  assert.ok(!/\beval\s*\(/.test(localBrainSrc), 'localBrain.js must never call eval()');
});

// ===========================================================================
// GROUP 2: Unified Weighted EN/FR detectLang (Single Source of Truth)
// ===========================================================================
test('Group 2: Unified detectLang is shared identically across voice.js & localBrain.js and handles unaccented FR & EN loanwords', () => {
  assert.strictEqual(detectLangFromLocalBrain, detectLangFromVoice);

  const frCases = [
    'quelle heure est-il',
    'fais un audit du systeme',
    'parle moi de la physique quantique',
    'ouvre la memoire',
    "c'est quoi ce fichier",
    'merci beaucoup',
    'arrete de parler',
    'peux tu expliquer ce code',
    'Bonjour, analyse cette vidéo et lance la télémétrie',
    'Fais un résumé du texte sur le café',
    'Quelle est la météo à Paris ?',
  ];
  for (const text of frCases) {
    assert.equal(detectLangFromVoice(text), 'fr', `Expected 'fr' for: ${text}`);
  }

  const enCases = [
    'Where is the nearest café?',
    'Update my résumé at the café',
    'Please review my résumé and make it less naïve',
    'Touché, that cliché facade looks great',
    'Her fiancé hosted a soirée with crème brûlée',
    'Inspect local CPU telemetry and schedule a mission',
    'Add a comment to this function',
    'What time is it in Tokyo?',
    '',
    '42 + 7',
  ];
  for (const text of enCases) {
    assert.equal(detectLangFromVoice(text), 'en', `Expected 'en' for: ${text}`);
  }
});

// ===========================================================================
// GROUP 3: Voice Text Pipeline, Voice Commands & ttsWorker.js Runtime
// ===========================================================================
test('Group 3a: cleanTextForSpeech, splitSpeakableSentences & parseVoiceCommand handle localization, abbreviations & zero truncation', () => {
  assert.strictEqual(cleanTextForNaturalSpeech, cleanTextForSpeech);

  const enClean = cleanTextForSpeech('MAJORIS 2.0 runs at 22°C, 98%, 12ms, 16GB. ```js\nconsole.log(1)\n``` See https://example.com', 'en');
  assert.match(enClean, /Majoris two point zero/i);
  assert.match(enClean, /22 degrees Celsius/);
  assert.match(enClean, /98 percent/);
  assert.match(enClean, /12 milliseconds/);
  assert.match(enClean, /16 gigabytes/);
  assert.match(enClean, /Code block ready in the dialogue panel/i);
  assert.ok(!enClean.includes('https://'));

  const frClean = cleanTextForSpeech('MAJORIS 2.0 tourne à 22°C, 98%, 12ms, 16Go. ```py\nprint(1)\n```', 'fr');
  assert.match(frClean, /Majoris deux point zéro/i);
  assert.match(frClean, /22 degrés Celsius/);
  assert.match(frClean, /98 pour cent/);
  assert.match(frClean, /Le bloc de code est affiché dans le panneau de dialogue/i);

  // Zero 560/640-character truncation check
  const longText = Array.from({ length: 25 }, (_, i) => `Sentence number ${i + 1} verifies that neural voice output never gets truncated mid-thought.`).join(' ');
  assert.ok(longText.length > 1500);
  const cleanedLong = cleanTextForSpeech(longText, 'en');
  assert.ok(cleanedLong.length > 1500);
  const splitLong = splitSpeakableSentences(cleanedLong);
  assert.equal(splitLong.length, 25);
  assert.match(splitLong[24], /Sentence number 25/);

  // Abbreviation, decimal, version, filename, URL & clause-split protection
  const tricky = 'MAJORIS 2.0 uses v2.2 with 3.14 precision in server.mjs, e.g. Dr. Smith and M. Dupont verified U.S. benchmarks at https://example.org/a.b. Next sentence starts cleanly!';
  const parts = splitSpeakableSentences(tricky);
  assert.ok(parts.length >= 2);
  assert.ok(parts.some((p) => p.includes('MAJORIS 2.0') && p.includes('v2.2') && p.includes('3.14') && p.includes('server.mjs')));
  assert.ok(parts.some((p) => p.includes('Dr. Smith') && p.includes('M. Dupont')));
  assert.match(parts[parts.length - 1], /^Next sentence starts cleanly!$/);

  const longClause = 'This first technical clause explains our off-thread Web Audio pipeline in great detail, and this second clause confirms that long sentences split smoothly at punctuation marks without truncation';
  const clauseParts = splitSpeakableSentences(longClause);
  assert.equal(clauseParts.length, 2);

  // Bilingual voice commands
  assert.equal(parseVoiceCommand('Hey Majoris, stop speaking')?.action, 'stop');
  assert.equal(parseVoiceCommand('arrête de parler')?.action, 'stop');
  assert.equal(parseVoiceCommand('clear chat')?.action, 'clear_chat');
  assert.deepEqual(parseVoiceCommand('passe en français')?.params, { lang: 'fr' });
  assert.deepEqual(parseVoiceCommand('switch to english')?.params, { lang: 'en' });
  assert.deepEqual(parseVoiceCommand('open memory graph')?.params, { drawer: 'memory' });
  assert.deepEqual(parseVoiceCommand('ouvre les missions')?.params, { drawer: 'missions' });
  assert.equal(parseVoiceCommand('capture camera')?.action, 'capture_camera');
  assert.equal(parseVoiceCommand("capture d'écran")?.action, 'capture_screen');
  assert.equal(parseVoiceCommand('transpose https://example.com')?.action, 'transpose');
  assert.equal(parseVoiceCommand('coupe le son')?.action, 'mute');
  assert.equal(parseVoiceCommand('Explain quantum entanglement in simple terms'), null);
});

test('Group 3b: ttsWorker.js encodeWav16, LruSessionCache release, Cache API atomic writes, tensor disposal & dynamic sample_rate', async () => {
  // 1. encodeWav16 exact 44-byte RIFF/WAVE PCM header check
  const wav = encodeWav16(new Float32Array([0, 0.5, -0.5, 1, -1]), 44100, 1);
  assert.equal(wav.byteLength, 54);
  const dv = new DataView(wav);
  const ascii = (o, n) => String.fromCharCode(...new Uint8Array(wav, o, n));
  assert.equal(ascii(0, 4), 'RIFF');
  assert.equal(dv.getUint32(4, true), 46);
  assert.equal(ascii(8, 4), 'WAVE');
  assert.equal(ascii(12, 4), 'fmt ');
  assert.equal(dv.getUint32(16, true), 16);
  assert.equal(dv.getUint16(20, true), 1); // linear PCM
  assert.equal(dv.getUint16(22, true), 1);
  assert.equal(dv.getUint32(24, true), 44100);
  assert.equal(dv.getUint16(34, true), 16);
  assert.equal(ascii(36, 4), 'data');
  assert.equal(dv.getUint32(40, true), 10);

  // 2. LruSessionCache eviction calls await session.release()
  const released = [];
  const lru = new LruSessionCache(2);
  await lru.set('v1', { session: { async release() { released.push('v1'); } } });
  await lru.set('v2', { session: { async release() { released.push('v2'); } } });
  lru.get('v1'); // promote v1 -> v2 is now oldest
  await lru.set('v3', { session: { async release() { released.push('v3'); } } });
  assert.deepEqual(released, ['v2']);
  assert.deepEqual(lru.keys(), ['v1', 'v3']);
  await lru.releaseAll();
  assert.deepEqual(released, ['v2', 'v1', 'v3']);

  // 3. Full createTtsWorkerRuntime verification (Cache API + ONNX numThreads=1 + tensor.dispose() + 44100Hz fr_FR-tom-medium + Kokoro FR routing)
  assert.equal(CACHE_NAME, 'majoris-neural-voices-v1');
  assert.equal(PIPER_VOICES['fr_FR-tom-medium'].defaultSampleRate, 44100);
  assert.ok(KOKORO_VOICES.includes('bm_george'));
  assert.match(TTS_CDN.ortEsm, /onnxruntime-web@1\.18\.0\/dist\/esm\/ort\.wasm\.min\.js$/);
  assert.match(TTS_CDN.piperWasmEsm, /@diffusionstudio\/piper-wasm@1\.0\.0\/\+esm$/);
  assert.match(TTS_CDN.kokoroEsm, /kokoro-js@1\.2\.1\/dist\/kokoro\.web\.js$/);

  const mockCaches = createMemoryCacheStorage();
  const disposedTensors = [];
  const ortEnvCapture = { wasm: {} };
  const posted = [];
  let adapterChecked = false;

  const mockFetch = async (url) => {
    const u = String(url);
    if (u.endsWith('fr_FR-tom-medium.onnx.json')) {
      const cfg = JSON.stringify({ audio: { sample_rate: 44100 }, espeak: { voice: 'fr' }, num_symbols: 256, inference: { noise_scale: 0.667, length_scale: 1.0, noise_w: 0.8 } });
      return new Response(cfg, { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Length': String(cfg.length) } });
    }
    const bytes = new Uint8Array(64).fill(7);
    return new Response(bytes, { status: 200, headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.byteLength) } });
  };

  const runtime = createTtsWorkerRuntime({
    postMessage: (msg) => posted.push(msg),
    fetchImpl: mockFetch,
    cachesImpl: mockCaches,
    navigatorImpl: {
      hardwareConcurrency: 12,
      deviceMemory: 8,
      gpu: {
        async requestAdapter() {
          adapterChecked = true;
          return null;
        },
      },
    },
    crossOriginIsolated: false,
    importOrt: async () => ({
      env: ortEnvCapture,
      Tensor: class MockTensor {
        constructor(type, data, dims) {
          this.type = type;
          this.data = data;
          this.dims = dims;
        }
        dispose() {
          disposedTensors.push(this.type);
        }
      },
      InferenceSession: {
        async create() {
          return {
            async run() {
              return {
                output: {
                  data: new Float32Array([0.1, -0.1, 0.2, -0.2]),
                  dispose() {
                    disposedTensors.push('output');
                  },
                },
              };
            },
            async release() {},
          };
        },
      },
    }),
    importPiperWasm: async () => ({
      default: async (opts) => ({
        callMain() {
          opts.print(JSON.stringify({ phoneme_ids: [1, 0, 15, 0, 2] }));
        },
      }),
    }),
    importKokoro: async () => ({
      KokoroTTS: {
        async from_pretrained(_repo, cfg) {
          assert.equal(cfg.device, 'wasm');
          assert.equal(cfg.dtype, 'q8');
          return {
            voices: { bm_george: {} },
            async generate() {
              return { audio: new Float32Array([0.1, -0.1]), sampling_rate: 24000 };
            },
          };
        },
      },
    }),
  });

  await runtime.handleMessage({ id: 1, type: 'download', voiceId: 'fr_FR-tom-medium' });
  assert.ok(posted.some((m) => m.id === 1 && m.type === 'downloaded' && m.cached === true));
  assert.ok(mockCaches.putCalls.length >= 4, 'download must await cache.put for config, onnx, wasm, and data');

  await runtime.handleMessage({ id: 2, type: 'listCached' });
  const cachedMsg = posted.find((m) => m.id === 2 && m.type === 'cached');
  assert.ok(cachedMsg.voices.includes('fr_FR-tom-medium'));

  await runtime.handleMessage({ id: 3, type: 'synthesize', engine: 'kokoro', lang: 'fr', text: 'Bonjour Majoris.', speed: 1.1 });
  const audioMsg = posted.find((m) => m.id === 3 && m.type === 'audio');
  assert.equal(audioMsg.engine, 'piper', 'Kokoro FR request must auto-route to Piper FR');
  assert.equal(audioMsg.voiceId, 'fr_FR-tom-medium');
  assert.equal(audioMsg.sampleRate, 44100, 'Sample rate must be read dynamically from .onnx.json');
  assert.equal(ortEnvCapture.wasm.numThreads, 1, 'numThreads must be 1 when !crossOriginIsolated');
  assert.equal(ortEnvCapture.wasm.proxy, false);
  assert.ok(disposedTensors.includes('output') && disposedTensors.length >= 4, 'All input & output tensors must be disposed');

  await runtime.handleMessage({ id: 4, type: 'loadKokoro' });
  assert.equal(adapterChecked, true, 'Kokoro must probe navigator.gpu.requestAdapter()');
  assert.ok(posted.some((m) => m.id === 4 && m.type === 'kokoroReady' && m.device === 'wasm' && m.dtype === 'q8'));
});

// ===========================================================================
// GROUP 4: VoiceEngine (MajorisVoice Alias) Pipeline, Anti-Deadlock & STT
// ===========================================================================
test('Group 4a: VoiceEngine unlockAudio, autoplay-blocked honesty & anti-deadlock streaming recovery', async () => {
  assert.strictEqual(MajorisVoice, VoiceEngine);

  // 1. Autoplay blocked honesty
  let blockedReason = null;
  const blockedCtx = createMockAudioContext({ initialState: 'suspended', resumeSucceeds: false });
  const vBlocked = new VoiceEngine({
    audioContextFactory: () => blockedCtx,
    onAudioBlocked: ({ reason }) => { blockedReason = reason; },
  });
  vBlocked.unlockAudio();
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(blockedReason, 'Suspended AudioContext failure must invoke onAudioBlocked');
  assert.equal(vBlocked.getEngineState().audioBlocked, true);
  blockedCtx.cleanup();

  // 2. Non-deadlock regression test: stopSpeaking() mid-stream -> immediately start 2nd stream -> completes cleanly!
  const mockCtx = createMockAudioContext({ initialState: 'running', playDurationMs: 25 });
  const activeSentences = [];
  const synthCalls = [];

  const mockWorkerFactory = () => {
    const listeners = new Map();
    return {
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      postMessage(msg) {
        if (msg.type === 'synthesize') {
          synthCalls.push({ text: msg.text, lang: msg.lang, ts: Date.now() });
          setTimeout(() => {
            const wav = makeFakeWavBuffer(msg.lang === 'fr' ? 44100 : 22050);
            for (const fn of listeners.get('message') || []) {
              fn({ data: { id: msg.id, type: 'audio', engine: 'piper', voiceId: msg.voiceId, sampleRate: 22050, appliedSpeed: 1, wavBuffer: wav } });
            }
          }, 5);
        }
      },
      terminate() {},
    };
  };

  const voice = new VoiceEngine({
    audioContextFactory: () => mockCtx,
    workerFactory: mockWorkerFactory,
    onSentenceActive: (ev) => activeSentences.push(ev),
  });
  voice.vitsCachedVoices.add('en_GB-alan-medium');
  voice.vitsCachedVoices.add('fr_FR-tom-medium');
  voice.unlockAudio();
  assert.equal(mockCtx.events.silentUnlockPlayed, 1);

  // Stream 1 -> abort mid-playback
  voice.beginStreamSpeech('en');
  voice.pushStreamDelta('First sentence is speaking right now. Second sentence should be cancelled. ');
  await new Promise((r) => setTimeout(r, 15));
  voice.stopSpeaking();
  assert.equal(mockCtx.events.stoppedSources >= 1, true);

  // Stream 2 immediately after stopSpeaking() -> must NOT deadlock!
  const beforeCount = activeSentences.length;
  voice.beginStreamSpeech('fr');
  voice.pushStreamDelta('Bonjour tout le monde, la seconde phrase fonctionne parfaitement. ');
  await voice.endStreamSpeech('fr');
  assert.ok(activeSentences.length > beforeCount, 'Second stream after stopSpeaking must play cleanly without deadlock');
  assert.equal(activeSentences[activeSentences.length - 1].lang, 'fr');
  mockCtx.cleanup();
});

test('Group 4b: VoiceEngine lookahead=1 prefetch, Daemon-first priority, 204 negative cache & OS fallback onboundary pulsing', async () => {
  const mockCtx = createMockAudioContext({ initialState: 'running', playDurationMs: 30 });
  const sentenceEvents = [];
  const synthStartTimes = [];
  let playback1StartTs = 0;
  let playback1EndTs = 0;

  const mockWorkerFactory = () => {
    const listeners = new Map();
    return {
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      postMessage(msg) {
        if (msg.type === 'synthesize') {
          synthStartTimes.push({ text: msg.text, ts: Date.now() });
          setTimeout(() => {
            const wav = makeFakeWavBuffer(22050);
            for (const fn of listeners.get('message') || []) {
              fn({ data: { id: msg.id, type: 'audio', engine: 'piper', voiceId: msg.voiceId, sampleRate: 22050, appliedSpeed: 1, wavBuffer: wav } });
            }
          }, 4);
        }
      },
      terminate() {},
    };
  };

  let daemonCalls = 0;
  let daemonStatus = 200;
  const mockFetch = async () => {
    daemonCalls += 1;
    if (daemonStatus === 204) return new Response(null, { status: 204 });
    return new Response(makeFakeWavBuffer(22050), {
      status: 200,
      headers: { 'Content-Type': 'audio/wav', 'X-Majoris-Voice-Provider': 'piper', 'X-Majoris-Voice-Id': 'en_GB-alan-medium' },
    });
  };

  const voice = new VoiceEngine({
    daemonUrl: 'http://127.0.0.1:7777',
    fetchImpl: mockFetch,
    audioContextFactory: () => mockCtx,
    workerFactory: mockWorkerFactory,
    onSentenceActive: (ev) => {
      sentenceEvents.push(ev);
      if (ev.index === 0) playback1StartTs = Date.now();
      if (ev.index === 1) playback1EndTs = Date.now();
    },
  });
  voice.vitsCachedVoices.add('en_GB-alan-medium');

  // 1. Daemon 200 wins Tier 1
  await voice.speak('Daemon neural voice active.', 'en');
  assert.equal(voice.getEngineState().activeTier, 'daemon');
  assert.equal(voice.getEngineState().badgeText, 'DAEMON: PIPER');

  // 2. Daemon 204 activates 30s negative cache -> falls to Worker Piper with lookahead=1 prefetch across 3 sentences
  daemonStatus = 204;
  daemonCalls = 0;
  sentenceEvents.length = 0;
  synthStartTimes.length = 0;

  await voice.speak('Sentence one starts playing immediately. Sentence two prefetches in parallel. Sentence three completes cleanly.', 'en');
  assert.equal(daemonCalls, 1, '204 negative cache should avoid re-probing daemon on sentences 2 and 3');
  assert.deepEqual(sentenceEvents.map((e) => e.index), [0, 1, 2]);
  assert.equal(voice.getEngineState().badgeText, 'NEURAL: PIPER EN');
  assert.ok(synthStartTimes.length === 3 && synthStartTimes[1].ts <= playback1EndTs, 'Sentence 2 synthesis must start before sentence 1 completes');
  assert.ok(playback1StartTs > 0);

  // 3. Cold OS Fallback with onboundary acoustic pulsing
  const spokenUtts = [];
  const osVoice = new VoiceEngine({
    speechSynthesisImpl: {
      getVoices: () => [{ name: 'Samantha', lang: 'en-US' }],
      cancel() {},
      speak(utt) {
        spokenUtts.push(utt);
        setTimeout(() => {
          utt.onboundary?.();
          const lvl = osVoice.getAudioLevel();
          assert.ok(lvl > 0.2, 'onboundary must pulse non-zero audio level during OS fallback');
          const bins = new Uint8Array(64);
          osVoice.getFrequencyData(bins);
          assert.ok(bins.some((b) => b > 10), 'onboundary must populate vocal-formant FFT bins');
          utt.onend?.();
        }, 5);
      },
    },
  });
  osVoice.vitsDownloading.add('en_GB-alan-medium');
  osVoice._downloadingProgress['en_GB-alan-medium'] = 42;
  await osVoice.speak('Fallback speech test while neural weights download.', 'en');
  assert.equal(osVoice.getEngineState().isFallback, true);
  assert.equal(osVoice.getEngineState().badgeText, 'OS FALLBACK · NEURAL 42%');
  assert.equal(spokenUtts.length, 1);

  mockCtx.cleanup();
});

test('Group 4c: VoiceEngine dynamic AUTO STT language, echo gating & wake-word command dispatch', () => {
  const recInstances = [];
  class MockRecognition {
    constructor() {
      this.lang = '';
      this.continuous = false;
      this.interimResults = false;
      this.started = 0;
      this.stopped = 0;
      recInstances.push(this);
    }
    start() {
      this.started += 1;
      this.onstart?.();
    }
    stop() {
      this.stopped += 1;
    }
  }

  const transcripts = [];
  const commands = [];
  const voice = new VoiceEngine({
    navigatorImpl: { language: 'fr-FR' },
    speechRecognitionCtor: MockRecognition,
    onTranscript: (t) => transcripts.push(t),
    onCommand: (c) => commands.push(c),
  });

  // AUTO mode uses navigator.language ('fr-FR'), NOT hardcoded 'en-US'
  assert.equal(voice.resolveSttLang(), 'fr-FR');
  assert.equal(voice.toggleSttLang(), 'en-US');
  voice.langMode = 'auto';

  voice.toggleWakeWord(true);
  assert.equal(voice.wakeWordMode, true);
  assert.equal(recInstances.length, 1);
  assert.equal(recInstances[0].lang, 'en-US');

  // Echo gate: ignore recognition results while speaking
  voice._isSpeaking = true;
  recInstances[0].onresult({
    resultIndex: 0,
    results: [{ isFinal: true, 0: { transcript: 'Hey Majoris open memory' } }],
  });
  assert.equal(transcripts.length, 0, 'Echo gate must suppress transcripts while speaking');

  // When not speaking, wake phrase + command executes and updates detected language
  voice._isSpeaking = false;
  recInstances[0].onresult({
    resultIndex: 0,
    results: [{ isFinal: true, 0: { transcript: 'Dis Majoris ouvre les missions' } }],
  });
  assert.equal(commands.length, 1);
  assert.equal(commands[0].action, 'open_drawer');
  assert.equal(commands[0].params.drawer, 'missions');
  assert.equal(voice.resolveSttLang(), 'fr-FR');

  voice.stopListening();
});

// ===========================================================================
// GROUP 5: llmWorker.js & NeuralEngine (BrowserNeuralLLM Alias)
// ===========================================================================
test('Group 5a: llmWorker.js CDN pinning, COOP/COEP thread guard, WebGPU/WASM streaming, abort & unload/purge', async () => {
  assert.match(LLM_CDN.webllm, /@mlc-ai\/web-llm@0\.2\.79\/\+esm$/);
  assert.match(LLM_CDN.transformers, /@huggingface\/transformers@3\.5\.1\/dist\/transformers\.min\.js$/);
  assert.equal(selectWasmThreadCount(false, 16), 1);
  assert.equal(selectWasmThreadCount(true, 16), 4);
  assert.equal(selectWasmThreadCount(true, 2), 2);

  // WebGPU unavailable guard
  const deniedFrames = [];
  const deniedHandler = createLlmWorkerHandler({
    postMessage: (m) => deniedFrames.push(m),
    navigatorImpl: { gpu: { async requestAdapter() { return null; } } },
    importWebLLM: async () => { throw new Error('Should not import WebLLM when adapter is null'); },
  });
  await deniedHandler.handleMessage({ id: 1, type: 'load', modelId: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', runtime: 'webgpu' });
  assert.ok(deniedFrames.some((f) => f.type === 'error' && f.code === 'WEBGPU_UNAVAILABLE'));

  // Full WebGPU -> WASM switch + InterruptableStoppingCriteria abort + selective purge
  const frames = [];
  let mlcInterrupted = false;
  let mlcUnloaded = false;
  let hfDisposed = false;
  let hfStopInterrupted = false;
  const tfEnvCapture = { backends: { onnx: { wasm: {} } } };
  let hfDevicePassed = null;
  const mockCaches = createMemoryCacheStorage({
    'webllm/model': { 'w1': new Uint8Array([1, 2]) },
    'transformers-cache': { 't1': new Uint8Array([3, 4]) },
    'majoris-2-v4.0': { 'app': new Uint8Array([5, 6]) },
  });

  const handler = createLlmWorkerHandler({
    postMessage: (m) => frames.push(m),
    cachesImpl: mockCaches,
    crossOriginIsolated: false,
    navigatorImpl: {
      hardwareConcurrency: 8,
      deviceMemory: 8,
      gpu: { async requestAdapter() { return { features: new Set(['shader-f16']) }; } },
    },
    importWebLLM: async () => ({
      async CreateMLCEngine(_id, { initProgressCallback }) {
        initProgressCallback?.({ progress: 0.5, text: 'Loading 50%' });
        return {
          chat: {
            completions: {
              async create() {
                return (async function* () {
                  yield { choices: [{ delta: { content: 'Hello ' } }] };
                  await new Promise((r) => setTimeout(r, 15));
                  yield { choices: [{ delta: { content: 'world' } }] };
                })();
              },
            },
          },
          interruptGenerate() { mlcInterrupted = true; },
          async unload() { mlcUnloaded = true; },
        };
      },
    }),
    importTransformers: async () => ({
      env: tfEnvCapture,
      TextStreamer: class {
        constructor(_tok, opts) { this.cb = opts.callback_function; }
      },
      InterruptableStoppingCriteria: class {
        constructor() { this.interrupted = false; }
        interrupt() { this.interrupted = true; hfStopInterrupted = true; }
      },
      async pipeline(_task, _model, opts) {
        hfDevicePassed = opts.device;
        opts.progress_callback?.({ file: 'model_q4.onnx', loaded: 50, total: 100 });
        const pipe = async (_msgs, genOpts) => {
          genOpts.streamer?.cb('Alpha ');
          await new Promise((r) => setTimeout(r, 20));
          if (!genOpts.stopping_criteria?.[0]?.interrupted) {
            genOpts.streamer?.cb('Beta');
          }
          return [{ generated_text: [{ role: 'assistant', content: 'Alpha Beta' }] }];
        };
        pipe.tokenizer = {};
        pipe.dispose = async () => { hfDisposed = true; };
        return pipe;
      },
    }),
  });

  await handler.handleMessage({ id: 10, type: 'load', modelId: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', runtime: 'webgpu' });
  assert.ok(frames.some((f) => f.id === 10 && f.type === 'loaded' && f.runtime === 'webgpu'));

  // Mid-stream WebGPU abort
  const genPromise = handler.handleMessage({ id: 11, type: 'generate', messages: [{ role: 'user', content: 'Hi' }] });
  await new Promise((r) => setTimeout(r, 5));
  await handler.handleMessage({ id: 12, type: 'abort', targetId: 11 });
  await genPromise;
  assert.equal(mlcInterrupted, true);
  assert.ok(frames.some((f) => f.id === 11 && f.type === 'aborted'));
  assert.ok(!frames.some((f) => f.id === 11 && f.type === 'done'));

  // Switch to WASM -> must unload WebLLM, enforce numThreads=1 & device='wasm'
  await handler.handleMessage({ id: 13, type: 'load', modelId: 'onnx-community/Qwen2.5-0.5B-Instruct', runtime: 'wasm' });
  assert.equal(mlcUnloaded, true);
  assert.equal(tfEnvCapture.backends.onnx.wasm.numThreads, 1);
  assert.equal(tfEnvCapture.backends.onnx.wasm.proxy, false);
  assert.equal(hfDevicePassed, 'wasm');

  // Mid-stream WASM abort -> invokes InterruptableStoppingCriteria.interrupt()
  const wasmGen = handler.handleMessage({ id: 14, type: 'generate', messages: [{ role: 'user', content: 'Test' }] });
  await new Promise((r) => setTimeout(r, 5));
  await handler.handleMessage({ id: 15, type: 'abort', targetId: 14 });
  await wasmGen;
  assert.equal(hfStopInterrupted, true);
  assert.ok(frames.some((f) => f.id === 14 && f.type === 'aborted'));

  // Purge unloads HF pipeline & deletes ONLY ML cache buckets, preserving app cache
  await handler.handleMessage({ id: 16, type: 'purge' });
  assert.equal(hfDisposed, true);
  const remainingCaches = await mockCaches.keys();
  assert.deepEqual(remainingCaches, ['majoris-2-v4.0']);
});

test('Group 5b: NeuralEngine probeCapabilities, hasCachedWeights, autoRestoreCached, streaming, AbortError, hard-kill & crash recovery', async () => {
  assert.strictEqual(BrowserNeuralLLM, NeuralEngine);
  assert.equal(BROWSER_MODELS.length, 4);

  const zeroArg = new NeuralEngine();
  assert.equal(zeroArg.isReady, false);
  assert.equal(zeroArg.status, 'idle');

  // 1. Real requestAdapter() + memory guards
  const eNullGpu = new NeuralEngine({ navigatorImpl: { gpu: { async requestAdapter() { return null; } }, deviceMemory: 8 } });
  const cNull = await eNullGpu.probeCapabilities();
  assert.equal(cNull.webgpu, false);
  assert.equal(cNull.recommendedRuntime, 'wasm');

  const e8 = new NeuralEngine({ navigatorImpl: { gpu: { async requestAdapter() { return { features: new Set(['shader-f16']) }; } }, deviceMemory: 8 } });
  const c8 = await e8.probeCapabilities();
  assert.equal(c8.webgpu, true);
  assert.equal(c8.shaderF16, true);
  assert.equal(c8.recommendedModelId, 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC');

  const e4 = new NeuralEngine({ navigatorImpl: { gpu: { async requestAdapter() { return {}; } }, deviceMemory: 4 } });
  const c4 = await e4.probeCapabilities();
  assert.equal(c4.memoryConstrained, true);
  assert.equal(c4.recommendedModelId, 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC');

  const e2 = new NeuralEngine({ navigatorImpl: { gpu: { async requestAdapter() { return {}; } }, deviceMemory: 2 } });
  const c2 = await e2.probeCapabilities();
  assert.equal(c2.recommendedRuntime, 'wasm');

  // 2. Empty vs non-empty CacheStorage & autoRestoreCached
  const emptyCache = createMemoryCacheStorage({ 'webllm/model': {} });
  const eEmpty = new NeuralEngine({ cachesImpl: emptyCache });
  assert.equal(await eEmpty.hasCachedWeights(), false);
  const noRestore = await eEmpty.autoRestoreCached();
  assert.equal(noRestore.restored, false);
  assert.equal(noRestore.reason, 'no_cache');

  // 3. End-to-end MockWorker wired to createLlmWorkerHandler
  const storage = createMemoryStorage();
  storage.setItem('majoris_v2_last_llm_model', 'onnx-community/Qwen2.5-0.5B-Instruct');
  const populatedCache = createMemoryCacheStorage({ 'transformers-cache': { 'm': new Uint8Array([1]) } });
  const spawnedWorkers = [];

  const makeEngine = (extra = {}) => new NeuralEngine({
    cachesImpl: populatedCache,
    storageImpl: storage,
    navigatorImpl: { gpu: { async requestAdapter() { return null; } }, deviceMemory: 8 },
    workerFactory: () => {
      const { worker } = createInMemoryWorkerFromHandler((post) => createLlmWorkerHandler({
        postMessage: post,
        cachesImpl: populatedCache,
        navigatorImpl: { gpu: { async requestAdapter() { return null; } }, deviceMemory: 8 },
        importTransformers: async () => ({
          env: { backends: { onnx: { wasm: {} } } },
          TextStreamer: class { constructor(_t, o) { this.cb = o.callback_function; } },
          InterruptableStoppingCriteria: class { interrupt() { this.interrupted = true; } },
          async pipeline() {
            const fn = async (_msgs, opts) => {
              opts.streamer?.cb('Hello ');
              await new Promise((r) => setTimeout(r, 10));
              if (!opts.stopping_criteria?.[0]?.interrupted) {
                opts.streamer?.cb('Majoris');
              }
              return [{ generated_text: [{ role: 'assistant', content: 'Hello Majoris' }] }];
            };
            fn.tokenizer = {};
            fn.dispose = async () => {};
            return fn;
          },
        }),
      }));
      spawnedWorkers.push(worker);
      return worker;
    },
    ...extra,
  });

  const engine = makeEngine();
  assert.equal(await engine.hasCachedWeights(), true);
  const restored = await engine.autoRestoreCached();
  assert.equal(restored.restored, true);
  assert.equal(engine.isReady, true);
  assert.equal(engine.activeModel, 'onnx-community/Qwen2.5-0.5B-Instruct');
  assert.equal(engine.backend, 'wasm');

  // Stream check: isReady MUST remain true inside onToken!
  let readyDuringStream = false;
  const deltas = [];
  const res = await engine.generateStream([{ role: 'user', content: 'Hi' }], {
    onToken: (d) => {
      deltas.push(d);
      readyDuringStream = engine.isReady;
    },
  });
  assert.equal(readyDuringStream, true, 'isReady must stay true during token streaming for main.js:680');
  assert.equal(res.text, 'Hello Majoris');
  assert.ok(deltas.length >= 2);

  // Legacy streamChat wrapper works identically
  const legacyRes = await engine.streamChat({ messages: [{ role: 'user', content: 'Hi' }] });
  assert.equal(legacyRes.text, 'Hello Majoris');

  // Pre-aborted signal rejects immediately with AbortError
  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    () => engine.generateStream([{ role: 'user', content: 'Hi' }], { signal: preAborted.signal }),
    (err) => err.name === 'AbortError',
  );

  // Mid-stream abort rejects immediately with AbortError & keeps worker warm when worker acks
  const midAc = new AbortController();
  const postAbortTokens = [];
  await assert.rejects(
    () => engine.generateStream([{ role: 'user', content: 'Hi' }], {
      signal: midAc.signal,
      onToken: (d) => {
        if (midAc.signal.aborted) postAbortTokens.push(d);
        else midAc.abort();
      },
    }),
    (err) => err.name === 'AbortError',
  );
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(postAbortTokens.length, 0);
  assert.equal(engine.isReady, true, 'Worker stays warm after clean abort ack');

  // Crash recovery: worker error rejects active promise and subsequent load() recovers on fresh worker
  const crashGen = engine.generateStream([{ role: 'user', content: 'Crash' }]);
  spawnedWorkers[spawnedWorkers.length - 1].emitError('Simulated OOM');
  await assert.rejects(() => crashGen, /Simulated OOM/);
  assert.equal(engine.status, 'error');
  await engine.load('onnx-community/Qwen2.5-0.5B-Instruct', { onProgress: () => {} });
  assert.equal(engine.isReady, true);

  // Hung-worker abortGraceMs hard-kill test
  let hungTerminated = false;
  const hungEngine = new NeuralEngine({
    abortGraceMs: 25,
    navigatorImpl: { gpu: { async requestAdapter() { return null; } } },
    workerFactory: () => {
      const listeners = new Map();
      return {
        addEventListener(t, fn) {
          if (!listeners.has(t)) listeners.set(t, new Set());
          listeners.get(t).add(fn);
        },
        postMessage(msg) {
          if (msg.type === 'load') {
            queueMicrotask(() => {
              for (const fn of listeners.get('message') || []) fn({ data: { id: msg.id, type: 'loaded', modelId: msg.modelId, runtime: 'wasm' } });
            });
          }
          // Intentionally ignore 'abort' and never finish 'generate'
        },
        terminate() { hungTerminated = true; },
      };
    },
  });
  await hungEngine.loadModel('onnx-community/Qwen2.5-0.5B-Instruct');
  const acHung = new AbortController();
  const pHung = hungEngine.generateStream([{ role: 'user', content: 'Hang' }], { signal: acHung.signal });
  acHung.abort();
  await assert.rejects(() => pHung, (e) => e.name === 'AbortError');
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(hungTerminated, true, 'Hung worker must be hard-terminated after abortGraceMs');
  assert.equal(hungEngine.status, 'idle');

  // Auto WebGPU -> WASM fallback on WebGPU load failure
  let attemptCount = 0;
  const fallbackEngine = new NeuralEngine({
    navigatorImpl: { gpu: { async requestAdapter() { return {}; } }, deviceMemory: 8 },
    workerFactory: () => {
      const listeners = new Map();
      return {
        addEventListener(t, fn) {
          if (!listeners.has(t)) listeners.set(t, new Set());
          listeners.get(t).add(fn);
        },
        postMessage(msg) {
          if (msg.type === 'load') {
            attemptCount += 1;
            queueMicrotask(() => {
              if (msg.runtime === 'webgpu') {
                for (const fn of listeners.get('message') || []) fn({ data: { id: msg.id, type: 'error', code: 'LOAD_FAILED', message: 'GPU shader fail' } });
              } else {
                for (const fn of listeners.get('message') || []) fn({ data: { id: msg.id, type: 'loaded', modelId: msg.modelId, runtime: 'wasm' } });
              }
            });
          }
        },
        terminate() {},
      };
    },
  });
  await fallbackEngine.loadModel('');
  assert.equal(attemptCount, 2);
  assert.equal(fallbackEngine.runtime, 'wasm');
  assert.equal(fallbackEngine.modelId, 'onnx-community/Qwen2.5-0.5B-Instruct');

  await engine.purgeCache();
  assert.equal(engine.isReady, false);
  fallbackEngine.terminate();
});

// ===========================================================================
// GROUP 6: LocalBrain (BrowserBrain Alias) SSE BYOK, Artifact Grounding, Utilities, Missions & Sessions
// ===========================================================================
test('Group 6a: LocalBrain real SSE BYOK streaming, chunk boundary reassembly, JSON fallback & AbortError rethrow', async () => {
  assert.strictEqual(BrowserBrain, LocalBrain);
  assert.ok(BUILTIN_WORKFLOWS.length >= 4);

  let capturedBody = null;
  const encoder = new TextEncoder();

  // 1. Multi-chunk SSE with split JSON frame + : keepalive + [DONE]
  const sseFetch = async (_url, opts) => {
    capturedBody = JSON.parse(opts.body);
    const chunks = [
      ': keepalive\n\n',
      'data: {"choices":[{"delta":{"content":"Hel',
      'lo "}}]}\n\ndata: {"choices":[{"delta":{"content":"MAJORIS"}}]}\n\n',
      'data: [DONE]\n\n',
    ];
    let idx = 0;
    return new Response(new ReadableStream({
      pull(controller) {
        if (idx < chunks.length) {
          controller.enqueue(encoder.encode(chunks[idx++]));
        } else {
          controller.close();
        }
      },
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };

  const brain = new LocalBrain({ storage: createMemoryStorage(), fetchImpl: sseFetch });
  const tokens = [];
  const res = await brain.run('Say hello', {
    byokConfig: { baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5' },
    onToken: (delta, full) => tokens.push({ delta, full }),
  });
  assert.equal(capturedBody.stream, true, 'BYOK request must send stream: true');
  assert.equal(res.reply, 'Hello MAJORIS');
  assert.equal(tokens.length, 2);
  assert.equal(tokens[1].full, 'Hello MAJORIS');

  // 2. Non-SSE JSON fallback
  const jsonBrain = new LocalBrain({
    storage: createMemoryStorage(),
    fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: 'JSON reply ok' } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  });
  const jsonRes = await jsonBrain.run('Hello', { byokConfig: { baseUrl: 'http://localhost:11434/v1', model: 'test' } });
  assert.equal(jsonRes.reply, 'JSON reply ok');

  // 3. Mid-stream AbortSignal MUST rethrow AbortError without falling through to PATH 3!
  const ac = new AbortController();
  const abortBrain = new LocalBrain({
    storage: createMemoryStorage(),
    fetchImpl: async (_url, opts) => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Partial"}}]}\n\n'));
        opts.signal.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')));
      },
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
  });

  await assert.rejects(
    () => abortBrain.run('Long stream', {
      signal: ac.signal,
      byokConfig: { baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5' },
      onToken: () => ac.abort(),
    }),
    (err) => err.name === 'AbortError',
  );
});

test('Group 6b: LocalBrain always grounds on activeArtifact (M4 + legacy schemas) and zero-key helpers never dump Wikipedia stubs', async () => {
  let fetchCalled = 0;
  const guardedFetch = async (url) => {
    fetchCalled += 1;
    const u = String(url);
    if (u.includes('geocoding-api.open-meteo.com')) {
      return new Response(JSON.stringify({ results: [{ name: 'Paris', country: 'France', latitude: 48.85, longitude: 2.35 }] }), { status: 200 });
    }
    if (u.includes('api.open-meteo.com')) {
      return new Response(JSON.stringify({
        current: { temperature_2m: 19, apparent_temperature: 18, relative_humidity_2m: 55, wind_speed_10m: 12, weather_code: 0 },
        daily: { time: ['2026-12-23'], temperature_2m_min: [12], temperature_2m_max: [21] },
      }), { status: 200 });
    }
    if (u.includes('api.frankfurter.app')) {
      return new Response(JSON.stringify({ date: '2026-12-23', rates: { USD: 108.5 } }), { status: 200 });
    }
    throw new Error(`Unexpected external fetch: ${u}`);
  };

  const brain = new LocalBrain({ storage: createMemoryStorage(), fetchImpl: guardedFetch });

  // 1. M4 standard artifact with natural question LACKING trigger words -> grounded directly, zero Wikipedia calls!
  const m4Artifact = {
    id: 'art_csv_1',
    kind: 'csv',
    title: 'Q4 Sales Ledger',
    subtitle: 'sales.csv',
    kpis: [{ label: 'Rows', value: '3' }, { label: 'Top Month', value: 'December' }],
    summary: 'Regional performance summary.',
    extractedText: 'Alice led December sales with 420k EUR. Bob achieved 310k EUR in November.',
    structuredData: {
      csv: {
        columns: ['Rep', 'Month', 'Revenue'],
        rows: [['Alice', 'December', '420000'], ['Bob', 'November', '310000']],
      },
    },
  };
  const artRes = await brain.run('Who performed best in December?', { activeArtifact: m4Artifact });
  assert.match(artRes.reply, /Q4 Sales Ledger/);
  assert.match(artRes.reply, /Alice/);
  assert.equal(fetchCalled, 0, 'Active artifact Q&A must NEVER hit Wikipedia');

  // 2. Legacy artifact shape
  const legacyArt = {
    kind: 'youtube',
    title: 'Fusion Energy Breakthrough',
    author: 'Plasma Institute',
    transcript: 'Tokamak magnets confined plasma at 150 million degrees Celsius.',
  };
  const legRes = await brain.run('How hot was the plasma?', { activeArtifact: legacyArt });
  assert.match(legRes.reply, /150 million degrees Celsius/);
  assert.equal(fetchCalled, 0);

  // 3. Zero-key utilities: math, units, UTF-8 base64 round-trip, SHA-256, UUID, notes CRUD, workflow, open-ended coding prompt
  const mathRes = await brain.run('calc (12 * 12) + sqrt(16)');
  assert.match(mathRes.reply, /148/);

  const unitRes = await brain.run('convert 100 C to F');
  assert.match(unitRes.reply, /212 °F/);

  const b64Enc = await brain.run('base64 encode café 🚀');
  const b64Val = b64Enc.reply.match(/`([^`]+)`/)[1];
  const b64Dec = await brain.run(`base64 decode ${b64Val}`);
  assert.ok(b64Dec.reply.includes('café 🚀'));

  const shaRes = await brain.run('sha256 majoris');
  assert.match(shaRes.reply, /[0-9a-f]{64}/);

  const noteSave = await brain.run('note: deploy-checklist :: Verify M3 tests pass');
  assert.match(noteSave.reply, /deploy-checklist/);
  const noteRead = await brain.run('read note deploy-checklist');
  assert.match(noteRead.reply, /Verify M3 tests pass/);

  const wfRes = await brain.run('workflow:system-health-audit');
  assert.match(wfRes.reply, /System Health/);

  // Open-ended coding prompt MUST return structured helper with ZERO Wikipedia fetch!
  const codeRes = await brain.run('Debug a race condition in my async queue');
  assert.match(codeRes.reply, /Engineering Breakdown/);
  assert.equal(fetchCalled, 0);

  // Mocked Open-Meteo Weather & Frankfurter FX
  const wxRes = await brain.run('weather in Paris');
  assert.match(wxRes.reply, /Paris.*19°C/s);
  const fxRes = await brain.run('convert 100 EUR to USD');
  assert.match(fxRes.reply, /108\.5 USD/);
  assert.equal(fetchCalled, 3);
});

test('Group 6c: LocalBrain foreground mission loop (overlap lock, toggle, error isolation) & persistent multi-session CRUD', async () => {
  // 1. Foreground mission loop with injectable clock + overlap lock
  let clock = 1_000_000;
  const brain = new LocalBrain({ storage: createMemoryStorage(), now: () => clock });
  brain.missions = []; // start clean

  const mSlow = brain.addMission({ name: 'Slow Audit', prompt: 'telemetry', intervalSec: 15 });
  const mFail = brain.addMission({ name: 'Failing Watch', prompt: 'fail', intervalSec: 15 });
  assert.equal(mSlow.scope, 'foreground');
  assert.match(mSlow.lastSummary, /foreground/i);

  let slowConcurrent = 0;
  let slowMaxConcurrent = 0;
  let slowRuns = 0;

  brain.startMissionLoop(async (m) => {
    if (m.id === mFail.id) throw new Error('Simulated mission error');
    slowConcurrent += 1;
    slowMaxConcurrent = Math.max(slowMaxConcurrent, slowConcurrent);
    slowRuns += 1;
    await new Promise((r) => setTimeout(r, 45));
    slowConcurrent -= 1;
    return { reply: `Completed run ${slowRuns}` };
  }, { tickMs: 12 });

  // Fire multiple ticks while mSlow is still in-flight
  await new Promise((r) => setTimeout(r, 75));
  assert.equal(slowMaxConcurrent, 1, 'Per-mission overlap lock must prevent concurrent re-entry');
  assert.equal(mSlow.runCount >= 1, true);
  assert.equal(mFail.lastError, 'Simulated mission error');

  // Toggle mSlow off and advance clock -> should not increment
  brain.toggleMission(mSlow.id);
  const countAfterPause = mSlow.runCount;
  clock += 60_000;
  await brain.tickMissions();
  assert.equal(mSlow.runCount, countAfterPause);
  brain.stopMissionLoop();
  assert.equal(brain.missionLoopActive, false);

  // 2. Persistent Multi-Session CRUD across reloads
  const sharedStorage = createMemoryStorage();
  const b1 = new LocalBrain({ storage: sharedStorage });
  const s1 = b1.createSession();
  b1.appendSessionMessage({ role: 'user', content: 'Inspect plasma fusion notes' });
  b1.appendSessionMessage({ role: 'assistant', content: 'Fusion telemetry confirmed.' });
  assert.match(s1.title, /Inspect plasma fusion notes/);

  const s2 = b1.createSession('Second Ops');
  b1.appendSessionMessage({ role: 'user', content: 'Check memory graph' });
  b1.renameSession(s2.id, 'Operations Log');

  // Reload from shared storage
  const b2 = new LocalBrain({ storage: sharedStorage });
  assert.equal(b2.listSessions().length >= 2, true);
  assert.equal(b2.activeSessionId, s2.id);
  assert.equal(b2.history.length, 1);

  b2.setActiveSession(s1.id);
  assert.equal(b2.history.length, 2);
  assert.equal(b2.searchSessions('plasma').length, 1);
  assert.match(b2.exportSession(s1.id, 'markdown'), /# Inspect plasma fusion notes/);
  assert.equal(JSON.parse(b2.exportSession(s1.id, 'json')).messages.length, 2);

  assert.equal(b2.deleteSession(s1.id), true);
  assert.notEqual(b2.activeSessionId, s1.id);
});

// ===========================================================================
// GROUP 7: Zero-Tolerance Hard-Constraint Hygiene Verification
// ===========================================================================
test('Group 7: All M3 files obey brand hygiene, zero hardcoded YouTube IDs & pinned worker runtime contracts', () => {
  const m3Files = [
    'web/js/ttsWorker.js',
    'web/js/voice.js',
    'web/js/llmWorker.js',
    'web/js/neuralEngine.js',
    'web/js/localBrain.js',
    'tests/m3-voice-brain.test.mjs',
  ];

  // Dynamically constructed regexes so test source contains ZERO literal forbidden strings
  const forbiddenPatterns = [
    new RegExp(['j', 'a', 'r', 'v', 'i', 's'].join('[.\\s-]*'), 'i'),
    new RegExp(['i', 'r', 'o', 'n'].join('') + '[\\s_-]+' + ['m', 'a', 'n'].join(''), 'i'),
    new RegExp('\\b' + ['s', 't', 'a', 'r', 'k'].join('') + '\\b', 'i'),
  ];
  const ytIdRegex = /(?:youtube\.com\/(?:watch\?v=|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/g;

  for (const rel of m3Files) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    for (const re of forbiddenPatterns) {
      assert.ok(!re.test(content), `Forbidden legacy brand string detected in ${rel}`);
    }
    const ytMatches = [...content.matchAll(ytIdRegex)];
    assert.equal(ytMatches.length, 0, `Hardcoded YouTube video ID found in ${rel}`);
  }

  const ttsSrc = fs.readFileSync(path.resolve('web/js/ttsWorker.js'), 'utf8');
  assert.ok(!/createWritable/.test(ttsSrc), 'ttsWorker.js must not use createWritable (iOS Safari incompatible)');
  assert.match(ttsSrc, /onnxruntime-web@1\.18\.0/);
  assert.match(ttsSrc, /@diffusionstudio\/piper-wasm@1\.0\.0/);
  assert.match(ttsSrc, /kokoro-js@1\.2\.1/);
  assert.match(ttsSrc, /majoris-neural-voices-v1/);
});

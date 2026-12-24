// MAJORIS 2.0 — Multi-Tier Server-Side Neural Voice Synthesis Engine.
// Failover chain:
//   1. Local Neural TTS Server (Kokoro-FastAPI / OpenedAI-Speech / Piper HTTP on :8880)
//   2. Native Local CLI TTS (piper binary, macOS enhanced `say`)
//   3. OpenAI HD Neural TTS (gpt-4o-mini-tts / tts-1-hd)
//   4. ElevenLabs Multilingual (eleven_flash_v2_5 / eleven_multilingual_v2)
//   5. Optional opt-in Edge Neural WebSocket hook (disabled unless MAJORIS_EDGE_TTS=1)
// Includes localized EN/FR cleanForSpeech, sentence chunking, 25-entry LRU cache,
// and non-throwing graceful failover returning null (HTTP 204) when unavailable.

import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cleanTextForSpeech, splitSpeakableSentences } from '../web/js/voice.js';

const execFileAsync = promisify(execFile);

class LruAudioCache {
  constructor(max = 25) {
    this.max = max;
    this.map = new Map();
  }

  get(key) {
    if (!this.map.has(key)) return null;
    const val = this.map.get(key);
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }

  set(key, val) {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, val);
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next().value;
      this.map.delete(oldest);
    }
  }
}

async function hasBinary(bin) {
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  try {
    const { stdout } = await execFileAsync(cmd, [bin], { timeout: 400 });
    return Boolean(stdout.trim());
  } catch {
    return false;
  }
}

export class NeuralVoiceEngine {
  constructor(config = {}) {
    this.localTtsUrl = String(config.localTtsUrl || process.env.MAJORIS_TTS_URL || 'http://127.0.0.1:8880').replace(/\/$/, '');
    this.openaiKey = config.openaiKey || process.env.OPENAI_API_KEY || '';
    this.elevenLabsKey = config.elevenLabsKey || process.env.ELEVENLABS_API_KEY || '';
    this.piperModelEn = config.piperModelEn || process.env.MAJORIS_PIPER_MODEL_EN || '';
    this.piperModelFr = config.piperModelFr || process.env.MAJORIS_PIPER_MODEL_FR || '';
    this.edgeTtsEnabled = Boolean(config.edgeTtsEnabled ?? process.env.MAJORIS_EDGE_TTS === '1');
    this.fetchImpl = config.fetchImpl || globalThis.fetch;

    this.detectedLocal = false;
    this.detectedPiperCli = false;
    this.detectedMacSay = false;
    this._probeCache = null;
    this._probeAt = 0;
    this.cache = new LruAudioCache(25);
  }

  async probe({ force = false } = {}) {
    const now = Date.now();
    if (!force && this._probeCache && now - this._probeAt < 25_000) return this._probeCache;

    const [localHttp, piperCli, macSay] = await Promise.all([
      (async () => {
        try {
          const r = await this.fetchImpl(`${this.localTtsUrl}/v1/audio/voices`, { signal: AbortSignal.timeout(400) });
          if (r.ok) return true;
        } catch { /* fall through */ }
        try {
          const r2 = await this.fetchImpl(`${this.localTtsUrl}/health`, { signal: AbortSignal.timeout(400) });
          return r2.ok;
        } catch {
          return false;
        }
      })(),
      hasBinary('piper'),
      process.platform === 'darwin' ? hasBinary('say') : Promise.resolve(false),
    ]);

    this.detectedLocal = localHttp;
    this.detectedPiperCli = piperCli && Boolean(this.piperModelEn || this.piperModelFr);
    this.detectedMacSay = macSay;

    this._probeCache = {
      localNeural: localHttp ? this.localTtsUrl : null,
      piperCli: this.detectedPiperCli,
      macSay,
      openaiConfigured: Boolean(this.openaiKey),
      elevenLabsConfigured: Boolean(this.elevenLabsKey),
      edgeTtsEnabled: this.edgeTtsEnabled,
      recommendedEngine: localHttp
        ? 'local-neural'
        : this.detectedPiperCli
          ? 'piper-cli'
          : this.elevenLabsKey
            ? 'elevenlabs'
            : this.openaiKey
              ? 'openai'
              : macSay
                ? 'mac-say'
                : 'browser-neural',
    };
    this._probeAt = now;
    return this._probeCache;
  }

  cleanForSpeech(raw, lang = 'en') {
    return cleanTextForSpeech(raw, lang);
  }

  chunkText(raw, lang = 'en') {
    const cleaned = this.cleanForSpeech(raw, lang);
    return splitSpeakableSentences(cleaned);
  }

  async #synthPiperCli(text, lang, rate) {
    const model = lang === 'fr' ? this.piperModelFr : this.piperModelEn;
    if (!model || !fs.existsSync(model)) return null;
    const tmpOut = path.join(os.tmpdir(), `majoris-tts-${crypto.randomBytes(6).toString('hex')}.wav`);
    try {
      const lengthScale = String(Number((1 / rate).toFixed(2)));
      await new Promise((resolve, reject) => {
        const proc = execFile('piper', ['--model', model, '--length_scale', lengthScale, '--output_file', tmpOut], { timeout: 15000 }, (err) => {
          if (err) reject(err);
          else resolve();
        });
        proc.stdin?.end(text);
      });
      if (fs.existsSync(tmpOut)) {
        const buf = fs.readFileSync(tmpOut);
        if (buf.byteLength > 44) {
          return { provider: 'piper-cli', voiceId: path.basename(model, '.onnx'), contentType: 'audio/wav', buffer: buf };
        }
      }
      return null;
    } catch {
      return null;
    } finally {
      try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch { /* ignore */ }
    }
  }

  async #synthMacSay(text, lang, voice, rate) {
    if (process.platform !== 'darwin') return null;
    const tmpOut = path.join(os.tmpdir(), `majoris-say-${crypto.randomBytes(6).toString('hex')}.m4a`);
    const v = voice || (lang === 'fr' ? 'Thomas' : 'Daniel');
    const wpm = String(Math.round(175 * rate));
    try {
      await execFileAsync('say', ['-v', v, '-r', wpm, '-o', tmpOut, '--data-format=aac', text], { timeout: 15000 });
      if (fs.existsSync(tmpOut)) {
        const buf = fs.readFileSync(tmpOut);
        if (buf.byteLength > 64) {
          return { provider: 'mac-say', voiceId: v, contentType: 'audio/mp4', buffer: buf };
        }
      }
      return null;
    } catch {
      return null;
    } finally {
      try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch { /* ignore */ }
    }
  }

  async synthesize({
    text,
    lang = 'en',
    provider = 'auto',
    voice = '',
    speed = 1.0,
    ttsBaseUrl = '',
    apiKey = '',
  } = {}) {
    const clean = this.cleanForSpeech(text, lang);
    if (!clean) {
      const err = new Error('No speakable text provided.');
      err.code = 'EMPTY_TEXT';
      throw err;
    }

    const chosen = provider || 'auto';
    const rate = Math.max(0.75, Math.min(1.35, Number(speed) || 1.0));
    const cacheKey = crypto.createHash('sha1').update(`${chosen}|${lang}|${voice}|${rate.toFixed(2)}|${clean}`).digest('hex');
    const cached = this.cache.get(cacheKey);
    if (cached) return { ...cached, cached: true };

    const storeAndReturn = (res) => {
      if (res && res.buffer?.byteLength > 44) {
        this.cache.set(cacheKey, res);
        return res;
      }
      return null;
    };

    // 1. Local Neural TTS HTTP (Kokoro-FastAPI / Piper HTTP / OpenedAI-Speech)
    const localBase = String(ttsBaseUrl || this.localTtsUrl || '').replace(/\/$/, '');
    if (localBase && (chosen === 'local-neural' || (chosen === 'auto' && this.detectedLocal))) {
      try {
        const voiceId = voice || (lang === 'fr' ? 'ff_siwis' : 'af_heart');
        const res = await this.fetchImpl(`${localBase}/v1/audio/speech`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          },
          body: JSON.stringify({
            model: 'kokoro',
            input: clean,
            voice: voiceId,
            speed: rate,
            response_format: 'mp3',
          }),
          signal: AbortSignal.timeout(14000),
        });
        if (res.ok) {
          const out = storeAndReturn({
            provider: 'local-neural',
            voiceId,
            contentType: res.headers.get('content-type') || 'audio/mpeg',
            buffer: Buffer.from(await res.arrayBuffer()),
          });
          if (out) return out;
        }
      } catch { /* fall through cleanly */ }
    }

    // 2. Native Piper CLI
    if (chosen === 'piper-cli' || (chosen === 'auto' && this.detectedPiperCli)) {
      const out = storeAndReturn(await this.#synthPiperCli(clean, lang, rate));
      if (out) return out;
    }

    // 3. ElevenLabs Multilingual (flash v2.5 then multilingual v2)
    const elKey = chosen === 'elevenlabs' ? (apiKey || this.elevenLabsKey) : (chosen === 'auto' ? this.elevenLabsKey : '');
    if (elKey && (chosen === 'elevenlabs' || chosen === 'auto')) {
      const voiceId = voice || (lang === 'fr' ? 'EXAVITQu4vr4xnSDxMaL' : '21m00Tcm4TlvDq8ikWAM');
      for (const modelId of ['eleven_flash_v2_5', 'eleven_multilingual_v2']) {
        try {
          const res = await this.fetchImpl(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
            method: 'POST',
            headers: {
              'xi-api-key': elKey,
              'Content-Type': 'application/json',
              Accept: 'audio/mpeg',
            },
            body: JSON.stringify({
              text: clean,
              model_id: modelId,
              voice_settings: { stability: 0.48, similarity_boost: 0.78, style: 0.18, use_speaker_boost: true },
            }),
            signal: AbortSignal.timeout(15000),
          });
          if (res.ok) {
            const out = storeAndReturn({
              provider: 'elevenlabs',
              voiceId,
              contentType: 'audio/mpeg',
              buffer: Buffer.from(await res.arrayBuffer()),
            });
            if (out) return out;
          }
        } catch { /* try next model or fall through */ }
      }
    }

    // 4. OpenAI HD Neural TTS (gpt-4o-mini-tts then tts-1-hd)
    const oaKey = chosen === 'openai' ? (apiKey || this.openaiKey) : (chosen === 'auto' ? this.openaiKey : '');
    if (oaKey && (chosen === 'openai' || chosen === 'auto')) {
      const oaBase = String(ttsBaseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
      const voiceId = voice || (lang === 'fr' ? 'nova' : 'onyx');
      for (const model of ['gpt-4o-mini-tts', 'tts-1-hd']) {
        try {
          const res = await this.fetchImpl(`${oaBase}/audio/speech`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${oaKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model,
              input: clean,
              voice: voiceId,
              speed: rate,
              response_format: 'mp3',
            }),
            signal: AbortSignal.timeout(15000),
          });
          if (res.ok) {
            const out = storeAndReturn({
              provider: 'openai-hd',
              voiceId,
              contentType: 'audio/mpeg',
              buffer: Buffer.from(await res.arrayBuffer()),
            });
            if (out) return out;
          }
        } catch { /* try next model or fall through */ }
      }
    }

    // 5. macOS enhanced `say`
    if (chosen === 'mac-say' || (chosen === 'auto' && this.detectedMacSay)) {
      const out = storeAndReturn(await this.#synthMacSay(clean, lang, voice, rate));
      if (out) return out;
    }

    return null;
  }
}

// MAJORIS 2.0 — Studio-Grade Natural Neural Voice Synthesis Engine (Server-Side).
// Supports:
//   1. Local Neural TTS servers (Kokoro-82M FastAPI / OpenedAI-Speech / Piper HTTP on :8880 or MAJORIS_TTS_URL)
//   2. OpenAI HD Neural TTS (gpt-4o-mini-tts / tts-1-hd — natural studio voices onyx, nova, alloy, ash, sage, coral)
//   3. ElevenLabs Multilingual v2 (eleven_multilingual_v2 — ultra-natural bilingual EN/FR voices)
//   4. Graceful client-side HD OS neural voice fallback when no audio server/key is configured.

export class NeuralVoiceEngine {
  constructor(config = {}) {
    this.localTtsUrl = config.localTtsUrl || process.env.MAJORIS_TTS_URL || 'http://127.0.0.1:8880';
    this.openaiKey = config.openaiKey || process.env.OPENAI_API_KEY || '';
    this.elevenLabsKey = config.elevenLabsKey || process.env.ELEVENLABS_API_KEY || '';
    this.detectedLocal = false;
    this._probeCache = null;
    this._probeAt = 0;
  }

  async probe({ force = false } = {}) {
    const now = Date.now();
    if (!force && this._probeCache && now - this._probeAt < 25_000) return this._probeCache;
    let localReady = false;
    try {
      const res = await fetch(`${this.localTtsUrl.replace(/\/$/, '')}/v1/audio/voices`, {
        signal: AbortSignal.timeout(400),
      });
      localReady = res.ok;
    } catch {
      try {
        const res2 = await fetch(`${this.localTtsUrl.replace(/\/$/, '')}/health`, { signal: AbortSignal.timeout(400) });
        localReady = res2.ok;
      } catch { localReady = false; }
    }
    this.detectedLocal = localReady;
    this._probeCache = {
      localNeural: localReady ? this.localTtsUrl : null,
      openaiConfigured: Boolean(this.openaiKey),
      elevenLabsConfigured: Boolean(this.elevenLabsKey),
      recommendedEngine: localReady
        ? 'local-neural'
        : this.elevenLabsKey
          ? 'elevenlabs'
          : this.openaiKey
            ? 'openai'
            : 'browser-neural',
    };
    this._probeAt = now;
    return this._probeCache;
  }

  cleanForSpeech(raw) {
    return String(raw || '')
      .replace(/```[\s\S]*?```/g, ' Code output ready in panel. ')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/[*#_~|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 900);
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
    const clean = this.cleanForSpeech(text);
    if (!clean) throw new Error('No speakable text provided.');

    const chosen = provider || 'auto';
    const rate = Math.max(0.75, Math.min(1.35, Number(speed) || 1.0));

    // 1. ElevenLabs Multilingual v2 (studio-grade natural EN/FR voice)
    const elKey = chosen === 'elevenlabs' ? (apiKey || this.elevenLabsKey) : (chosen === 'auto' ? this.elevenLabsKey : '');
    if (elKey && (chosen === 'elevenlabs' || chosen === 'auto')) {
      const voiceId = voice || (lang === 'fr' ? 'EXAVITQu4vr4xnSDxMaL' : '21m00Tcm4TlvDq8ikWAM');
      const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
        method: 'POST',
        headers: {
          'xi-api-key': elKey,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify({
          text: clean,
          model_id: 'eleven_multilingual_v2',
          voice_settings: { stability: 0.48, similarity_boost: 0.78, style: 0.18, use_speaker_boost: true },
        }),
        signal: AbortSignal.timeout(16000),
      });
      if (res.ok) {
        return {
          provider: 'elevenlabs',
          contentType: 'audio/mpeg',
          buffer: Buffer.from(await res.arrayBuffer()),
        };
      }
    }

    // 2. Local Kokoro-82M / OpenedAI-Speech / Piper OpenAI-compatible Server
    const localBase = (ttsBaseUrl || this.localTtsUrl || '').replace(/\/$/, '');
    if (localBase && (chosen === 'local-neural' || (chosen === 'auto' && this.detectedLocal))) {
      try {
        const res = await fetch(`${localBase}/v1/audio/speech`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          },
          body: JSON.stringify({
            model: 'kokoro',
            input: clean,
            voice: voice || (lang === 'fr' ? 'ff_siwis' : 'af_heart'),
            speed: rate,
            response_format: 'mp3',
          }),
          signal: AbortSignal.timeout(14000),
        });
        if (res.ok) {
          return {
            provider: 'local-neural',
            contentType: res.headers.get('content-type') || 'audio/mpeg',
            buffer: Buffer.from(await res.arrayBuffer()),
          };
        }
      } catch { /* fall through */ }
    }

    // 3. OpenAI HD Neural TTS (gpt-4o-mini-tts / tts-1-hd)
    const oaKey = chosen === 'openai' ? (apiKey || this.openaiKey) : (chosen === 'auto' ? this.openaiKey : '');
    if (oaKey && (chosen === 'openai' || chosen === 'auto')) {
      const oaBase = (ttsBaseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
      const res = await fetch(`${oaBase}/audio/speech`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${oaKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'tts-1-hd',
          input: clean,
          voice: voice || (lang === 'fr' ? 'nova' : 'onyx'),
          speed: rate,
          response_format: 'mp3',
        }),
        signal: AbortSignal.timeout(16000),
      });
      if (res.ok) {
        return {
          provider: 'openai-hd',
          contentType: 'audio/mpeg',
          buffer: Buffer.from(await res.arrayBuffer()),
        };
      }
    }

    return null;
  }
}

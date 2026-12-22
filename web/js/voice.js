// MAJORIS 2.0 — Natural Neural Voice Engine (Bilingual EN/FR).
// Three-tier non-synthetic voice architecture:
//   1. Neural HD Streaming Audio via Local Daemon (/api/tts -> Kokoro-82M / Piper / OpenAI HD / ElevenLabs Multilingual v2)
//   2. Direct Browser BYOK Neural TTS (OpenAI tts-1-hd / ElevenLabs Multilingual v2 when running standalone PWA)
//   3. Intelligently Ranked OS Neural Voices (prioritizing Edge Online Natural, Apple Enhanced/Siri, and Google Neural voices
//      with natural prosody chunking, markdown/URL stripping, and zero legacy robotic voices)
// Also drives live Web Audio spectrum analysis so the 3D spatial core responds organically to every spoken syllable.

function scoreBrowserVoice(v, targetLang) {
  const name = (v.name || '').toLowerCase();
  const lang = (v.lang || '').toLowerCase();
  if (!lang.startsWith(targetLang)) return -1000;

  let score = 0;
  // Exact primary regional match
  if (targetLang === 'en' && (lang === 'en-us' || lang === 'en-gb')) score += 18;
  if (targetLang === 'fr' && lang === 'fr-fr') score += 18;

  // Tier S: True neural cloud/OS voices
  if (/online.*natural|natural/i.test(name)) score += 120;
  if (/\b(ava|andrew|aria|guy|emma|brian|denise|henri|vivienne|remy|eloise)\b/i.test(name)) score += 45;
  if (/neural|wavenet|studio/i.test(name)) score += 95;
  if (/enhanced|premium|siri/i.test(name)) score += 88;
  if (/google (us english|uk english|fran)/i.test(name)) score += 78;
  if (/\b(samantha|daniel|karen|moira|thomas|am[eé]lie|audrey|aur[eé]lie)\b/i.test(name)) score += 52;

  // Strongly penalize flat/robotic legacy voices
  if (/espeak|festival|compact|eloquence|microsoft david|microsoft zira|microsoft mark|microsoft hortense|microsoft paul/i.test(name)) score -= 95;
  if (v.localService === false && !/espeak/i.test(name)) score += 14;
  return score;
}

export function cleanTextForNaturalSpeech(raw) {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, ' Code output is ready in your panel. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*#_~|]+/g, ' ')
    .replace(/\s*\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export class MajorisVoice {
  constructor({ onTranscript, onStateChange, onAudioLevel, onVoiceBackend }) {
    this.onTranscript = onTranscript;
    this.onStateChange = onStateChange;
    this.onAudioLevel = onAudioLevel;
    this.onVoiceBackend = onVoiceBackend;

    this.langMode = 'auto';
    this.muted = false;
    this.listening = false;
    this.wakeWordMode = false;
    this.recognition = null;
    this.audioCtx = null;
    this.micStream = null;
    this.analyser = null;
    this.fftBins = new Uint8Array(256);
    this.fftRaf = null;
    this.currentAudio = null;
    this.playbackRaf = null;

    this.config = {
      provider: 'auto', // 'auto' | 'local-neural' | 'openai' | 'elevenlabs' | 'browser-neural'
      voiceName: '',
      ttsBaseUrl: '',
      apiKey: '',
      speed: 0.98,
    };
    this.daemonContext = { url: '', token: '', online: false };
    this.activeVoiceLabel = 'Neural Auto';

    // Warm up browser voice registry (async on Chromium/Safari)
    if ('speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
      window.speechSynthesis.onvoiceschanged = () => {
        this.onVoiceBackend?.(this.getBestBrowserVoiceName('en'));
      };
    }
  }

  setConfig(cfg = {}) {
    this.config = { ...this.config, ...cfg };
  }

  setDaemonContext({ url = '', token = '', online = false } = {}) {
    this.daemonContext = { url, token, online };
  }

  get supportsRecognition() {
    return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  listBrowserVoices(lang = 'all') {
    if (!('speechSynthesis' in window)) return [];
    const all = window.speechSynthesis.getVoices() || [];
    const filtered = lang === 'all'
      ? all.filter((v) => /^(en|fr)/i.test(v.lang))
      : all.filter((v) => v.lang.toLowerCase().startsWith(lang));
    return filtered
      .map((v) => ({
        name: v.name,
        lang: v.lang,
        score: scoreBrowserVoice(v, v.lang.toLowerCase().startsWith('fr') ? 'fr' : 'en'),
        natural: /natural|neural|enhanced|premium|siri|google/i.test(v.name),
      }))
      .sort((a, b) => b.score - a.score);
  }

  getBestBrowserVoiceName(lang = 'en') {
    const list = this.listBrowserVoices(lang);
    return list[0]?.name || 'System Natural';
  }

  ensureAudio() {
    if (!this.audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.audioCtx = new AC();
    }
    if (this.audioCtx?.state === 'suspended') this.audioCtx.resume();
    return this.audioCtx;
  }

  // Ultra-subtle studio acoustic haptic cue (zero arcade synth chords)
  playSfx(kind = 'tap') {
    if (this.muted) return;
    const ctx = this.ensureAudio();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(kind === 'transpose' ? 1200 : 880, t);

    osc.type = 'sine';
    const baseFreq = kind === 'wake' ? 520 : kind === 'transpose' ? 440 : 360;
    osc.frequency.setValueAtTime(baseFreq, t);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * (kind === 'wake' ? 1.18 : 0.92), t + 0.085);

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.018, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);

    osc.connect(filter).connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.12);
  }

  async startMicVisualizer() {
    if (this.micStream || !navigator.mediaDevices?.getUserMedia) return;
    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = this.ensureAudio();
      const src = ctx.createMediaStreamSource(this.micStream);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.8;
      src.connect(this.analyser);
      const pump = () => {
        if (!this.analyser) return;
        this.analyser.getByteFrequencyData(this.fftBins);
        let sum = 0;
        for (let i = 2; i < 64; i++) sum += this.fftBins[i];
        const level = Math.min(1, sum / (62 * 165));
        this.onAudioLevel?.(this.fftBins, level);
        this.fftRaf = requestAnimationFrame(pump);
      };
      this.fftRaf = requestAnimationFrame(pump);
    } catch { /* mic visualizer optional */ }
  }

  stopMicVisualizer() {
    cancelAnimationFrame(this.fftRaf);
    this.analyser = null;
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    this.onAudioLevel?.(null, 0);
  }

  startListening({ continuous = false } = {}) {
    if (!this.supportsRecognition) {
      throw new Error('Speech recognition is not supported in this browser — use Chrome, Edge, or Safari.');
    }
    this.stopSpeaking();
    this.stopListening();
    this.wakeWordMode = continuous;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const rec = new SR();
    rec.lang = this.langMode === 'fr' ? 'fr-FR' : 'en-US';
    rec.continuous = continuous;
    rec.interimResults = true;

    rec.onstart = () => {
      this.listening = true;
      this.playSfx('wake');
      this.startMicVisualizer();
      this.onStateChange?.('listening');
    };

    rec.onresult = (event) => {
      let interim = '';
      let finalText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const chunk = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalText += chunk;
        else interim += chunk;
      }
      if (interim) this.onTranscript?.({ text: interim.trim(), final: false });
      if (finalText.trim()) {
        const cleaned = finalText.trim();
        if (this.wakeWordMode) {
          const m = cleaned.match(/^(?:hey\s+|ok\s+|dis\s+)?majoris[,:\s]*(.*)$/i);
          if (m) {
            const cmd = (m[1] || '').trim();
            if (cmd) this.onTranscript?.({ text: cmd, final: true });
            else this.playSfx('wake');
          }
        } else {
          this.onTranscript?.({ text: cleaned, final: true });
          this.stopListening();
        }
      }
    };

    rec.onerror = () => {
      if (!this.wakeWordMode) this.stopListening();
    };

    rec.onend = () => {
      if (this.wakeWordMode && this.listening) {
        try { rec.start(); } catch { this.stopListening(); }
      } else {
        this.listening = false;
        this.stopMicVisualizer();
        this.onStateChange?.('idle');
      }
    };

    this.recognition = rec;
    rec.start();
  }

  stopListening() {
    this.wakeWordMode = false;
    this.listening = false;
    if (this.recognition) {
      try { this.recognition.onend = null; this.recognition.stop(); } catch { /* ignore */ }
      this.recognition = null;
    }
    this.stopMicVisualizer();
    this.onStateChange?.('idle');
  }

  stopSpeaking() {
    cancelAnimationFrame(this.playbackRaf);
    if (this.currentAudio) {
      try { this.currentAudio.pause(); URL.revokeObjectURL(this.currentAudio.src); } catch { /* ignore */ }
      this.currentAudio = null;
    }
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
    this.onAudioLevel?.(null, 0);
  }

  async #playNeuralAudioBlob(blob, providerLabel) {
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    this.currentAudio = audio;
    this.activeVoiceLabel = providerLabel;
    this.onVoiceBackend?.(providerLabel);

    const ctx = this.ensureAudio();
    let analyser = null;
    if (ctx) {
      try {
        const src = ctx.createMediaElementSource(audio);
        analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        analyser.connect(ctx.destination);
      } catch { analyser = null; }
    }

    const bins = new Uint8Array(128);
    const pump = () => {
      if (!this.currentAudio || audio.paused || audio.ended) return;
      if (analyser) {
        analyser.getByteFrequencyData(bins);
        let sum = 0;
        for (let i = 1; i < 48; i++) sum += bins[i];
        this.onAudioLevel?.(bins, Math.min(1, sum / (47 * 150)));
      }
      this.playbackRaf = requestAnimationFrame(pump);
    };

    return new Promise((resolve) => {
      audio.onplay = () => {
        this.onStateChange?.('speaking');
        this.playbackRaf = requestAnimationFrame(pump);
      };
      const finish = () => {
        cancelAnimationFrame(this.playbackRaf);
        URL.revokeObjectURL(url);
        if (this.currentAudio === audio) this.currentAudio = null;
        this.onAudioLevel?.(null, 0);
        this.onStateChange?.(this.listening ? 'listening' : 'idle');
        resolve(true);
      };
      audio.onended = finish;
      audio.onerror = finish;
      audio.play().catch(finish);
    });
  }

  async #tryNeuralStream(clean, lang) {
    const { provider, voiceName, ttsBaseUrl, apiKey, speed } = this.config;
    if (provider === 'browser-neural') return false;

    // Path A: Local Daemon Neural TTS bridge (Kokoro-82M / Piper / OpenAI HD / ElevenLabs)
    if (this.daemonContext.online && this.daemonContext.url) {
      try {
        const headers = {
          'Content-Type': 'application/json',
          ...(this.daemonContext.token ? { Authorization: `Bearer ${this.daemonContext.token}` } : {}),
        };
        const res = await fetch(`${this.daemonContext.url}/api/tts`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            text: clean,
            lang,
            provider,
            voice: provider !== 'auto' ? voiceName : '',
            speed,
            ttsBaseUrl,
            apiKey,
          }),
          signal: AbortSignal.timeout(14000),
        });
        if (res.status === 200) {
          const blob = await res.blob();
          if (blob.size > 512) {
            await this.#playNeuralAudioBlob(blob, res.headers.get('X-Majoris-Voice-Provider') || 'Neural HD');
            return true;
          }
        }
      } catch { /* fall through cleanly */ }
    }

    // Path B: Direct Browser BYOK Neural TTS when running Standalone PWA
    if (provider === 'openai' && apiKey) {
      try {
        const base = (ttsBaseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
        const res = await fetch(`${base}/audio/speech`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'tts-1-hd',
            input: clean,
            voice: voiceName || (lang === 'fr' ? 'nova' : 'onyx'),
            speed: speed || 1.0,
          }),
          signal: AbortSignal.timeout(14000),
        });
        if (res.ok) {
          await this.#playNeuralAudioBlob(await res.blob(), 'OpenAI HD');
          return true;
        }
      } catch { /* fall through */ }
    }

    if (provider === 'elevenlabs' && apiKey) {
      try {
        const vid = voiceName || (lang === 'fr' ? 'EXAVITQu4vr4xnSDxMaL' : '21m00Tcm4TlvDq8ikWAM');
        const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(vid)}`, {
          method: 'POST',
          headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
          body: JSON.stringify({
            text: clean,
            model_id: 'eleven_multilingual_v2',
            voice_settings: { stability: 0.48, similarity_boost: 0.78, style: 0.18, use_speaker_boost: true },
          }),
          signal: AbortSignal.timeout(14000),
        });
        if (res.ok) {
          await this.#playNeuralAudioBlob(await res.blob(), 'ElevenLabs v2');
          return true;
        }
      } catch { /* fall through */ }
    }

    return false;
  }

  async speak(text, lang = 'en') {
    if (this.muted || !text) return;
    const clean = cleanTextForNaturalSpeech(text);
    if (!clean) return;
    this.stopSpeaking();

    // 1. Attempt Studio Neural HD Audio first
    const streamed = await this.#tryNeuralStream(clean, lang);
    if (streamed) return;

    // 2. High-Definition OS / Browser Neural Voice with Natural Prosody Chunking
    if (!('speechSynthesis' in window)) return;
    try {
      const targetLang = lang === 'fr' ? 'fr' : 'en';
      const voices = window.speechSynthesis.getVoices() || [];
      let chosen = null;

      if (this.config.voiceName) {
        chosen = voices.find((v) => v.name === this.config.voiceName && v.lang.toLowerCase().startsWith(targetLang))
          || voices.find((v) => v.name === this.config.voiceName);
      }
      if (!chosen) {
        const ranked = voices
          .map((v) => ({ v, score: scoreBrowserVoice(v, targetLang) }))
          .filter((x) => x.score > -500)
          .sort((a, b) => b.score - a.score);
        chosen = ranked[0]?.v || voices.find((v) => v.lang.toLowerCase().startsWith(targetLang)) || null;
      }

      this.activeVoiceLabel = chosen ? chosen.name.replace(/Microsoft |Google |Online \(Natural\)/gi, '').trim() : 'OS Voice';
      this.onVoiceBackend?.(this.activeVoiceLabel);

      // Split into natural spoken sentences so prosody breathes instead of racing monotonously
      const sentences = clean.slice(0, 650).match(/[^.!?]+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) || [clean];
      sentences.forEach((sentence, idx) => {
        const utt = new SpeechSynthesisUtterance(sentence);
        utt.lang = chosen?.lang || (targetLang === 'fr' ? 'fr-FR' : 'en-US');
        utt.rate = Math.max(0.82, Math.min(1.22, Number(this.config.speed) || 0.98));
        utt.pitch = 1.0; // Natural human pitch (never artificially distorted)
        if (chosen) utt.voice = chosen;
        if (idx === 0) utt.onstart = () => this.onStateChange?.('speaking');
        if (idx === sentences.length - 1) {
          utt.onend = () => this.onStateChange?.(this.listening ? 'listening' : 'idle');
          utt.onerror = () => this.onStateChange?.(this.listening ? 'listening' : 'idle');
        }
        window.speechSynthesis.speak(utt);
      });
    } catch { /* silent fallback */ }
  }
}

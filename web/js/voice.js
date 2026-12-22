// MAJORIS 2.0 — Real On-Device Human Neural Voice Engine (Zero API Key, Zero Robotic Synthesis).
// Four-tier natural human voice architecture:
//   1. On-Device Browser Piper VITS Neural WASM (@diffusionstudio/vits-web — real human EN & FR voices cached locally!)
//      + On-Device Browser Kokoro-82M Neural ONNX (kokoro-js — #1 open-weights lifelike neural voice!)
//   2. Local Daemon Neural TTS Server (/api/tts -> Kokoro-FastAPI / Piper / OpenedAI-Speech on :8880)
//   3. Studio Cloud Neural BYOK (ElevenLabs Multilingual v2 / OpenAI tts-1-hd)
//   4. High-Definition Ranked OS Neural Voice fallback (Edge Online Natural / Apple Enhanced / Google Neural)
// Drives live Web Audio FFT frequency analysis so the 3D golden core breathes with every syllable!

function scoreBrowserVoice(v, targetLang) {
  const name = (v.name || '').toLowerCase();
  const lang = (v.lang || '').toLowerCase();
  if (!lang.startsWith(targetLang)) return -1000;
  let score = 0;
  if (targetLang === 'en' && (lang === 'en-gb' || lang === 'en-us')) score += 18;
  if (targetLang === 'fr' && lang === 'fr-fr') score += 18;
  if (/online.*natural|natural/i.test(name)) score += 130;
  if (/\b(ava|andrew|aria|guy|brian|emma|ryan|sonia|denise|henri|vivienne|remy)\b/i.test(name)) score += 45;
  if (/neural|wavenet|studio/i.test(name)) score += 95;
  if (/enhanced|premium|siri/i.test(name)) score += 90;
  if (/google (uk english|us english|fran)/i.test(name)) score += 80;
  if (/\b(daniel|samantha|thomas|am[eé]lie|audrey)\b/i.test(name)) score += 55;
  if (/espeak|festival|compact|eloquence|microsoft david|microsoft zira|microsoft hortense|microsoft paul/i.test(name)) score -= 100;
  return score;
}

export function cleanTextForNaturalSpeech(raw) {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, ' Code output is displayed in the dialogue panel. ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*#_~|>]+/g, ' ')
    .replace(/\s*\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export class MajorisVoice {
  constructor({ onTranscript, onStateChange, onAudioLevel, onVoiceBackend, onNeuralProgress }) {
    this.onTranscript = onTranscript;
    this.onStateChange = onStateChange;
    this.onAudioLevel = onAudioLevel;
    this.onVoiceBackend = onVoiceBackend;
    this.onNeuralProgress = onNeuralProgress;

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
    this.playbackRaf = null;

    // Single reusable <audio> element (critical for iOS Safari gesture grace + continuous neural playback!)
    this.audioEl = new Audio();
    this.audioEl.crossOrigin = 'anonymous';
    this._audioSourceAttached = false;
    this._playbackAnalyser = null;
    this._speakGen = 0;

    // On-device browser neural TTS engines (cached locally via OPFS/CacheStorage)
    this.vitsMod = null;
    this.vitsReady = false;
    this.kokoroTts = null;
    this.kokoroReady = false;
    this.neuralLoading = false;

    this.config = {
      provider: 'auto', // 'auto' | 'browser-vits' | 'browser-kokoro' | 'local-neural' | 'openai' | 'elevenlabs' | 'browser-os'
      vitsVoiceEn: 'en_GB-alan-medium',
      vitsVoiceFr: 'fr_FR-siwis-medium',
      kokoroVoice: 'bm_george',
      voiceName: '',
      ttsBaseUrl: '',
      apiKey: '',
      speed: 0.98,
    };
    this.daemonContext = { url: '', token: '', online: false };
    this.activeVoiceLabel = 'OS Natural';

    if ('speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
      window.speechSynthesis.onvoiceschanged = () => {
        if (!this.vitsReady && !this.kokoroReady) {
          this.onVoiceBackend?.(this.getBestBrowserVoiceName('en'));
        }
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
    return list[0]?.name || 'OS Natural';
  }

  ensureAudio() {
    if (!this.audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.audioCtx = new AC();
    }
    if (this.audioCtx?.state === 'suspended') this.audioCtx.resume();
    return this.audioCtx;
  }

  // Load real human Piper VITS neural voice models (EN + FR) directly inside the browser (WASM, ~60MB, cached offline!)
  async enableLocalNeuralVoice({ engine = 'vits', lang = 'en' } = {}) {
    if (this.neuralLoading) return false;
    this.neuralLoading = true;
    try {
      if (engine === 'kokoro') {
        this.onNeuralProgress?.({ progress: 0.05, text: 'Loading Kokoro-82M Neural Voice (ONNX ~90 MB)…' });
        const mod = await import('https://cdn.jsdelivr.net/npm/kokoro-js/+esm');
        this.kokoroTts = await mod.KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
          dtype: 'q8',
          device: navigator.gpu ? 'webgpu' : 'wasm',
          progress_callback: (info) => {
            if (info && typeof info.progress === 'number') {
              this.onNeuralProgress?.({ progress: info.progress / 100, text: `Kokoro-82M: ${Math.round(info.progress)}%` });
            }
          },
        });
        this.kokoroReady = true;
        this.config.provider = 'browser-kokoro';
        this.activeVoiceLabel = 'KOKORO-82M NEURAL';
        this.onVoiceBackend?.(this.activeVoiceLabel);
        this.onNeuralProgress?.({ progress: 1, text: 'Kokoro-82M Neural Voice Ready' });
        return true;
      }

      // Default: Piper VITS WASM (fast on desktop & smartphones, true human French & English voices!)
      const voiceId = lang === 'fr' ? (this.config.vitsVoiceFr || 'fr_FR-siwis-medium') : (this.config.vitsVoiceEn || 'en_GB-alan-medium');
      this.onNeuralProgress?.({ progress: 0.08, text: `Downloading Piper Neural Voice (${voiceId})…` });
      this.vitsMod = await import('https://cdn.jsdelivr.net/npm/@diffusionstudio/vits-web/+esm');
      await this.vitsMod.download(voiceId, (prog) => {
        const pct = prog?.total ? Math.min(0.99, prog.loaded / prog.total) : 0.45;
        this.onNeuralProgress?.({ progress: pct, text: `Neural Voice (${voiceId}): ${Math.round(pct * 100)}%` });
      });
      this.vitsReady = true;
      this.config.provider = 'browser-vits';
      this.activeVoiceLabel = `PIPER NEURAL (${lang.toUpperCase()})`;
      this.onVoiceBackend?.(this.activeVoiceLabel);
      this.onNeuralProgress?.({ progress: 1, text: `Neural Voice Ready (${voiceId})` });
      return true;
    } catch (err) {
      this.onNeuralProgress?.({ progress: 0, text: `Neural voice load failed: ${err.message}`, error: err.message });
      throw err;
    } finally {
      this.neuralLoading = false;
    }
  }

  // Ultra-subtle muted acoustic haptic tap
  playSfx(kind = 'tap') {
    if (this.muted) return;
    const ctx = this.ensureAudio();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(kind === 'transpose' ? 1100 : 820, t);
    osc.type = 'sine';
    const f0 = kind === 'wake' ? 500 : kind === 'transpose' ? 420 : 350;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f0 * (kind === 'wake' ? 1.16 : 0.92), t + 0.08);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.016, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    osc.connect(filter).connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.11);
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
        this.onAudioLevel?.(this.fftBins, Math.min(1, sum / (62 * 165)));
        this.fftRaf = requestAnimationFrame(pump);
      };
      this.fftRaf = requestAnimationFrame(pump);
    } catch { /* optional */ }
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
      throw new Error('Speech recognition requires Chrome, Edge, or Safari.');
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

    rec.onerror = () => { if (!this.wakeWordMode) this.stopListening(); };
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
    this._speakGen++;
    cancelAnimationFrame(this.playbackRaf);
    try { this.audioEl.pause(); this.audioEl.currentTime = 0; } catch { /* ignore */ }
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
    this.onAudioLevel?.(null, 0);
  }

  async #playAudioBlob(blob, label, gen) {
    if (gen !== this._speakGen) return false;
    const url = URL.createObjectURL(blob);
    this.audioEl.src = url;
    this.activeVoiceLabel = label;
    this.onVoiceBackend?.(label);

    const ctx = this.ensureAudio();
    if (ctx && !this._audioSourceAttached) {
      try {
        const src = ctx.createMediaElementSource(this.audioEl);
        this._playbackAnalyser = ctx.createAnalyser();
        this._playbackAnalyser.fftSize = 256;
        src.connect(this._playbackAnalyser);
        this._playbackAnalyser.connect(ctx.destination);
        this._audioSourceAttached = true;
      } catch { /* fallback direct playback */ }
    }

    const bins = new Uint8Array(128);
    const pump = () => {
      if (gen !== this._speakGen || this.audioEl.paused || this.audioEl.ended) return;
      if (this._playbackAnalyser) {
        this._playbackAnalyser.getByteFrequencyData(bins);
        let sum = 0;
        for (let i = 1; i < 48; i++) sum += bins[i];
        this.onAudioLevel?.(bins, Math.min(1, sum / (47 * 140)));
      }
      this.playbackRaf = requestAnimationFrame(pump);
    };

    return new Promise((resolve) => {
      this.audioEl.onplay = () => {
        this.onStateChange?.('speaking');
        this.playbackRaf = requestAnimationFrame(pump);
      };
      const done = () => {
        cancelAnimationFrame(this.playbackRaf);
        URL.revokeObjectURL(url);
        this.onAudioLevel?.(null, 0);
        resolve(true);
      };
      this.audioEl.onended = done;
      this.audioEl.onerror = done;
      this.audioEl.play().catch(done);
    });
  }

  async #tryExternalNeural(clean, lang, gen) {
    const { provider, voiceName, ttsBaseUrl, apiKey, speed } = this.config;
    if (provider === 'browser-os' || provider === 'browser-vits' || provider === 'browser-kokoro') return false;

    if (this.daemonContext.online && this.daemonContext.url) {
      try {
        const headers = {
          'Content-Type': 'application/json',
          ...(this.daemonContext.token ? { Authorization: `Bearer ${this.daemonContext.token}` } : {}),
        };
        const res = await fetch(`${this.daemonContext.url}/api/tts`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ text: clean, lang, provider, voice: provider !== 'auto' ? voiceName : '', speed, ttsBaseUrl, apiKey }),
          signal: AbortSignal.timeout(14000),
        });
        if (res.status === 200) {
          const blob = await res.blob();
          if (blob.size > 512) {
            await this.#playAudioBlob(blob, res.headers.get('X-Majoris-Voice-Provider') || 'NEURAL HD', gen);
            this.onStateChange?.(this.listening ? 'listening' : 'idle');
            return true;
          }
        }
      } catch { /* fall through */ }
    }

    if (provider === 'openai' && apiKey) {
      try {
        const base = (ttsBaseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
        const res = await fetch(`${base}/audio/speech`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'tts-1-hd', input: clean, voice: voiceName || (lang === 'fr' ? 'nova' : 'onyx'), speed: speed || 1.0 }),
          signal: AbortSignal.timeout(14000),
        });
        if (res.ok) {
          await this.#playAudioBlob(await res.blob(), 'OPENAI HD', gen);
          this.onStateChange?.(this.listening ? 'listening' : 'idle');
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
          body: JSON.stringify({ text: clean, model_id: 'eleven_multilingual_v2', voice_settings: { stability: 0.48, similarity_boost: 0.78, style: 0.18, use_speaker_boost: true } }),
          signal: AbortSignal.timeout(14000),
        });
        if (res.ok) {
          await this.#playAudioBlob(await res.blob(), 'ELEVENLABS V2', gen);
          this.onStateChange?.(this.listening ? 'listening' : 'idle');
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
    const gen = this._speakGen;
    const targetLang = lang === 'fr' ? 'fr' : 'en';

    // Tier 1: On-Device Browser Kokoro-82M Neural ONNX (when loaded, EN studio quality)
    if (this.kokoroReady && this.kokoroTts && targetLang === 'en' && this.config.provider !== 'browser-os') {
      try {
        const sentences = clean.slice(0, 620).match(/[^.!?]+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) || [clean];
        for (const s of sentences) {
          if (gen !== this._speakGen) return;
          const out = await this.kokoroTts.generate(s, { voice: this.config.kokoroVoice || 'bm_george' });
          const blob = out.toBlob ? out.toBlob() : new Blob([out.audio], { type: 'audio/wav' });
          await this.#playAudioBlob(blob, 'KOKORO-82M NEURAL', gen);
        }
        this.onStateChange?.(this.listening ? 'listening' : 'idle');
        return;
      } catch { /* fall through */ }
    }

    // Tier 2: On-Device Browser Piper VITS Neural WASM (True Human EN & FR Voices, Zero API Key!)
    if (this.vitsReady && this.vitsMod && this.config.provider !== 'browser-os') {
      try {
        const voiceId = targetLang === 'fr'
          ? (this.config.vitsVoiceFr || 'fr_FR-siwis-medium')
          : (this.config.vitsVoiceEn || 'en_GB-alan-medium');
        const sentences = clean.slice(0, 620).match(/[^.!?]+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) || [clean];
        for (const s of sentences) {
          if (gen !== this._speakGen) return;
          const wavBlob = await this.vitsMod.predict({ text: s, voiceId });
          await this.#playAudioBlob(wavBlob, `PIPER NEURAL · ${targetLang.toUpperCase()}`, gen);
        }
        this.onStateChange?.(this.listening ? 'listening' : 'idle');
        return;
      } catch { /* fall through cleanly */ }
    }

    // Tier 3: Local Daemon Kokoro/Piper or Studio Cloud BYOK (OpenAI HD / ElevenLabs)
    if (await this.#tryExternalNeural(clean, targetLang, gen)) return;

    // Tier 4: Best-Ranked OS Natural Voice fallback with sentence chunking
    if (!('speechSynthesis' in window)) return;
    try {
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

      const sentences = clean.slice(0, 560).match(/[^.!?]+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) || [clean];
      sentences.forEach((sentence, idx) => {
        const utt = new SpeechSynthesisUtterance(sentence);
        utt.lang = chosen?.lang || (targetLang === 'fr' ? 'fr-FR' : 'en-US');
        utt.rate = Math.max(0.84, Math.min(1.2, Number(this.config.speed) || 0.98));
        utt.pitch = 1.0;
        if (chosen) utt.voice = chosen;
        if (idx === 0) utt.onstart = () => this.onStateChange?.('speaking');
        if (idx === sentences.length - 1) {
          utt.onend = () => this.onStateChange?.(this.listening ? 'listening' : 'idle');
          utt.onerror = () => this.onStateChange?.(this.listening ? 'listening' : 'idle');
        }
        window.speechSynthesis.speak(utt);
      });
    } catch { /* ignore */ }
  }
}

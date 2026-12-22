// MAJORIS 2.0 — Automatic Persistent Human Neural Voice Engine (Zero API Key, Zero Robotic Synthesis).
// Four-tier natural human voice architecture:
//   1. On-Device Browser Piper VITS Neural WASM (@diffusionstudio/vits-web — OPFS-cached human EN & FR voices!)
//      - Default EN: en_GB-alan-medium (composed British male)
//      - Default FR: fr_FR-tom-medium (natural French male) · fr_FR-siwis-medium (French female)
//      + On-Device Browser Kokoro-82M Neural ONNX (kokoro-js — studio EN narration)
//   2. Local Daemon Neural TTS Server (/api/tts -> Kokoro-FastAPI / Piper on :8880)
//   3. Studio Cloud Neural BYOK (ElevenLabs Multilingual v2 / OpenAI tts-1-hd)
//   4. Best-Ranked OS Natural Voice fallback (while neural weights download on first boot)
// Supports sentence-level streaming speech queue so speech starts BEFORE full text completes!

function scoreBrowserVoice(v, targetLang) {
  const name = (v.name || '').toLowerCase();
  const lang = (v.lang || '').toLowerCase();
  if (!lang.startsWith(targetLang)) return -1000;
  let score = 0;
  if (targetLang === 'en' && (lang === 'en-gb' || lang === 'en-us')) score += 18;
  if (targetLang === 'fr' && lang === 'fr-fr') score += 18;
  if (/online.*natural|natural/i.test(name)) score += 130;
  if (/\b(ryan|daniel|brian|andrew|guy|ava|aria|emma|sonia|henri|remy|denise|vivienne)\b/i.test(name)) score += 45;
  if (/neural|wavenet|studio/i.test(name)) score += 95;
  if (/enhanced|premium|siri/i.test(name)) score += 90;
  if (/google (uk english male|uk english|us english|fran)/i.test(name)) score += 82;
  if (/\b(samantha|thomas|am[eé]lie|audrey)\b/i.test(name)) score += 55;
  if (/espeak|festival|compact|eloquence|microsoft david|microsoft zira|microsoft hortense|microsoft paul/i.test(name)) score -= 100;
  return score;
}

export function cleanTextForNaturalSpeech(raw) {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, ' Code output is displayed in the dialogue panel. ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\|[-:\s|]+\|/g, ' ')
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

    // Single reusable <audio> element (critical for iOS Safari gesture grace + continuous neural playback)
    this.audioEl = new Audio();
    this.audioEl.crossOrigin = 'anonymous';
    this._audioSourceAttached = false;
    this._playbackAnalyser = null;
    this._speakGen = 0;

    // On-device browser neural TTS engines (cached permanently in OPFS)
    this.vitsMod = null;
    this.vitsReady = false;
    this.vitsCachedVoices = new Set();
    this.vitsDownloading = new Set();
    this.kokoroTts = null;
    this.kokoroReady = false;
    this.neuralLoading = false;

    // Sentence-level streaming speech queue state
    this._streamBuf = '';
    this._streamLang = 'en';
    this._streamQueue = [];
    this._streamPumping = false;
    this._streamGen = 0;

    this.config = {
      provider: 'auto', // 'auto' | 'browser-vits' | 'browser-kokoro' | 'local-neural' | 'openai' | 'elevenlabs' | 'browser-os'
      vitsVoiceEn: 'en_GB-alan-medium',
      vitsVoiceFr: 'fr_FR-tom-medium',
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
    if (this.audioCtx?.state === 'suspended') this.audioCtx.resume().catch(() => {});
    return this.audioCtx;
  }

  #voiceIdForLang(lang) {
    return lang === 'fr'
      ? (this.config.vitsVoiceFr || 'fr_FR-tom-medium')
      : (this.config.vitsVoiceEn || 'en_GB-alan-medium');
  }

  // Safely check OPFS for already-downloaded Piper neural voices WITHOUT fetching CDN unless cached
  async initCachedVoices() {
    if (!navigator.storage?.getDirectory) return [];
    try {
      const root = await navigator.storage.getDirectory();
      let dir;
      try {
        dir = await root.getDirectoryHandle('piper', { create: false });
      } catch {
        return [];
      }
      const found = [];
      for await (const [name] of dir.entries()) {
        if (name.endsWith('.onnx')) found.push(name.replace(/\.onnx$/, ''));
      }
      if (found.length) {
        this.vitsMod = await import('https://cdn.jsdelivr.net/npm/@diffusionstudio/vits-web/+esm');
        for (const id of found) this.vitsCachedVoices.add(id);
        this.vitsReady = true;
        this.activeVoiceLabel = `PIPER · ${found[0].includes('fr_FR') ? 'FR' : 'EN'}`;
        this.onVoiceBackend?.(this.activeVoiceLabel);
        this.onNeuralProgress?.({ progress: 1, text: `Cached Human Voices: ${found.join(', ')}` });
      }
      return found;
    } catch {
      return [];
    }
  }

  // Silently warm the matching human neural voice into OPFS in background on first boot / language switch
  async warmNeuralVoice(lang = 'en', { silent = true } = {}) {
    if (this.config.provider === 'browser-os') return false;
    if (navigator.connection?.saveData) return false;
    const voiceId = this.#voiceIdForLang(lang);
    if (this.vitsCachedVoices.has(voiceId) || this.vitsDownloading.has(voiceId)) return this.vitsCachedVoices.has(voiceId);
    try {
      return await this.enableLocalNeuralVoice({ engine: 'vits', lang, voiceId, silent });
    } catch {
      return false;
    }
  }

  // Load real human Piper VITS neural voice models (EN + FR) or Kokoro-82M directly inside the browser (OPFS-cached!)
  async enableLocalNeuralVoice({ engine = 'vits', lang = 'en', voiceId = '', silent = false } = {}) {
    if (engine === 'kokoro') {
      if (this.neuralLoading) return false;
      this.neuralLoading = true;
      try {
        this.onNeuralProgress?.({ progress: 0.05, text: 'Loading Kokoro-82M Studio Voice (ONNX ~90 MB)…' });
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
        this.activeVoiceLabel = 'KOKORO-82M';
        this.onVoiceBackend?.(this.activeVoiceLabel);
        this.onNeuralProgress?.({ progress: 1, text: 'Kokoro-82M Neural Voice Ready' });
        return true;
      } catch (err) {
        this.onNeuralProgress?.({ progress: 0, text: `Kokoro load failed: ${err.message}`, error: err.message });
        throw err;
      } finally {
        this.neuralLoading = false;
      }
    }

    const chosenId = voiceId || this.#voiceIdForLang(lang);
    if (this.vitsDownloading.has(chosenId)) return false;
    this.vitsDownloading.add(chosenId);
    this.neuralLoading = true;
    try {
      if (!silent) {
        this.onNeuralProgress?.({ progress: 0.08, text: `Downloading Human Neural Voice (${chosenId})…` });
      }
      if (!this.vitsMod) {
        this.vitsMod = await import('https://cdn.jsdelivr.net/npm/@diffusionstudio/vits-web/+esm');
      }
      await this.vitsMod.download(chosenId, (prog) => {
        const pct = prog?.total ? Math.min(0.99, prog.loaded / prog.total) : 0.45;
        this.onNeuralProgress?.({
          progress: pct,
          text: `Human Voice (${chosenId}): ${Math.round(pct * 100)}%`,
        });
      });
      this.vitsCachedVoices.add(chosenId);
      if (lang === 'fr') this.config.vitsVoiceFr = chosenId;
      else this.config.vitsVoiceEn = chosenId;
      this.vitsReady = true;
      if (this.config.provider === 'auto' || this.config.provider === 'browser-vits') {
        this.activeVoiceLabel = `PIPER · ${chosenId.includes('fr_FR') ? 'FR' : 'EN'}`;
        this.onVoiceBackend?.(this.activeVoiceLabel);
      }
      this.onNeuralProgress?.({ progress: 1, text: `Human Voice Ready (${chosenId})` });
      return true;
    } catch (err) {
      this.onNeuralProgress?.({ progress: 0, text: `Neural voice load failed: ${err.message}`, error: err.message });
      throw err;
    } finally {
      this.vitsDownloading.delete(chosenId);
      this.neuralLoading = this.vitsDownloading.size > 0;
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
    filter.frequency.setValueAtTime(kind === 'transpose' ? 1280 : 940, t);
    osc.type = 'sine';
    const f0 = kind === 'wake' ? 560 : kind === 'transpose' ? 460 : 390;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f0 * (kind === 'wake' ? 1.18 : 0.94), t + 0.07);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.015, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    osc.connect(filter).connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.1);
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
    this._streamGen++;
    this._streamQueue = [];
    this._streamBuf = '';
    cancelAnimationFrame(this.playbackRaf);
    try { this.audioEl.pause(); this.audioEl.currentTime = 0; } catch { /* ignore */ }
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
    this.onAudioLevel?.(null, 0);
  }

  // Sentence-level streaming speech queue for near-zero time-to-first-audio
  beginStreamSpeech(lang = 'en') {
    if (this.muted) return;
    this.stopSpeaking();
    this._streamBuf = '';
    this._streamLang = lang === 'fr' ? 'fr' : 'en';
    this._streamQueue = [];
    this._streamGen++;
  }

  pushStreamDelta(deltaText) {
    if (this.muted || !deltaText) return;
    this._streamBuf += deltaText;
    // Flush complete sentences as soon as punctuation + whitespace arrives
    const m = this._streamBuf.match(/^([\s\S]*?[.!?])(\s+|$)([\s\S]*)$/);
    if (m && m[1].trim().length >= 16) {
      const sentence = cleanTextForNaturalSpeech(m[1]);
      this._streamBuf = m[3] || '';
      if (sentence) {
        this._streamQueue.push(sentence);
        this.#pumpStreamQueue(this._streamGen);
      }
    }
  }

  endStreamSpeech(langOverride = '') {
    if (langOverride) this._streamLang = langOverride === 'fr' ? 'fr' : 'en';
    if (this.muted) return;
    const tail = cleanTextForNaturalSpeech(this._streamBuf);
    this._streamBuf = '';
    if (tail && tail.length >= 2) {
      this._streamQueue.push(tail);
      this.#pumpStreamQueue(this._streamGen);
    }
  }

  async #pumpStreamQueue(sGen) {
    if (this._streamPumping) return;
    this._streamPumping = true;
    try {
      while (this._streamQueue.length > 0 && sGen === this._streamGen && !this.muted) {
        const sentence = this._streamQueue.shift();
        await this.speak(sentence, this._streamLang, { interrupt: false });
      }
    } finally {
      this._streamPumping = false;
    }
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

  async speak(text, lang = 'en', { interrupt = true } = {}) {
    if (this.muted || !text) return;
    const clean = cleanTextForNaturalSpeech(text);
    if (!clean) return;
    if (interrupt) this.stopSpeaking();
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
          await this.#playAudioBlob(blob, 'KOKORO-82M', gen);
        }
        this.onStateChange?.(this.listening ? 'listening' : 'idle');
        return;
      } catch { /* fall through */ }
    }

    // Tier 2: On-Device Browser Piper VITS Neural WASM (strictly when voiceId is cached!)
    const voiceId = this.#voiceIdForLang(targetLang);
    if (this.vitsReady && this.vitsMod && this.vitsCachedVoices.has(voiceId) && this.config.provider !== 'browser-os') {
      try {
        const sentences = clean.slice(0, 640).match(/[^.!?]+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) || [clean];
        for (let i = 0; i < sentences.length; i++) {
          if (gen !== this._speakGen) return;
          const wavBlob = await this.vitsMod.predict({ text: sentences[i], voiceId });
          await this.#playAudioBlob(wavBlob, `PIPER · ${targetLang.toUpperCase()}`, gen);
        }
        this.onStateChange?.(this.listening ? 'listening' : 'idle');
        return;
      } catch { /* fall through cleanly */ }
    } else if (this.config.provider !== 'browser-os' && !this.vitsDownloading.has(voiceId)) {
      // Quietly warm the missing language voice so next turn is 100% human neural
      this.warmNeuralVoice(targetLang, { silent: true });
    }

    // Tier 3: Local Daemon Kokoro/Piper or Studio Cloud BYOK (OpenAI HD / ElevenLabs)
    if (await this.#tryExternalNeural(clean, targetLang, gen)) return;

    // Tier 4: Best-Ranked OS Natural Voice fallback
    if (!('speechSynthesis' in window)) return;
    await new Promise((resolve) => {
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
            utt.onend = () => {
              this.onStateChange?.(this.listening ? 'listening' : 'idle');
              resolve();
            };
            utt.onerror = () => {
              this.onStateChange?.(this.listening ? 'listening' : 'idle');
              resolve();
            };
          }
          window.speechSynthesis.speak(utt);
        });
      } catch { resolve(); }
    });
  }
}

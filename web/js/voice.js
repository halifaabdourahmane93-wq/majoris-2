// MAJORIS 2.0 — Bilingual EN/FR Voice Recognition (Wake-Word "Majoris"),
// Speech Synthesis, Real-Time Mic FFT Spectrum & Futuristic Holographic SFX.

export class MajorisVoice {
  constructor({ onTranscript, onStateChange, onAudioLevel }) {
    this.onTranscript = onTranscript;
    this.onStateChange = onStateChange;
    this.onAudioLevel = onAudioLevel;

    this.langMode = 'auto'; // 'auto' | 'en' | 'fr'
    this.muted = false;
    this.listening = false;
    this.wakeWordMode = false;
    this.recognition = null;
    this.audioCtx = null;
    this.micStream = null;
    this.analyser = null;
    this.fftBins = new Uint8Array(256);
    this.fftRaf = null;
  }

  get supportsRecognition() {
    return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  ensureAudio() {
    if (!this.audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.audioCtx = new AC();
    }
    if (this.audioCtx?.state === 'suspended') this.audioCtx.resume();
    return this.audioCtx;
  }

  // Futuristic J.A.R.V.I.S. holographic chimes via pure Web Audio (zero audio files)
  playSfx(kind = 'ping') {
    if (this.muted) return;
    const ctx = this.ensureAudio();
    if (!ctx) return;
    const t = ctx.currentTime;

    const note = (freq, start, dur, gainVal = 0.06, type = 'sine') => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t + start);
      g.gain.setValueAtTime(0.0001, t + start);
      g.gain.exponentialRampToValueAtTime(gainVal, t + start + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + start + dur);
      osc.connect(g).connect(ctx.destination);
      osc.start(t + start);
      osc.stop(t + start + dur + 0.02);
    };

    if (kind === 'wake') {
      note(523.25, 0, 0.18, 0.06, 'sine');
      note(783.99, 0.07, 0.24, 0.055, 'triangle');
      note(1046.5, 0.14, 0.3, 0.045, 'sine');
    } else if (kind === 'transpose') {
      note(392.0, 0, 0.22, 0.06, 'sine');
      note(587.33, 0.06, 0.26, 0.06, 'triangle');
      note(880.0, 0.13, 0.34, 0.055, 'sine');
      note(1318.5, 0.2, 0.45, 0.04, 'sine');
    } else if (kind === 'tool') {
      note(659.25, 0, 0.12, 0.035, 'triangle');
      note(987.77, 0.05, 0.16, 0.03, 'sine');
    } else {
      note(740, 0, 0.14, 0.04, 'sine');
    }
  }

  async startMicVisualizer() {
    if (this.micStream || !navigator.mediaDevices?.getUserMedia) return;
    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = this.ensureAudio();
      const src = ctx.createMediaStreamSource(this.micStream);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.78;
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
          // Strip optional "Hey Majoris" / "Majoris" wake word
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

  speak(text, lang = 'en') {
    if (this.muted || !('speechSynthesis' in window) || !text) return;
    try {
      window.speechSynthesis.cancel();
      const utt = new SpeechSynthesisUtterance(text.slice(0, 420));
      const targetLang = lang === 'fr' ? 'fr' : 'en';
      utt.lang = targetLang === 'fr' ? 'fr-FR' : 'en-US';
      utt.rate = 1.04;
      utt.pitch = 0.96;
      const voices = window.speechSynthesis.getVoices();
      const preferred =
        voices.find((v) => v.lang.toLowerCase().startsWith(targetLang) && /natural|neural|google|daniel|thomas|samantha|amelie/i.test(v.name)) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(targetLang));
      if (preferred) utt.voice = preferred;

      utt.onstart = () => this.onStateChange?.('speaking');
      utt.onend = () => this.onStateChange?.(this.listening ? 'listening' : 'idle');
      utt.onerror = () => this.onStateChange?.(this.listening ? 'listening' : 'idle');
      window.speechSynthesis.speak(utt);
    } catch { /* silent fallback */ }
  }
}

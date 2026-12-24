// MAJORIS 2.0 — Ultra-Performant 60–120fps Electric-Cyan Holographic Arc-Reactor Core Engine.
// Iconic cinematic holographic HUD aesthetic (Obsidian Void #01070f + Electric Cyan #00e5ff + Ice Blue #7df9ff):
//   - Zero shadowBlur in hot loop, precomputed offscreen volumetric glow sprite, 140-vertex geodesic sphere
//     with precomputed static edge pairs (~75x faster than O(N^2)), and precomputed 120-tick trig lookup tables.
//   - 3D perspective tilted gyroscope ellipse rings + 4 counter-rotating mechanical segmented arc rings.
//   - 72-bar symmetrical radial voice equalizer reacting live to microphone / neural speech FFT.
//   - Inner 8-segment rotating Arc-Reactor turbine aperture + luminous plasma heart.
//   - 8 choreographed kinematic modes synced to body[data-core-mode].
//   - Unified rAF loop with setAudioProvider, setFrameCallback, setTether, setPaused, getPerfMetrics.

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

const STATE_MODES = {
  idle:        { core: [0, 229, 255],   bright: [200, 248, 255], accent: [56, 189, 248],  speed: 0.78, energy: 0.28 },
  listening:   { core: [56, 232, 255],  bright: [232, 251, 255], accent: [125, 249, 255], speed: 1.55, energy: 0.78 },
  thinking:    { core: [0, 229, 255],   bright: [255, 230, 178], accent: [255, 179, 0],   speed: 2.25, energy: 0.88 },
  tool_exec:   { core: [0, 212, 245],   bright: [224, 248, 255], accent: [255, 179, 0],   speed: 1.95, energy: 0.82 },
  speaking:    { core: [0, 238, 255],   bright: [232, 251, 255], accent: [125, 249, 255], speed: 1.65, energy: 0.82 },
  transposing: { core: [110, 245, 255], bright: [255, 255, 255], accent: [255, 179, 0],   speed: 2.55, energy: 0.96 },
  loading:     { core: [0, 210, 255],   bright: [220, 250, 255], accent: [255, 179, 0],   speed: 1.95, energy: 0.74 },
  alert:       { core: [255, 77, 109],  bright: [255, 210, 220], accent: [255, 179, 0],   speed: 2.35, energy: 0.94 },
};

function lerp(a, b, t) { return a + (b - a) * t; }

const OUTER_SEGS = [8, 62, 74, 118, 134, 172, 188, 242, 256, 304, 318, 352];
const MID_SEGS = [0, 48, 64, 110, 148, 208, 224, 294, 310, 344];
const ACCENT_SEGS = [15, 78, 195, 258];
const INNER_SEGS = [0, 28, 45, 73, 90, 118, 135, 163, 180, 208, 225, 253, 270, 298, 315, 343];

export class HolographicArcCore {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
    this._destroyed = false;
    this.mode = 'idle';
    this.time = 0;
    this.dpr = 1;
    this.w = 0;
    this.h = 0;
    this.cx = 0;
    this.cy = 0;
    this.baseR = 136;
    this.paused = false;

    this.colCore = [...STATE_MODES.idle.core];
    this.colBright = [...STATE_MODES.idle.bright];
    this.colAccent = [...STATE_MODES.idle.accent];
    this.speed = STATE_MODES.idle.speed;
    this.energy = STATE_MODES.idle.energy;

    this.dropHover = 0;
    this._dropGoal = 0;
    this.loadProgress = 0;
    this.loadLabel = '';
    this.pointer = { x: 0, y: 0 };
    this.tether = { x: 0, y: 0, active: false, alpha: 0 };
    this.audioLevel = 0;
    this.spectrum = new Float32Array(72);
    this.ripples = [];
    this._audioProvider = null;
    this._frameCallback = null;
    this.reducedMotion = typeof matchMedia === 'function'
      ? matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;

    // Live performance telemetry (EMA)
    this.fps = 60;
    this.frameMs = 1.2;

    // Live HUD callout data synced from main orchestrator (honest null when daemon offline)
    this.hudData = {
      cpuPct: null,
      ramPct: null,
      brain: 'LIVE KNOWLEDGE',
      voice: 'OS NATURAL',
      latencyMs: 0,
      memNodes: 0,
    };

    // Precompute 120-tick trig lookup table
    this._tickCount = 120;
    this._tickCos = new Float32Array(this._tickCount);
    this._tickSin = new Float32Array(this._tickCount);
    for (let i = 0; i < this._tickCount; i++) {
      const a = (i / this._tickCount) * TAU - Math.PI / 2;
      this._tickCos[i] = Math.cos(a);
      this._tickSin[i] = Math.sin(a);
    }

    // Precompute 140-vertex Fibonacci geodesic sphere + static edge pairs
    const N = 140;
    const golden = Math.PI * (3 - Math.sqrt(5));
    this.spherePts = [];
    for (let i = 0; i < N; i++) {
      const y = 1 - (i / (N - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = golden * i;
      this.spherePts.push({
        x: Math.cos(theta) * r,
        y,
        z: Math.sin(theta) * r,
        pulse: Math.random() * TAU,
      });
    }
    this.edges = [];
    const maxEdge2 = 0.42 * 0.42;
    for (let i = 0; i < N; i++) {
      const a = this.spherePts[i];
      for (let j = i + 1; j < N; j++) {
        const b = this.spherePts[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dz = a.z - b.z;
        if (dx * dx + dy * dy + dz * dz < maxEdge2) {
          this.edges.push([i, j]);
        }
      }
    }
    this._projX = new Float32Array(N);
    this._projY = new Float32Array(N);
    this._projZ = new Float32Array(N);
    this._projP = new Float32Array(N);

    // Subtle cyan spatial micro-particles
    this.sparks = Array.from({ length: 48 }, (_, i) => ({
      angle: Math.random() * TAU,
      dist: 1.55 + Math.random() * 1.4,
      speed: (0.015 + Math.random() * 0.04) * (i % 2 ? 1 : -1),
      size: 0.7 + Math.random() * 1.1,
      phase: Math.random() * TAU,
    }));

    this._glowCanvas = document.createElement('canvas');
    this.resize();
    this.#syncBodyMode();

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize, { passive: true });
    this._last = performance.now();
    this._raf = requestAnimationFrame((t) => this.#tick(t));
  }

  #syncBodyMode() {
    if (typeof document !== 'undefined' && document.body) {
      document.body.dataset.coreMode = this.mode;
    }
  }

  #buildGlowSprite() {
    const size = 256;
    this._glowSize = Math.max(256, Math.min(720, Math.round(this.baseR * 4.4)));
    if (this._glowBuilt) return;
    this._glowCanvas.width = size;
    this._glowCanvas.height = size;
    const gctx = this._glowCanvas.getContext('2d', { willReadFrequently: true });
    if (!gctx) return;
    const c = size / 2;
    const grad = gctx.createRadialGradient(c, c, size * 0.01, c, c, c);
    grad.addColorStop(0, 'rgba(220, 252, 255, 0.34)');
    grad.addColorStop(0.16, 'rgba(0, 229, 255, 0.24)');
    grad.addColorStop(0.36, 'rgba(0, 175, 225, 0.09)');
    grad.addColorStop(0.68, 'rgba(0, 100, 160, 0.025)');
    grad.addColorStop(1, 'rgba(1, 7, 15, 0)');
    gctx.fillStyle = grad;
    gctx.fillRect(0, 0, size, size);
    this._glowBuilt = true;
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth || this.canvas.width || 1440;
    this.h = window.innerHeight || this.canvas.height || 900;
    this.canvas.width = Math.floor(this.w * this.dpr);
    this.canvas.height = Math.floor(this.h * this.dpr);

    if (this.w >= 1180) {
      const leftRailEdge = 288;
      const rightPanelW = 20 + Math.min(416, this.w * 0.31);
      const openW = Math.max(360, this.w - leftRailEdge - rightPanelW);
      this.cx = Math.round(leftRailEdge + openW * 0.5);
      this.cy = Math.round(this.h * 0.465);
      this.baseR = Math.max(106, Math.min(158, Math.min(openW * 0.245, this.h * 0.195)));
    } else {
      this.cx = Math.round(this.w * 0.5);
      this.cy = Math.round(this.h * 0.31);
      this.baseR = Math.max(66, Math.min(108, Math.min(this.w, this.h) * 0.145));
    }
    this.#buildGlowSprite();
  }

  setMode(mode) {
    const normalized = mode === 'mission' ? 'tool_exec' : mode;
    if (STATE_MODES[normalized]) {
      this.mode = normalized;
      this.#syncBodyMode();
    }
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    if (this.paused) {
      this.#draw(0);
    } else {
      this._last = performance.now();
    }
  }

  setHudData(patch = {}) {
    Object.assign(this.hudData, patch);
  }

  setAudioProvider(fn) {
    this._audioProvider = typeof fn === 'function' ? fn : null;
  }

  setFrameCallback(fn) {
    this._frameCallback = typeof fn === 'function' ? fn : null;
  }

  getPerfMetrics() {
    return { fps: Math.round(this.fps), frameMs: Number(this.frameMs.toFixed(2)) };
  }

  getPerfStats() {
    return this.getPerfMetrics();
  }

  setLoadProgress(fraction = 0, label = '') {
    this.loadProgress = Math.max(0, Math.min(1, Number(fraction) || 0));
    this.loadLabel = label;
  }

  setDropTarget(active) {
    this._dropGoal = active ? 1 : 0;
  }

  setTether(ptOrNull) {
    if (!ptOrNull || ptOrNull.active === false) {
      this.tether.active = false;
      return;
    }
    const x = Number(ptOrNull.x);
    const y = Number(ptOrNull.y);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      this.tether.x = x;
      this.tether.y = y;
      this.tether.active = true;
    } else {
      this.tether.active = false;
    }
  }

  setDragTether(x, y, active) {
    this.setTether(active ? { x, y, active: true } : null);
  }

  setPointer(x, y) {
    this.pointer.x = (x - this.cx) / Math.max(1, this.w);
    this.pointer.y = (y - this.cy) / Math.max(1, this.h);
  }

  setAudioSpectrum(bins, level = 0) {
    this.audioLevel = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
    if (bins && bins.length) {
      const step = Math.max(1, Math.floor(bins.length / this.spectrum.length));
      for (let i = 0; i < this.spectrum.length; i++) {
        const v = (bins[Math.min(bins.length - 1, i * step)] || 0) / 255;
        this.spectrum[i] = lerp(this.spectrum[i], v, 0.42);
      }
    }
  }

  pulseShockwave(colorRgb = [0, 229, 255], count = 2) {
    for (let i = 0; i < count; i++) {
      this.ripples.push({
        r: this.baseR * (0.82 + i * 0.14),
        maxR: Math.max(this.w, this.h) * 0.52,
        alpha: 0.68 - i * 0.2,
        color: i === 0 ? colorRgb : this.colBright,
        speed: 420 + i * 140,
      });
    }
  }

  isInsideCore(clientX, clientY, radiusMultiplier = 1.55) {
    return Math.hypot(clientX - this.cx, clientY - this.cy) <= this.baseR * radiusMultiplier;
  }

  destroy() {
    this._destroyed = true;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = null;
    window.removeEventListener('resize', this._onResize);
  }

  #rgb(arr, alpha = 1) {
    return `rgba(${arr[0] | 0},${arr[1] | 0},${arr[2] | 0},${alpha})`;
  }

  #tick(now) {
    if (this._destroyed) return;
    if ((typeof document !== 'undefined' && document.hidden) || this.paused) {
      this._last = now;
      if (!this._destroyed) this._raf = requestAnimationFrame((t) => this.#tick(t));
      return;
    }
    const rawDt = now - this._last;
    const dt = Math.min(0.05, Math.max(0.001, rawDt / 1000));
    this._last = now;
    if (rawDt > 1) {
      this.fps = lerp(this.fps, Math.min(144, 1000 / rawDt), 0.08);
    }

    if (this._audioProvider) {
      try {
        const provided = this._audioProvider();
        if (provided) {
          if (provided instanceof Uint8Array || Array.isArray(provided)) {
            let sum = 0;
            for (let i = 0; i < provided.length; i++) sum += provided[i];
            const lvl = provided.length ? sum / (provided.length * 255) : 0;
            this.setAudioSpectrum(provided, lvl);
          } else if (typeof provided === 'object') {
            this.setAudioSpectrum(provided.bins || null, provided.level ?? 0);
          }
        }
      } catch { /* ignore provider errors */ }
    }

    const t0 = performance.now();
    const prof = STATE_MODES[this.mode] || STATE_MODES.idle;
    const ease = 1 - Math.exp(-dt * 4.5);
    for (let i = 0; i < 3; i++) {
      this.colCore[i] = lerp(this.colCore[i], prof.core[i], ease);
      this.colBright[i] = lerp(this.colBright[i], prof.bright[i], ease);
      this.colAccent[i] = lerp(this.colAccent[i], prof.accent[i], ease);
    }
    this.speed = lerp(this.speed, prof.speed, ease);
    this.energy = lerp(this.energy, Math.min(1, prof.energy + this.audioLevel * 0.68), ease);
    this.dropHover = lerp(this.dropHover, this._dropGoal, 1 - Math.exp(-dt * 12));
    this.tether.alpha = lerp(this.tether.alpha, this.tether.active ? 1 : 0, 1 - Math.exp(-dt * 12));

    const motionScale = this.reducedMotion ? 0.08 : 1;
    this.time += dt * this.speed * motionScale;

    if (this.audioLevel < 0.015) {
      for (let i = 0; i < 72; i++) {
        const a = (i / 72) * TAU;
        const sym = Math.abs(Math.sin(a * 3 + this.time * 1.9)) * 0.24
          + Math.abs(Math.cos(a * 6 - this.time * 2.7)) * 0.14;
        const target = 0.08 + sym * (0.45 + this.energy * 0.9);
        this.spectrum[i] = lerp(this.spectrum[i], target, 0.18);
      }
    }

    this.#draw(dt);
    const drawDur = performance.now() - t0;
    this.frameMs = lerp(this.frameMs, drawDur, 0.1);

    if (this._frameCallback) {
      try {
        this._frameCallback({
          now,
          dt,
          mode: this.mode,
          fps: Math.round(this.fps),
          frameMs: Number(this.frameMs.toFixed(2)),
          audioLevel: this.audioLevel,
        });
      } catch { /* ignore frame callback errors */ }
    }
    if (!this._destroyed) this._raf = requestAnimationFrame((t) => this.#tick(t));
  }

  #drawArcSegs(ctx, cx, cy, r, rot, segments, color, width, alpha) {
    ctx.strokeStyle = this.#rgb(color, alpha);
    ctx.lineWidth = width;
    ctx.beginPath();
    for (let i = 0; i < segments.length; i += 2) {
      const a0 = segments[i] * DEG + rot;
      const a1 = segments[i + 1] * DEG + rot;
      ctx.moveTo(cx + Math.cos(a0) * r, cy + Math.sin(a0) * r);
      ctx.arc(cx, cy, r, a0, a1);
    }
    ctx.stroke();
  }

  #draw(dt) {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // 1. Deep obsidian space backdrop (#01070f)
    ctx.fillStyle = '#01070f';
    ctx.fillRect(0, 0, this.w, this.h);

    const cx = this.cx + this.pointer.x * 12;
    const cy = this.cy + this.pointer.y * 10;
    const R = this.baseR * (1 + this.dropHover * 0.09 + this.audioLevel * 0.055);
    const t = this.time;

    // 2. Single-blit offscreen volumetric cyan halo (zero per-frame gradient allocation)
    const gSize = this._glowSize * (1 + this.energy * 0.18);
    ctx.drawImage(this._glowCanvas, cx - gSize / 2, cy - gSize / 2, gSize, gSize);

    // 3. 3D perspective tilted gyroscope orbital rings
    ctx.lineWidth = 1;
    ctx.strokeStyle = this.#rgb(this.colCore, 0.16 + this.energy * 0.08);
    ctx.beginPath();
    ctx.ellipse(cx, cy, R * 1.54, R * 0.48, t * 0.16 + 0.35, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = this.#rgb(this.colBright, 0.12 + this.energy * 0.06);
    ctx.beginPath();
    ctx.ellipse(cx, cy, R * 1.48, R * 0.42, -t * 0.12 - 0.55, 0, TAU);
    ctx.stroke();

    // 4. Subtle concentric range circles & crosshair ticks
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.055)';
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.66, 0, TAU);
    ctx.moveTo(cx + R * 2.02, cy);
    ctx.arc(cx, cy, R * 2.02, 0, TAU);
    ctx.moveTo(cx - R * 2.15, cy); ctx.lineTo(cx - R * 1.56, cy);
    ctx.moveTo(cx + R * 1.56, cy); ctx.lineTo(cx + R * 2.15, cy);
    ctx.moveTo(cx, cy - R * 1.92); ctx.lineTo(cx, cy - R * 1.56);
    ctx.moveTo(cx, cy + R * 1.56); ctx.lineTo(cx, cy + R * 1.92);
    ctx.stroke();

    // Rotating subtle hex reticle ring behind core
    ctx.strokeStyle = this.#rgb(this.colCore, 0.08 + this.energy * 0.05);
    ctx.beginPath();
    const hexR = R * 1.62;
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6) * TAU + t * 0.05;
      const hx = cx + Math.cos(a) * hexR;
      const hy = cy + Math.sin(a) * hexR;
      if (i === 0) ctx.moveTo(hx, hy);
      else ctx.lineTo(hx, hy);
    }
    ctx.stroke();

    // 5. Sweeping radar scan fan
    const scanA = t * 0.85;
    for (let s = 0; s < 6; s++) {
      const a0 = scanA - s * 0.085;
      const a1 = scanA - (s + 1) * 0.085;
      ctx.fillStyle = this.#rgb(this.colCore, 0.032 * (1 - s / 6));
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R * 1.44, a1, a0);
      ctx.closePath();
      ctx.fill();
    }
    ctx.strokeStyle = this.#rgb(this.colBright, 0.42);
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(scanA) * R * 0.78, cy + Math.sin(scanA) * R * 0.78);
    ctx.lineTo(cx + Math.cos(scanA) * R * 1.46, cy + Math.sin(scanA) * R * 1.46);
    ctx.stroke();

    // 6. Outer 120-tick precision azimuth compass dial
    const dialR = R * 1.47;
    const dialRot = t * 0.04;
    const cd = Math.cos(dialRot);
    const sd = Math.sin(dialRot);
    ctx.beginPath();
    for (let i = 0; i < this._tickCount; i++) {
      if (i % 10 === 0) continue;
      const bx = this._tickCos[i];
      const by = this._tickSin[i];
      const rx = bx * cd - by * sd;
      const ry = bx * sd + by * cd;
      const len = i % 5 === 0 ? 7 : 3;
      ctx.moveTo(cx + rx * (dialR - len), cy + ry * (dialR - len));
      ctx.lineTo(cx + rx * dialR, cy + ry * dialR);
    }
    ctx.strokeStyle = this.#rgb(this.colCore, 0.28);
    ctx.lineWidth = 0.8;
    ctx.stroke();

    ctx.beginPath();
    for (let i = 0; i < this._tickCount; i += 10) {
      const bx = this._tickCos[i];
      const by = this._tickSin[i];
      const rx = bx * cd - by * sd;
      const ry = bx * sd + by * cd;
      ctx.moveTo(cx + rx * (dialR - 12), cy + ry * (dialR - 12));
      ctx.lineTo(cx + rx * (dialR + 2), cy + ry * (dialR + 2));
    }
    ctx.strokeStyle = this.#rgb(this.colBright, 0.68);
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Cardinal degree readouts
    ctx.font = '500 9px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = this.#rgb(this.colBright, 0.56);
    for (const deg of [0, 90, 180, 270]) {
      const a = deg * DEG - Math.PI / 2;
      ctx.fillText(String(deg).padStart(3, '0') + '°', cx + Math.cos(a) * (dialR + 14), cy + Math.sin(a) * (dialR + 14));
    }

    // 7. Counter-Rotating Mechanical Segmented Arc-Reactor Rings
    this.#drawArcSegs(ctx, cx, cy, R * 1.33, t * 0.24, OUTER_SEGS, this.colCore, 6.5, 0.14);
    this.#drawArcSegs(ctx, cx, cy, R * 1.33, t * 0.24, OUTER_SEGS, this.colCore, 2.2, 0.72 + this.energy * 0.2);
    this.#drawArcSegs(ctx, cx, cy, R * 1.24, -t * 0.18, MID_SEGS, this.colBright, 1.0, 0.45);
    this.#drawArcSegs(ctx, cx, cy, R * 1.06, -t * 0.62, ACCENT_SEGS, this.colAccent, 7.5, 0.16);
    this.#drawArcSegs(ctx, cx, cy, R * 1.06, -t * 0.62, ACCENT_SEGS, this.colAccent, 2.8, 0.85);
    this.#drawArcSegs(ctx, cx, cy, R * 0.94, t * 0.42, MID_SEGS, this.colCore, 4.5, 0.15);
    this.#drawArcSegs(ctx, cx, cy, R * 0.94, t * 0.42, MID_SEGS, this.colBright, 1.6, 0.78);
    this.#drawArcSegs(ctx, cx, cy, R * 0.78, -t * 0.95, INNER_SEGS, this.colCore, 2.0, 0.58);

    // 8. 72-Bar Symmetrical Radial Voice / Energy Equalizer
    const eqBase = R * 1.11;
    const eqMax = R * (0.14 + this.audioLevel * 0.16);
    ctx.beginPath();
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * TAU - Math.PI / 2;
      const len = 3 + this.spectrum[i] * eqMax;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      ctx.moveTo(cx + ca * eqBase, cy + sa * eqBase);
      ctx.lineTo(cx + ca * (eqBase + len), cy + sa * (eqBase + len));
    }
    ctx.strokeStyle = this.#rgb(this.colBright, 0.52 + this.energy * 0.35);
    ctx.lineWidth = 2.0;
    ctx.stroke();

    // 9. Precomputed 140-vertex 3D Geodesic Synaptic Mesh
    const ay = t * 0.44 + this.pointer.x * 0.75;
    const ax = t * 0.24 + this.pointer.y * 0.55;
    const cosY = Math.cos(ay);
    const sinY = Math.sin(ay);
    const cosX = Math.cos(ax);
    const sinX = Math.sin(ax);
    const coreR = R * 0.65;

    for (let i = 0; i < this.spherePts.length; i++) {
      const pt = this.spherePts[i];
      const breathe = 1 + 0.03 * Math.sin(t * 2.4 + pt.pulse) * (0.4 + this.energy);
      const x0 = pt.x * breathe;
      const y0 = pt.y * breathe;
      const z0 = pt.z * breathe;
      const x1 = x0 * cosY + z0 * sinY;
      const z1 = -x0 * sinY + z0 * cosY;
      const y2 = y0 * cosX - z1 * sinX;
      const z2 = y0 * sinX + z1 * cosX;
      const persp = 2.8 / (2.8 - z2 * 0.62);
      this._projX[i] = cx + x1 * coreR * persp;
      this._projY[i] = cy + y2 * coreR * persp;
      this._projZ[i] = z2;
      this._projP[i] = persp;
    }

    ctx.lineWidth = 0.75;
    ctx.beginPath();
    for (let k = 0; k < this.edges.length; k++) {
      const [i, j] = this.edges[k];
      if (this._projZ[i] + this._projZ[j] < 0) {
        ctx.moveTo(this._projX[i], this._projY[i]);
        ctx.lineTo(this._projX[j], this._projY[j]);
      }
    }
    ctx.strokeStyle = this.#rgb(this.colCore, 0.14);
    ctx.stroke();

    ctx.beginPath();
    for (let k = 0; k < this.edges.length; k++) {
      const [i, j] = this.edges[k];
      if (this._projZ[i] + this._projZ[j] >= 0) {
        ctx.moveTo(this._projX[i], this._projY[i]);
        ctx.lineTo(this._projX[j], this._projY[j]);
      }
    }
    ctx.strokeStyle = this.#rgb(this.colBright, 0.34 + this.energy * 0.24);
    ctx.stroke();

    ctx.fillStyle = this.#rgb(this.colBright, 0.72);
    ctx.beginPath();
    for (let i = 0; i < this.spherePts.length; i++) {
      if (this._projZ[i] < -0.15) continue;
      const nr = (1.0 + (this._projZ[i] + 1) * 0.55) * this._projP[i];
      ctx.moveTo(this._projX[i] + nr, this._projY[i]);
      ctx.arc(this._projX[i], this._projY[i], nr, 0, TAU);
    }
    ctx.fill();

    // 10. Inner 8-Blade Arc-Reactor Turbine Aperture + Plasma Heart
    ctx.strokeStyle = this.#rgb(this.colBright, 0.85);
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.34, 0, TAU);
    ctx.stroke();

    ctx.strokeStyle = this.#rgb(this.colCore, 0.26);
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.34, 0, TAU);
    ctx.stroke();

    const turbRot = t * 0.55;
    ctx.strokeStyle = this.#rgb(this.colBright, 0.82);
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + turbRot;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      ctx.moveTo(cx + ca * R * 0.21, cy + sa * R * 0.21);
      ctx.lineTo(cx + ca * R * 0.39, cy + sa * R * 0.39);
    }
    ctx.stroke();

    const pulse = 1 + 0.08 * Math.sin(t * 4.2) + this.audioLevel * 0.16;
    ctx.fillStyle = this.#rgb(this.colCore, 0.34);
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.21 * pulse, 0, TAU);
    ctx.fill();
    ctx.fillStyle = this.#rgb(this.colBright, 0.92);
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.115 * pulse, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.055 * pulse, 0, TAU);
    ctx.fill();

    // 11. Ambient floating cyan particles
    ctx.fillStyle = this.#rgb(this.colBright, 0.32);
    ctx.beginPath();
    for (let i = 0; i < this.sparks.length; i++) {
      const p = this.sparks[i];
      p.angle += p.speed * dt * (this.reducedMotion ? 0.1 : 1);
      const rad = R * p.dist;
      const px = cx + Math.cos(p.angle) * rad * 1.18;
      const py = cy + Math.sin(p.angle) * rad * 0.88;
      ctx.moveTo(px + p.size, py);
      ctx.arc(px, py, p.size, 0, TAU);
    }
    ctx.fill();

    // 12. Expanding optical shockwave ripples
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const sw = this.ripples[i];
      sw.r += sw.speed * dt;
      sw.alpha = Math.max(0, 1 - sw.r / sw.maxR) * 0.62;
      if (sw.alpha <= 0.01) { this.ripples.splice(i, 1); continue; }
      ctx.strokeStyle = this.#rgb(sw.color, sw.alpha);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cx, cy, sw.r, 0, TAU);
      ctx.stroke();
    }

    // 13. Live Download / Neural Load Progress Arc (amber compute accent)
    if (this.loadProgress > 0.005 && this.loadProgress < 0.999) {
      const pR = R * 1.56;
      ctx.strokeStyle = 'rgba(0, 229, 255, 0.22)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, pR, 0, TAU);
      ctx.stroke();

      ctx.strokeStyle = '#7df9ff';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(cx, cy, pR, -Math.PI / 2, -Math.PI / 2 + TAU * this.loadProgress);
      ctx.stroke();

      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#e8fbff';
      ctx.fillText(this.loadLabel || `LOADING ${Math.round(this.loadProgress * 100)}%`, cx, cy + pR + 18);
    }

    // 14. Orbital 45° Tactical Callout Leader Lines (Desktop only)
    if (this.w >= 1180 && R >= 104) {
      this.#drawCallouts(ctx, cx, cy, R);
    }

    // 15. Magnetic Drag-to-Core Optical Tether Beam
    if (this.tether.alpha > 0.02) {
      ctx.strokeStyle = this.#rgb(this.colBright, 0.72 * this.tether.alpha);
      ctx.lineWidth = 1.6;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(this.tether.x, this.tether.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(this.tether.x, this.tether.y, 12, 0, TAU);
      ctx.stroke();
    }

    // 16. Drop-onto-core targeting reticle
    if (this.dropHover > 0.02) {
      ctx.strokeStyle = `rgba(125, 249, 255, ${0.9 * this.dropHover})`;
      ctx.lineWidth = 2.2;
      ctx.setLineDash([14, 8]);
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.58, t * 1.6, t * 1.6 + TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '600 10.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = `rgba(232, 251, 255, ${0.95 * this.dropHover})`;
      ctx.fillText('LOCK ONTO CORE TO TRANSPOSE', cx, cy + R * 1.78);
    }
  }

  #drawCallouts(ctx, cx, cy, R) {
    const d = this.hudData;
    const cpuLabel = d.cpuPct === null || d.cpuPct === undefined ? '--' : `${d.cpuPct}%`;
    const ramLabel = d.ramPct === null || d.ramPct === undefined ? '--' : `${d.ramPct}%`;
    const callouts = [
      {
        angle: -140 * DEG,
        dir: -1,
        label: `CORE // ${this.mode.toUpperCase()}`,
        sub: `CPU ${cpuLabel} · RAM ${ramLabel}`,
      },
      {
        angle: -40 * DEG,
        dir: 1,
        label: `NEURAL // ${String(d.brain).slice(0, 14)}`,
        sub: `${Math.round(this.fps)} FPS · ${d.latencyMs || 0}ms`,
      },
      {
        angle: 140 * DEG,
        dir: -1,
        label: `AUDIO // ${String(d.voice).slice(0, 14)}`,
        sub: this.audioLevel > 0.04 ? 'SIGNAL ACTIVE' : 'MONITORING',
      },
      {
        angle: 40 * DEG,
        dir: 1,
        label: `MEMORY // ${d.memNodes} NODES`,
        sub: 'GLASS-BOX TRACE',
      },
    ];

    ctx.lineWidth = 1;
    for (const c of callouts) {
      const sx = cx + Math.cos(c.angle) * (R * 1.48);
      const sy = cy + Math.sin(c.angle) * (R * 1.48);
      const isTop = c.angle < 0;
      const ex = sx + c.dir * 22;
      const ey = sy + (isTop ? -26 : 26);
      const hx = ex + c.dir * 108;

      ctx.strokeStyle = this.#rgb(this.colCore, 0.48);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.lineTo(hx, ey);
      ctx.stroke();

      ctx.fillStyle = this.#rgb(this.colBright, 0.92);
      ctx.beginPath();
      ctx.arc(sx, sy, 2.2, 0, TAU);
      ctx.fill();

      const tx = ex + c.dir * 6;
      ctx.textAlign = c.dir > 0 ? 'left' : 'right';
      ctx.textBaseline = 'bottom';
      ctx.font = '600 9px "JetBrains Mono", monospace';
      ctx.fillStyle = this.#rgb(this.colBright, 0.92);
      ctx.fillText(c.label, tx, ey - 3);
      ctx.textBaseline = 'top';
      ctx.font = '400 8.5px "JetBrains Mono", monospace';
      ctx.fillStyle = this.#rgb(this.colCore, 0.72);
      ctx.fillText(c.sub, tx, ey + 4);
    }
  }
}

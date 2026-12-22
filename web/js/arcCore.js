// MAJORIS 2.0 — 60fps Multicolor 3D Holographic J.A.R.V.I.S. Arc-Core Engine.
// Renders a full-screen deep-black spatial environment with:
//   - Perspective-projected 3D Fibonacci geodesic core & glowing neural filaments
//   - 6 counter-rotating 3D prismatic gyroscopic HUD rings (cyan, gold, magenta, emerald, cobalt)
//   - 96-bar circular live voice & cognitive FFT waveform halo
//   - Interactive drag-to-core magnetic target lock reticle & prismatic transposition shockwaves

const TAU = Math.PI * 2;

const STATE_PALETTES = {
  idle: { primary: [0, 240, 255], secondary: [255, 184, 0], tertiary: [255, 46, 147], speed: 1.0, energy: 0.22 },
  listening: { primary: [0, 255, 170], secondary: [0, 240, 255], tertiary: [59, 130, 246], speed: 1.85, energy: 0.72 },
  thinking: { primary: [255, 184, 0], secondary: [255, 46, 147], tertiary: [0, 240, 255], speed: 2.6, energy: 0.85 },
  speaking: { primary: [0, 240, 255], secondary: [124, 58, 237], tertiary: [0, 255, 170], speed: 1.9, energy: 0.8 },
  transposing: { primary: [255, 46, 147], secondary: [255, 184, 0], tertiary: [0, 240, 255], speed: 3.4, energy: 1.0 },
  mission: { primary: [59, 130, 246], secondary: [0, 255, 170], tertiary: [255, 184, 0], speed: 1.6, energy: 0.6 },
};

function lerp(a, b, t) { return a + (b - a) * t; }

export class HolographicArcCore {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.mode = 'idle';
    this.time = 0;
    this.dpr = 1;
    this.w = 0;
    this.h = 0;
    this.cx = 0;
    this.cy = 0;
    this.baseR = 130;

    this.col1 = [...STATE_PALETTES.idle.primary];
    this.col2 = [...STATE_PALETTES.idle.secondary];
    this.col3 = [...STATE_PALETTES.idle.tertiary];
    this.speed = 1.0;
    this.energy = 0.22;
    this.dropHover = 0; // 0..1 when user drags a file/card onto the Arc-Core
    this.pointer = { x: 0, y: 0 };
    this.audioLevel = 0;
    this.spectrum = new Float32Array(96);
    this.shockwaves = [];
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

    // 110 points on a 3D Fibonacci geodesic sphere
    this.spherePts = [];
    const N = 110;
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < N; i++) {
      const y = 1 - (i / (N - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = golden * i;
      this.spherePts.push({
        x: Math.cos(theta) * r,
        y,
        z: Math.sin(theta) * r,
        hueShift: i / N,
      });
    }

    // 160 drifting multicolor ambient holographic particles
    this.particles = Array.from({ length: 160 }, (_, i) => ({
      angle: Math.random() * TAU,
      dist: 0.45 + Math.random() * 1.9,
      speed: (0.04 + Math.random() * 0.14) * (i % 2 ? 1 : -1),
      size: 0.9 + Math.random() * 2.1,
      slot: i % 3,
      phase: Math.random() * TAU,
    }));

    this.resize();
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    this._last = performance.now();
    this._raf = requestAnimationFrame((t) => this.#tick(t));
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.floor(this.w * this.dpr);
    this.canvas.height = Math.floor(this.h * this.dpr);
    this.cx = this.w / 2;
    this.cy = this.h * 0.47;
    this.baseR = Math.max(76, Math.min(148, Math.min(this.w, this.h) * 0.185));
  }

  setMode(mode) {
    if (STATE_PALETTES[mode]) this.mode = mode;
  }

  setDropTarget(active) {
    this._dropGoal = active ? 1 : 0;
  }

  setPointer(x, y) {
    this.pointer.x = (x - this.cx) / Math.max(1, this.w);
    this.pointer.y = (y - this.cy) / Math.max(1, this.h);
  }

  setAudioSpectrum(bins, level = 0) {
    this.audioLevel = level;
    if (bins && bins.length) {
      const step = Math.max(1, Math.floor(bins.length / this.spectrum.length));
      for (let i = 0; i < this.spectrum.length; i++) {
        const v = (bins[Math.min(bins.length - 1, i * step)] || 0) / 255;
        this.spectrum[i] = lerp(this.spectrum[i], v, 0.35);
      }
    }
  }

  pulseShockwave(colorRgb = [0, 240, 255], count = 2) {
    for (let i = 0; i < count; i++) {
      this.shockwaves.push({
        r: this.baseR * (0.55 + i * 0.18),
        maxR: Math.max(this.w, this.h) * 0.72,
        alpha: 0.9 - i * 0.2,
        color: i === 0 ? colorRgb : [255, 184, 0],
        speed: 440 + i * 150,
      });
    }
  }

  isInsideCore(clientX, clientY, radiusMultiplier = 1.45) {
    return Math.hypot(clientX - this.cx, clientY - this.cy) <= this.baseR * radiusMultiplier;
  }

  #rgb(arr, alpha = 1) {
    return `rgba(${Math.round(arr[0])},${Math.round(arr[1])},${Math.round(arr[2])},${alpha})`;
  }

  #tick(now) {
    this._raf = requestAnimationFrame((t) => this.#tick(t));
    if (document.hidden) { this._last = now; return; }
    const dt = Math.min(0.05, (now - this._last) / 1000);
    this._last = now;

    const pal = STATE_PALETTES[this.mode] || STATE_PALETTES.idle;
    const ease = 1 - Math.exp(-dt * 4.2);
    for (let i = 0; i < 3; i++) {
      this.col1[i] = lerp(this.col1[i], pal.primary[i], ease);
      this.col2[i] = lerp(this.col2[i], pal.secondary[i], ease);
      this.col3[i] = lerp(this.col3[i], pal.tertiary[i], ease);
    }
    this.speed = lerp(this.speed, pal.speed, ease);
    this.energy = lerp(this.energy, Math.min(1, pal.energy + this.audioLevel * 0.55), ease);
    this.dropHover = lerp(this.dropHover, this._dropGoal || 0, 1 - Math.exp(-dt * 10));

    const motionScale = this.reducedMotion ? 0.12 : 1;
    this.time += dt * this.speed * motionScale;

    // Synthesize living cognitive waveform when live mic isn't actively driving spectrum
    if (this.audioLevel < 0.02) {
      for (let i = 0; i < this.spectrum.length; i++) {
        const a = (i / this.spectrum.length) * TAU;
        const wave =
          0.14 +
          this.energy * 0.45 * (0.5 + 0.5 * Math.sin(a * 5 + this.time * 2.4)) +
          this.energy * 0.28 * (0.5 + 0.5 * Math.cos(a * 9 - this.time * 3.7));
        this.spectrum[i] = lerp(this.spectrum[i], wave, 0.16);
      }
    }

    this.#draw(dt);
  }

  #draw(dt) {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // 1. Pitch-black obsidian base + subtle chromatic radial core illumination
    ctx.fillStyle = '#020409';
    ctx.fillRect(0, 0, this.w, this.h);

    const cx = this.cx + this.pointer.x * 16;
    const cy = this.cy + this.pointer.y * 12;
    const R = this.baseR * (1 + this.dropHover * 0.14 + this.audioLevel * 0.08);

    const bgGlow = ctx.createRadialGradient(cx, cy, R * 0.08, cx, cy, Math.max(this.w, this.h) * 0.58);
    bgGlow.addColorStop(0, this.#rgb(this.col1, 0.19 + this.energy * 0.12));
    bgGlow.addColorStop(0.28, this.#rgb(this.col3, 0.075));
    bgGlow.addColorStop(0.58, this.#rgb(this.col2, 0.03));
    bgGlow.addColorStop(1, 'rgba(2, 4, 9, 0)');
    ctx.fillStyle = bgGlow;
    ctx.fillRect(0, 0, this.w, this.h);

    // 2. Subtle Stark-style concentric holographic coordinate reticle
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.045)';
    ctx.lineWidth = 1;
    for (let k = 1; k <= 4; k++) {
      ctx.beginPath();
      ctx.arc(cx, cy, R * (1.2 + k * 0.72), 0, TAU);
      ctx.stroke();
    }
    // Crosshair meridian hairlines
    ctx.beginPath();
    ctx.moveTo(0, cy); ctx.lineTo(this.w, cy);
    ctx.moveTo(cx, 0); ctx.lineTo(cx, this.h);
    ctx.stroke();
    ctx.restore();

    // 3. Drifting multicolor holographic data particles
    const cols = [this.col1, this.col2, this.col3];
    for (const p of this.particles) {
      p.angle += p.speed * dt * (this.reducedMotion ? 0.15 : 1);
      const rad = R * (0.95 + p.dist * 1.45);
      const px = cx + Math.cos(p.angle) * rad * 1.35;
      const py = cy + Math.sin(p.angle) * rad * 0.78;
      const tw = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(this.time * 2.2 + p.phase));
      ctx.fillStyle = this.#rgb(cols[p.slot], tw * 0.55);
      ctx.beginPath();
      ctx.arc(px, py, p.size, 0, TAU);
      ctx.fill();
    }

    // 4. Prismatic shockwaves (emitted on transposition / tool execution)
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.r += sw.speed * dt;
      sw.alpha = Math.max(0, 1 - sw.r / sw.maxR);
      if (sw.alpha <= 0.01) { this.shockwaves.splice(i, 1); continue; }
      ctx.strokeStyle = this.#rgb(sw.color, sw.alpha * 0.72);
      ctx.lineWidth = 2.5 * sw.alpha + 0.5;
      ctx.beginPath();
      ctx.arc(cx, cy, sw.r, 0, TAU);
      ctx.stroke();
    }

    // 5. 96-Bar Circular Multicolor Voice & Cognitive FFT Spectrum Halo
    const barBase = R * 1.24;
    ctx.save();
    for (let i = 0; i < this.spectrum.length; i++) {
      const a = (i / this.spectrum.length) * TAU - Math.PI / 2;
      const mag = this.spectrum[i];
      const len = 5 + mag * R * 0.36;
      const mix = i / this.spectrum.length;
      const col = mix < 0.33 ? this.col1 : mix < 0.66 ? this.col2 : this.col3;
      const x1 = cx + Math.cos(a) * barBase;
      const y1 = cy + Math.sin(a) * barBase;
      const x2 = cx + Math.cos(a) * (barBase + len);
      const y2 = cy + Math.sin(a) * (barBase + len);
      ctx.strokeStyle = this.#rgb(col, 0.24 + mag * 0.72);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.restore();

    // 6. Six Counter-Rotating 3D Gyroscopic Plasma Rings (J.A.R.V.I.S. signature!)
    const rings = [
      { rad: R * 1.12, tiltX: 0.58, tiltY: 0.25, rot: this.time * 0.65, col: this.col1, dash: [28, 12, 6, 10], width: 2.2 },
      { rad: R * 1.02, tiltX: -0.72, tiltY: 0.52, rot: -this.time * 0.9, col: this.col2, dash: [42, 16], width: 1.8 },
      { rad: R * 0.92, tiltX: 0.32, tiltY: -0.82, rot: this.time * 1.25, col: this.col3, dash: [14, 10, 4, 8], width: 1.7 },
      { rad: R * 1.38, tiltX: 0.14, tiltY: 0.08, rot: -this.time * 0.3, col: this.col1, dash: [6, 14], width: 1.1 },
      { rad: R * 1.54, tiltX: 0.0, tiltY: 0.0, rot: this.time * 0.22, col: this.col2, dash: [80, 34, 14, 34], width: 1.25 },
      { rad: R * 0.72, tiltX: 1.05, tiltY: -0.4, rot: -this.time * 1.55, col: this.col3, dash: [20, 8], width: 1.5 },
    ];

    for (const rg of rings) {
      this.#drawTiltedRing(ctx, cx, cy, rg);
    }

    // 7. 3D Projected Geodesic Fibonacci Neural Sphere Core
    const ay = this.time * 0.52 + this.pointer.x * 0.8;
    const ax = this.time * 0.28 + this.pointer.y * 0.6;
    const cosY = Math.cos(ay), sinY = Math.sin(ay);
    const cosX = Math.cos(ax), sinX = Math.sin(ax);
    const coreR = R * 0.64;

    const proj = this.spherePts.map((pt) => {
      // Rotate Y then X
      const x1 = pt.x * cosY + pt.z * sinY;
      const z1 = -pt.x * sinY + pt.z * cosY;
      const y2 = pt.y * cosX - z1 * sinX;
      const z2 = pt.y * sinX + z1 * cosX;
      const persp = 2.6 / (2.6 - z2 * 0.65);
      return {
        sx: cx + x1 * coreR * persp,
        sy: cy + y2 * coreR * persp,
        z: z2,
        persp,
        hue: pt.hueShift,
      };
    });

    // Draw luminous neural filaments between nearby 3D vertices
    ctx.lineWidth = 0.8;
    for (let i = 0; i < proj.length; i++) {
      const a = proj[i];
      if (a.z < -0.25) continue;
      for (let j = i + 1; j < proj.length; j++) {
        const b = proj[j];
        if (b.z < -0.25) continue;
        const d2 = (a.sx - b.sx) ** 2 + (a.sy - b.sy) ** 2;
        if (d2 < (coreR * 0.44) ** 2) {
          const depthAlpha = Math.max(0, (a.z + b.z + 1.2) / 3.2) * (0.28 + this.energy * 0.3);
          const col = a.hue < 0.35 ? this.col1 : a.hue < 0.7 ? this.col2 : this.col3;
          ctx.strokeStyle = this.#rgb(col, depthAlpha);
          ctx.beginPath();
          ctx.moveTo(a.sx, a.sy);
          ctx.lineTo(b.sx, b.sy);
          ctx.stroke();
        }
      }
    }

    // Draw glowing geodesic nodes
    for (const pt of proj) {
      const depth = (pt.z + 1) * 0.5;
      const col = pt.hue < 0.35 ? this.col1 : pt.hue < 0.7 ? this.col2 : this.col3;
      ctx.fillStyle = this.#rgb(col, 0.18 + depth * 0.82);
      ctx.beginPath();
      ctx.arc(pt.sx, pt.sy, (1.1 + depth * 2.1) * pt.persp, 0, TAU);
      ctx.fill();
    }

    // Blazing central Arc-Reactor singularity heart
    const heart = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR * 0.65);
    heart.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
    heart.addColorStop(0.22, this.#rgb(this.col1, 0.72));
    heart.addColorStop(0.55, this.#rgb(this.col3, 0.24));
    heart.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = heart;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR * 0.65, 0, TAU);
    ctx.fill();

    // 8. Magnetic Drop-To-Transpose Target Reticle when dragging a file or media card over Core!
    if (this.dropHover > 0.02) {
      ctx.save();
      ctx.strokeStyle = `rgba(255, 184, 0, ${0.85 * this.dropHover})`;
      ctx.lineWidth = 2.4;
      ctx.setLineDash([12, 8]);
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.48, this.time * 2, this.time * 2 + TAU);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = '700 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = `rgba(255, 240, 190, ${this.dropHover})`;
      ctx.fillText('RELEASE TO TRANSPOSE INTO MAJORIS CORE', cx, cy + R * 1.68);
      ctx.restore();
    }
  }

  #drawTiltedRing(ctx, cx, cy, rg) {
    const segs = 72;
    const cosTx = Math.cos(rg.tiltX), sinTx = Math.sin(rg.tiltX);
    const cosTy = Math.cos(rg.tiltY), sinTy = Math.sin(rg.tiltY);

    ctx.save();
    ctx.strokeStyle = this.#rgb(rg.col, 0.55 + this.energy * 0.35);
    ctx.lineWidth = rg.width;
    ctx.setLineDash(rg.dash);
    ctx.shadowColor = this.#rgb(rg.col, 0.8);
    ctx.shadowBlur = 12;
    ctx.beginPath();

    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * TAU + rg.rot;
      let x = Math.cos(a) * rg.rad;
      let y = Math.sin(a) * rg.rad;
      let z = 0;
      // Tilt X then Y
      const y1 = y * cosTx - z * sinTx;
      const z1 = y * sinTx + z * cosTx;
      const x2 = x * cosTy + z1 * sinTy;
      const z2 = -x * sinTy + z1 * cosTy;
      const persp = 3.4 / (3.4 - z2 / rg.rad);
      const sx = cx + x2 * persp;
      const sy = cy + y1 * persp;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.stroke();
    ctx.restore();
  }
}

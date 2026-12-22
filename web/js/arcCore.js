// MAJORIS 2.0 — 60fps Volumetric Golden-Amber Holographic Neural Matrix Engine.
// Iconic cinematic spatial aesthetic (Deep Obsidian Void + Liquid Holographic Gold/Amber + Optical Cyan accents):
//   - 220-vertex 3D perspective-projected golden neural filament sphere with inner synaptic energy tendrils
//   - Multi-layered holographic blueprint gimbal rings with precision azimuth ticks and sweeping optical scan arc
//   - Organic voice-reactive acoustic aura flowing around the core in real time
//   - Curved holographic orbital HUD readouts projected directly around the perimeter of the orb
//   - Magnetic drag-to-core optical capture reticle for user-driven file/media transposition

const TAU = Math.PI * 2;

// Cohesive mature palette: Holographic Gold/Amber primary + Optical Cyan telemetry accents (zero rainbow RGB!)
const STATE_MODES = {
  idle:        { core: [245, 166, 35],  bright: [255, 224, 150], optic: [114, 200, 255], speed: 0.72, energy: 0.24 },
  listening:   { core: [114, 200, 255], bright: [224, 246, 255], optic: [245, 180, 68],  speed: 1.45, energy: 0.72 },
  thinking:    { core: [255, 184, 56],  bright: [255, 242, 204], optic: [255, 152, 32],  speed: 2.10, energy: 0.85 },
  speaking:    { core: [255, 178, 48],  bright: [255, 238, 192], optic: [130, 212, 255], speed: 1.55, energy: 0.78 },
  transposing: { core: [255, 204, 102], bright: [255, 250, 235], optic: [114, 200, 255], speed: 2.45, energy: 0.94 },
  loading:     { core: [114, 200, 255], bright: [255, 224, 150], optic: [245, 166, 35],  speed: 1.90, energy: 0.75 },
  mission:     { core: [228, 158, 48],  bright: [255, 218, 148], optic: [114, 200, 255], speed: 1.15, energy: 0.50 },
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
    this.baseR = 138;

    this.colCore = [...STATE_MODES.idle.core];
    this.colBright = [...STATE_MODES.idle.bright];
    this.colOptic = [...STATE_MODES.idle.optic];
    this.speed = 0.72;
    this.energy = 0.24;
    this.dropHover = 0;
    this.loadProgress = 0; // 0..1 when loading local WebGPU/WASM neural brain or neural voice
    this.pointer = { x: 0, y: 0 };
    this.audioLevel = 0;
    this.spectrum = new Float32Array(96);
    this.ripples = [];
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

    // 220-point 3D volumetric golden neural lattice (outer shell + inner synaptic layer)
    this.spherePts = [];
    const N = 220;
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < N; i++) {
      const y = 1 - (i / (N - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = golden * i;
      const shell = i % 4 === 0 ? 0.56 : 1.0; // inner + outer synaptic density
      this.spherePts.push({
        x: Math.cos(theta) * r * shell,
        y: y * shell,
        z: Math.sin(theta) * r * shell,
        inner: shell < 1,
        pulse: Math.random() * TAU,
      });
    }

    // Floating warm golden micro-sparks around the spatial field
    this.sparks = Array.from({ length: 84 }, (_, i) => ({
      angle: Math.random() * TAU,
      dist: 0.75 + Math.random() * 2.0,
      speed: (0.018 + Math.random() * 0.052) * (i % 2 ? 1 : -1),
      size: 0.7 + Math.random() * 1.35,
      phase: Math.random() * TAU,
      optic: i % 5 === 0,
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
    // Offset subtly left on wide desktops so the live written dialogue pane sits comfortably on the right
    this.cx = this.w >= 1120 ? this.w * 0.36 : this.w * 0.5;
    this.cy = this.w >= 1120 ? this.h * 0.49 : this.h * 0.32;
    this.baseR = this.w >= 1120
      ? Math.max(108, Math.min(168, Math.min(this.w, this.h) * 0.195))
      : Math.max(66, Math.min(116, Math.min(this.w, this.h) * 0.145));
  }

  setMode(mode) {
    if (STATE_MODES[mode]) this.mode = mode;
  }

  setLoadProgress(fraction = 0) {
    this.loadProgress = Math.max(0, Math.min(1, Number(fraction) || 0));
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
        this.spectrum[i] = lerp(this.spectrum[i], v, 0.38);
      }
    }
  }

  pulseShockwave(colorRgb = [245, 166, 35], count = 2) {
    for (let i = 0; i < count; i++) {
      this.ripples.push({
        r: this.baseR * (0.76 + i * 0.16),
        maxR: Math.max(this.w, this.h) * 0.58,
        alpha: 0.62 - i * 0.18,
        color: i === 0 ? colorRgb : [114, 200, 255],
        speed: 360 + i * 120,
      });
    }
  }

  isInsideCore(clientX, clientY, radiusMultiplier = 1.55) {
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

    const prof = STATE_MODES[this.mode] || STATE_MODES.idle;
    const ease = 1 - Math.exp(-dt * 4.0);
    for (let i = 0; i < 3; i++) {
      this.colCore[i] = lerp(this.colCore[i], prof.core[i], ease);
      this.colBright[i] = lerp(this.colBright[i], prof.bright[i], ease);
      this.colOptic[i] = lerp(this.colOptic[i], prof.optic[i], ease);
    }
    this.speed = lerp(this.speed, prof.speed, ease);
    this.energy = lerp(this.energy, Math.min(1, prof.energy + this.audioLevel * 0.65), ease);
    this.dropHover = lerp(this.dropHover, this._dropGoal || 0, 1 - Math.exp(-dt * 10));

    const motionScale = this.reducedMotion ? 0.1 : 1;
    this.time += dt * this.speed * motionScale;

    if (this.audioLevel < 0.015) {
      for (let i = 0; i < this.spectrum.length; i++) {
        const a = (i / this.spectrum.length) * TAU;
        const wave =
          0.11 +
          this.energy * 0.32 * (0.5 + 0.5 * Math.sin(a * 5 + this.time * 2.1)) +
          this.energy * 0.20 * (0.5 + 0.5 * Math.cos(a * 8 - this.time * 3.0));
        this.spectrum[i] = lerp(this.spectrum[i], wave, 0.16);
      }
    }

    this.#draw(dt);
  }

  #draw(dt) {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // 1. Deep Obsidian Space Void with warm volumetric golden core illumination
    ctx.fillStyle = '#020306';
    ctx.fillRect(0, 0, this.w, this.h);

    const cx = this.cx + this.pointer.x * 16;
    const cy = this.cy + this.pointer.y * 12;
    const R = this.baseR * (1 + this.dropHover * 0.12 + this.audioLevel * 0.075);

    const glow = ctx.createRadialGradient(cx, cy, R * 0.04, cx, cy, Math.max(this.w, this.h) * 0.56);
    glow.addColorStop(0, this.#rgb(this.colCore, 0.22 + this.energy * 0.14));
    glow.addColorStop(0.24, this.#rgb(this.colCore, 0.085));
    glow.addColorStop(0.52, this.#rgb(this.colOptic, 0.032));
    glow.addColorStop(1, 'rgba(2, 3, 6, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, this.w, this.h);

    // 2. Holographic Spatial Coordinate Grid & Concentric Range Circles
    ctx.save();
    ctx.strokeStyle = 'rgba(245, 166, 35, 0.052)';
    ctx.lineWidth = 1;
    for (let k = 1; k <= 3; k++) {
      ctx.beginPath();
      ctx.arc(cx, cy, R * (1.36 + k * 0.72), 0, TAU);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(114, 200, 255, 0.04)';
    ctx.beginPath();
    ctx.moveTo(0, cy); ctx.lineTo(this.w, cy);
    ctx.moveTo(cx, 0); ctx.lineTo(cx, this.h);
    ctx.stroke();

    // Precision 90-tick Golden Holographic Azimuth Dial
    const dialR = R * 1.44;
    for (let i = 0; i < 90; i++) {
      const a = (i / 90) * TAU - Math.PI / 2 + this.time * 0.04;
      const major = i % 15 === 0;
      const mid = i % 5 === 0;
      const len = major ? 11 : mid ? 6 : 3;
      ctx.strokeStyle = major
        ? this.#rgb(this.colBright, 0.45)
        : mid
          ? this.#rgb(this.colCore, 0.24)
          : 'rgba(245, 166, 35, 0.09)';
      ctx.lineWidth = major ? 1.3 : 0.75;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (dialR - len), cy + Math.sin(a) * (dialR - len));
      ctx.lineTo(cx + Math.cos(a) * dialR, cy + Math.sin(a) * dialR);
      ctx.stroke();
    }

    // Sweeping Optical Scanner Wedge
    const scanAngle = this.time * 0.7;
    const scanGrad = ctx.createConicGradient(scanAngle, cx, cy);
    scanGrad.addColorStop(0, this.#rgb(this.colCore, 0.14));
    scanGrad.addColorStop(0.11, this.#rgb(this.colCore, 0));
    scanGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = scanGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.42, 0, TAU);
    ctx.fill();

    // Curved Holographic Telemetry Brackets Hugging the Core
    ctx.lineWidth = 1.6;
    const bracketR = R * 1.56;
    for (const [start, end, col] of [
      [-0.65, -0.18, this.colCore],
      [0.18, 0.65, this.colOptic],
      [Math.PI - 0.65, Math.PI - 0.18, this.colCore],
      [Math.PI + 0.18, Math.PI + 0.65, this.colOptic],
    ]) {
      ctx.strokeStyle = this.#rgb(col, 0.34);
      ctx.beginPath();
      ctx.arc(cx, cy, bracketR, start, end);
      ctx.stroke();
    }

    // Live Model / Voice Download Progress Arc (when loading Qwen2.5 or Neural Voice)
    if (this.loadProgress > 0.005 && this.loadProgress < 0.999) {
      ctx.strokeStyle = this.#rgb(this.colOptic, 0.9);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.49, -Math.PI / 2, -Math.PI / 2 + TAU * this.loadProgress);
      ctx.stroke();
    }
    ctx.restore();

    // 3. Ambient Floating Golden & Optical Micro-Sparks
    for (const p of this.sparks) {
      p.angle += p.speed * dt * (this.reducedMotion ? 0.1 : 1);
      const rad = R * (1.05 + p.dist * 1.35);
      const px = cx + Math.cos(p.angle) * rad * 1.28;
      const py = cy + Math.sin(p.angle) * rad * 0.82;
      const tw = 0.22 + 0.78 * (0.5 + 0.5 * Math.sin(this.time * 1.8 + p.phase));
      ctx.fillStyle = this.#rgb(p.optic ? this.colOptic : this.colBright, tw * 0.36);
      ctx.beginPath();
      ctx.arc(px, py, p.size, 0, TAU);
      ctx.fill();
    }

    // 4. Expanding Optical Ripples
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const sw = this.ripples[i];
      sw.r += sw.speed * dt;
      sw.alpha = Math.max(0, 1 - sw.r / sw.maxR) * 0.55;
      if (sw.alpha <= 0.008) { this.ripples.splice(i, 1); continue; }
      ctx.strokeStyle = this.#rgb(sw.color, sw.alpha);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(cx, cy, sw.r, 0, TAU);
      ctx.stroke();
    }

    // 5. Dual Voice-Reactive Harmonic Acoustic Waveforms Wrapping the Sphere
    const waveR = R * 1.18;
    ctx.save();
    for (let layer = 0; layer < 2; layer++) {
      ctx.beginPath();
      const mult = layer === 0 ? 1.0 : 0.62;
      const phase = layer * 0.7;
      for (let i = 0; i <= this.spectrum.length; i++) {
        const idx = i % this.spectrum.length;
        const a = (idx / this.spectrum.length) * TAU - Math.PI / 2 + phase;
        const amp = this.spectrum[idx] * R * 0.26 * mult;
        const r = waveR + amp * Math.sin(idx * 0.45 + this.time * 2.4) + (layer === 0 ? 5 : -5);
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = layer === 0
        ? this.#rgb(this.colCore, 0.48 + this.energy * 0.38)
        : this.#rgb(this.colOptic, 0.24 + this.energy * 0.24);
      ctx.lineWidth = layer === 0 ? 1.5 : 0.9;
      ctx.stroke();
    }
    ctx.restore();

    // 6. Four Precision Counter-Rotating 3D Holographic Gimbal Rings (Liquid Gold + Optical Cyan)
    const rings = [
      { rad: R * 1.08, tiltX: 0.56, tiltY: 0.26, rot: this.time * 0.55,  col: this.colCore,   alpha: 0.52, dash: [48, 16, 8, 16], width: 1.55 },
      { rad: R * 0.98, tiltX: -0.72, tiltY: 0.48, rot: -this.time * 0.75, col: this.colBright, alpha: 0.40, dash: [30, 14],        width: 1.2  },
      { rad: R * 1.26, tiltX: 0.20, tiltY: -0.36, rot: this.time * 0.28,  col: this.colOptic,  alpha: 0.34, dash: [8, 12],         width: 1.05 },
      { rad: R * 0.84, tiltX: 1.04, tiltY: -0.45, rot: -this.time * 1.05, col: this.colCore,   alpha: 0.36, dash: [22, 10],        width: 1.0  },
    ];
    for (const rg of rings) this.#drawTiltedRing(ctx, cx, cy, rg);

    // 7. 220-Vertex Living Volumetric 3D Golden Neural Core
    const ay = this.time * 0.42 + this.pointer.x * 0.75;
    const ax = this.time * 0.22 + this.pointer.y * 0.55;
    const cosY = Math.cos(ay), sinY = Math.sin(ay);
    const cosX = Math.cos(ax), sinX = Math.sin(ax);
    const coreR = R * 0.72;

    const proj = this.spherePts.map((pt) => {
      const breathe = 1 + 0.045 * Math.sin(this.time * 2.5 + pt.pulse) * (0.4 + this.energy);
      const x0 = pt.x * breathe, y0 = pt.y * breathe, z0 = pt.z * breathe;
      const x1 = x0 * cosY + z0 * sinY;
      const z1 = -x0 * sinY + z0 * cosY;
      const y2 = y0 * cosX - z1 * sinX;
      const z2 = y0 * sinX + z1 * cosX;
      const persp = 2.7 / (2.7 - z2 * 0.65);
      return {
        sx: cx + x1 * coreR * persp,
        sy: cy + y2 * coreR * persp,
        z: z2,
        persp,
        inner: pt.inner,
      };
    });

    // Luminous Golden Synaptic Filaments
    ctx.lineWidth = 0.72;
    const maxDist2 = (coreR * 0.34) ** 2;
    for (let i = 0; i < proj.length; i++) {
      const a = proj[i];
      if (a.z < -0.22) continue;
      for (let j = i + 1; j < proj.length; j++) {
        const b = proj[j];
        if (b.z < -0.22) continue;
        const d2 = (a.sx - b.sx) ** 2 + (a.sy - b.sy) ** 2;
        if (d2 < maxDist2) {
          const depthAlpha = Math.max(0, (a.z + b.z + 1.1) / 3.2) * (0.26 + this.energy * 0.32);
          ctx.strokeStyle = this.#rgb(a.inner ? this.colBright : this.colCore, depthAlpha);
          ctx.beginPath();
          ctx.moveTo(a.sx, a.sy);
          ctx.lineTo(b.sx, b.sy);
          ctx.stroke();
        }
      }
    }

    // Glowing Volumetric Golden Nodes
    for (const pt of proj) {
      const depth = (pt.z + 1) * 0.5;
      ctx.fillStyle = this.#rgb(pt.inner ? this.colBright : this.colCore, 0.2 + depth * 0.8);
      ctx.beginPath();
      ctx.arc(pt.sx, pt.sy, (0.85 + depth * (pt.inner ? 1.8 : 1.35)) * pt.persp, 0, TAU);
      ctx.fill();
    }

    // Radiant Volumetric Golden Heart Singularity
    const heart = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR * 0.68);
    heart.addColorStop(0, 'rgba(255, 252, 238, 0.96)');
    heart.addColorStop(0.20, this.#rgb(this.colBright, 0.78));
    heart.addColorStop(0.48, this.#rgb(this.colCore, 0.32));
    heart.addColorStop(1, 'rgba(2, 3, 6, 0)');
    ctx.fillStyle = heart;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR * 0.68, 0, TAU);
    ctx.fill();

    // 8. Magnetic Drop-To-Core Optical Capture Reticle
    if (this.dropHover > 0.02) {
      ctx.save();
      ctx.strokeStyle = `rgba(255, 210, 125, ${0.88 * this.dropHover})`;
      ctx.lineWidth = 2;
      ctx.setLineDash([12, 8]);
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.56, this.time * 1.8, this.time * 1.8 + TAU);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = '600 10.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = `rgba(255, 236, 194, ${0.95 * this.dropHover})`;
      ctx.fillText('DROP ONTO CORE TO TRANSPOSE & INTERROGATE', cx, cy + R * 1.74);
      ctx.restore();
    }
  }

  #drawTiltedRing(ctx, cx, cy, rg) {
    const segs = 80;
    const cosTx = Math.cos(rg.tiltX), sinTx = Math.sin(rg.tiltX);
    const cosTy = Math.cos(rg.tiltY), sinTy = Math.sin(rg.tiltY);

    ctx.save();
    ctx.strokeStyle = this.#rgb(rg.col, rg.alpha + this.energy * 0.25);
    ctx.lineWidth = rg.width;
    ctx.setLineDash(rg.dash);
    ctx.shadowColor = this.#rgb(rg.col, 0.55);
    ctx.shadowBlur = 10;
    ctx.beginPath();

    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * TAU + rg.rot;
      const x = Math.cos(a) * rg.rad;
      const y = Math.sin(a) * rg.rad;
      const y1 = y * cosTx;
      const z1 = y * sinTx;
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

// MAJORIS 2.0 — 60fps Spatial Obsidian & Optical Platinum Volumetric Neural Core.
// Architectural monochrome-platinum and surgical ice-sapphire 3D rendering engine:
//   - 160-vertex perspective-projected 3D Fibonacci geodesic neural lattice with depth-sorted filaments
//   - Precision aerospace azimuth dial with calibrated degree ticks and subtle gimbal meridians
//   - Organic continuous harmonic acoustic ribbon synced live to mic or natural neural voice playback
//   - Magnetic drag-to-core optical capture reticle and low-glare volumetric bloom

const TAU = Math.PI * 2;

// Restrained industrial-grade monochrome platinum + optical ice-sapphire + warm tungsten
const STATE_PROFILES = {
  idle:        { primary: [152, 198, 240], accent: [226, 234, 244], muted: [92, 114, 142],  speed: 0.65, energy: 0.16 },
  listening:   { primary: [118, 206, 255], accent: [244, 248, 255], muted: [122, 168, 212], speed: 1.25, energy: 0.62 },
  thinking:    { primary: [212, 163, 89],  accent: [238, 224, 198], muted: [130, 148, 174], speed: 1.75, energy: 0.70 },
  speaking:    { primary: [136, 196, 250], accent: [248, 251, 255], muted: [108, 146, 186], speed: 1.35, energy: 0.68 },
  transposing: { primary: [176, 218, 255], accent: [255, 255, 255], muted: [134, 168, 204], speed: 2.15, energy: 0.84 },
  mission:     { primary: [132, 188, 224], accent: [214, 230, 242], muted: [104, 134, 164], speed: 1.05, energy: 0.44 },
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
    this.baseR = 136;

    this.col1 = [...STATE_PROFILES.idle.primary];
    this.col2 = [...STATE_PROFILES.idle.accent];
    this.col3 = [...STATE_PROFILES.idle.muted];
    this.speed = 0.65;
    this.energy = 0.16;
    this.dropHover = 0;
    this.pointer = { x: 0, y: 0 };
    this.audioLevel = 0;
    this.spectrum = new Float32Array(96);
    this.ripples = [];
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

    // 160-vertex 3D Fibonacci geodesic lattice for crisp architectural density
    this.spherePts = [];
    const N = 160;
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < N; i++) {
      const y = 1 - (i / (N - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = golden * i;
      this.spherePts.push({
        x: Math.cos(theta) * r,
        y,
        z: Math.sin(theta) * r,
        tier: i % 5 === 0 ? 1 : 0,
      });
    }

    // Restrained high-altitude dust micro-motifs (low opacity silver/slate)
    this.dust = Array.from({ length: 72 }, (_, i) => ({
      angle: Math.random() * TAU,
      dist: 0.72 + Math.random() * 2.1,
      speed: (0.014 + Math.random() * 0.045) * (i % 2 ? 1 : -1),
      size: 0.65 + Math.random() * 1.1,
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
    this.cy = this.h * 0.465;
    this.baseR = Math.max(82, Math.min(156, Math.min(this.w, this.h) * 0.19));
  }

  setMode(mode) {
    if (STATE_PROFILES[mode]) this.mode = mode;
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
        this.spectrum[i] = lerp(this.spectrum[i], v, 0.34);
      }
    }
  }

  pulseShockwave(colorRgb = [152, 198, 240], count = 2) {
    for (let i = 0; i < count; i++) {
      this.ripples.push({
        r: this.baseR * (0.78 + i * 0.14),
        maxR: Math.max(this.w, this.h) * 0.62,
        alpha: 0.48 - i * 0.14,
        color: i === 0 ? colorRgb : [226, 234, 244],
        speed: 320 + i * 110,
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

    const prof = STATE_PROFILES[this.mode] || STATE_PROFILES.idle;
    const ease = 1 - Math.exp(-dt * 3.8);
    for (let i = 0; i < 3; i++) {
      this.col1[i] = lerp(this.col1[i], prof.primary[i], ease);
      this.col2[i] = lerp(this.col2[i], prof.accent[i], ease);
      this.col3[i] = lerp(this.col3[i], prof.muted[i], ease);
    }
    this.speed = lerp(this.speed, prof.speed, ease);
    this.energy = lerp(this.energy, Math.min(1, prof.energy + this.audioLevel * 0.6), ease);
    this.dropHover = lerp(this.dropHover, this._dropGoal || 0, 1 - Math.exp(-dt * 10));

    const motionScale = this.reducedMotion ? 0.1 : 1;
    this.time += dt * this.speed * motionScale;

    if (this.audioLevel < 0.015) {
      for (let i = 0; i < this.spectrum.length; i++) {
        const a = (i / this.spectrum.length) * TAU;
        const harmonic =
          0.08 +
          this.energy * 0.28 * (0.5 + 0.5 * Math.sin(a * 4 + this.time * 1.9)) +
          this.energy * 0.16 * (0.5 + 0.5 * Math.cos(a * 7 - this.time * 2.6));
        this.spectrum[i] = lerp(this.spectrum[i], harmonic, 0.14);
      }
    }

    this.#draw(dt);
  }

  #draw(dt) {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // 1. Matte deep obsidian spatial void with delicate radial optics
    ctx.fillStyle = '#040609';
    ctx.fillRect(0, 0, this.w, this.h);

    const cx = this.cx + this.pointer.x * 14;
    const cy = this.cy + this.pointer.y * 10;
    const R = this.baseR * (1 + this.dropHover * 0.11 + this.audioLevel * 0.06);

    const halo = ctx.createRadialGradient(cx, cy, R * 0.04, cx, cy, Math.max(this.w, this.h) * 0.54);
    halo.addColorStop(0, this.#rgb(this.col1, 0.12 + this.energy * 0.09));
    halo.addColorStop(0.32, this.#rgb(this.col3, 0.05));
    halo.addColorStop(0.68, 'rgba(8, 12, 18, 0.015)');
    halo.addColorStop(1, 'rgba(4, 6, 9, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, this.w, this.h);

    // 2. Architectural coordinate hairlines & precision azimuth rings
    ctx.save();
    ctx.strokeStyle = 'rgba(226, 234, 244, 0.036)';
    ctx.lineWidth = 1;
    for (let k = 1; k <= 3; k++) {
      ctx.beginPath();
      ctx.arc(cx, cy, R * (1.28 + k * 0.78), 0, TAU);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0, cy); ctx.lineTo(this.w, cy);
    ctx.moveTo(cx, 0); ctx.lineTo(cx, this.h);
    ctx.stroke();

    // Precision watchmaker / aerospace 72-tick azimuth compass around outer bezel
    const bezelR = R * 1.36;
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * TAU - Math.PI / 2;
      const major = i % 6 === 0;
      const inner = bezelR - (major ? 8 : 3.5);
      ctx.strokeStyle = major ? this.#rgb(this.col2, 0.24) : 'rgba(226, 234, 244, 0.07)';
      ctx.lineWidth = major ? 1.1 : 0.7;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
      ctx.lineTo(cx + Math.cos(a) * bezelR, cy + Math.sin(a) * bezelR);
      ctx.stroke();
    }
    ctx.restore();

    // 3. Subtle monochrome silver dust motes
    for (const p of this.dust) {
      p.angle += p.speed * dt * (this.reducedMotion ? 0.1 : 1);
      const rad = R * (1.05 + p.dist * 1.45);
      const px = cx + Math.cos(p.angle) * rad * 1.32;
      const py = cy + Math.sin(p.angle) * rad * 0.76;
      const tw = 0.2 + 0.8 * (0.5 + 0.5 * Math.sin(this.time * 1.4 + p.phase));
      ctx.fillStyle = this.#rgb(this.col2, tw * 0.22);
      ctx.beginPath();
      ctx.arc(px, py, p.size, 0, TAU);
      ctx.fill();
    }

    // 4. Refined optical ripples on command / transposition
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const sw = this.ripples[i];
      sw.r += sw.speed * dt;
      sw.alpha = Math.max(0, 1 - sw.r / sw.maxR) * 0.45;
      if (sw.alpha <= 0.006) { this.ripples.splice(i, 1); continue; }
      ctx.strokeStyle = this.#rgb(sw.color, sw.alpha);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(cx, cy, sw.r, 0, TAU);
      ctx.stroke();
    }

    // 5. Organic continuous harmonic acoustic waveform ribbons (replaces arcade equalizer bars)
    const ribbonBase = R * 1.12;
    ctx.save();
    for (let layer = 0; layer < 2; layer++) {
      ctx.beginPath();
      const scale = layer === 0 ? 1 : 0.65;
      const phaseOffset = layer * 0.45;
      for (let i = 0; i <= this.spectrum.length; i++) {
        const idx = i % this.spectrum.length;
        const a = (idx / this.spectrum.length) * TAU - Math.PI / 2 + phaseOffset;
        const amp = this.spectrum[idx] * R * 0.24 * scale;
        const r = ribbonBase + amp * Math.sin(idx * 0.5 + this.time * 2.2) + (layer === 0 ? 4 : -4);
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = layer === 0
        ? this.#rgb(this.col1, 0.34 + this.energy * 0.32)
        : this.#rgb(this.col2, 0.16 + this.energy * 0.18);
      ctx.lineWidth = layer === 0 ? 1.25 : 0.85;
      ctx.stroke();
    }
    ctx.restore();

    // 6. Three ultra-fine precision 3D gimbal rings (monochrome platinum + optical sapphire)
    const rings = [
      { rad: R * 1.04, tiltX: 0.54, tiltY: 0.22, rot: this.time * 0.42, col: this.col2, alpha: 0.28, dash: [44, 18, 6, 18], width: 1.0 },
      { rad: R * 0.96, tiltX: -0.68, tiltY: 0.48, rot: -this.time * 0.55, col: this.col1, alpha: 0.34, dash: [28, 16], width: 1.15 },
      { rad: R * 1.24, tiltX: 0.18, tiltY: -0.34, rot: this.time * 0.24, col: this.col3, alpha: 0.22, dash: [6, 12], width: 0.85 },
    ];
    for (const rg of rings) this.#drawTiltedRing(ctx, cx, cy, rg);

    // 7. 160-Vertex 3D Perspective Geodesic Neural Lattice
    const ay = this.time * 0.34 + this.pointer.x * 0.72;
    const ax = this.time * 0.18 + this.pointer.y * 0.52;
    const cosY = Math.cos(ay), sinY = Math.sin(ay);
    const cosX = Math.cos(ax), sinX = Math.sin(ax);
    const coreR = R * 0.68;

    const proj = this.spherePts.map((pt) => {
      const x1 = pt.x * cosY + pt.z * sinY;
      const z1 = -pt.x * sinY + pt.z * cosY;
      const y2 = pt.y * cosX - z1 * sinX;
      const z2 = pt.y * sinX + z1 * cosX;
      const persp = 2.8 / (2.8 - z2 * 0.62);
      return {
        sx: cx + x1 * coreR * persp,
        sy: cy + y2 * coreR * persp,
        z: z2,
        persp,
        tier: pt.tier,
      };
    });

    // Hairline geodesic mesh filaments
    ctx.lineWidth = 0.62;
    const maxDist2 = (coreR * 0.34) ** 2;
    for (let i = 0; i < proj.length; i++) {
      const a = proj[i];
      if (a.z < -0.18) continue;
      for (let j = i + 1; j < proj.length; j++) {
        const b = proj[j];
        if (b.z < -0.18) continue;
        const d2 = (a.sx - b.sx) ** 2 + (a.sy - b.sy) ** 2;
        if (d2 < maxDist2) {
          const depthAlpha = Math.max(0, (a.z + b.z + 1.0) / 3.4) * (0.20 + this.energy * 0.22);
          ctx.strokeStyle = this.#rgb(a.tier ? this.col1 : this.col2, depthAlpha);
          ctx.beginPath();
          ctx.moveTo(a.sx, a.sy);
          ctx.lineTo(b.sx, b.sy);
          ctx.stroke();
        }
      }
    }

    // Crisp depth-shaded lattice vertices
    for (const pt of proj) {
      const depth = (pt.z + 1) * 0.5;
      const col = pt.tier ? this.col1 : this.col2;
      ctx.fillStyle = this.#rgb(col, 0.14 + depth * 0.72);
      ctx.beginPath();
      ctx.arc(pt.sx, pt.sy, (0.75 + depth * (pt.tier ? 1.55 : 1.15)) * pt.persp, 0, TAU);
      ctx.fill();
    }

    // Refined optical volumetric core singularity
    const heart = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR * 0.58);
    heart.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
    heart.addColorStop(0.18, this.#rgb(this.col1, 0.44));
    heart.addColorStop(0.54, this.#rgb(this.col3, 0.12));
    heart.addColorStop(1, 'rgba(4, 6, 9, 0)');
    ctx.fillStyle = heart;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR * 0.58, 0, TAU);
    ctx.fill();

    // 8. Precision Drag-To-Core Optical Lock Reticle
    if (this.dropHover > 0.02) {
      ctx.save();
      ctx.strokeStyle = `rgba(226, 234, 244, ${0.72 * this.dropHover})`;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.48, this.time * 1.4, this.time * 1.4 + TAU);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = '500 10.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = `rgba(238, 242, 247, ${0.9 * this.dropHover})`;
      ctx.fillText('RELEASE TO TRANSPOSE INTO MAJORIS CORE', cx, cy + R * 1.66);
      ctx.restore();
    }
  }

  #drawTiltedRing(ctx, cx, cy, rg) {
    const segs = 80;
    const cosTx = Math.cos(rg.tiltX), sinTx = Math.sin(rg.tiltX);
    const cosTy = Math.cos(rg.tiltY), sinTy = Math.sin(rg.tiltY);

    ctx.save();
    ctx.strokeStyle = this.#rgb(rg.col, rg.alpha + this.energy * 0.22);
    ctx.lineWidth = rg.width;
    ctx.setLineDash(rg.dash);
    ctx.beginPath();

    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * TAU + rg.rot;
      const x = Math.cos(a) * rg.rad;
      const y = Math.sin(a) * rg.rad;
      const y1 = y * cosTx;
      const z1 = y * sinTx;
      const x2 = x * cosTy + z1 * sinTy;
      const z2 = -x * sinTy + z1 * cosTy;
      const persp = 3.5 / (3.5 - z2 / rg.rad);
      const sx = cx + x2 * persp;
      const sy = cy + y1 * persp;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.stroke();
    ctx.restore();
  }
}

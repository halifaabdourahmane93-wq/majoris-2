// MAJORIS 2.0 — Spatial Gesture-Driven Floating Cyan X-Ray Artifact Windows.
// Every holographic pane supports:
//   - Drag freely across the spatial viewport with live optical tether beam to the Arc-Reactor Core
//   - Drop directly onto the central core to lock X-Ray analysis into memory
//   - Live glass transparency slider (45%–100%) for transparent data overlay inspection
//   - 2-finger touch pinch-to-zoom AND desktop scroll-wheel zoom on the header bar

let zTop = 30;

export class SpatialStage {
  constructor({ host, arcCore, onDropToCore, onAskItem, onFocusItem }) {
    this.host = host;
    this.arcCore = arcCore;
    this.onDropToCore = onDropToCore;
    this.onAskItem = onAskItem;
    this.onFocusItem = onFocusItem;
    this.windows = new Map();
    this.spawnCount = 0;
  }

  spawnProjection(item, { x = null, y = null, xrayOpen = true } = {}) {
    const id = `holo_${++this.spawnCount}`;
    const el = document.createElement('section');
    el.className = `holo-win holo-win--${item.kind || 'document'}${xrayOpen ? ' is-xray' : ''}`;
    el.dataset.holoId = id;
    el.style.zIndex = String(++zTop);

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isMobile = vw < 760;
    const winW = isMobile ? Math.min(344, vw - 24) : 368;
    // On desktop >= 1180px, spawn inside the open middle zone clear of left rail (288px) & right dialogue HUD
    const defaultX = isMobile
      ? Math.round((vw - winW) / 2)
      : vw >= 1180
        ? Math.min(vw - winW - 446, 304 + ((this.spawnCount - 1) % 3) * 28)
        : 24 + ((this.spawnCount - 1) % 2) * 24;
    const defaultY = isMobile
      ? 112
      : Math.min(vh - 340, 86 + ((this.spawnCount - 1) % 3) * 30);

    const pos = { x: x ?? Math.max(12, defaultX), y: y ?? defaultY, scale: 1 };
    el.style.inlineSize = `${winW}px`;
    el.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${pos.scale})`;

    el.innerHTML = this.#renderBody(item);

    el.querySelector('.holo-close').addEventListener('click', () => {
      el.remove();
      this.windows.delete(id);
    });
    const xrayBtn = el.querySelector('.holo-xray-btn');
    xrayBtn.addEventListener('click', () => {
      const open = el.classList.toggle('is-xray');
      xrayBtn.setAttribute('aria-pressed', String(open));
    });
    const alphaInput = el.querySelector('.holo-alpha');
    alphaInput.addEventListener('input', (e) => {
      el.style.opacity = String(Number(e.target.value) / 100);
    });
    const askBtn = el.querySelector('.holo-ask-btn');
    askBtn.addEventListener('click', () => {
      this.onFocusItem?.(item);
      this.onAskItem?.(item);
    });

    // Multi-touch pinch-to-zoom tracking
    const activePts = new Map();
    let pinchStartDist = 0;
    let pinchStartScale = 1;

    const handle = el.querySelector('.holo-bar');
    let drag = null;

    handle.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, input')) return;
      handle.setPointerCapture(e.pointerId);
      el.style.zIndex = String(++zTop);
      this.onFocusItem?.(item);
      activePts.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePts.size === 2) {
        drag = null;
        this.arcCore.setDragTether(0, 0, false);
        const [a, b] = [...activePts.values()];
        pinchStartDist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        pinchStartScale = pos.scale;
        return;
      }

      el.classList.add('is-dragging');
      drag = { startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y };
      const r = el.getBoundingClientRect();
      this.arcCore.setDragTether(r.left + r.width / 2, r.top + r.height / 2, true);
    });

    handle.addEventListener('pointermove', (e) => {
      if (activePts.has(e.pointerId)) activePts.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePts.size === 2 && pinchStartDist > 0) {
        const [a, b] = [...activePts.values()];
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        pos.scale = Math.max(0.7, Math.min(1.4, pinchStartScale * (d / pinchStartDist)));
        el.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${pos.scale})`;
        return;
      }

      if (!drag) return;
      pos.x = Math.max(8, Math.min(window.innerWidth - 90, drag.origX + (e.clientX - drag.startX)));
      pos.y = Math.max(58, Math.min(window.innerHeight - 90, drag.origY + (e.clientY - drag.startY)));
      el.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${pos.scale})`;

      const cx = pos.x + winW * 0.5 * pos.scale;
      const cy = pos.y + 80 * pos.scale;
      this.arcCore.setDragTether(cx, cy, true);

      const overCore = this.arcCore.isInsideCore(e.clientX, e.clientY, 1.45);
      el.classList.toggle('over-core', overCore);
      this.arcCore.setDropTarget(overCore);
    });

    const endDrag = (e) => {
      activePts.delete(e.pointerId);
      if (activePts.size < 2) pinchStartDist = 0;
      if (!drag) return;
      const overCore = this.arcCore.isInsideCore(e.clientX, e.clientY, 1.45);
      drag = null;
      el.classList.remove('is-dragging', 'over-core');
      this.arcCore.setDropTarget(false);
      this.arcCore.setDragTether(0, 0, false);
      if (overCore) {
        pos.x = window.innerWidth >= 1180 ? 304 : 12;
        pos.y = 86;
        el.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) scale(1)`;
        el.classList.add('is-xray');
        xrayBtn.setAttribute('aria-pressed', 'true');
        this.onDropToCore?.(item);
      }
    };
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);

    handle.addEventListener('wheel', (e) => {
      e.preventDefault();
      pos.scale = Math.max(0.72, Math.min(1.34, pos.scale - e.deltaY * 0.0006));
      el.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${pos.scale})`;
    }, { passive: false });

    el.addEventListener('pointerdown', () => {
      el.style.zIndex = String(++zTop);
      this.onFocusItem?.(item);
    });

    this.host.append(el);
    this.windows.set(id, { el, item, pos });
    this.onFocusItem?.(item);
    return id;
  }

  #renderBody(item) {
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    let visual = '';

    if (item.kind === 'youtube' && item.ytId) {
      visual = `
        <div class="holo-media holo-media--yt">
          <iframe src="https://www.youtube-nocookie.com/embed/${esc(item.ytId)}?rel=0"
            title="${esc(item.title)}" loading="lazy"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>
        </div>`;
    } else if (item.kind === 'video' && item.mediaUrl) {
      visual = `
        <div class="holo-media holo-media--video">
          <video src="${item.mediaUrl}" controls playsinline></video>
        </div>`;
    } else if (item.kind === 'audio' && item.mediaUrl) {
      visual = `
        <div class="holo-media holo-media--audio">
          <audio src="${item.mediaUrl}" controls></audio>
        </div>`;
    } else if ((item.kind === 'image' || item.kind === 'vision') && item.dataUrl) {
      const swatches = (item.palette || []).map((hex) => `<span class="pal-dot" style="background:${hex}" title="${hex}"></span>`).join('');
      visual = `
        <div class="holo-media holo-media--img">
          <img src="${item.dataUrl}" alt="${esc(item.title)}">
          <div class="pal-bar">${swatches}<span>${item.width}×${item.height}px · Lum ${item.meanLuminance}</span></div>
        </div>`;
    } else if ((item.kind === 'github' || item.kind === 'arxiv') && item.stats) {
      const labels = item.kind === 'arxiv'
        ? ['Date', 'Authors', 'Field', 'arXiv ID']
        : ['Stars', 'Forks', 'Lang', 'Issues'];
      visual = `
        <div class="holo-kpis">
          <div><span>${labels[0]}</span><strong>${esc(item.stats.stars)}</strong></div>
          <div><span>${labels[1]}</span><strong>${esc(item.stats.forks)}</strong></div>
          <div><span>${labels[2]}</span><strong>${esc(item.stats.language)}</strong></div>
          <div><span>${labels[3]}</span><strong>${esc(item.stats.issues)}</strong></div>
        </div>`;
    }

    const kwHtml = (item.keywords || [])
      .slice(0, 6)
      .map((k) => `<span class="kw-chip">${esc(k.word)}</span>`)
      .join('');

    const extraData = [];
    if (item.author) extraData.push(`SOURCE: ${item.author}`);
    if (item.wordCount) extraData.push(`WORDS: ${item.wordCount}`);
    if (item.lines) extraData.push(`LINES: ${item.lines}`);
    if (item.rows !== undefined) extraData.push(`CSV ROWS: ${item.rows} · COLS: ${(item.columns || []).join(', ')}`);
    if (item.structure) extraData.push(`SCHEMA: ${item.structure}`);
    if (item.symbols?.length) extraData.push(`SYMBOLS: ${item.symbols.slice(0, 10).join(', ')}`);
    if (item.chapters?.length) extraData.push(`CHAPTERS:\n${item.chapters.slice(0, 6).map((c) => `  ${c.time} ${c.label}`).join('\n')}`);
    if (item.findings?.length) {
      extraData.push(item.findings.map((f) => `[${f.source}] ${f.title}\n${f.snippet}`).join('\n\n').slice(0, 900));
    } else if (item.transcript) {
      extraData.push(`TRANSCRIPT:\n${item.transcript.slice(0, 750)}`);
    } else if (item.description || item.excerpt) {
      extraData.push(`EXTRACTED DATA:\n${(item.description || item.excerpt).slice(0, 750)}`);
    }

    return `
      <header class="holo-bar" title="Drag anywhere — or drop onto the cyan arc core to lock into memory">
        <span class="holo-kind">${esc((item.kind || 'DATA').toUpperCase())}</span>
        <strong class="holo-title">${esc(item.title || 'Spatial Artifact')}</strong>
        <div class="holo-bar-btns">
          <input type="range" class="holo-alpha" min="45" max="100" value="96" title="Adjust X-Ray transparency" aria-label="Window transparency">
          <button type="button" class="holo-btn holo-xray-btn" aria-pressed="true" title="Toggle transparent X-Ray data layer">X-Ray</button>
          <button type="button" class="holo-btn holo-ask-btn" title="Interrogate Majoris about this artifact">Ask</button>
          <button type="button" class="holo-btn holo-close" aria-label="Close">×</button>
        </div>
      </header>
      ${visual}
      <div class="holo-xray-layer">
        ${kwHtml ? `<div class="kw-row">${kwHtml}</div>` : ''}
        <pre class="xray-pre">${esc(extraData.join('\n'))}</pre>
      </div>
    `;
  }
}

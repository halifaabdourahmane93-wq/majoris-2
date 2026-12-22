// MAJORIS 2.0 — Iron Man Spatial Gesture-Driven Floating Holographic Projections.
// Every window is a translucent holographic pane you can:
//   - Drag freely across the 360° dark space with finger or mouse
//   - Drag DIRECTLY ONTO THE CENTRAL ARC-CORE to trigger holographic transposition & Q&A!
//   - Toggle transparent X-Ray Data Overlay mode (see raw metadata, transcripts, keywords, palettes)
//   - Scale with mouse wheel / pinch or close cleanly

let zTop = 30;

export class SpatialStage {
  constructor({ host, arcCore, onDropToCore, onAskItem }) {
    this.host = host;
    this.arcCore = arcCore;
    this.onDropToCore = onDropToCore;
    this.onAskItem = onAskItem;
    this.windows = new Map();
    this.spawnCount = 0;
  }

  spawnProjection(item, { x = null, y = null, xrayOpen = true } = {}) {
    const id = `holo_${++this.spawnCount}`;
    const el = document.createElement('section');
    el.className = `holo-win holo-win--${item.kind || 'document'}${xrayOpen ? ' is-xray' : ''}`;
    el.dataset.holoId = id;
    el.style.zIndex = String(++zTop);

    // Position smartly around the central Arc-Core without blocking it!
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isMobile = vw < 760;
    const winW = isMobile ? Math.min(340, vw - 24) : 370;
    const defaultX = isMobile
      ? Math.round((vw - winW) / 2)
      : (this.spawnCount % 2 === 1 ? 26 : Math.max(26, vw - winW - 26));
    const defaultY = isMobile
      ? 78
      : Math.min(vh - 340, 84 + ((this.spawnCount - 1) % 3) * 34);

    const pos = { x: x ?? defaultX, y: y ?? defaultY, scale: 1 };
    el.style.inlineSize = `${winW}px`;
    el.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${pos.scale})`;

    el.innerHTML = this.#renderBody(item);

    // Controls inside the holographic projection
    el.querySelector('.holo-close').addEventListener('click', () => {
      el.remove();
      this.windows.delete(id);
    });
    const xrayBtn = el.querySelector('.holo-xray-btn');
    xrayBtn.addEventListener('click', () => {
      const open = el.classList.toggle('is-xray');
      xrayBtn.setAttribute('aria-pressed', String(open));
    });
    const askBtn = el.querySelector('.holo-ask-btn');
    askBtn.addEventListener('click', () => this.onAskItem?.(item));

    // Finger & Mouse Spatial Dragging + Drag-onto-Arc-Core Transposition Gesture!
    const handle = el.querySelector('.holo-bar');
    let drag = null;
    handle.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      handle.setPointerCapture(e.pointerId);
      el.style.zIndex = String(++zTop);
      el.classList.add('is-dragging');
      drag = { startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y };
    });

    handle.addEventListener('pointermove', (e) => {
      if (!drag) return;
      pos.x = Math.max(8, Math.min(window.innerWidth - 90, drag.origX + (e.clientX - drag.startX)));
      pos.y = Math.max(58, Math.min(window.innerHeight - 90, drag.origY + (e.clientY - drag.startY)));
      el.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${pos.scale})`;
      const overCore = this.arcCore.isInsideCore(e.clientX, e.clientY, 1.4);
      el.classList.toggle('over-core', overCore);
      this.arcCore.setDropTarget(overCore);
    });

    const endDrag = (e) => {
      if (!drag) return;
      const overCore = this.arcCore.isInsideCore(e.clientX, e.clientY, 1.4);
      drag = null;
      el.classList.remove('is-dragging', 'over-core');
      this.arcCore.setDropTarget(false);
      if (overCore) {
        // Snap gently off-center so the transposed X-Ray floats beside the pulsing Arc-Core
        pos.x = window.innerWidth < 760 ? 12 : 28;
        pos.y = 86;
        el.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) scale(1)`;
        el.classList.add('is-xray');
        xrayBtn.setAttribute('aria-pressed', 'true');
        this.onDropToCore?.(item);
      }
    };
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);

    // Wheel zoom on header for spatial scale
    handle.addEventListener('wheel', (e) => {
      e.preventDefault();
      pos.scale = Math.max(0.75, Math.min(1.3, pos.scale - e.deltaY * 0.0006));
      el.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${pos.scale})`;
    }, { passive: false });

    el.addEventListener('pointerdown', () => { el.style.zIndex = String(++zTop); });

    this.host.append(el);
    this.windows.set(id, { el, item, pos });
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
    } else if (item.kind === 'image' && item.dataUrl) {
      const swatches = (item.palette || []).map((hex) => `<span class="pal-dot" style="background:${hex}" title="${hex}"></span>`).join('');
      visual = `
        <div class="holo-media holo-media--img">
          <img src="${item.dataUrl}" alt="${esc(item.title)}">
          <div class="pal-bar">${swatches}<span>${item.width}×${item.height}px · Lum ${item.meanLuminance}</span></div>
        </div>`;
    } else if (item.kind === 'github' && item.stats) {
      visual = `
        <div class="holo-kpis">
          <div><span>Stars</span><strong>${item.stats.stars}</strong></div>
          <div><span>Forks</span><strong>${item.stats.forks}</strong></div>
          <div><span>Lang</span><strong>${esc(item.stats.language)}</strong></div>
          <div><span>Issues</span><strong>${item.stats.issues}</strong></div>
        </div>`;
    }

    const kwHtml = (item.keywords || [])
      .slice(0, 6)
      .map((k) => `<span class="kw-chip">${esc(k.word)}</span>`)
      .join('');

    const extraData = [];
    if (item.author) extraData.push(`CREATOR: ${item.author}`);
    if (item.wordCount) extraData.push(`TOKENS/WORDS: ${item.wordCount}`);
    if (item.lines) extraData.push(`LINES: ${item.lines}`);
    if (item.rows !== undefined) extraData.push(`CSV ROWS: ${item.rows} · COLS: ${(item.columns || []).join(', ')}`);
    if (item.structure) extraData.push(`SCHEMA: ${item.structure}`);
    if (item.symbols?.length) extraData.push(`SYMBOLS: ${item.symbols.slice(0, 10).join(', ')}`);
    if (item.chapters?.length) extraData.push(`CHAPTERS:\n${item.chapters.slice(0, 6).map((c) => `  ${c.time} ${c.label}`).join('\n')}`);
    if (item.transcript) extraData.push(`TRANSCRIPT:\n${item.transcript.slice(0, 700)}`);
    else if (item.description || item.excerpt) extraData.push(`DATA STREAM:\n${(item.description || item.excerpt).slice(0, 700)}`);

    return `
      <header class="holo-bar" title="Drag anywhere — or drop onto the Majoris Core to transpose & query">
        <span class="holo-kind">${esc((item.kind || 'DATA').toUpperCase())}</span>
        <strong class="holo-title">${esc(item.title || 'Projection')}</strong>
        <div class="holo-bar-btns">
          <button type="button" class="holo-btn holo-xray-btn" aria-pressed="true" title="Toggle transparent X-Ray data layer">X-Ray</button>
          <button type="button" class="holo-btn holo-ask-btn" title="Query Majoris about this artifact">Ask</button>
          <button type="button" class="holo-btn holo-close" aria-label="Close projection">✕</button>
        </div>
      </header>
      ${visual}
      <div class="holo-xray-layer">
        <div class="kw-row">${kwHtml}</div>
        <pre class="xray-pre">${esc(extraData.join('\n'))}</pre>
      </div>
    `;
  }
}

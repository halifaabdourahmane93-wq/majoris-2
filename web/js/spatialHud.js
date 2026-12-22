// MAJORIS 2.0 — Spatial Gesture-Driven Floating Artifact Windows.
// Every frosted-obsidian pane can be:
//   - Dragged freely across the spatial canvas with touch or mouse
//   - Dropped directly onto the central 3D neural core to lock X-Ray analysis into memory
//   - Toggled between compact preview and transparent X-Ray data inspection
//   - Scaled smoothly via scroll wheel on the header bar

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

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isMobile = vw < 760;
    const winW = isMobile ? Math.min(342, vw - 24) : 374;
    const defaultX = isMobile
      ? Math.round((vw - winW) / 2)
      : (this.spawnCount % 2 === 1 ? 24 : Math.max(24, vw - winW - 24));
    const defaultY = isMobile
      ? 112
      : Math.min(vh - 350, 78 + ((this.spawnCount - 1) % 3) * 32);

    const pos = { x: x ?? defaultX, y: y ?? defaultY, scale: 1 };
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
    const askBtn = el.querySelector('.holo-ask-btn');
    askBtn.addEventListener('click', () => this.onAskItem?.(item));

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
        pos.x = window.innerWidth < 760 ? 12 : 24;
        pos.y = 82;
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
      pos.scale = Math.max(0.76, Math.min(1.28, pos.scale - e.deltaY * 0.0006));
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
      <header class="holo-bar" title="Drag anywhere — or drop onto the central core to transpose into memory">
        <span class="holo-kind">${esc((item.kind || 'DATA').toUpperCase())}</span>
        <strong class="holo-title">${esc(item.title || 'Spatial Artifact')}</strong>
        <div class="holo-bar-btns">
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

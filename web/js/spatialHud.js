// MAJORIS 2.0 — Spatial Gesture-Driven Holographic HUD & True Dual-Layer X-Ray Peel.
// Features:
//   - Collision-aware spawn placement clear of Arc Core, orbital callouts, and HUD rails
//   - Full-surface 2-finger pinch-to-scale (0.65x..1.6x) & 2-finger twist rotation (-25..+25 deg)
//   - Double-tap header & badge transform reset, 1-finger/mouse drag with flick inertia, wheel zoom
//   - True Dual-Layer X-Ray Peel (front .holo-media-layer peels/fades while back .holo-xray-layer stays opacity: 1)
//   - Interactive CSV filter/sort, collapsible <details> JSON tree, clickable YouTube chapter seekTo,
//     code outline, PDF page switcher, sanitized palette swatches & EXIF metadata
//   - Strict XSS/URL sanitization, URL.revokeObjectURL lifecycle hygiene, crisp monoline SVGs only

const MIN_SCALE = 0.65;
const MAX_SCALE = 1.6;
const MIN_ROTATION = -25;
const MAX_ROTATION = 25;
const MAX_DRAG_SPEED = 2.6;
const INTERACTIVE_SELECTOR = 'button, input, select, textarea, a, label, summary, [contenteditable="true"]';

const injectedDocs = new WeakSet();

const ICONS = Object.freeze({
  dockLeft:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1"/><line x1="6.5" y1="2.5" x2="6.5" y2="13.5"/></svg>',
  dockRight:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1"/><line x1="9.5" y1="2.5" x2="9.5" y2="13.5"/></svg>',
  pin:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 2.5h5l-.8 4.2 2 1.8v1.2H4.3V8.5l2-1.8-.8-4.2z"/><line x1="8" y1="9.7" x2="8" y2="14"/></svg>',
  minimize:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="3" y1="11.5" x2="13" y2="11.5"/></svg>',
  maximize:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="1"/></svg>',
  close:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><line x1="3.5" y1="3.5" x2="12.5" y2="12.5"/><line x1="12.5" y1="3.5" x2="3.5" y2="12.5"/></svg>',
  ask:
    '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="1.8"/></svg>',
  camera:
    '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 5.2h2.4l1.1-1.7h5l1.1 1.7H14v7.6H2V5.2z"/><circle cx="8" cy="9" r="2.2"/></svg>',
  play:
    '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><polygon points="4.5,3 13,8 4.5,13"/></svg>',
  external:
    '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 2.5h4v4"/><line x1="7" y1="9" x2="13.5" y2="2.5"/><path d="M12 8.8v4.7H2.5V4h4.7"/></svg>',
});

const SPATIAL_HUD_CSS = `
.holo-win {
  transform-origin: 50% 50%;
  display: flex;
  flex-direction: column;
  will-change: transform;
  touch-action: none;
}
:where(.holo-win) {
  background: rgba(1, 7, 15, 0.94);
  border: 1px solid var(--line, rgba(0, 229, 255, 0.24));
  color: var(--ink, #e8fbff);
  box-shadow: 0 20px 54px rgba(0, 0, 0, 0.78), 0 0 0 1px rgba(0, 229, 255, 0.08);
  font-family: var(--display, system-ui, sans-serif);
}
.holo-win.is-pinned {
  border-color: var(--ice, #7df9ff);
  box-shadow: 0 0 0 1px rgba(125, 249, 255, 0.35), 0 24px 60px rgba(0, 0, 0, 0.85);
}
.holo-win.is-minimized > .holo-peel-bar,
.holo-win.is-minimized > .holo-viewport,
.holo-win.is-minimized > .holo-foot {
  display: none;
}
.holo-win.is-dragging iframe,
.holo-win.is-transforming iframe {
  pointer-events: none;
}
.holo-win.is-resetting {
  transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
:where(.holo-bar) {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 9px;
  border-block-end: 1px solid var(--line, rgba(0, 229, 255, 0.16));
  background: rgba(0, 229, 255, 0.06);
  cursor: grab;
  touch-action: none;
}
:where(.holo-bar-btns) {
  display: flex;
  align-items: center;
  gap: 3px;
  margin-inline-start: auto;
}
:where(.holo-peel-bar) {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  border-block-end: 1px solid var(--line, rgba(0, 229, 255, 0.14));
  background: rgba(1, 10, 20, 0.92);
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 11px;
  touch-action: none;
}
.holo-peel-bar .holo-peel-slider {
  flex: 1 1 auto;
  inline-size: auto;
  min-inline-size: 72px;
  touch-action: pan-x;
  accent-color: var(--cyan, #00e5ff);
}
:where(.holo-peel-val) {
  min-inline-size: 36px;
  text-align: end;
  color: var(--ice, #7df9ff);
  font-variant-numeric: tabular-nums;
}
.holo-viewport {
  position: relative;
  display: grid;
  grid-template-columns: 1fr;
  grid-template-rows: 1fr;
  min-block-size: 210px;
  max-block-size: 360px;
  overflow: hidden;
  background: rgba(1, 7, 15, 0.88);
}
.holo-win.is-maximized > .holo-viewport {
  flex: 1 1 auto;
  max-block-size: none;
  min-block-size: 0;
}
.holo-viewport > .holo-xray-layer {
  grid-area: 1 / 1;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  opacity: 1;
  overflow-y: auto;
  padding: 10px 12px;
  background: rgba(1, 8, 16, 0.94);
  touch-action: pan-y;
  min-block-size: 0;
  border-block-start: 0;
}
.holo-viewport > .holo-media-layer {
  grid-area: 1 / 1;
  z-index: 2;
  display: flex;
  flex-direction: column;
  justify-content: center;
  overflow: hidden;
  background: rgba(1, 7, 15, 0.94);
  touch-action: none;
  min-block-size: 0;
}
:where(.holo-media) {
  display: flex;
  flex-direction: column;
  inline-size: 100%;
  block-size: 100%;
}
:where(.holo-media--yt iframe),
:where(.holo-media--video video),
:where(.holo-media--img img) {
  inline-size: 100%;
  block-size: 100%;
  max-block-size: 340px;
  border: 0;
  object-fit: contain;
  background: #01070f;
}
:where(.holo-media--audio) {
  padding: 20px 14px;
  align-items: center;
  justify-content: center;
}
:where(.holo-media--audio audio) {
  inline-size: 100%;
}
:where(.holo-cover-card) {
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: var(--ink, #e8fbff);
}
:where(.holo-cover-sub) {
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 11px;
  color: var(--ice, #7df9ff);
  opacity: 0.85;
}
:where(.holo-cover-sum) {
  font-size: 12px;
  line-height: 1.45;
  color: rgba(232, 251, 255, 0.86);
}
:where(.holo-foot) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-block-start: 1px solid var(--line, rgba(0, 229, 255, 0.16));
  background: rgba(1, 9, 18, 0.95);
  touch-action: none;
}
:where(.holo-foot-actions) {
  display: flex;
  align-items: center;
  gap: 6px;
}
:where(.holo-btn) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 3px 6px;
  border: 1px solid rgba(0, 229, 255, 0.28);
  background: rgba(0, 229, 255, 0.06);
  color: var(--ice, #7df9ff);
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 11px;
  cursor: pointer;
}
:where(.holo-btn[aria-pressed="true"]) {
  border-color: var(--cyan, #00e5ff);
  background: rgba(0, 229, 255, 0.22);
  color: #e8fbff;
}
:where(.holo-kpis) {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(84px, 1fr));
  gap: 6px;
}
:where(.holo-kpi-card) {
  padding: 5px 7px;
  border: 1px solid rgba(0, 229, 255, 0.18);
  background: rgba(0, 229, 255, 0.04);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
:where(.holo-kpi-card span) {
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: rgba(125, 249, 255, 0.72);
}
:where(.holo-kpi-card strong) {
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 12px;
  color: var(--ink, #e8fbff);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:where(.holo-csv-toolbar) {
  display: flex;
  align-items: center;
  gap: 8px;
}
:where(.holo-csv-search) {
  flex: 1 1 auto;
  padding: 4px 8px;
  border: 1px solid rgba(0, 229, 255, 0.28);
  background: rgba(1, 7, 15, 0.9);
  color: var(--ink, #e8fbff);
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 11px;
}
:where(.holo-csv-count) {
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 10px;
  color: var(--ice, #7df9ff);
  white-space: nowrap;
}
:where(.holo-csv-wrap) {
  overflow-x: auto;
  border: 1px solid rgba(0, 229, 255, 0.16);
}
:where(.holo-csv-table) {
  inline-size: 100%;
  border-collapse: collapse;
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 11px;
}
:where(.holo-csv-table th) {
  text-align: start;
  padding: 4px 6px;
  border-block-end: 1px solid rgba(0, 229, 255, 0.22);
  background: rgba(0, 229, 255, 0.08);
  color: var(--ice, #7df9ff);
  cursor: pointer;
  user-select: none;
  white-space: nowrap;
}
:where(.holo-csv-table td) {
  padding: 3px 6px;
  border-block-end: 1px solid rgba(0, 229, 255, 0.08);
  color: rgba(232, 251, 255, 0.88);
  max-inline-size: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:where(.holo-chapters) {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
:where(.holo-chapter-btn) {
  display: flex;
  align-items: center;
  gap: 7px;
  inline-size: 100%;
  padding: 4px 7px;
  text-align: start;
  border: 1px solid rgba(0, 229, 255, 0.16);
  background: rgba(0, 229, 255, 0.04);
  color: var(--ink, #e8fbff);
  font-size: 11px;
  cursor: pointer;
}
:where(.holo-chapter-btn[aria-current="true"]) {
  border-color: var(--cyan, #00e5ff);
  background: rgba(0, 229, 255, 0.18);
}
:where(.holo-chapter-time) {
  font-family: var(--mono, ui-monospace, monospace);
  color: var(--cyan, #00e5ff);
}
:where(.holo-json-tree) {
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 11px;
  line-height: 1.4;
}
:where(.holo-json-tree details) {
  padding-inline-start: 10px;
}
:where(.holo-json-tree summary) {
  cursor: pointer;
  color: var(--ice, #7df9ff);
}
:where(.holo-pdf-controls) {
  display: flex;
  align-items: center;
  gap: 6px;
}
:where(.holo-pdf-select) {
  flex: 1 1 auto;
  padding: 3px 6px;
  border: 1px solid rgba(0, 229, 255, 0.25);
  background: rgba(1, 7, 15, 0.9);
  color: var(--ink, #e8fbff);
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 11px;
}
:where(.holo-swatches) {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
:where(.holo-swatch-btn) {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 7px;
  border: 1px solid rgba(0, 229, 255, 0.2);
  background: rgba(1, 7, 15, 0.85);
  color: var(--ink, #e8fbff);
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 10px;
  cursor: pointer;
}
:where(.holo-swatch-dot) {
  inline-size: 10px;
  block-size: 10px;
  border: 1px solid rgba(255, 255, 255, 0.35);
}
:where(.holo-exif-grid) {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
  gap: 5px;
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 11px;
}
:where(.holo-section-label) {
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--amber, #ffb300);
}
:where(.holo-ext-link) {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--cyan, #00e5ff);
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 11px;
  text-decoration: none;
}
:where(.xray-pre) {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 11px;
  line-height: 1.45;
  color: rgba(232, 251, 255, 0.9);
}
@media (max-width: 760px) {
  .holo-btn {
    min-block-size: 30px;
    min-inline-size: 30px;
  }
  .holo-viewport {
    max-block-size: calc(100dvh - 280px);
  }
}
`;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

// ============================================================================
// Exported Pure Security Sanitizers & Helpers
// ============================================================================

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

const ALLOWED_BLOB_RE = /^blob:(?:https?:\/\/[^\s"'<>]+|null\/[^\s"'<>]+|nodedata:[0-9a-f-]+)$/i;
const ALLOWED_DATA_RE =
  /^data:(?:image\/(?:png|jpeg|jpg|webp|gif|avif|bmp)|audio\/(?:mpeg|mp3|wav|ogg|webm|mp4|aac|flac)|video\/(?:mp4|webm|ogg));base64,[A-Za-z0-9+/=\s]+$/i;

export function sanitizeUrl(rawUrl, { allowData = false, allowBlob = true, allowedHosts = null } = {}) {
  if (typeof rawUrl !== 'string') return '';
  const cleaned = rawUrl.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!cleaned) return '';

  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    return '';
  }

  const proto = parsed.protocol.toLowerCase();
  if (proto === 'http:' || proto === 'https:') {
    if (Array.isArray(allowedHosts) && allowedHosts.length > 0) {
      if (proto !== 'https:') return '';
      const host = parsed.hostname.toLowerCase();
      if (!allowedHosts.some((h) => String(h).toLowerCase() === host)) return '';
    }
    return parsed.href;
  }

  if (proto === 'blob:') {
    if (!allowBlob) return '';
    return ALLOWED_BLOB_RE.test(cleaned) ? cleaned : '';
  }

  if (proto === 'data:') {
    if (!allowData) return '';
    return ALLOWED_DATA_RE.test(cleaned) ? cleaned : '';
  }

  return '';
}

export function sanitizeCssColor(value) {
  const s = String(value ?? '').trim();
  if (/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s)) return s;
  const rgbMatch = s.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    if (r <= 255 && g <= 255 && b <= 255) return `rgb(${r}, ${g}, ${b})`;
  }
  return '';
}

function sanitizeKind(kind) {
  const k = String(kind ?? '').trim().toLowerCase();
  return /^[a-z0-9-]+$/.test(k) ? k : 'document';
}

export function parseTimestampToSeconds(ts) {
  if (typeof ts === 'number' && Number.isFinite(ts)) return Math.max(0, Math.floor(ts));
  const parts = String(ts || '').trim().split(':').map((p) => Number(p));
  if (!parts.length || parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) return Math.floor(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  if (parts.length === 2) return Math.floor(parts[0] * 60 + parts[1]);
  return Math.floor(parts[0]);
}

// ============================================================================
// Exported Pure Spatial Physics & Placement Math
// ============================================================================

export function normalizeAngleDelta(deltaRad) {
  const d = Number(deltaRad);
  if (!Number.isFinite(d)) return 0;
  const twoPi = 2 * Math.PI;
  let rem = ((d + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
  if (rem <= -Math.PI) rem += twoPi;
  return rem;
}

export function clampTransform({ scale = 1, rotation = 0 } = {}) {
  const s = Number.isFinite(Number(scale)) ? Number(scale) : 1;
  const r = Number.isFinite(Number(rotation)) ? Number(rotation) : 0;
  return {
    scale: Number(clamp(s, MIN_SCALE, MAX_SCALE).toFixed(4)),
    rotation: Number(clamp(r, MIN_ROTATION, MAX_ROTATION).toFixed(2)),
  };
}

export function computePinchRotate(start, p1, p2) {
  const s = start || {};
  const sScale = Number.isFinite(Number(s.scale)) ? Number(s.scale) : 1;
  const sRot = Number.isFinite(Number(s.rotation)) ? Number(s.rotation) : 0;
  const sDist = Math.max(10, Number.isFinite(Number(s.dist)) ? Number(s.dist) : 100);
  const sAngle = Number.isFinite(Number(s.angle)) ? Number(s.angle) : 0;
  const sMidX = Number.isFinite(Number(s.midX)) ? Number(s.midX) : 0;
  const sMidY = Number.isFinite(Number(s.midY)) ? Number(s.midY) : 0;
  const sx = Number.isFinite(Number(s.x)) ? Number(s.x) : 0;
  const sy = Number.isFinite(Number(s.y)) ? Number(s.y) : 0;

  const p1x = Number.isFinite(Number(p1?.x)) ? Number(p1.x) : sMidX;
  const p1y = Number.isFinite(Number(p1?.y)) ? Number(p1.y) : sMidY;
  const p2x = Number.isFinite(Number(p2?.x)) ? Number(p2.x) : sMidX;
  const p2y = Number.isFinite(Number(p2?.y)) ? Number(p2.y) : sMidY;

  const dx = p2x - p1x;
  const dy = p2y - p1y;
  const rawDist = Math.hypot(dx, dy);
  const dist = Math.max(10, rawDist);
  const angle = rawDist < 1e-3 ? sAngle : Math.atan2(dy, dx);
  const deltaDeg = (normalizeAngleDelta(angle - sAngle) * 180) / Math.PI;
  const midX = (p1x + p2x) * 0.5;
  const midY = (p1y + p2y) * 0.5;
  const { scale, rotation } = clampTransform({
    scale: sScale * (dist / sDist),
    rotation: sRot + deltaDeg,
  });
  return {
    scale,
    rotation,
    x: sx + (midX - sMidX),
    y: sy + (midY - sMidY),
  };
}

export function clampWindowPosition(x, y, winW, winH, viewportW, viewportH) {
  const vw = Math.max(320, Number.isFinite(Number(viewportW)) ? Number(viewportW) : 1280);
  const vh = Math.max(320, Number.isFinite(Number(viewportH)) ? Number(viewportH) : 720);
  const w = Math.max(180, Number.isFinite(Number(winW)) ? Number(winW) : 368);
  const minX = w <= vw - 16 ? 8 : Math.min(8, -(w - 96));
  const maxX = Math.max(minX, vw - Math.min(w, 120));
  const minY = 58;
  const maxY = Math.max(minY, vh - 96);

  const safeX = Number.isFinite(Number(x)) ? Number(x) : minX;
  const safeY = Number.isFinite(Number(y)) ? Number(y) : minY;
  const cx = clamp(safeX, minX, maxX);
  const cy = clamp(safeY, minY, maxY);
  return {
    x: cx,
    y: cy,
    hitX: cx !== safeX,
    hitY: cy !== safeY,
  };
}

export function stepInertia({ x, y, vx, vy }, dtMs, { winW, winH, viewportW, viewportH }) {
  const dt = clamp(Number.isFinite(Number(dtMs)) ? Number(dtMs) : 16, 1, 34);
  const safeX = Number.isFinite(Number(x)) ? Number(x) : 0;
  const safeY = Number.isFinite(Number(y)) ? Number(y) : 0;
  const safeVx = Number.isFinite(Number(vx)) ? Number(vx) : 0;
  const safeVy = Number.isFinite(Number(vy)) ? Number(vy) : 0;
  const decay = Math.exp(-0.0045 * dt);
  const nextX = safeX + safeVx * dt;
  const nextY = safeY + safeVy * dt;
  const clamped = clampWindowPosition(nextX, nextY, winW, winH, viewportW, viewportH);

  let nvx = clamped.hitX ? -safeVx * 0.25 : safeVx;
  let nvy = clamped.hitY ? -safeVy * 0.25 : safeVy;
  nvx *= decay;
  nvy *= decay;

  const done = !Number.isFinite(nvx) || !Number.isFinite(nvy) || Math.hypot(nvx, nvy) < 0.025;
  return {
    x: clamped.x,
    y: clamped.y,
    vx: done ? 0 : nvx,
    vy: done ? 0 : nvy,
    done,
  };
}

function intersectionArea(a, b) {
  if (!a || !b) return 0;
  const xOverlap = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const yOverlap = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return xOverlap * yOverlap;
}

export function computeSpawnPosition({
  viewportW = 1440,
  viewportH = 900,
  winW = null,
  winH = 388,
  existingRects = [],
  coreBounds = null,
  spawnIndex = 0,
} = {}) {
  const vw = Math.max(320, Number(viewportW) || 1440);
  const vh = Math.max(400, Number(viewportH) || 900);

  // Mobile full-width docked placement (<= 760px)
  if (vw <= 760) {
    const width = Math.max(260, vw - 20);
    const height = Math.min(winH || 360, Math.max(220, vh - 236));
    const stagger = (existingRects.length % 4) * 16;
    const y = clamp(114 + stagger, 72, Math.max(72, vh - height - 116));
    return { x: 10, y: Math.round(y), width, height, docked: 'mobile' };
  }

  const isDesktop = vw >= 1180;
  const width = winW || (isDesktop ? Math.min(392, Math.max(336, Math.round(vw * 0.25))) : Math.min(380, vw - 32));
  const height = winH || 388;
  const minY = 72;
  const maxY = Math.max(minY, vh - 116 - height);
  const midY = Math.round((minY + maxY) * 0.5);

  const rightPanelW = isDesktop ? 20 + Math.min(416, vw * 0.31) : 0;
  const leftEdge = isDesktop ? 294 : 16;
  const rightEdge = isDesktop ? vw - rightPanelW - 10 : vw - 16;
  const openW = Math.max(360, vw - (isDesktop ? 288 : 0) - rightPanelW);

  const cx = coreBounds?.cx ?? (isDesktop ? Math.round(288 + openW * 0.5) : Math.round(vw * 0.5));
  const cy = coreBounds?.cy ?? Math.round(vh * (isDesktop ? 0.465 : 0.31));
  const baseR =
    coreBounds?.baseR ??
    (isDesktop
      ? clamp(Math.min(openW * 0.245, vh * 0.195), 106, 158)
      : clamp(Math.min(vw, vh) * 0.145, 66, 108));

  const coreInnerRect = {
    x: cx - baseR * 1.15,
    y: cy - baseR * 1.15,
    width: baseR * 2.3,
    height: baseR * 2.3,
  };
  const calloutRect = {
    x: cx - baseR * 1.65,
    y: cy - baseR * 1.35,
    width: baseR * 3.3,
    height: baseR * 2.7,
  };
  const leftRailRect = isDesktop ? { x: 0, y: 0, width: 288, height: vh } : null;
  const rightHudRect = isDesktop ? { x: vw - rightPanelW, y: 0, width: rightPanelW, height: vh } : null;

  const minX = 12;
  const maxX = Math.max(minX, vw - width - 12);
  const clampCand = (x, y, side) => ({
    x: clamp(x, minX, maxX),
    y: clamp(y, minY, maxY),
    width,
    height,
    side,
  });

  const leftAnchor = leftEdge;
  const rightAnchor = rightEdge - width;
  const outerLeft = cx - baseR * 1.55 - width - 12;
  const outerRight = cx + baseR * 1.55 + 12;

  const candidates = [
    clampCand(leftAnchor, minY, 'left'),
    clampCand(rightAnchor, minY, 'right'),
    clampCand(leftAnchor, maxY, 'left'),
    clampCand(rightAnchor, maxY, 'right'),
    clampCand(leftAnchor, midY, 'left'),
    clampCand(rightAnchor, midY, 'right'),
    clampCand(outerLeft, minY, 'left'),
    clampCand(outerRight, minY, 'right'),
    clampCand(outerLeft, maxY, 'left'),
    clampCand(outerRight, maxY, 'right'),
    clampCand(minX, minY, 'left'),
    clampCand(maxX, maxY, 'right'),
    clampCand(minX, maxY, 'left'),
    clampCand(maxX, minY, 'right'),
    clampCand(leftAnchor + 32, minY + 28, 'left'),
    clampCand(rightAnchor - 32, minY + 28, 'right'),
    clampCand(leftAnchor + 64, minY + 56, 'left'),
    clampCand(rightAnchor - 64, minY + 56, 'right'),
    clampCand(leftAnchor + 32, maxY - 28, 'left'),
    clampCand(rightAnchor - 32, maxY - 28, 'right'),
    clampCand(leftAnchor + 96, minY + 84, 'left'),
    clampCand(rightAnchor - 96, minY + 84, 'right'),
    clampCand(leftAnchor + 48, midY + 24, 'left'),
    clampCand(rightAnchor - 48, midY - 24, 'right'),
  ];

  const preferredSide = spawnIndex % 2 === 0 ? 'left' : 'right';
  let best = candidates[0];
  let bestScore = Infinity;

  for (const cand of candidates) {
    let score = 0;
    for (const ex of existingRects) {
      score += intersectionArea(cand, ex) * 10.0;
      if (Math.hypot(cand.x - ex.x, cand.y - ex.y) < 26) {
        score += 60000;
      }
    }
    // Strongly keep the Arc Core center unobstructed on desktop
    const coversCoreCenter =
      cx >= cand.x && cx <= cand.x + cand.width && cy >= cand.y && cy <= cand.y + cand.height;
    if (coversCoreCenter) score += 2_000_000;
    score += intersectionArea(cand, coreInnerRect) * 18.0;
    score += intersectionArea(cand, calloutRect) * 2.4;
    if (leftRailRect) score += intersectionArea(cand, leftRailRect) * 4.5;
    if (rightHudRect) score += intersectionArea(cand, rightHudRect) * 4.5;
    if (cand.side !== preferredSide) score += 150;
    score += cand.y * 0.05;

    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return {
    x: Math.round(best.x),
    y: Math.round(best.y),
    width,
    height,
    docked: null,
  };
}

export function computePeelStyles(peelPct, mode = 'fade') {
  const pct = clamp(Math.round(Number(peelPct) || 0), 0, 100);
  const normalizedMode = mode === 'curtain' || mode === 'wipe' ? 'curtain' : 'fade';
  const isPeeled = pct <= 20;

  if (normalizedMode === 'curtain') {
    return {
      pct,
      mode: normalizedMode,
      isPeeled,
      xrayOpacity: '1',
      mediaOpacity: pct === 0 ? '0' : '1',
      mediaClipPath: pct >= 100 ? 'none' : `inset(0 0 ${100 - pct}% 0)`,
      mediaPointerEvents: isPeeled ? 'none' : 'auto',
    };
  }

  return {
    pct,
    mode: normalizedMode,
    isPeeled,
    xrayOpacity: '1',
    mediaOpacity: String(Number((pct / 100).toFixed(2))),
    mediaClipPath: 'none',
    mediaPointerEvents: isPeeled ? 'none' : 'auto',
  };
}

// ============================================================================
// Artifact Normalizer for Dual Legacy & M4/M5 Compatibility
// ============================================================================

export function normalizeArtifact(raw = {}) {
  const item = raw && typeof raw === 'object' ? raw : {};
  const kind = sanitizeKind(item.kind);
  const title = String(item.title || 'Spatial Artifact').trim() || 'Spatial Artifact';
  const subtitle = String(item.subtitle || item.author || '').trim();
  const sd = item.structuredData && typeof item.structuredData === 'object' ? item.structuredData : {};

  // Safe URLs
  const url = sanitizeUrl(item.url || '', { allowData: false, allowBlob: false });
  const mediaUrl = sanitizeUrl(item.mediaUrl || '', { allowData: false, allowBlob: true });
  const dataUrl = sanitizeUrl(item.dataUrl || '', { allowData: true, allowBlob: true });

  // Safe YouTube embed URL enforcing strict /embed/<11-char-id> path and enablejsapi=1
  let embedUrl = '';
  const rawEmbed = item.embedUrl
    || (item.ytId && /^[A-Za-z0-9_-]{11}$/.test(item.ytId)
      ? `https://www.youtube-nocookie.com/embed/${item.ytId}?enablejsapi=1&rel=0`
      : '');
  if (rawEmbed) {
    const safeYt = sanitizeUrl(rawEmbed, {
      allowData: false,
      allowBlob: false,
      allowedHosts: ['www.youtube-nocookie.com', 'youtube-nocookie.com'],
    });
    if (safeYt) {
      try {
        const u = new URL(safeYt);
        const pathMatch = u.pathname.match(/^\/embed\/([A-Za-z0-9_-]{11})$/);
        if (pathMatch) {
          embedUrl = `https://www.youtube-nocookie.com/embed/${pathMatch[1]}?enablejsapi=1&rel=0`;
        }
      } catch {
        embedUrl = '';
      }
    }
  }

  // KPIs
  let kpis = Array.isArray(item.kpis)
    ? item.kpis
        .filter((k) => k && k.label && k.value !== undefined)
        .map((k) => ({ label: String(k.label), value: String(k.value) }))
        .slice(0, 6)
    : [];
  if (!kpis.length) {
    if (item.stats && typeof item.stats === 'object') {
      const labels = kind === 'arxiv'
        ? [['Date', item.stats.stars], ['Authors', item.stats.forks], ['Field', item.stats.language], ['arXiv ID', item.stats.issues]]
        : [['Stars', item.stats.stars], ['Forks', item.stats.forks], ['Language', item.stats.language], ['Issues', item.stats.issues]];
      for (const [label, value] of labels) {
        if (value !== undefined && value !== '') kpis.push({ label, value: String(value) });
      }
    }
    if (item.width && item.height) kpis.push({ label: 'Resolution', value: `${item.width}x${item.height}` });
    if (Number.isFinite(item.meanLuminance) && item.meanLuminance > 0) {
      kpis.push({ label: 'Luminance', value: `${item.meanLuminance}/255` });
    }
    if (item.rows !== undefined) kpis.push({ label: 'Rows', value: String(item.rows) });
    if (item.lines !== undefined) kpis.push({ label: 'Lines', value: String(item.lines) });
    if (item.wordCount) kpis.push({ label: 'Words', value: String(item.wordCount) });
    kpis = kpis.slice(0, 6);
  }

  // Chapters
  const rawChapters = Array.isArray(sd.chapters)
    ? sd.chapters
    : Array.isArray(item.chapters)
      ? item.chapters
      : [];
  const chapters = rawChapters
    .map((c) => {
      if (!c || typeof c !== 'object') return null;
      const time = String(c.time ?? '0:00');
      const seconds = Number.isFinite(c.seconds) ? Math.max(0, Math.floor(c.seconds)) : parseTimestampToSeconds(time);
      const label = String(c.label ?? '').trim();
      return label ? { time, seconds, label } : null;
    })
    .filter(Boolean);

  // CSV
  let csv = sd.csv || null;
  if (!csv && kind === 'csv' && Array.isArray(item.columns)) {
    csv = { headers: item.columns, rows: [], previewRows: [], columns: [], rowCount: item.rows || 0 };
  }

  // JSON
  let json = sd.json || null;
  if (!json && kind === 'json') {
    const candidate = item.extractedText || item.excerpt || '';
    try {
      const parsed = JSON.parse(candidate);
      json = { valid: true, tree: parsed, rootType: Array.isArray(parsed) ? 'array' : typeof parsed };
    } catch { /* ignore */ }
  }

  // Code
  let code = sd.code || null;
  if (!code && (Array.isArray(item.symbols) && item.symbols.length)) {
    code = {
      language: 'code',
      lineCount: item.lines || 0,
      symbols: item.symbols,
      functions: item.symbols,
      classes: [],
      imports: [],
      exports: [],
      symbolDetails: [],
    };
  }

  // PDF pages
  const pdfPages = Array.isArray(sd.pdfPages) ? sd.pdfPages : [];

  // Palette (sanitized!)
  const rawPalette = Array.isArray(sd.palette) ? sd.palette : Array.isArray(item.palette) ? item.palette : [];
  const palette = rawPalette
    .map((entry) => {
      const rawHex = typeof entry === 'string' ? entry : entry?.hex;
      const safeColor = sanitizeCssColor(rawHex);
      if (!safeColor) return null;
      const ratio = typeof entry === 'object' && Number.isFinite(entry.ratio) ? entry.ratio : null;
      return { hex: safeColor, ratio };
    })
    .filter(Boolean);

  const exif = sd.exif || item.exif || null;
  const github = sd.github || null;
  const markdown = sd.markdown || null;

  const tags = Array.isArray(item.tags) && item.tags.length
    ? item.tags.map((t) => String(t)).filter(Boolean).slice(0, 10)
    : Array.isArray(item.keywords)
      ? item.keywords.map((k) => String(k?.word || '')).filter(Boolean).slice(0, 8)
      : [];

  const summary = String(item.summary || item.description || '').trim();
  const findingsText = Array.isArray(item.findings) && item.findings.length
    ? item.findings.map((f) => `[${f.source || 'web'}] ${f.title || ''}\n${f.snippet || ''}`).join('\n\n')
    : '';
  const extractedText = String(
    item.extractedText || item.transcript || findingsText || item.excerpt || summary || ''
  ).trim();

  const hasVisualMedia = Boolean(
    embedUrl ||
    mediaUrl ||
    dataUrl ||
    kind === 'youtube' ||
    kind === 'video' ||
    kind === 'audio' ||
    kind === 'image' ||
    kind === 'vision'
  );

  return {
    raw: item,
    kind,
    title,
    subtitle,
    url,
    mediaUrl,
    dataUrl,
    embedUrl,
    kpis,
    chapters,
    csv,
    json,
    code,
    pdfPages,
    pdfMeta: sd.pdfMeta || null,
    palette,
    exif,
    github,
    markdown,
    tags,
    summary,
    extractedText,
    hasVisualMedia,
  };
}

// ============================================================================
// Scoped <style data-majoris-spatial> Injector
// ============================================================================

function ensureSpatialStyles(doc) {
  if (!doc || !doc.head || injectedDocs.has(doc)) return;
  injectedDocs.add(doc);
  if (typeof doc.head.querySelector === 'function' && doc.head.querySelector('style[data-majoris-spatial]')) {
    return;
  }
  const styleEl = doc.createElement('style');
  styleEl.setAttribute('data-majoris-spatial', 'true');
  styleEl.textContent = SPATIAL_HUD_CSS;
  if (typeof doc.head.insertBefore === 'function' && doc.head.firstChild) {
    doc.head.insertBefore(styleEl, doc.head.firstChild);
  } else if (typeof doc.head.appendChild === 'function') {
    doc.head.appendChild(styleEl);
  } else if (typeof doc.head.append === 'function') {
    doc.head.append(styleEl);
  }
}

// ============================================================================
// Main SpatialHud Class (with SpatialStage Backward-Compat Alias)
// ============================================================================

export class SpatialHud {
  constructor({
    stageEl = null,
    host = null,
    arcCore = null,
    onFocus = null,
    onFocusItem = null,
    onClose = null,
    onQuery = null,
    onAskItem = null,
    onDropToCore = null,
    onTetherUpdate = null,
    onFrameCapture = null,
  } = {}) {
    this.stageEl = stageEl || host || (typeof document !== 'undefined' ? document.getElementById('spatial-stage') : null);
    this.host = this.stageEl;
    this.arcCore = arcCore;
    this.onFocus = onFocus || onFocusItem || null;
    this.onClose = onClose || null;
    this.onQuery = onQuery || onAskItem || null;
    this.onDropToCore = onDropToCore || null;
    this.onTetherUpdate = onTetherUpdate || null;
    this.onFrameCapture = onFrameCapture || null;

    this.windows = new Map();
    this.spawnCount = 0;
    this._zRegular = 30;
    this._zPinned = 900;
    this._activeId = null;
    this._activeTether = { x: 0, y: 0, id: null, active: false };

    const doc = this.#getDocument();
    if (doc) ensureSpatialStyles(doc);
  }

  #getDocument() {
    if (this.stageEl?.ownerDocument) return this.stageEl.ownerDocument;
    if (typeof document !== 'undefined') return document;
    return null;
  }

  #getWindowObj() {
    const doc = this.#getDocument();
    if (doc?.defaultView) return doc.defaultView;
    if (typeof window !== 'undefined') return window;
    return { innerWidth: 1440, innerHeight: 900 };
  }

  #isReducedMotion() {
    const winObj = this.#getWindowObj();
    try {
      return Boolean(winObj?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    } catch {
      return false;
    }
  }

  #emitTether(tether, { dragging = false } = {}) {
    this._activeTether = {
      x: Math.round(Number(tether?.x) || 0),
      y: Math.round(Number(tether?.y) || 0),
      id: tether?.id ?? null,
      active: Boolean(tether?.active),
    };
    this.onTetherUpdate?.({ ...this._activeTether });

    if (this.arcCore) {
      if (typeof this.arcCore.setTether === 'function') {
        this.arcCore.setTether(this._activeTether.active ? { ...this._activeTether } : null);
      } else if (typeof this.arcCore.setDragTether === 'function') {
        this.arcCore.setDragTether(
          this._activeTether.x,
          this._activeTether.y,
          Boolean(this._activeTether.active && dragging)
        );
      }
    }
  }

  #computeWindowCenter(win) {
    const h = win.minimized ? 44 : win.height || 320;
    return {
      x: win.x + win.width * 0.5,
      y: win.y + h * 0.35,
    };
  }

  #applyTransform(win) {
    win.el.style.transform = `translate3d(${Math.round(win.x)}px, ${Math.round(win.y)}px, 0) scale(${win.scale}) rotate(${win.rotation}deg)`;
    win.el.dataset.scale = win.scale.toFixed(2);
    win.el.dataset.rotation = String(Math.round(win.rotation));
    if (win.xfBadge) {
      win.xfBadge.textContent = `${win.scale.toFixed(2)}x · ${Math.round(win.rotation)} deg`;
    }
  }

  #cancelInertia(win) {
    if (win.inertiaRaf != null) {
      const winObj = this.#getWindowObj();
      if (typeof winObj?.cancelAnimationFrame === 'function') {
        winObj.cancelAnimationFrame(win.inertiaRaf);
      } else if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(win.inertiaRaf);
      }
      win.inertiaRaf = null;
    }
  }

  #addListener(win, target, event, handler, options) {
    if (!target || typeof target.addEventListener !== 'function') return;
    const opts = options && typeof options === 'object'
      ? { ...options, signal: win.abortCtrl?.signal }
      : win.abortCtrl?.signal
        ? { signal: win.abortCtrl.signal }
        : options;
    target.addEventListener(event, handler, opts);
    win.cleanups.push(() => {
      try {
        target.removeEventListener?.(event, handler, options);
      } catch { /* ignore */ }
    });
  }

  spawnProjection(item, opts = {}) {
    return this.spawn(item, opts);
  }

  spawn(item, opts = {}) {
    const doc = this.#getDocument();
    if (!this.stageEl || !doc) {
      throw new Error('SpatialHud.spawn requires a mounted stageEl container.');
    }
    ensureSpatialStyles(doc);

    const norm = normalizeArtifact(item);
    const id = `holo_${++this.spawnCount}`;
    const winObj = this.#getWindowObj();
    const vw = Number(opts.viewportW) || Number(winObj.innerWidth) || 1440;
    const vh = Number(opts.viewportH) || Number(winObj.innerHeight) || 900;

    const existingRects = [...this.windows.values()].map((w) => ({
      x: w.x,
      y: w.y,
      width: w.width,
      height: w.minimized ? 44 : w.height,
    }));

    const placed = computeSpawnPosition({
      viewportW: vw,
      viewportH: vh,
      winW: opts.width || null,
      winH: opts.height || 388,
      existingRects,
      coreBounds: opts.coreBounds || null,
      spawnIndex: this.spawnCount - 1,
    });

    const x = opts.x != null ? Number(opts.x) : placed.x;
    const y = opts.y != null ? Number(opts.y) : placed.y;
    const width = placed.width;
    const height = placed.height;

    const defaultPeel = norm.hasVisualMedia || norm.kind === 'markdown' ? 85 : 0;
    const initialPeel = opts.peel != null ? clamp(Math.round(Number(opts.peel)), 0, 100) : defaultPeel;

    const el = doc.createElement('section');
    el.className = `holo-win holo-win--${norm.kind}`;
    el.dataset.holoId = id;
    el.dataset.peel = String(initialPeel);
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', norm.title);
    el.style.inlineSize = `${width}px`;
    el.style.zIndex = String(++this._zRegular);
    // CRITICAL INVARIANT: el.style.opacity is NEVER written on .holo-win!

    // --- Header Bar ---
    const bar = doc.createElement('header');
    bar.className = 'holo-bar';
    bar.setAttribute('title', 'Drag to move, double-tap to reset transform');

    const kindBadge = doc.createElement('span');
    kindBadge.className = 'holo-kind';
    kindBadge.textContent = norm.kind.toUpperCase();

    const titleEl = doc.createElement('strong');
    titleEl.className = 'holo-title';
    titleEl.textContent = norm.title;
    titleEl.setAttribute('title', norm.title);

    const barBtns = doc.createElement('div');
    barBtns.className = 'holo-bar-btns';

    const makeIconBtn = (cls, label, svgHtml, pressed = null) => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = `holo-btn ${cls}`;
      b.setAttribute('aria-label', label);
      b.setAttribute('title', label);
      if (pressed !== null) b.setAttribute('aria-pressed', String(pressed));
      b.innerHTML = svgHtml;
      return b;
    };

    const dockLeftBtn = makeIconBtn('holo-dock-left', 'Dock Left', ICONS.dockLeft, false);
    const dockRightBtn = makeIconBtn('holo-dock-right', 'Dock Right', ICONS.dockRight, false);
    const pinBtn = makeIconBtn('holo-pin-btn', 'Pin on Top', ICONS.pin, false);
    const minBtn = makeIconBtn('holo-min-btn', 'Minimize', ICONS.minimize, false);
    const maxBtn = makeIconBtn('holo-max-btn', 'Maximize', ICONS.maximize, false);
    const closeBtn = makeIconBtn('holo-close', 'Close', ICONS.close);

    barBtns.append(dockLeftBtn, dockRightBtn, pinBtn, minBtn, maxBtn, closeBtn);
    bar.append(kindBadge, titleEl, barBtns);

    // --- Dual-Layer X-Ray Peel Control Bar ---
    const peelBar = doc.createElement('div');
    peelBar.className = 'holo-peel-bar';

    const xrayBtn = doc.createElement('button');
    xrayBtn.type = 'button';
    xrayBtn.className = 'holo-btn holo-xray-btn';
    xrayBtn.textContent = 'X-Ray';
    xrayBtn.setAttribute('title', 'Toggle Full Interactive X-Ray');
    xrayBtn.setAttribute('aria-pressed', String(initialPeel <= 20));

    const peelSlider = doc.createElement('input');
    peelSlider.type = 'range';
    peelSlider.className = 'holo-peel-slider holo-alpha';
    peelSlider.min = '0';
    peelSlider.max = '100';
    peelSlider.value = String(initialPeel);
    peelSlider.setAttribute('aria-label', 'X-Ray peel layer opacity');

    const peelVal = doc.createElement('span');
    peelVal.className = 'holo-peel-val';
    peelVal.textContent = `${initialPeel}%`;

    const peelModeBtn = doc.createElement('button');
    peelModeBtn.type = 'button';
    peelModeBtn.className = 'holo-btn holo-peel-mode';
    peelModeBtn.dataset.peelMode = 'fade';
    peelModeBtn.setAttribute('aria-pressed', 'false');
    peelModeBtn.setAttribute('title', 'Switch Fade or Curtain Peel');
    peelModeBtn.textContent = 'FADE';

    peelBar.append(xrayBtn, peelSlider, peelVal, peelModeBtn);

    // --- Stacked Dual-Layer Viewport ---
    const viewport = doc.createElement('div');
    viewport.className = 'holo-viewport';

    const xrayLayer = doc.createElement('div');
    xrayLayer.className = 'holo-xray-layer';
    xrayLayer.style.opacity = '1';

    const mediaLayer = doc.createElement('div');
    mediaLayer.className = 'holo-media-layer';
    mediaLayer.dataset.hasMedia = String(norm.hasVisualMedia);

    const mediaRefs = this.#populateMediaLayer(doc, mediaLayer, norm);
    this.#populateXrayLayer(doc, xrayLayer, norm, mediaRefs);

    viewport.append(xrayLayer, mediaLayer);

    // --- Footer Bar ---
    const foot = doc.createElement('footer');
    foot.className = 'holo-foot';

    const xfBadge = doc.createElement('button');
    xfBadge.type = 'button';
    xfBadge.className = 'holo-btn holo-xf-badge';
    xfBadge.setAttribute('title', 'Click to reset zoom and rotation');
    xfBadge.textContent = '1.00x · 0 deg';

    const footActions = doc.createElement('div');
    footActions.className = 'holo-foot-actions';

    let frameBtn = null;
    if (norm.kind === 'video') {
      frameBtn = doc.createElement('button');
      frameBtn.type = 'button';
      frameBtn.className = 'holo-btn holo-frame-btn';
      frameBtn.setAttribute('title', 'Capture current video frame for vision analysis');
      frameBtn.innerHTML = `${ICONS.camera}<span>Frame</span>`;
      footActions.append(frameBtn);
    }

    const askBtn = doc.createElement('button');
    askBtn.type = 'button';
    askBtn.className = 'holo-btn holo-ask-btn';
    askBtn.setAttribute('title', 'Pin artifact context and ask MAJORIS');
    askBtn.innerHTML = `${ICONS.ask}<span>Ask MAJORIS</span>`;
    footActions.append(askBtn);

    foot.append(xfBadge, footActions);
    el.append(bar, peelBar, viewport, foot);

    const win = {
      id,
      el,
      item: item || norm.raw,
      norm,
      x,
      y,
      width,
      height,
      scale: 1,
      rotation: 0,
      peel: initialPeel,
      lastNonZeroPeel: initialPeel > 20 ? initialPeel : 85,
      peelMode: 'fade',
      pinned: false,
      minimized: false,
      maximized: false,
      docked: placed.docked,
      savedRect: null,
      revokedUrls: new Set(),
      abortCtrl: typeof AbortController !== 'undefined' ? new AbortController() : null,
      cleanups: [],
      inertiaRaf: null,
      activePointers: new Map(),
      pinchStart: null,
      drag: null,
      lastTapTs: 0,
      lastTapPos: { x: 0, y: 0 },
      lastDblResetTs: 0,
      // Refs
      bar,
      xrayLayer,
      mediaLayer,
      peelSlider,
      peelVal,
      xrayBtn,
      peelModeBtn,
      dockLeftBtn,
      dockRightBtn,
      pinBtn,
      minBtn,
      maxBtn,
      xfBadge,
      mediaRefs,
    };

    this.windows.set(id, win);
    this.#applyTransform(win);
    this.setWindowPeel(id, initialPeel, 'fade');

    // Bind controls & full-surface gesture physics
    this.#bindControls(win, { closeBtn, askBtn, frameBtn });
    this.#bindGestures(win);

    this.stageEl.append(el);
    this.focusWindow(id);
    return id;
  }

  #populateMediaLayer(doc, mediaLayer, norm) {
    const refs = { iframe: null, video: null, audio: null };

    if (norm.kind === 'youtube' && norm.embedUrl) {
      const wrap = doc.createElement('div');
      wrap.className = 'holo-media holo-media--yt';
      const iframe = doc.createElement('iframe');
      iframe.src = norm.embedUrl;
      iframe.title = norm.title;
      iframe.setAttribute('loading', 'lazy');
      iframe.setAttribute(
        'allow',
        'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture'
      );
      iframe.setAttribute('allowfullscreen', '');
      wrap.append(iframe);
      mediaLayer.append(wrap);
      refs.iframe = iframe;
      return refs;
    }

    if (norm.kind === 'video' && norm.mediaUrl) {
      const wrap = doc.createElement('div');
      wrap.className = 'holo-media holo-media--video';
      const video = doc.createElement('video');
      video.src = norm.mediaUrl;
      video.setAttribute('controls', '');
      video.setAttribute('playsinline', '');
      wrap.append(video);
      mediaLayer.append(wrap);
      refs.video = video;
      return refs;
    }

    if (norm.kind === 'audio' && norm.mediaUrl) {
      const wrap = doc.createElement('div');
      wrap.className = 'holo-media holo-media--audio';
      const audio = doc.createElement('audio');
      audio.src = norm.mediaUrl;
      audio.setAttribute('controls', '');
      wrap.append(audio);
      mediaLayer.append(wrap);
      refs.audio = audio;
      return refs;
    }

    if ((norm.kind === 'image' || norm.kind === 'vision') && norm.dataUrl) {
      const wrap = doc.createElement('div');
      wrap.className = 'holo-media holo-media--img';
      const img = doc.createElement('img');
      img.src = norm.dataUrl;
      img.alt = norm.title;
      wrap.append(img);
      mediaLayer.append(wrap);
      return refs;
    }

    // Holographic summary cover card for structured/data artifacts
    const card = doc.createElement('div');
    card.className = 'holo-cover-card';
    if (norm.subtitle) {
      const sub = doc.createElement('div');
      sub.className = 'holo-cover-sub';
      sub.textContent = norm.subtitle;
      card.append(sub);
    }
    const sum = doc.createElement('div');
    sum.className = 'holo-cover-sum';
    sum.textContent = (norm.summary || norm.extractedText || norm.title).slice(0, 320);
    card.append(sum);
    mediaLayer.append(card);
    return refs;
  }

  #populateXrayLayer(doc, xrayLayer, norm, mediaRefs) {
    // 1. KPI Grid
    if (norm.kpis.length > 0) {
      const grid = doc.createElement('div');
      grid.className = 'holo-kpis';
      for (const kpi of norm.kpis.slice(0, 6)) {
        const card = doc.createElement('div');
        card.className = 'holo-kpi-card';
        const lbl = doc.createElement('span');
        lbl.textContent = kpi.label;
        const val = doc.createElement('strong');
        val.textContent = kpi.value;
        card.append(lbl, val);
        grid.append(card);
      }
      xrayLayer.append(grid);
    }

    // 2. Clickable YouTube Chapters (postMessage seekTo)
    if (norm.chapters.length > 0) {
      const lbl = doc.createElement('div');
      lbl.className = 'holo-section-label';
      lbl.textContent = `Chapters (${norm.chapters.length})`;
      xrayLayer.append(lbl);

      const list = doc.createElement('div');
      list.className = 'holo-chapters';
      const buttons = [];

      for (const ch of norm.chapters.slice(0, 40)) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'holo-chapter-btn';
        btn.dataset.seek = String(ch.seconds);

        const iconSpan = doc.createElement('span');
        iconSpan.innerHTML = ICONS.play;
        const timeSpan = doc.createElement('span');
        timeSpan.className = 'holo-chapter-time';
        timeSpan.textContent = ch.time;
        const textSpan = doc.createElement('span');
        textSpan.textContent = ch.label;

        btn.append(iconSpan, timeSpan, textSpan);
        btn.addEventListener('click', () => {
          for (const sibling of buttons) sibling.removeAttribute('aria-current');
          btn.setAttribute('aria-current', 'true');
          const iframe = mediaRefs.iframe;
          iframe?.contentWindow?.postMessage?.(
            JSON.stringify({ event: 'command', func: 'seekTo', args: [ch.seconds, true] }),
            'https://www.youtube-nocookie.com'
          );
        });
        buttons.push(btn);
        list.append(btn);
      }
      xrayLayer.append(list);
    }

    // 3. Interactive Searchable & Sortable CSV Table
    if (norm.csv && Array.isArray(norm.csv.headers) && norm.csv.headers.length > 0) {
      this.#renderCsvInteractive(doc, xrayLayer, norm.csv);
    }

    // 4. Collapsible <details> JSON Tree
    if (norm.json && norm.json.valid && norm.json.tree !== undefined) {
      const lbl = doc.createElement('div');
      lbl.className = 'holo-section-label';
      lbl.textContent = `JSON Structure (${norm.json.rootType || 'object'})`;
      xrayLayer.append(lbl);

      const treeWrap = doc.createElement('div');
      treeWrap.className = 'holo-json-tree';
      const state = { count: 0, maxNodes: 250, maxDepth: 5 };
      this.#buildJsonDetailsNode(doc, treeWrap, 'root', norm.json.tree, 0, state);
      xrayLayer.append(treeWrap);
    }

    // 5. Code Symbol Outline
    if (norm.code) {
      const c = norm.code;
      const lbl = doc.createElement('div');
      lbl.className = 'holo-section-label';
      lbl.textContent = `Code Outline (${c.language || 'code'} · ${c.lineCount || 0} lines)`;
      xrayLayer.append(lbl);

      const outline = doc.createElement('div');
      outline.className = 'holo-code-outline';
      const groups = [
        ['Classes', c.classes],
        ['Functions', c.functions],
        ['Exports', c.exports],
        ['Imports', c.imports],
      ];
      const lineMap = new Map();
      if (Array.isArray(c.symbolDetails)) {
        for (const d of c.symbolDetails) {
          if (d?.name && d?.line) lineMap.set(d.name, d.line);
        }
      }
      for (const [groupName, items] of groups) {
        if (!Array.isArray(items) || !items.length) continue;
        const row = doc.createElement('div');
        row.className = 'holo-code-group';
        const pre = doc.createElement('pre');
        pre.className = 'xray-pre';
        const formatted = items
          .slice(0, 24)
          .map((sym) => (lineMap.has(sym) ? `${sym} (L${lineMap.get(sym)})` : sym))
          .join(', ');
        pre.textContent = `${groupName}: ${formatted}`;
        row.append(pre);
        outline.append(row);
      }
      xrayLayer.append(outline);
    }

    // 6. PDF Per-Page Switcher
    if (norm.pdfPages.length > 0) {
      const lbl = doc.createElement('div');
      lbl.className = 'holo-section-label';
      lbl.textContent = `PDF Pages (${norm.pdfPages.length})`;
      xrayLayer.append(lbl);

      const pdfWrap = doc.createElement('div');
      pdfWrap.className = 'holo-pdf-pages';

      const controls = doc.createElement('div');
      controls.className = 'holo-pdf-controls';

      const prevBtn = doc.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'holo-btn holo-pdf-prev';
      prevBtn.textContent = 'Prev';

      const select = doc.createElement('select');
      select.className = 'holo-pdf-select';
      select.setAttribute('aria-label', 'Select PDF page');
      norm.pdfPages.forEach((pg, idx) => {
        const opt = doc.createElement('option');
        opt.value = String(idx);
        opt.textContent = `Page ${pg.page} / ${norm.pdfPages.length}`;
        select.append(opt);
      });

      const nextBtn = doc.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'holo-btn holo-pdf-next';
      nextBtn.textContent = 'Next';

      const pre = doc.createElement('pre');
      pre.className = 'xray-pre holo-pdf-text';

      let currentIdx = 0;
      const showPage = (idx) => {
        currentIdx = clamp(idx, 0, norm.pdfPages.length - 1);
        select.value = String(currentIdx);
        pre.textContent = norm.pdfPages[currentIdx]?.text || '(No text on this page)';
      };
      prevBtn.addEventListener('click', () => showPage(currentIdx - 1));
      nextBtn.addEventListener('click', () => showPage(currentIdx + 1));
      select.addEventListener('change', () => showPage(Number(select.value)));
      showPage(0);

      controls.append(prevBtn, select, nextBtn);
      pdfWrap.append(controls, pre);
      xrayLayer.append(pdfWrap);
    }

    // 7. Image Palette Swatches (Sanitized) & EXIF Grid
    if (norm.palette.length > 0) {
      const lbl = doc.createElement('div');
      lbl.className = 'holo-section-label';
      lbl.textContent = 'Dominant Palette';
      xrayLayer.append(lbl);

      const swatches = doc.createElement('div');
      swatches.className = 'holo-swatches';
      for (const p of norm.palette) {
        const safeColor = sanitizeCssColor(p.hex);
        if (!safeColor) continue;
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'holo-swatch-btn';
        btn.setAttribute('title', `Copy ${safeColor}`);

        const dot = doc.createElement('span');
        dot.className = 'holo-swatch-dot';
        dot.style.backgroundColor = safeColor;

        const code = doc.createElement('span');
        code.textContent = p.ratio != null ? `${safeColor} (${Math.round(p.ratio * 100)}%)` : safeColor;

        btn.append(dot, code);
        btn.addEventListener('click', () => {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(safeColor).catch(() => {});
          }
        });
        swatches.append(btn);
      }
      xrayLayer.append(swatches);
    }

    if (norm.exif && typeof norm.exif === 'object') {
      const entries = Object.entries(norm.exif).filter(([, v]) => v !== undefined && v !== null && v !== '');
      if (entries.length > 0) {
        const lbl = doc.createElement('div');
        lbl.className = 'holo-section-label';
        lbl.textContent = 'EXIF Metadata';
        xrayLayer.append(lbl);

        const grid = doc.createElement('div');
        grid.className = 'holo-exif-grid';
        for (const [k, v] of entries.slice(0, 12)) {
          const itemEl = doc.createElement('div');
          itemEl.className = 'holo-kpi-card';
          const kEl = doc.createElement('span');
          kEl.textContent = k;
          const vEl = doc.createElement('strong');
          vEl.textContent = String(v);
          itemEl.append(kEl, vEl);
          grid.append(itemEl);
        }
        xrayLayer.append(grid);
      }
    }

    // 8. GitHub File Tree / Markdown Headings
    if (norm.github?.tree?.length) {
      const lbl = doc.createElement('div');
      lbl.className = 'holo-section-label';
      lbl.textContent = `Repository Tree (${norm.github.tree.length})`;
      xrayLayer.append(lbl);

      const pre = doc.createElement('pre');
      pre.className = 'xray-pre';
      pre.textContent = norm.github.tree
        .slice(0, 25)
        .map((e) => (typeof e === 'string' ? e : `${e.type === 'dir' ? '[dir]' : '[file]'} ${e.path || e.name}`))
        .join('\n');
      xrayLayer.append(pre);
    }

    if (norm.markdown?.headings?.length) {
      const lbl = doc.createElement('div');
      lbl.className = 'holo-section-label';
      lbl.textContent = `Headings (${norm.markdown.headings.length})`;
      xrayLayer.append(lbl);

      const pre = doc.createElement('pre');
      pre.className = 'xray-pre';
      pre.textContent = norm.markdown.headings
        .slice(0, 24)
        .map((h) => `${'  '.repeat(Math.max(0, h.level - 1))}${'#'.repeat(h.level)} ${h.text}`)
        .join('\n');
      xrayLayer.append(pre);
    }

    // 9. Tags + Safe External Link
    if (norm.tags.length > 0) {
      const row = doc.createElement('div');
      row.className = 'kw-row';
      for (const tag of norm.tags.slice(0, 8)) {
        const chip = doc.createElement('span');
        chip.className = 'kw-chip';
        chip.textContent = tag;
        row.append(chip);
      }
      xrayLayer.append(row);
    }

    if (norm.url) {
      const link = doc.createElement('a');
      link.className = 'holo-ext-link';
      link.href = norm.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.innerHTML = `${ICONS.external}<span>${esc(norm.url.slice(0, 72))}</span>`;
      xrayLayer.append(link);
    }

    // 10. Summary / Extracted Text (skip duplicate if PDF page viewer already displays text)
    if (norm.extractedText && norm.pdfPages.length === 0) {
      const pre = doc.createElement('pre');
      pre.className = 'xray-pre';
      pre.textContent = norm.extractedText.slice(0, 3000);
      xrayLayer.append(pre);
    }
  }

  #renderCsvInteractive(doc, xrayLayer, csv) {
    const headers = csv.headers || [];
    const sourceRows = Array.isArray(csv.previewRows) && csv.previewRows.length
      ? csv.previewRows
      : Array.isArray(csv.rows)
        ? csv.rows
        : [];

    if (Array.isArray(csv.columns) && csv.columns.length) {
      const statsRow = doc.createElement('div');
      statsRow.className = 'kw-row';
      for (const col of csv.columns.slice(0, 8)) {
        const chip = doc.createElement('span');
        chip.className = 'kw-chip';
        chip.textContent = col.min !== null && col.min !== undefined
          ? `${col.name}: ${col.min}..${col.max} (avg ${col.mean})`
          : `${col.name} (${col.type || 'text'})`;
        statsRow.append(chip);
      }
      xrayLayer.append(statsRow);
    }

    const toolbar = doc.createElement('div');
    toolbar.className = 'holo-csv-toolbar';

    const search = doc.createElement('input');
    search.type = 'search';
    search.className = 'holo-csv-search';
    search.placeholder = 'Filter rows...';
    search.setAttribute('aria-label', 'Filter CSV rows');

    const countEl = doc.createElement('span');
    countEl.className = 'holo-csv-count';

    toolbar.append(search, countEl);
    xrayLayer.append(toolbar);

    const wrap = doc.createElement('div');
    wrap.className = 'holo-csv-wrap';
    const table = doc.createElement('table');
    table.className = 'holo-csv-table';
    const thead = doc.createElement('thead');
    const headRow = doc.createElement('tr');
    const tbody = doc.createElement('tbody');

    let filterQuery = '';
    let sortCol = -1;
    let sortDir = 1; // 1 = asc, -1 = desc

    const thEls = headers.map((h, idx) => {
      const th = doc.createElement('th');
      th.dataset.colIdx = String(idx);
      th.textContent = h;
      th.addEventListener('click', () => {
        if (sortCol === idx) {
          sortDir = -sortDir;
        } else {
          sortCol = idx;
          sortDir = 1;
        }
        renderRows();
      });
      headRow.append(th);
      return th;
    });

    thead.append(headRow);
    table.append(thead, tbody);
    wrap.append(table);
    xrayLayer.append(wrap);

    const renderRows = () => {
      const q = filterQuery.trim().toLowerCase();
      let filtered = q
        ? sourceRows.filter((row) => row.some((cell) => String(cell ?? '').toLowerCase().includes(q)))
        : sourceRows.slice();

      if (sortCol >= 0) {
        filtered.sort((a, b) => {
          const av = String(a[sortCol] ?? '').trim();
          const bv = String(b[sortCol] ?? '').trim();
          const an = Number(av.replace(',', '.'));
          const bn = Number(bv.replace(',', '.'));
          if (av !== '' && bv !== '' && Number.isFinite(an) && Number.isFinite(bn)) {
            return (an - bn) * sortDir;
          }
          return av.localeCompare(bv) * sortDir;
        });
      }

      thEls.forEach((th, idx) => {
        th.dataset.sortDir = idx === sortCol ? (sortDir === 1 ? 'asc' : 'desc') : '';
      });

      const total = sourceRows.length;
      const shown = Math.min(filtered.length, 100);
      countEl.textContent = `Showing ${filtered.length} / ${total}`;

      tbody.textContent = '';
      for (let r = 0; r < shown; r++) {
        const tr = doc.createElement('tr');
        for (let c = 0; c < headers.length; c++) {
          const td = doc.createElement('td');
          td.textContent = String(filtered[r][c] ?? '');
          tr.append(td);
        }
        tbody.append(tr);
      }
    };

    search.addEventListener('input', () => {
      filterQuery = search.value || '';
      renderRows();
    });

    renderRows();
  }

  #buildJsonDetailsNode(doc, parent, key, value, depth, state) {
    if (state.count >= state.maxNodes) return;
    state.count++;

    if (value === null || typeof value !== 'object' || depth >= state.maxDepth) {
      const leaf = doc.createElement('div');
      leaf.className = 'holo-json-leaf';
      const formatted =
        value === null
          ? 'null'
          : typeof value === 'string'
            ? `"${value.slice(0, 160)}"`
            : typeof value === 'object'
              ? Array.isArray(value)
                ? `[ ${value.length} items ]`
                : `{ ${Object.keys(value).length} keys }`
              : String(value);
      leaf.textContent = `${key}: ${formatted}`;
      parent.append(leaf);
      return;
    }

    const details = doc.createElement('details');
    if (depth < 2) details.open = true;
    const summary = doc.createElement('summary');

    if (Array.isArray(value)) {
      summary.textContent = `${key}: [ ${value.length} items ]`;
      details.append(summary);
      for (let i = 0; i < Math.min(value.length, 30) && state.count < state.maxNodes; i++) {
        this.#buildJsonDetailsNode(doc, details, `[${i}]`, value[i], depth + 1, state);
      }
    } else {
      const keys = Object.keys(value);
      summary.textContent = `${key}: { ${keys.length} keys }`;
      details.append(summary);
      for (let i = 0; i < Math.min(keys.length, 40) && state.count < state.maxNodes; i++) {
        const k = keys[i];
        this.#buildJsonDetailsNode(doc, details, k, value[k], depth + 1, state);
      }
    }
    parent.append(details);
  }

  #bindControls(win, { closeBtn, askBtn, frameBtn }) {
    this.#addListener(win, closeBtn, 'click', () => this.closeWindow(win.id));
    this.#addListener(win, win.dockLeftBtn, 'click', () => this.dockWindow(win.id, 'left'));
    this.#addListener(win, win.dockRightBtn, 'click', () => this.dockWindow(win.id, 'right'));
    this.#addListener(win, win.pinBtn, 'click', () => this.togglePin(win.id));
    this.#addListener(win, win.minBtn, 'click', () => this.toggleMinimize(win.id));
    this.#addListener(win, win.maxBtn, 'click', () => this.toggleMaximize(win.id));
    this.#addListener(win, win.xfBadge, 'click', () => this.resetWindowTransform(win.id));

    this.#addListener(win, win.xrayBtn, 'click', () => {
      const nextPeel = win.peel <= 20 ? win.lastNonZeroPeel : 0;
      this.setWindowPeel(win.id, nextPeel, win.peelMode);
    });

    this.#addListener(win, win.peelSlider, 'input', (e) => {
      const val = Number(e?.target?.value ?? win.peelSlider.value);
      this.setWindowPeel(win.id, val, win.peelMode);
    });

    this.#addListener(win, win.peelModeBtn, 'click', () => {
      const nextMode = win.peelMode === 'fade' ? 'curtain' : 'fade';
      this.setWindowPeel(win.id, win.peel, nextMode);
    });

    this.#addListener(win, askBtn, 'click', () => {
      this.focusWindow(win.id);
      this.onQuery?.(win.item);
    });

    if (frameBtn) {
      this.#addListener(win, frameBtn, 'click', () => {
        this.captureVideoFrame(win.id);
      });
    }
  }

  #bindGestures(win) {
    const winObj = this.#getWindowObj();

    // Prevent browser 2-finger pinch hijack while keeping 1-finger vertical scroll in .holo-xray-layer
    this.#addListener(
      win,
      win.el,
      'touchstart',
      (e) => {
        if (e.touches && e.touches.length >= 2) {
          e.preventDefault();
        }
      },
      { passive: false }
    );

    // Double-click on header bar resets zoom & rotation
    this.#addListener(win, win.bar, 'dblclick', (e) => {
      if (e.target?.closest?.(INTERACTIVE_SELECTOR)) return;
      const now = Date.now();
      if (now - win.lastDblResetTs < 150) return;
      win.lastDblResetTs = now;
      this.resetWindowTransform(win.id);
    });

    // Full-surface pointerdown
    this.#addListener(win, win.el, 'pointerdown', (e) => {
      this.focusWindow(win.id);
      this.#cancelInertia(win);

      const isInteractive = Boolean(e.target?.closest?.(INTERACTIVE_SELECTOR));
      const inHeader = Boolean(e.target?.closest?.('.holo-bar'));

      // Track multi-touch pointers anywhere on .holo-win
      if (e.pointerType === 'touch' || e.pointerType === 'pen' || win.activePointers.size > 0) {
        win.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      if (win.activePointers.size === 2) {
        // Switch cleanly to 2-finger pinch + twist rotation
        win.drag = null;
        win.el.classList.remove('is-dragging');
        win.el.classList.add('is-transforming');
        const [p1, p2] = [...win.activePointers.values()];
        win.pinchStart = {
          dist: Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
          angle: Math.atan2(p2.y - p1.y, p2.x - p1.x),
          midX: (p1.x + p2.x) * 0.5,
          midY: (p1.y + p2.y) * 0.5,
          scale: win.scale,
          rotation: win.rotation,
          x: win.x,
          y: win.y,
        };
        return;
      }

      // Touch double-tap header detection (<= 320ms, <= 28px)
      if (inHeader && !isInteractive && e.pointerType !== 'mouse') {
        const now = Date.now();
        const dist = Math.hypot(e.clientX - win.lastTapPos.x, e.clientY - win.lastTapPos.y);
        if (now - win.lastTapTs <= 320 && dist <= 28 && now - win.lastDblResetTs > 150) {
          win.lastDblResetTs = now;
          win.lastTapTs = 0;
          this.resetWindowTransform(win.id);
          return;
        }
        win.lastTapTs = now;
        win.lastTapPos = { x: e.clientX, y: e.clientY };
      }

      // Initiate 1-finger / mouse drag from header or Alt+drag anywhere
      const primaryButton = e.button === undefined || e.button === 0;
      const canDragHeader = inHeader && !isInteractive && primaryButton;
      const canAltDrag = Boolean(e.altKey) && !e.target?.closest?.('input, textarea, select') && primaryButton;
      if (!canDragHeader && !canAltDrag) return;

      if (win.maximized) this.toggleMaximize(win.id);
      if (win.docked) {
        win.docked = null;
        win.dockLeftBtn.setAttribute('aria-pressed', 'false');
        win.dockRightBtn.setAttribute('aria-pressed', 'false');
      }

      try {
        win.bar.setPointerCapture?.(e.pointerId);
      } catch { /* ignore in non-browser stubs */ }

      win.el.classList.add('is-dragging');
      const now = Date.now();
      win.drag = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origX: win.x,
        origY: win.y,
        lastX: e.clientX,
        lastY: e.clientY,
        lastTime: now,
        vx: 0,
        vy: 0,
      };
      const center = this.#computeWindowCenter(win);
      this.#emitTether({ x: center.x, y: center.y, id: win.id, active: true }, { dragging: true });
    });

    // Global pointermove
    this.#addListener(win, winObj, 'pointermove', (e) => {
      if (win.activePointers.has(e.pointerId)) {
        win.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      if (win.activePointers.size >= 2 && win.pinchStart) {
        const [p1, p2] = [...win.activePointers.values()];
        const res = computePinchRotate(win.pinchStart, p1, p2);
        const vw = Number(winObj.innerWidth) || 1440;
        const vh = Number(winObj.innerHeight) || 900;
        const clamped = clampWindowPosition(res.x, res.y, win.width, win.height, vw, vh);
        win.scale = res.scale;
        win.rotation = res.rotation;
        win.x = clamped.x;
        win.y = clamped.y;
        this.#applyTransform(win);
        const center = this.#computeWindowCenter(win);
        this.#emitTether({ x: center.x, y: center.y, id: win.id, active: true }, { dragging: true });
        return;
      }

      if (!win.drag || win.drag.pointerId !== e.pointerId) return;
      const now = Date.now();
      const dt = Math.max(4, now - win.drag.lastTime);
      const instVx = (e.clientX - win.drag.lastX) / dt;
      const instVy = (e.clientY - win.drag.lastY) / dt;
      win.drag.vx = win.drag.vx * 0.65 + instVx * 0.35;
      win.drag.vy = win.drag.vy * 0.65 + instVy * 0.35;
      const speed = Math.hypot(win.drag.vx, win.drag.vy);
      if (speed > MAX_DRAG_SPEED) {
        const k = MAX_DRAG_SPEED / speed;
        win.drag.vx *= k;
        win.drag.vy *= k;
      }
      win.drag.lastX = e.clientX;
      win.drag.lastY = e.clientY;
      win.drag.lastTime = now;

      const vw = Number(winObj.innerWidth) || 1440;
      const vh = Number(winObj.innerHeight) || 900;
      const rawX = win.drag.origX + (e.clientX - win.drag.startX);
      const rawY = win.drag.origY + (e.clientY - win.drag.startY);
      const clamped = clampWindowPosition(rawX, rawY, win.width, win.height, vw, vh);
      win.x = clamped.x;
      win.y = clamped.y;
      this.#applyTransform(win);

      const center = this.#computeWindowCenter(win);
      this.#emitTether({ x: center.x, y: center.y, id: win.id, active: true }, { dragging: true });

      if (typeof this.arcCore?.isInsideCore === 'function') {
        const overCore = this.arcCore.isInsideCore(e.clientX, e.clientY, 1.45);
        win.el.classList.toggle('over-core', overCore);
        this.arcCore.setDropTarget?.(overCore);
      }
    });

    // Global pointerup & pointercancel
    const endPointer = (e) => {
      win.activePointers.delete(e.pointerId);
      if (win.activePointers.size < 2) {
        win.pinchStart = null;
        win.el.classList.remove('is-transforming');
      }

      if (!win.drag || win.drag.pointerId !== e.pointerId) return;
      const drag = win.drag;
      win.drag = null;
      win.el.classList.remove('is-dragging', 'over-core');

      let droppedOnCore = false;
      if (typeof this.arcCore?.isInsideCore === 'function') {
        droppedOnCore = Boolean(this.arcCore.isInsideCore(e.clientX, e.clientY, 1.45));
        this.arcCore.setDropTarget?.(false);
      }

      if (droppedOnCore && this.onDropToCore) {
        this.setWindowPeel(win.id, 0, win.peelMode);
        this.onDropToCore(win.item);
        const center = this.#computeWindowCenter(win);
        this.#emitTether({ x: center.x, y: center.y, id: win.id, active: true }, { dragging: false });
        return;
      }

      const now = Date.now();
      const vx = now - drag.lastTime > 90 ? 0 : drag.vx;
      const vy = now - drag.lastTime > 90 ? 0 : drag.vy;

      const raf = winObj?.requestAnimationFrame || (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null);
      if (!this.#isReducedMotion() && raf && Math.hypot(vx, vy) > 0.08) {
        let state = { x: win.x, y: win.y, vx, vy };
        let lastTs = now;
        const tick = () => {
          if (!this.windows.has(win.id)) return;
          const t = Date.now();
          const dt = t - lastTs;
          lastTs = t;
          const vw = Number(winObj.innerWidth) || 1440;
          const vh = Number(winObj.innerHeight) || 900;
          const next = stepInertia(state, dt, {
            winW: win.width,
            winH: win.height,
            viewportW: vw,
            viewportH: vh,
          });
          state = next;
          win.x = next.x;
          win.y = next.y;
          this.#applyTransform(win);
          const center = this.#computeWindowCenter(win);
          this.#emitTether({ x: center.x, y: center.y, id: win.id, active: true }, { dragging: !next.done });
          if (!next.done) {
            win.inertiaRaf = raf(tick);
          } else {
            win.inertiaRaf = null;
          }
        };
        win.inertiaRaf = raf(tick);
      } else {
        const center = this.#computeWindowCenter(win);
        this.#emitTether({ x: center.x, y: center.y, id: win.id, active: true }, { dragging: false });
      }
    };

    this.#addListener(win, winObj, 'pointerup', endPointer);
    this.#addListener(win, winObj, 'pointercancel', endPointer);

    // Mouse-wheel zoom (never hijacks .holo-xray-layer vertical scroll unless ctrl/meta pinch)
    this.#addListener(
      win,
      win.el,
      'wheel',
      (e) => {
        const overZoomZone = Boolean(
          e.ctrlKey ||
          e.metaKey ||
          e.target?.closest?.('.holo-bar, .holo-peel-bar, .holo-media-layer')
        );
        if (!overZoomZone) return;
        e.preventDefault();
        const next = clampTransform({ scale: win.scale - e.deltaY * 0.0012, rotation: win.rotation });
        win.scale = next.scale;
        this.#applyTransform(win);
        const center = this.#computeWindowCenter(win);
        this.#emitTether({ x: center.x, y: center.y, id: win.id, active: true }, { dragging: false });
      },
      { passive: false }
    );
  }

  // ============================================================================
  // Public Window API
  // ============================================================================

  setWindowPeel(id, peelPct, mode = null) {
    const win = this.windows.get(id);
    if (!win) return null;
    const nextMode = mode || win.peelMode;
    const styles = computePeelStyles(peelPct, nextMode);

    win.peel = styles.pct;
    win.peelMode = styles.mode;
    if (styles.pct > 20) win.lastNonZeroPeel = styles.pct;

    win.el.dataset.peel = String(styles.pct);
    win.el.classList.toggle('is-peeled', styles.isPeeled);
    // CRITICAL INVARIANT: .holo-xray-layer is ALWAYS opacity: 1; .holo-win.style.opacity is NEVER set!
    win.xrayLayer.style.opacity = '1';
    win.mediaLayer.style.opacity = styles.mediaOpacity;
    win.mediaLayer.style.clipPath = styles.mediaClipPath;
    win.mediaLayer.style.pointerEvents = styles.mediaPointerEvents;

    win.peelSlider.value = String(styles.pct);
    win.peelVal.textContent = `${styles.pct}%`;
    win.xrayBtn.setAttribute('aria-pressed', String(styles.isPeeled));
    win.peelModeBtn.dataset.peelMode = styles.mode;
    win.peelModeBtn.setAttribute('aria-pressed', String(styles.mode === 'curtain'));
    win.peelModeBtn.textContent = styles.mode === 'curtain' ? 'WIPE' : 'FADE';
    return styles;
  }

  focusWindow(id) {
    const win = this.windows.get(id);
    if (!win) return null;
    this._activeId = id;
    win.el.style.zIndex = String(win.pinned ? ++this._zPinned : ++this._zRegular);
    const center = this.#computeWindowCenter(win);
    this.#emitTether({ x: center.x, y: center.y, id: win.id, active: true }, { dragging: false });
    this.onFocus?.(win.item);
    return win.item;
  }

  getActiveItem() {
    if (!this._activeId) return null;
    return this.windows.get(this._activeId)?.item || null;
  }

  getActiveTether() {
    return { ...this._activeTether };
  }

  dockWindow(id, side = 'left') {
    const win = this.windows.get(id);
    if (!win) return false;
    const targetSide = side === 'right' ? 'right' : 'left';
    const winObj = this.#getWindowObj();
    const vw = Number(winObj.innerWidth) || 1440;
    const vh = Number(winObj.innerHeight) || 900;

    if (win.maximized) this.toggleMaximize(id);

    // Clicking the same dock side restores floating rect
    if (win.docked === targetSide && win.savedRect) {
      win.x = win.savedRect.x;
      win.y = win.savedRect.y;
      win.width = win.savedRect.width;
      win.scale = win.savedRect.scale;
      win.rotation = win.savedRect.rotation;
      win.docked = null;
      win.savedRect = null;
      win.el.style.inlineSize = `${win.width}px`;
      win.dockLeftBtn.setAttribute('aria-pressed', 'false');
      win.dockRightBtn.setAttribute('aria-pressed', 'false');
      this.#applyTransform(win);
      const center = this.#computeWindowCenter(win);
      this.#emitTether({ x: center.x, y: center.y, id: win.id, active: true }, { dragging: false });
      return true;
    }

    if (!win.savedRect) {
      win.savedRect = { x: win.x, y: win.y, width: win.width, scale: win.scale, rotation: win.rotation };
    }

    const isDesktop = vw >= 1180;
    const rightPanelW = isDesktop ? 20 + Math.min(416, vw * 0.31) : 0;
    const leftEdge = isDesktop ? 294 : 12;
    const rightEdge = isDesktop ? vw - rightPanelW - 10 : vw - 12;

    win.scale = 1;
    win.rotation = 0;
    win.y = 74;
    win.x = targetSide === 'left' ? leftEdge : Math.max(12, rightEdge - win.width);
    win.docked = targetSide;
    win.dockLeftBtn.setAttribute('aria-pressed', String(targetSide === 'left'));
    win.dockRightBtn.setAttribute('aria-pressed', String(targetSide === 'right'));
    this.#applyTransform(win);

    const center = this.#computeWindowCenter(win);
    this.#emitTether({ x: center.x, y: center.y, id: win.id, active: true }, { dragging: false });
    return true;
  }

  togglePin(id) {
    const win = this.windows.get(id);
    if (!win) return false;
    win.pinned = !win.pinned;
    win.el.classList.toggle('is-pinned', win.pinned);
    win.pinBtn.setAttribute('aria-pressed', String(win.pinned));
    win.el.style.zIndex = String(win.pinned ? ++this._zPinned : ++this._zRegular);
    return win.pinned;
  }

  toggleMinimize(id) {
    const win = this.windows.get(id);
    if (!win) return false;
    win.minimized = !win.minimized;
    win.el.classList.toggle('is-minimized', win.minimized);
    win.minBtn.setAttribute('aria-pressed', String(win.minimized));
    const center = this.#computeWindowCenter(win);
    this.#emitTether({ x: center.x, y: center.y, id: win.id, active: true }, { dragging: false });
    return win.minimized;
  }

  toggleMaximize(id) {
    const win = this.windows.get(id);
    if (!win) return false;
    const winObj = this.#getWindowObj();
    const vw = Number(winObj.innerWidth) || 1440;
    const vh = Number(winObj.innerHeight) || 900;

    if (win.maximized) {
      win.maximized = false;
      win.el.classList.remove('is-maximized');
      win.maxBtn.setAttribute('aria-pressed', 'false');
      win.el.style.blockSize = '';
      if (win.savedRect) {
        win.x = win.savedRect.x;
        win.y = win.savedRect.y;
        win.width = win.savedRect.width;
        win.height = win.savedRect.height;
        win.scale = win.savedRect.scale;
        win.rotation = win.savedRect.rotation;
        win.savedRect = null;
      }
      win.el.style.inlineSize = `${win.width}px`;
      this.#applyTransform(win);
      const center = this.#computeWindowCenter(win);
      this.#emitTether({ x: center.x, y: center.y, id: win.id, active: true }, { dragging: false });
      return false;
    }

    if (win.minimized) this.toggleMinimize(id);
    win.savedRect = { x: win.x, y: win.y, width: win.width, height: win.height, scale: win.scale, rotation: win.rotation };
    const isDesktop = vw >= 1180;
    const leftEdge = isDesktop ? 294 : 12;
    const rightPanelW = isDesktop ? 20 + Math.min(416, vw * 0.31) : 12;
    const maxW = Math.max(300, vw - leftEdge - rightPanelW - 10);
    const maxH = Math.max(260, vh - 188);

    win.maximized = true;
    win.docked = null;
    win.dockLeftBtn?.setAttribute?.('aria-pressed', 'false');
    win.dockRightBtn?.setAttribute?.('aria-pressed', 'false');
    win.x = leftEdge;
    win.y = 72;
    win.width = maxW;
    win.height = maxH;
    win.scale = 1;
    win.rotation = 0;
    win.el.classList.add('is-maximized');
    win.maxBtn.setAttribute('aria-pressed', 'true');
    win.el.style.inlineSize = `${maxW}px`;
    win.el.style.blockSize = `${maxH}px`;
    this.#applyTransform(win);

    const center = this.#computeWindowCenter(win);
    this.#emitTether({ x: center.x, y: center.y, id: win.id, active: true }, { dragging: false });
    return true;
  }

  resetWindowTransform(id) {
    const win = this.windows.get(id);
    if (!win) return false;
    this.#cancelInertia(win);
    win.scale = 1;
    win.rotation = 0;

    if (!this.#isReducedMotion()) {
      win.el.classList.add('is-resetting');
      const timer = setTimeout(() => {
        win.el.classList.remove('is-resetting');
      }, 210);
      if (typeof timer?.unref === 'function') timer.unref();
    }

    this.#applyTransform(win);
    const center = this.#computeWindowCenter(win);
    this.#emitTether({ x: center.x, y: center.y, id: win.id, active: true }, { dragging: false });
    return true;
  }

  captureVideoFrame(id) {
    const win = this.windows.get(id);
    const doc = this.#getDocument();
    const video = win?.mediaRefs?.video;
    if (!win || !doc || !video) return null;

    const vw = Number(video.videoWidth) || 0;
    const vh = Number(video.videoHeight) || 0;
    if (!vw || !vh) return null;

    try {
      const scale = Math.min(1, 960 / vw);
      const canvas = doc.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vw * scale));
      canvas.height = Math.max(1, Math.round(vh * scale));
      const ctx = canvas.getContext?.('2d');
      if (!ctx) return null;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const rawDataUrl = canvas.toDataURL('image/jpeg', 0.85);
      const safeDataUrl = sanitizeUrl(rawDataUrl, { allowData: true, allowBlob: false });
      if (!safeDataUrl) return null;
      this.onFrameCapture?.(safeDataUrl, win.item);
      return safeDataUrl;
    } catch {
      return null;
    }
  }

  closeWindow(id) {
    const win = this.windows.get(id);
    if (!win) return false;

    this.#cancelInertia(win);
    try {
      win.abortCtrl?.abort();
    } catch { /* ignore */ }
    for (const fn of win.cleanups) {
      try { fn(); } catch { /* ignore */ }
    }
    win.cleanups.length = 0;

    // Pause active media elements
    try { win.mediaRefs.video?.pause?.(); } catch { /* ignore */ }
    try { win.mediaRefs.audio?.pause?.(); } catch { /* ignore */ }

    win.el.remove();
    this.windows.delete(id);

    // Ref-counted blob: ObjectURL revocation across all open windows (mediaUrl, dataUrl, url, objectUrls)
    const collectBlobs = (it) => {
      const list = [];
      if (it?.mediaUrl) list.push(it.mediaUrl);
      if (it?.dataUrl) list.push(it.dataUrl);
      if (it?.url) list.push(it.url);
      if (Array.isArray(it?.objectUrls)) list.push(...it.objectUrls);
      return list.filter((u) => typeof u === 'string' && u.startsWith('blob:'));
    };

    const closingBlobs = new Set(collectBlobs(win.item));
    if (closingBlobs.size > 0) {
      const stillReferenced = new Set();
      for (const other of this.windows.values()) {
        for (const u of collectBlobs(other.item)) stillReferenced.add(u);
      }
      if (!this._revokedBlobUrls) this._revokedBlobUrls = new Set();
      for (const u of closingBlobs) {
        if (!stillReferenced.has(u) && !this._revokedBlobUrls.has(u) && !win.revokedUrls.has(u)) {
          this._revokedBlobUrls.add(u);
          win.revokedUrls.add(u);
          try {
            if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
              URL.revokeObjectURL(u);
            }
          } catch { /* ignore */ }
        }
      }
    }

    this.onClose?.(win.item, id);

    if (this.windows.size === 0) {
      this._activeId = null;
      this.#emitTether({ x: 0, y: 0, id: null, active: false }, { dragging: false });
      this.onFocus?.(null);
    } else if (this._activeId === id) {
      this._activeId = null;
      this.#emitTether({ x: 0, y: 0, id: null, active: false }, { dragging: false });
      this.onFocus?.(null);
    }

    return true;
  }

  closeAll() {
    for (const id of [...this.windows.keys()]) {
      this.closeWindow(id);
    }
  }
}

export { SpatialHud as SpatialStage };

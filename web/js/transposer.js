// MAJORIS 2.0 — Universal Multimodal Spatial Transposer Engine.
// Supports YouTube, GitHub, arXiv, Web URLs, PDF (PDF.js + offline pure-JS fallback),
// RFC-4180 CSV/TSV, JSON/JSONL, Markdown, multi-language Code, Images (EXIF + Palette + Histogram),
// Video/Audio metadata & frame capture, Clipboard paste, and binary file protection.
// Works seamlessly connected to the Local Daemon AND standalone in Browser / Node.js 22+.

const PDFJS_MODULE_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs';
const PDFJS_WORKER_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
const MAX_PDF_PAGES = 100;
const MAX_EXTRACTED_CHARS = 65536;
const MAX_CSV_ROWS = 50000;

let _pdfjsPromise = null;
let _idCounter = 0;

function makeArtifactId() {
  _idCounter = (_idCounter + 1) % 0xffffff;
  const ts = Date.now().toString(36);
  const rand = ((Math.random() * 0xffffff) | 0) ^ _idCounter;
  return `art_${ts}_${Math.abs(rand).toString(16).padStart(6, '0').slice(0, 6)}`;
}

function timeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  if (typeof AbortController !== 'undefined') {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    if (typeof timer?.unref === 'function') timer.unref();
    return ctrl.signal;
  }
  return undefined;
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function parseTimestampToSeconds(ts) {
  if (typeof ts === 'number' && Number.isFinite(ts)) return Math.max(0, Math.floor(ts));
  const parts = String(ts || '').trim().split(':').map((p) => Number(p));
  if (!parts.length || parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) return Math.floor(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  if (parts.length === 2) return Math.floor(parts[0] * 60 + parts[1]);
  return Math.floor(parts[0]);
}

function countWords(text) {
  const s = String(text || '').trim();
  return s ? s.split(/\s+/).length : 0;
}

function topKeywords(text, limit = 8) {
  const stop = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'have', 'has',
    'http', 'https', 'www', 'com', 'org', 'net', 'what', 'when', 'where', 'which', 'their',
    'about', 'into', 'your', 'will', 'not', 'but', 'can', 'all', 'use', 'using', 'used',
    'les', 'des', 'une', 'dans', 'pour', 'avec', 'sur', 'par', 'plus', 'est', 'sont',
  ]);
  const counts = new Map();
  const cleaned = String(text || '').toLowerCase().replace(/[^a-z0-9_-]+/g, ' ');
  for (const w of cleaned.split(/\s+/)) {
    if (w.length < 3 || w.length > 36 || stop.has(w) || /^\d+$/.test(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([word, count]) => ({ word, count }));
}

function dedupeTags(list, limit = 10) {
  const seen = new Set();
  const out = [];
  for (const raw of list || []) {
    const tag = String(raw ?? '').trim().toLowerCase();
    if (!tag || tag.length > 40 || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= limit) break;
  }
  return out;
}

function bytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < len;
    const has2 = i + 2 < len;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    out += alphabet[b0 >> 2];
    out += alphabet[((b0 & 3) << 4) | (b1 >> 4)];
    out += has1 ? alphabet[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    out += has2 ? alphabet[b2 & 63] : '=';
  }
  return out;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function stripHtmlToText(html) {
  const withoutScripts = String(html || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ');
  const withBreaks = withoutScripts
    .replace(/<\/(?:p|div|li|tr|h[1-6]|section|article|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(withBreaks)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function extractHtmlTitle(html) {
  const m = String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? decodeHtmlEntities(m[1]).replace(/\s+/g, ' ').trim() : '';
}

function sanitizeKpis(kpis) {
  if (!Array.isArray(kpis)) return [];
  const out = [];
  for (const k of kpis) {
    if (!k || typeof k !== 'object') continue;
    const label = String(k.label ?? '').trim();
    const value = String(k.value ?? '').trim();
    if (!label || !value) continue;
    out.push({ label: label.slice(0, 32), value: value.slice(0, 48) });
    if (out.length >= 6) break;
  }
  return out;
}

// ============================================================================
// URL Extractors
// ============================================================================

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function extractYouTubeId(url) {
  const raw = String(url || '').trim();
  if (!raw) return null;
  if (/^(?:javascript|vbscript|data|file|ftp|blob):/i.test(raw)) return null;
  const hasHttp = /^https?:\/\//i.test(raw);
  const candidate = hasHttp
    ? raw
    : /^(?:www\.|m\.|music\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be)\//i.test(raw)
      ? `https://${raw.replace(/^\/+/, '')}`
      : '';
  if (candidate) {
    try {
      const u = new URL(candidate);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
      const host = u.hostname.toLowerCase().replace(/^www\./, '');
      if (host === 'youtu.be') {
        const seg = u.pathname.replace(/^\/+/, '').split('/')[0];
        return YT_ID_RE.test(seg) ? seg : null;
      }
      if (
        host === 'youtube.com' ||
        host === 'm.youtube.com' ||
        host === 'music.youtube.com' ||
        host === 'youtube-nocookie.com'
      ) {
        const vParam = u.searchParams.get('v');
        if (vParam && YT_ID_RE.test(vParam)) return vParam;
        const parts = u.pathname.split('/').filter(Boolean);
        if (parts.length >= 2 && ['embed', 'shorts', 'live', 'v'].includes(parts[0])) {
          return YT_ID_RE.test(parts[1]) ? parts[1] : null;
        }
        return null;
      }
      return null;
    } catch {
      return null;
    }
  }
  const m = raw.match(
    /(?:^|\s)(?:(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#\s]*&)?v=|embed\/|shorts\/|live\/|v\/))|(?:youtu\.be\/))([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/i
  );
  return m ? m[1] : null;
}

const GITHUB_RESERVED = new Set([
  'features', 'pricing', 'explore', 'topics', 'trending', 'collections', 'events',
  'sponsors', 'settings', 'notifications', 'marketplace', 'orgs', 'login', 'join',
  'about', 'security', 'enterprise', 'issues', 'pulls', 'search', 'new', 'codespaces',
  'copilot', 'site', 'solutions', 'customer-stories', 'readme',
]);

export function extractGitHubRepo(url) {
  const raw = String(url || '').trim();
  if (!raw) return null;
  if (/^(?:javascript|vbscript|data|file|ftp|blob):/i.test(raw)) return null;
  const hasHttp = /^https?:\/\//i.test(raw);
  const candidate = hasHttp
    ? raw
    : /^(?:www\.)?github\.com\//i.test(raw)
      ? `https://${raw.replace(/^\/+/, '')}`
      : '';
  if (candidate) {
    try {
      const u = new URL(candidate);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
      const host = u.hostname.toLowerCase().replace(/^www\./, '');
      if (host !== 'github.com') return null;
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts.length >= 2) {
        const owner = parts[0];
        const repo = parts[1].replace(/\.git$/i, '');
        if (
          !GITHUB_RESERVED.has(owner.toLowerCase()) &&
          /^[A-Za-z0-9_.-]+$/.test(owner) &&
          /^[A-Za-z0-9_.-]+$/.test(repo)
        ) {
          return { owner, repo };
        }
      }
      return null;
    } catch {
      return null;
    }
  }
  const m = raw.match(/(?:^|\s)github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i);
  if (!m) return null;
  const owner = m[1];
  const repo = m[2].replace(/\.git$/i, '');
  if (GITHUB_RESERVED.has(owner.toLowerCase())) return null;
  return { owner, repo };
}

export function extractArxivId(url) {
  const raw = String(url || '').trim();
  if (!raw) return null;
  if (/^(?:javascript|vbscript|data|file|ftp|blob):/i.test(raw)) return null;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
      const host = u.hostname.toLowerCase().replace(/^www\./, '');
      if (host !== 'arxiv.org' && host !== 'export.arxiv.org') return null;
      const m = u.pathname.match(/^\/(?:abs|pdf|html)\/([0-9]{4}\.[0-9]{4,5}(?:v\d+)?|[a-z-]+(?:\.[A-Z]{2})?\/[0-9]{7}(?:v\d+)?)(?:\.pdf)?$/i);
      return m ? m[1] : null;
    } catch {
      return null;
    }
  }
  const modern = raw.match(
    /(?:^|\s)(?:arxiv\.org\/(?:abs|pdf|html)\/|arxiv:\s*)([0-9]{4}\.[0-9]{4,5}(?:v\d+)?)(?:\.pdf)?/i
  );
  if (modern) return modern[1];
  const legacy = raw.match(
    /(?:^|\s)(?:arxiv\.org\/(?:abs|pdf|html)\/|arxiv:\s*)([a-z-]+(?:\.[A-Z]{2})?\/[0-9]{7}(?:v\d+)?)(?:\.pdf)?/i
  );
  return legacy ? legacy[1] : null;
}

// ============================================================================
// Pure Parsers: CSV/TSV, JSON/JSONL, Markdown, Code, JPEG EXIF, arXiv XML, PDF
// ============================================================================

function detectCsvDelimiter(text) {
  const candidates = [',', ';', '\t'];
  const sampleRows = [];
  let inQuotes = false;
  let fieldStart = true;
  let currentCounts = [0, 0, 0];
  let hasContent = false;

  for (let i = 0; i < text.length && sampleRows.length < 10; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') i++;
        else inQuotes = false;
      }
      continue;
    }
    if (ch === '"' && fieldStart) {
      inQuotes = true;
      fieldStart = false;
      hasContent = true;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      if (hasContent) {
        sampleRows.push(currentCounts);
        currentCounts = [0, 0, 0];
        hasContent = false;
      }
      fieldStart = true;
    } else {
      if (ch === ',') {
        currentCounts[0]++;
        fieldStart = true;
        hasContent = true;
      } else if (ch === ';') {
        currentCounts[1]++;
        fieldStart = true;
        hasContent = true;
      } else if (ch === '\t') {
        currentCounts[2]++;
        fieldStart = true;
        hasContent = true;
      } else {
        if (ch !== ' ') {
          hasContent = true;
          fieldStart = false;
        }
      }
    }
  }
  if (hasContent && sampleRows.length < 10) {
    sampleRows.push(currentCounts);
  }
  if (!sampleRows.length) return ',';

  let bestDelimiter = ',';
  let bestScore = -1;
  // Tie-break preference: \t > ; > , when counts are equal and consistent
  const tieOrder = [0, 1, 2]; // index 0=',', 1=';', 2='\t'; higher index preferred on tie

  for (let idx = 0; idx < candidates.length; idx++) {
    const counts = sampleRows.map((row) => row[idx]);
    const min = Math.min(...counts);
    const max = Math.max(...counts);
    if (max === 0) continue;
    const sum = counts.reduce((a, b) => a + b, 0);
    const mean = sum / counts.length;
    const variance = counts.reduce((a, c) => a + (c - mean) * (c - mean), 0) / counts.length;
    const consistent = sampleRows.length === 1 ? min >= 1 : min >= 1;
    if (!consistent && min === 0) continue;
    // Higher score = better consistency & higher column count
    const score = (consistent ? 1000 : 0) + Math.min(mean, 200) * 10 - variance * 50 + tieOrder[idx] * 0.01;
    if (score > bestScore) {
      bestScore = score;
      bestDelimiter = candidates[idx];
    }
  }
  return bestDelimiter;
}

const CSV_NULL_TOKENS = new Set(['', 'null', 'na', 'n/a', 'nan', 'none', 'nil', '-']);
const STANDARD_NUM_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const EU_DECIMAL_RE = /^[+-]?\d{1,3}(?:\.\d{3})*,\d+$|^[+-]?\d+,\d+$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

export function parseCSV(text, { delimiter = 'auto', maxPreviewRows = 50 } = {}) {
  let src = String(text ?? '');
  if (src.startsWith('\uFEFF')) src = src.slice(1);
  if (!src.trim()) {
    return {
      delimiter: delimiter === 'auto' ? ',' : delimiter,
      headers: [],
      rows: [],
      previewRows: [],
      rowCount: 0,
      colCount: 0,
      columns: [],
      truncated: false,
    };
  }

  const delim = delimiter === 'auto' ? detectCsvDelimiter(src) : delimiter;
  const parsedRows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let fieldStart = true;
  let fieldWasQuoted = false;
  let truncated = false;
  const len = src.length;

  for (let i = 0; i < len; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && fieldStart) {
      inQuotes = true;
      fieldStart = false;
      fieldWasQuoted = true;
      continue;
    }

    if (ch === delim) {
      row.push(field);
      field = '';
      fieldStart = true;
      fieldWasQuoted = false;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && i + 1 < len && src[i + 1] === '\n') i++;
      row.push(field);
      const keepBlank = fieldWasQuoted;
      field = '';
      fieldStart = true;
      fieldWasQuoted = false;
      if (!(row.length === 1 && !keepBlank && row[0].trim() === '')) {
        if (parsedRows.length >= MAX_CSV_ROWS + 1) {
          truncated = true;
          row = [];
          break;
        }
        parsedRows.push(row);
      }
      row = [];
      continue;
    }

    if (fieldStart && ch === ' ') {
      // Allow leading space before an opening quote without breaking unquoted values
      let j = i;
      while (j < len && src[j] === ' ') j++;
      if (j < len && src[j] === '"') {
        i = j - 1;
        continue;
      }
    }

    field += ch;
    fieldStart = false;
  }

  if (!truncated && (field.length > 0 || row.length > 0 || fieldWasQuoted)) {
    row.push(field);
    if (!(row.length === 1 && !fieldWasQuoted && row[0].trim() === '')) {
      if (parsedRows.length >= MAX_CSV_ROWS + 1) {
        truncated = true;
      } else {
        parsedRows.push(row);
      }
    }
  }

  if (!parsedRows.length) {
    return {
      delimiter: delim,
      headers: [],
      rows: [],
      previewRows: [],
      rowCount: 0,
      colCount: 0,
      columns: [],
      truncated: false,
    };
  }

  const rawHeader = parsedRows[0];
  let maxCols = rawHeader.length;
  for (let r = 1; r < parsedRows.length; r++) {
    if (parsedRows[r].length > maxCols) maxCols = parsedRows[r].length;
  }

  const headers = [];
  for (let c = 0; c < maxCols; c++) {
    const h = String(rawHeader[c] ?? '').trim();
    headers.push(h || `col_${c + 1}`);
  }

  const dataRows = parsedRows.slice(1).map((r) => {
    if (r.length === maxCols) return r;
    const padded = r.slice(0, maxCols);
    while (padded.length < maxCols) padded.push('');
    return padded;
  });

  const columns = [];
  for (let c = 0; c < maxCols; c++) {
    let nullCount = 0;
    let nonNullCount = 0;
    let numCount = 0;
    let boolCount = 0;
    let dateCount = 0;
    let min = Infinity;
    let max = -Infinity;
    let mean = 0;
    const uniques = new Set();

    for (let r = 0; r < dataRows.length; r++) {
      const cell = String(dataRows[r][c] ?? '').trim();
      const lower = cell.toLowerCase();
      if (CSV_NULL_TOKENS.has(lower)) {
        nullCount++;
        continue;
      }
      nonNullCount++;
      if (uniques.size < 10000) uniques.add(cell);

      let numericVal = NaN;
      if (STANDARD_NUM_RE.test(cell)) {
        numericVal = Number(cell);
      } else if (delim === ';' && EU_DECIMAL_RE.test(cell)) {
        numericVal = Number(cell.replace(/\./g, '').replace(',', '.'));
      }

      if (Number.isFinite(numericVal)) {
        numCount++;
        if (numericVal < min) min = numericVal;
        if (numericVal > max) max = numericVal;
        // Welford running mean avoids overflow on values like 1e308
        mean += (numericVal - mean) / numCount;
      } else if (lower === 'true' || lower === 'false') {
        boolCount++;
      } else if (ISO_DATE_RE.test(cell)) {
        dateCount++;
      }
    }

    let type = 'string';
    if (nonNullCount === 0) type = 'empty';
    else if (numCount === nonNullCount) type = 'number';
    else if (boolCount === nonNullCount) type = 'boolean';
    else if (dateCount === nonNullCount) type = 'date';
    else if (numCount > 0 && numCount / nonNullCount >= 0.5) type = 'mixed';

    const hasNumericProfile = numCount > 0 && nonNullCount > 0 && numCount / nonNullCount >= 0.8;
    columns.push({
      name: headers[c],
      type,
      nullCount,
      nonNullCount,
      uniqueCount: uniques.size,
      min: hasNumericProfile ? min : null,
      max: hasNumericProfile ? max : null,
      mean: hasNumericProfile && Number.isFinite(mean)
        ? (Math.abs(mean) < 1e12 ? Math.round(mean * 1e6) / 1e6 : mean)
        : null,
    });
  }

  return {
    delimiter: delim,
    headers,
    rows: dataRows,
    previewRows: dataRows.slice(0, Math.max(0, maxPreviewRows)),
    rowCount: dataRows.length,
    colCount: headers.length,
    columns,
    truncated,
  };
}

export function parseJsonStructure(text, { maxTreeDepth = 6, maxTreeNodes = 250 } = {}) {
  const raw = String(text ?? '').trim();
  if (!raw) {
    return {
      valid: false,
      error: 'Empty JSON payload',
      rootType: 'invalid',
      depth: 0,
      keyCount: 0,
      nodeCount: 0,
      arrayLength: null,
      arrayLengths: {},
      topKeys: [],
      schema: null,
      tree: null,
    };
  }

  let parsed;
  let isJsonl = false;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length >= 2 && lines.every((l) => l.startsWith('{') || l.startsWith('['))) {
      try {
        parsed = lines.map((l) => JSON.parse(l));
        isJsonl = true;
      } catch {
        return {
          valid: false,
          error: err?.message || 'Malformed JSON',
          rootType: 'invalid',
          depth: 0,
          keyCount: 0,
          nodeCount: 0,
          arrayLength: null,
          arrayLengths: {},
          topKeys: [],
          schema: null,
          tree: null,
        };
      }
    } else {
      return {
        valid: false,
        error: err?.message || 'Malformed JSON',
        rootType: 'invalid',
        depth: 0,
        keyCount: 0,
        nodeCount: 0,
        arrayLength: null,
        arrayLengths: {},
        topKeys: [],
        schema: null,
        tree: null,
      };
    }
  }

  const rootType = isJsonl
    ? 'jsonl'
    : Array.isArray(parsed)
      ? 'array'
      : parsed === null
        ? 'null'
        : typeof parsed;

  let maxDepth = 0;
  let keyCount = 0;
  let nodeCount = 0;
  const arrayLengths = {};
  let arrayPathsTracked = 0;

  // Iterative BFS/stack walk for exact metrics without recursion overflow
  const stack = [{ val: parsed, depth: 0, path: '$' }];
  const MAX_METRIC_NODES = 100000;
  while (stack.length > 0 && nodeCount < MAX_METRIC_NODES) {
    const { val, depth, path } = stack.pop();
    nodeCount++;
    if (depth > maxDepth) maxDepth = depth;
    if (Array.isArray(val)) {
      if (arrayPathsTracked < 20) {
        arrayLengths[path] = val.length;
        arrayPathsTracked++;
      }
      for (let i = val.length - 1; i >= 0; i--) {
        stack.push({ val: val[i], depth: depth + 1, path: `${path}[${i}]` });
      }
    } else if (val && typeof val === 'object') {
      const keys = Object.keys(val);
      keyCount += keys.length;
      for (let i = keys.length - 1; i >= 0; i--) {
        const k = keys[i];
        stack.push({ val: val[k], depth: depth + 1, path: `${path}.${k}` });
      }
    }
  }

  let topKeys = [];
  const schema = Object.create(null);
  if (Array.isArray(parsed)) {
    const keySet = new Set();
    for (const item of parsed.slice(0, 5)) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        for (const [k, v] of Object.entries(item)) {
          keySet.add(k);
          if (!Object.hasOwn(schema, k)) {
            Object.defineProperty(schema, k, {
              value: Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v,
              enumerable: true,
              writable: true,
              configurable: true,
            });
          }
        }
      }
    }
    topKeys = [...keySet].slice(0, 24);
  } else if (parsed && typeof parsed === 'object') {
    const keys = Object.keys(parsed);
    topKeys = keys.slice(0, 24);
    for (const k of keys.slice(0, 40)) {
      const v = parsed[k];
      Object.defineProperty(schema, k, {
        value: Array.isArray(v) ? `array(${v.length})` : v === null ? 'null' : typeof v,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }

  // Bounded tree copy for fast SpatialHud <details> rendering
  let treeNodes = 0;
  function buildBoundedTree(val, depth) {
    if (treeNodes >= maxTreeNodes) return '[truncated]';
    treeNodes++;
    if (val === null || typeof val !== 'object') {
      if (typeof val === 'string' && val.length > 240) return `${val.slice(0, 240)}...`;
      return val;
    }
    if (depth >= maxTreeDepth) {
      return Array.isArray(val) ? `[Array(${val.length})]` : `{Object(${Object.keys(val).length})}`;
    }
    if (Array.isArray(val)) {
      const limit = Math.min(val.length, 30);
      const arr = [];
      for (let i = 0; i < limit && treeNodes < maxTreeNodes; i++) {
        arr.push(buildBoundedTree(val[i], depth + 1));
      }
      if (val.length > limit) arr.push(`... +${val.length - limit} more items`);
      return arr;
    }
    const obj = Object.create(null);
    const keys = Object.keys(val);
    const limit = Math.min(keys.length, 40);
    for (let i = 0; i < limit && treeNodes < maxTreeNodes; i++) {
      const k = keys[i];
      Object.defineProperty(obj, k, {
        value: buildBoundedTree(val[k], depth + 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    if (keys.length > limit) obj['...'] = `+${keys.length - limit} more keys`;
    return obj;
  }

  return {
    valid: true,
    rootType,
    depth: maxDepth,
    keyCount,
    nodeCount,
    arrayLength: Array.isArray(parsed) ? parsed.length : null,
    arrayLengths,
    topKeys,
    schema: Object.keys(schema).length ? schema : null,
    tree: buildBoundedTree(parsed, 0),
  };
}

export function parseMarkdownOutline(text) {
  const src = String(text ?? '');
  const lines = src.split(/\r?\n/);
  const headings = [];
  const codeLanguages = new Set();
  let inFence = false;
  let fenceChar = '';
  let codeBlockCount = 0;
  let linkCount = 0;
  let tableCount = 0;
  let inTable = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s*(```+|~~~+)\s*([A-Za-z0-9_+-]*)/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
        codeBlockCount++;
        if (fenceMatch[2]) codeLanguages.add(fenceMatch[2].toLowerCase());
      } else if (marker === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
      inTable = false;
      continue;
    }
    if (inFence) continue;

    const hMatch = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (hMatch) {
      const headingText = hMatch[2].trim();
      const slug = headingText
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, '')
        .trim()
        .replace(/\s+/g, '-');
      headings.push({
        level: hMatch[1].length,
        text: headingText,
        line: i + 1,
        slug,
      });
      inTable = false;
      continue;
    }

    const links = line.match(/\[[^\]]+\]\([^)]+\)/g);
    if (links) linkCount += links.length;

    const isTableSep = /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line);
    if (isTableSep && !inTable) {
      tableCount++;
      inTable = true;
    } else if (!line.includes('|')) {
      inTable = false;
    }
  }

  const wordCount = countWords(src);
  const readingTimeMin = Math.max(1, Math.ceil(wordCount / 220));
  return {
    headings,
    wordCount,
    readingTimeMin,
    codeBlockCount,
    codeLanguages: [...codeLanguages],
    linkCount,
    tableCount,
    lineCount: lines.length,
    preview: src.slice(0, 1200),
  };
}

const EXT_TO_LANG = Object.freeze({
  js: 'javascript', mjs: 'javascript', cjs: 'javascript',
  jsx: 'jsx',
  ts: 'typescript', mts: 'typescript', cts: 'typescript',
  tsx: 'tsx',
  py: 'python', pyi: 'python',
  rs: 'rust',
  go: 'go',
  c: 'c', h: 'c',
  cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp',
  java: 'java',
  html: 'html', htm: 'html',
  css: 'css', scss: 'css',
  sh: 'shell', bash: 'shell', zsh: 'shell',
  sql: 'sql',
  yaml: 'yaml', yml: 'yaml',
  toml: 'toml',
  xml: 'xml',
});

function detectCodeLanguage(code, filename = '') {
  const ext = String(filename || '').split('.').pop()?.toLowerCase() || '';
  if (ext && Object.prototype.hasOwnProperty.call(EXT_TO_LANG, ext)) {
    return EXT_TO_LANG[ext];
  }
  const s = String(code || '');
  if (/^#!.*\b(?:bash|sh|zsh)\b/m.test(s)) return 'shell';
  if (/^#!.*\bpython/m.test(s)) return 'python';
  if (/<!doctype\s+html|<html\b/i.test(s)) return 'html';
  if (/\b(?:interface|type)\s+[A-Z][A-Za-z0-9_]*\s*(?:=|\{)/.test(s) || /:\s*(?:string|number|boolean|unknown|void)\b/.test(s)) {
    return 'typescript';
  }
  if (/^\s*(?:async\s+)?def\s+[A-Za-z_][A-Za-z0-9_]*\s*\(/m.test(s) || /^\s*from\s+[A-Za-z0-9_.]+\s+import\s+/m.test(s)) {
    return 'python';
  }
  if (/^\s*(?:pub\s+)?(?:async\s+)?fn\s+[A-Za-z_][A-Za-z0-9_]*/m.test(s) && /->|impl\s+|struct\s+/.test(s)) {
    return 'rust';
  }
  if (/^\s*package\s+[a-z0-9_]+/m.test(s) && /^\s*func\s+/m.test(s)) return 'go';
  if (/^\s*public\s+(?:final\s+|abstract\s+)?(?:class|interface|enum|record)\s+/m.test(s)) return 'java';
  if (/^\s*#include\s+[<"]/m.test(s)) {
    return /\b(?:std::|class\s+|namespace\s+|template\s*<)/.test(s) ? 'cpp' : 'c';
  }
  if (/\b(?:export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const)|import\s+[\s\S]{1,80}\s+from\s+['"]|=>)/.test(s)) {
    return 'javascript';
  }
  if (/^[.#@a-zA-Z][^{}\n]{1,60}\{\s*[\r\n]?\s*[a-z-]+\s*:/m.test(s)) return 'css';
  return 'plaintext';
}

function stripCommentsPreservingLines(code, lang) {
  const src = String(code || '');
  const useHash = lang === 'python' || lang === 'shell' || lang === 'yaml' || lang === 'toml';
  const useHtml = lang === 'html' || lang === 'xml';
  const useCss = lang === 'css';
  const useSlash = !useHash && !useHtml && !useCss;

  let out = '';
  let commentLines = 0;
  let i = 0;
  const len = src.length;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inTriple = null; // '"""' or "'''" for Python
  let inBlockComment = false;
  let lineHasCode = false;
  let lineHasComment = false;

  const finishLine = () => {
    if (lineHasComment && !lineHasCode) commentLines++;
    lineHasCode = false;
    lineHasComment = false;
  };

  while (i < len) {
    const ch = src[i];
    const next = src[i + 1];

    if (inBlockComment) {
      if (useHtml && ch === '-' && next === '-' && src[i + 2] === '>') {
        inBlockComment = false;
        out += '   ';
        i += 3;
        continue;
      }
      if (!useHtml && ch === '*' && next === '/') {
        inBlockComment = false;
        out += '  ';
        i += 2;
        continue;
      }
      if (ch === '\n') {
        lineHasComment = true;
        finishLine();
        out += '\n';
      } else {
        lineHasComment = true;
        out += ' ';
      }
      i++;
      continue;
    }

    if (inTriple) {
      if (ch === inTriple[0] && next === inTriple[0] && src[i + 2] === inTriple[0]) {
        inTriple = null;
        out += '   ';
        i += 3;
        continue;
      }
      if (ch === '\\' && i + 1 < len) {
        out += src[i + 1] === '\n' ? ' \n' : '  ';
        if (src[i + 1] === '\n') finishLine();
        i += 2;
        continue;
      }
      if (ch === '\n') {
        finishLine();
        out += '\n';
      } else {
        out += ' ';
      }
      i++;
      continue;
    }

    if (inSingle || inDouble || inTemplate) {
      if (ch === '\\' && i + 1 < len) {
        if (inTemplate) {
          out += src[i + 1] === '\n' ? ' \n' : '  ';
        } else {
          out += ch + src[i + 1];
        }
        if (src[i + 1] === '\n') finishLine();
        i += 2;
        continue;
      }
      if (inSingle && ch === "'") {
        inSingle = false;
        out += ch;
      } else if (inDouble && ch === '"') {
        inDouble = false;
        out += ch;
      } else if (inTemplate && ch === '`') {
        inTemplate = false;
        out += ch;
      } else if (ch === '\n') {
        finishLine();
        out += '\n';
      } else if (inTemplate || ch === '{' || ch === '}') {
        // Blank template literal bodies and braces inside strings so outline regexes & braceDepth stay accurate
        out += ' ';
      } else {
        out += ch;
      }
      if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') lineHasCode = true;
      i++;
      continue;
    }

    // Start of block comment
    if ((useSlash || useCss) && ch === '/' && next === '*') {
      inBlockComment = true;
      lineHasComment = true;
      out += '  ';
      i += 2;
      continue;
    }
    if (useHtml && ch === '<' && next === '!' && src[i + 2] === '-' && src[i + 3] === '-') {
      inBlockComment = true;
      lineHasComment = true;
      out += '    ';
      i += 4;
      continue;
    }

    // Start of line comment
    if (useSlash && ch === '/' && next === '/') {
      lineHasComment = true;
      while (i < len && src[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }
    if (useHash && ch === '#') {
      // Preserve shebang on line 1 as comment line
      lineHasComment = true;
      while (i < len && src[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }

    // Python triple-quoted docstrings / multiline strings
    if (lang === 'python' && ((ch === '"' && next === '"' && src[i + 2] === '"') || (ch === "'" && next === "'" && src[i + 2] === "'"))) {
      inTriple = ch + ch + ch;
      out += '   ';
      i += 3;
      continue;
    }

    // String literals
    if (ch === "'") {
      inSingle = true;
      lineHasCode = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      lineHasCode = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === '`' && (lang === 'javascript' || lang === 'typescript' || lang === 'jsx' || lang === 'tsx' || lang === 'go')) {
      inTemplate = true;
      lineHasCode = true;
      out += ch;
      i++;
      continue;
    }

    if (ch === '\n') {
      finishLine();
      out += '\n';
    } else {
      if (ch !== ' ' && ch !== '\t' && ch !== '\r') lineHasCode = true;
      out += ch;
    }
    i++;
  }
  finishLine();
  return { cleaned: out, commentLines };
}

const CONTROL_KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'constructor', 'else', 'do', 'try',
  'finally', 'new', 'typeof', 'delete', 'throw', 'case', 'default', 'sizeof', 'static_assert',
]);

export function analyzeCodeStructure(code, filename = '') {
  const src = String(code ?? '');
  const language = detectCodeLanguage(src, filename);
  const rawLines = src.length ? src.split(/\r?\n/) : [];
  const lineCount = rawLines.length;
  let nonEmptyLines = 0;
  for (const l of rawLines) {
    if (l.trim().length > 0) nonEmptyLines++;
  }

  const { cleaned, commentLines } = stripCommentsPreservingLines(src, language);
  const lines = cleaned.length ? cleaned.split('\n') : [];

  const functions = [];
  const classes = [];
  const imports = [];
  const exportsList = [];
  const symbolDetails = [];

  const seenFn = new Set();
  const seenCls = new Set();
  const seenImp = new Set();
  const seenExp = new Set();

  const addFn = (name, line) => {
    if (!name || CONTROL_KEYWORDS.has(name) || seenFn.has(name)) return;
    seenFn.add(name);
    functions.push(name);
    symbolDetails.push({ kind: 'function', name, line });
  };
  const addCls = (name, line, kind = 'class') => {
    if (!name || seenCls.has(name)) return;
    seenCls.add(name);
    classes.push(name);
    symbolDetails.push({ kind, name, line });
  };
  const addImp = (name) => {
    const clean = String(name || '').trim();
    if (!clean || seenImp.has(clean)) return;
    seenImp.add(clean);
    imports.push(clean);
  };
  const addExp = (name) => {
    const clean = String(name || '').trim();
    if (!clean || seenExp.has(clean)) return;
    seenExp.add(clean);
    exportsList.push(clean);
  };

  const isJsTs = language === 'javascript' || language === 'typescript' || language === 'jsx' || language === 'tsx';

  if (isJsTs) {
    let inClassDepth = 0;
    let braceDepth = 0;
    let classStartDepth = -1;

    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const lineNo = idx + 1;

      // ES imports & CommonJS require
      const impFrom = line.match(/\bimport\s+(?:[\s\S]{0,120}?\s+from\s+)?['"]([^'"]+)['"]/);
      if (impFrom) addImp(impFrom[1]);
      for (const req of line.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        addImp(req[1]);
      }

      // Exported declarations
      const expDecl = line.match(
        /^\s*export\s+(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function\*?|class|interface|enum|type|const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)/
      );
      if (expDecl) {
        addExp(expDecl[2]);
      }
      const expBrace = line.match(/^\s*export\s*\{([^}]+)\}/);
      if (expBrace) {
        for (const seg of expBrace[1].split(',')) {
          const m = seg.trim().match(/([A-Za-z_$][A-Za-z0-9_$]*)(?:\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*))?/);
          if (m) addExp(m[2] || m[1]);
        }
      }
      if (/^\s*export\s+default\b/.test(line) && !expDecl) {
        const defName = line.match(/^\s*export\s+default\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
        addExp(defName ? defName[1] : 'default');
      }
      if (/\bmodule\.exports\s*=/.test(line)) {
        addExp('module.exports');
      }

      // Classes / interfaces / enums
      const clsM = line.match(
        /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(class|interface|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/
      );
      if (clsM) {
        addCls(clsM[2], lineNo, clsM[1]);
        if (clsM[1] === 'class') {
          inClassDepth = 1;
          classStartDepth = braceDepth;
        }
      }

      // Function declarations
      const fnM = line.match(
        /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\*?\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/
      );
      if (fnM) addFn(fnM[1], lineNo);

      // Arrow / function expression bindings
      const arrowM = line.match(
        /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][A-Za-z0-9_$]*\s*=>|function\*?\s*\()/
      );
      if (arrowM) addFn(arrowM[1], lineNo);

      // Class methods (both multiline and single-line class bodies)
      if (inClassDepth > 0 || (clsM && clsM[1] === 'class' && line.includes('{'))) {
        const bodyPart = clsM && line.includes('{') ? line.slice(line.indexOf('{') + 1) : line;
        const methRe = /(?:^|[;{\s])(?:public\s+|private\s+|protected\s+|static\s+|readonly\s+|override\s+|async\s+|get\s+|set\s+)*(#?[A-Za-z_$][A-Za-z0-9_$]*)\s*\([^()]*\)\s*(?::\s*[^{=;]+)?\{/g;
        for (const mm of bodyPart.matchAll(methRe)) {
          addFn(mm[1], lineNo);
        }
      }

      // Update brace depth
      for (const ch of line) {
        if (ch === '{') braceDepth++;
        else if (ch === '}') {
          braceDepth = Math.max(0, braceDepth - 1);
          if (inClassDepth > 0 && braceDepth <= classStartDepth) {
            inClassDepth = 0;
            classStartDepth = -1;
          }
        }
      }
    }
  } else if (language === 'python') {
    let hasAll = false;
    const publicTop = [];
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const lineNo = idx + 1;

      const impFrom = line.match(/^\s*from\s+([A-Za-z0-9_.]+)\s+import\s+/);
      if (impFrom) addImp(impFrom[1]);
      const impDirect = line.match(/^\s*import\s+([A-Za-z0-9_.,\s]+)/);
      if (impDirect) {
        for (const part of impDirect[1].split(',')) {
          const mod = part.trim().split(/\s+as\s+/)[0].trim();
          if (mod) addImp(mod);
        }
      }
      const allM = line.match(/^\s*__all__\s*=\s*[\[(]([^\])]+)[\])]/);
      if (allM) {
        hasAll = true;
        for (const m of allM[1].matchAll(/['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g)) {
          addExp(m[1]);
        }
      }
      const clsM = line.match(/^(\s*)class\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
      if (clsM) {
        addCls(clsM[2], lineNo);
        if (clsM[1].length === 0 && !clsM[2].startsWith('_')) publicTop.push(clsM[2]);
      }
      const fnM = line.match(/^(\s*)(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      if (fnM) {
        addFn(fnM[2], lineNo);
        if (fnM[1].length === 0 && !fnM[2].startsWith('_')) publicTop.push(fnM[2]);
      }
    }
    if (!hasAll) {
      for (const sym of publicTop) addExp(sym);
    }
  } else if (language === 'rust') {
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const lineNo = idx + 1;
      const useM = line.match(/^\s*(?:pub\s+)?use\s+([^;]+);/);
      if (useM) addImp(useM[1]);
      const typeM = line.match(/^\s*(pub(?:\([^)]*\))?\s+)?(struct|enum|trait)\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (typeM) {
        addCls(typeM[3], lineNo, typeM[2]);
        if (typeM[1]) addExp(typeM[3]);
      }
      const fnM = line.match(/^\s*(pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (fnM) {
        addFn(fnM[2], lineNo);
        if (fnM[1]) addExp(fnM[2]);
      }
    }
  } else if (language === 'go') {
    let inImportBlock = false;
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const lineNo = idx + 1;
      if (/^\s*import\s*\(/.test(line)) {
        inImportBlock = true;
        continue;
      }
      if (inImportBlock) {
        if (/^\s*\)/.test(line)) {
          inImportBlock = false;
          continue;
        }
        const m = line.match(/"([^"]+)"/);
        if (m) addImp(m[1]);
        continue;
      }
      const singleImp = line.match(/^\s*import\s+(?:[A-Za-z0-9_.]+\s+)?"([^"]+)"/);
      if (singleImp) addImp(singleImp[1]);

      const typeM = line.match(/^\s*type\s+([A-Za-z_][A-Za-z0-9_]*)\s+(struct|interface)\b/);
      if (typeM) {
        addCls(typeM[1], lineNo, typeM[2]);
        if (/^[A-Z]/.test(typeM[1])) addExp(typeM[1]);
      }
      const fnM = line.match(/^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      if (fnM) {
        addFn(fnM[1], lineNo);
        if (/^[A-Z]/.test(fnM[1])) addExp(fnM[1]);
      }
    }
  } else if (language === 'c' || language === 'cpp') {
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const lineNo = idx + 1;
      const incM = line.match(/^\s*#include\s+[<"]([^>"]+)[>"]/);
      if (incM) addImp(incM[1]);
      const clsM = line.match(/^\s*(?:typedef\s+)?(class|struct|enum)\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (clsM) addCls(clsM[2], lineNo, clsM[1]);
      if (line.includes('(') && line.includes('{')) {
        const fnM = line.match(
          /^\s*(?:(?:extern\s+"C"|static|inline|virtual|constexpr|const|unsigned|signed)\s+){0,6}[A-Za-z_][A-Za-z0-9_:<>]*[\s*&]+([A-Za-z_][A-Za-z0-9_:]*)\s*\([^;{}]*\)\s*(?:const\s*)?\{/
        );
        if (fnM) {
          const fnName = fnM[1].split('::').pop();
          addFn(fnName, lineNo);
          if (/extern\s+"C"|dllexport/.test(line)) addExp(fnName);
        }
      }
    }
  } else if (language === 'java') {
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const lineNo = idx + 1;
      const impM = line.match(/^\s*import\s+(?:static\s+)?([A-Za-z0-9_.*]+)\s*;/);
      if (impM) addImp(impM[1]);
      const clsM = line.match(
        /^\s*(public\s+)?(?:abstract\s+|final\s+|sealed\s+|static\s+)*(class|interface|enum|record)\s+([A-Za-z_][A-Za-z0-9_]*)/
      );
      if (clsM) {
        addCls(clsM[3], lineNo, clsM[2]);
        if (clsM[1]) addExp(clsM[3]);
      }
      const methM = line.match(
        /^\s*(?:public|private|protected)\s+(?:static\s+|final\s+|synchronized\s+|abstract\s+)*(?:<[^>]+>\s+)?[A-Za-z_][A-Za-z0-9_<>\[\]]*\s+([A-Za-z_][A-Za-z0-9_]*)\s*\([^;]*\)\s*(?:throws\s+[^{]+)?\{/
      );
      if (methM) addFn(methM[1], lineNo);
    }
  } else if (language === 'shell') {
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const lineNo = idx + 1;
      const srcM = line.match(/^\s*(?:source|\.)\s+['"]?([^\s'"]+)/);
      if (srcM) addImp(srcM[1]);
      const fnM = line.match(/^\s*(?:function\s+([A-Za-z_][A-Za-z0-9_-]*)(?:\s*\(\s*\))?|([A-Za-z_][A-Za-z0-9_-]*)\s*\(\s*\))\s*\{?/);
      if (fnM) addFn(fnM[1] || fnM[2], lineNo);
      const expM = line.match(/^\s*export\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (expM) addExp(expM[1]);
    }
  } else if (language === 'html') {
    for (const m of cleaned.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)=['"]([^'"]+)['"]/gi)) {
      addImp(m[1]);
    }
    for (const m of cleaned.matchAll(/\bid=['"]([A-Za-z_][A-Za-z0-9_-]*)['"]/g)) {
      addCls(`#${m[1]}`, 1, 'element');
    }
  } else if (language === 'css') {
    for (const m of cleaned.matchAll(/@import\s+(?:url\()?['"]([^'"]+)['"]\)?/gi)) {
      addImp(m[1]);
    }
    for (let idx = 0; idx < lines.length; idx++) {
      const kf = lines[idx].match(/^\s*@keyframes\s+([A-Za-z_-][A-Za-z0-9_-]*)/);
      if (kf) addFn(kf[1], idx + 1);
      const sel = lines[idx].match(/^\s*([.#][A-Za-z_-][A-Za-z0-9_-]*)\s*[{,]/);
      if (sel) addCls(sel[1], idx + 1, 'selector');
    }
  }

  const symbols = [...new Set([...classes, ...functions])].slice(0, 60);
  const bytes = new TextEncoder().encode(src).length;

  return {
    language,
    filename: String(filename || ''),
    lineCount,
    lines: lineCount,
    nonEmptyLines,
    commentLines,
    bytes,
    functions: functions.slice(0, 80),
    classes: classes.slice(0, 50),
    imports: imports.slice(0, 60),
    exports: exportsList.slice(0, 60),
    symbols,
    symbolDetails: symbolDetails.slice(0, 100),
  };
}

// ============================================================================
// Pure-JS JPEG APP1/EXIF Parser & Binary Image Dimension Sniffer
// ============================================================================

const ORIENTATION_LABELS = Object.freeze({
  1: 'Normal',
  2: 'Flip Horizontal',
  3: 'Rotate 180',
  4: 'Flip Vertical',
  5: 'Transpose',
  6: 'Rotate 90 CW',
  7: 'Transverse',
  8: 'Rotate 270 CW',
});

export function parseJpegExif(input) {
  let bytes;
  if (input instanceof Uint8Array) bytes = input;
  else if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
  else if (ArrayBuffer.isView(input)) bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  else return null;

  if (bytes.length < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;

  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) return null;
    const marker = bytes[offset++];
    // Stop at SOS (0xDA) or EOI (0xD9)
    if (marker === 0xda || marker === 0xd9) return null;
    // Standalone markers without length
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (offset + 2 > bytes.length) return null;
    const segLen = view.getUint16(offset, false);
    if (segLen < 2 || offset + segLen > bytes.length) return null;

    if (marker === 0xe1 && segLen >= 16) {
      const start = offset + 2;
      // Check "Exif\0\0"
      if (
        bytes[start] === 0x45 &&
        bytes[start + 1] === 0x78 &&
        bytes[start + 2] === 0x69 &&
        bytes[start + 3] === 0x66 &&
        bytes[start + 4] === 0x00 &&
        bytes[start + 5] === 0x00
      ) {
        return parseTiffExif(bytes, view, start + 6, offset + segLen);
      }
    }
    offset += segLen;
  }
  return null;
}

function parseTiffExif(bytes, view, tiffStart, segEnd) {
  if (tiffStart + 8 > segEnd) return null;
  const endian = String.fromCharCode(bytes[tiffStart], bytes[tiffStart + 1]);
  const little = endian === 'II';
  if (!little && endian !== 'MM') return null;
  if (view.getUint16(tiffStart + 2, little) !== 42) return null;
  const ifd0Rel = view.getUint32(tiffStart + 4, little);
  const ifd0Offset = tiffStart + ifd0Rel;
  if (ifd0Offset + 2 > segEnd) return null;

  const readString = (absOffset, count) => {
    if (count <= 0 || absOffset < tiffStart || absOffset + count > segEnd) return '';
    let s = '';
    for (let i = 0; i < count; i++) {
      const code = bytes[absOffset + i];
      if (code === 0) break;
      if (code >= 32 && code <= 126) s += String.fromCharCode(code);
    }
    return s.trim();
  };

  const readRational = (absOffset) => {
    if (absOffset < tiffStart || absOffset + 8 > segEnd) return null;
    const num = view.getUint32(absOffset, little);
    const den = view.getUint32(absOffset + 4, little);
    if (!den) return null;
    return { num, den, value: num / den };
  };

  const parseIfd = (ifdOff) => {
    const map = new Map();
    if (ifdOff < tiffStart || ifdOff + 2 > segEnd) return map;
    const count = view.getUint16(ifdOff, little);
    if (count > 256 || ifdOff + 2 + count * 12 > segEnd) return map;
    for (let i = 0; i < count; i++) {
      const entryOff = ifdOff + 2 + i * 12;
      const tag = view.getUint16(entryOff, little);
      const type = view.getUint16(entryOff + 2, little);
      const numVal = view.getUint32(entryOff + 4, little);
      const valFieldOff = entryOff + 8;

      if (type === 2) {
        // ASCII
        const strOff = numVal <= 4 ? valFieldOff : tiffStart + view.getUint32(valFieldOff, little);
        const s = readString(strOff, numVal);
        if (s) map.set(tag, s);
      } else if (type === 3) {
        // SHORT
        map.set(tag, view.getUint16(valFieldOff, little));
      } else if (type === 4) {
        // LONG
        map.set(tag, view.getUint32(valFieldOff, little));
      } else if (type === 5) {
        // RATIONAL
        const ratOff = tiffStart + view.getUint32(valFieldOff, little);
        const rat = readRational(ratOff);
        if (rat) map.set(tag, rat);
      }
    }
    return map;
  };

  const ifd0 = parseIfd(ifd0Offset);
  const exifPtr = ifd0.get(0x8769);
  const exifSub = typeof exifPtr === 'number' ? parseIfd(tiffStart + exifPtr) : new Map();

  const out = {};
  if (ifd0.has(0x010f)) out.make = ifd0.get(0x010f);
  if (ifd0.has(0x0110)) out.model = ifd0.get(0x0110);
  if (ifd0.has(0x0112)) {
    const ori = ifd0.get(0x0112);
    out.orientation = ori;
    if (ORIENTATION_LABELS[ori]) out.orientationLabel = ORIENTATION_LABELS[ori];
  }
  if (ifd0.has(0x0131)) out.software = ifd0.get(0x0131);
  if (exifSub.has(0x9003)) out.dateTime = exifSub.get(0x9003);
  else if (ifd0.has(0x0132)) out.dateTime = ifd0.get(0x0132);

  if (exifSub.has(0x829d)) {
    const fn = exifSub.get(0x829d);
    if (fn && Number.isFinite(fn.value)) out.fNumber = `f/${Number(fn.value.toFixed(1))}`;
  }
  if (exifSub.has(0x829a)) {
    const exp = exifSub.get(0x829a);
    if (exp && Number.isFinite(exp.value) && exp.value > 0) {
      out.exposureTime = exp.value < 1 ? `1/${Math.round(1 / exp.value)}s` : `${Number(exp.value.toFixed(2))}s`;
    }
  }
  if (exifSub.has(0x8827)) out.iso = exifSub.get(0x8827);
  if (exifSub.has(0xa002)) out.width = exifSub.get(0xa002);
  if (exifSub.has(0xa003)) out.height = exifSub.get(0xa003);

  return Object.keys(out).length ? out : null;
}

function sniffImageDimensions(bytes) {
  if (!bytes || bytes.length < 10) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  ) {
    return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
  }

  // GIF: GIF87a / GIF89a
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  }

  // JPEG: SOF0 (0xC0) / SOF2 (0xC2)
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let off = 2;
    while (off + 4 <= bytes.length) {
      if (bytes[off] !== 0xff) break;
      while (off < bytes.length && bytes[off] === 0xff) off++;
      if (off >= bytes.length) break;
      const marker = bytes[off++];
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
      if (off + 2 > bytes.length) break;
      const len = view.getUint16(off, false);
      if (len < 2 || off + len > bytes.length) break;
      if ((marker === 0xc0 || marker === 0xc1 || marker === 0xc2) && len >= 9) {
        return { height: view.getUint16(off + 3, false), width: view.getUint16(off + 5, false) };
      }
      off += len;
    }
  }
  return null;
}

// ============================================================================
// Pure-JS arXiv Atom XML Parser
// ============================================================================

export function parseArxivAtomXml(xml, fallbackId = '') {
  const src = String(xml || '');
  const entryMatch = src.match(/<entry\b[^>]*>([\s\S]*?)<\/entry>/i);
  if (!entryMatch) return null;
  const entry = entryMatch[1];

  const extractTag = (tag) => {
    const m = entry.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
    return m ? decodeHtmlEntities(m[1]).replace(/\s+/g, ' ').trim() : '';
  };

  const title = extractTag('title');
  const abstract = extractTag('summary');
  const published = extractTag('published').slice(0, 10);
  const updated = extractTag('updated').slice(0, 10);
  const idRaw = extractTag('id');
  const arxivId = extractArxivId(idRaw) || fallbackId;
  const doi = extractTag('arxiv:doi');

  const authors = [];
  for (const m of entry.matchAll(/<author\b[^>]*>[\s\S]*?<name\b[^>]*>([\s\S]*?)<\/name>[\s\S]*?<\/author>/gi)) {
    const name = decodeHtmlEntities(m[1]).replace(/\s+/g, ' ').trim();
    if (name) authors.push(name);
  }

  const categories = [];
  for (const m of entry.matchAll(/<(?:arxiv:primary_category|category)\b[^>]*\bterm=['"]([^'"]+)['"]/gi)) {
    if (!categories.includes(m[1])) categories.push(m[1]);
  }

  let pdfUrl = arxivId ? `https://arxiv.org/pdf/${arxivId}.pdf` : '';
  const pdfLink = entry.match(/<link\b[^>]*\btitle=['"]pdf['"][^>]*\bhref=['"]([^'"]+)['"]/i)
    || entry.match(/<link\b[^>]*\bhref=['"]([^'"]+)['"][^>]*\btitle=['"]pdf['"]/i);
  if (pdfLink) pdfUrl = decodeHtmlEntities(pdfLink[1]);

  if (!title && !abstract) return null;

  return {
    arxivId,
    title: title || `arXiv:${arxivId}`,
    authors,
    published,
    updated,
    categories,
    abstract,
    pdfUrl,
    doi: doi || undefined,
    source: 'arxiv-atom',
  };
}

// ============================================================================
// PDF.js Lazy Loader + Pure-JS Offline PDF Fallback (Zero Binary Garbage)
// ============================================================================

async function loadPdfJs(customLoader = null) {
  if (typeof customLoader === 'function') {
    return customLoader();
  }
  if (_pdfjsPromise) return _pdfjsPromise;
  _pdfjsPromise = (async () => {
    const mod = await import(/* @vite-ignore */ PDFJS_MODULE_URL);
    const pdfjs = mod?.getDocument ? mod : mod?.default;
    if (!pdfjs || typeof pdfjs.getDocument !== 'function') {
      throw new Error('PDF.js module did not expose getDocument');
    }
    if (pdfjs.GlobalWorkerOptions) {
      pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
    }
    return pdfjs;
  })().catch((err) => {
    _pdfjsPromise = null;
    throw err;
  });
  return _pdfjsPromise;
}

function unescapePdfLiteral(str) {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '\\' && i + 1 < str.length) {
      const n = str[i + 1];
      if (n === 'n') { out += '\n'; i++; }
      else if (n === 'r') { out += '\r'; i++; }
      else if (n === 't') { out += '\t'; i++; }
      else if (n === 'b') { out += '\b'; i++; }
      else if (n === 'f') { out += '\f'; i++; }
      else if (n === '(' || n === ')' || n === '\\') { out += n; i++; }
      else if (n === '\n' || n === '\r') {
        i++;
        if (n === '\r' && str[i + 1] === '\n') i++;
      } else if (/[0-7]/.test(n)) {
        const oct = str.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)[0];
        out += String.fromCharCode(parseInt(oct, 8));
        i += oct.length;
      } else {
        out += n;
        i++;
      }
    } else {
      out += ch;
    }
  }
  return out;
}

function decodePdfHexString(hexStr) {
  const clean = hexStr.replace(/\s+/g, '');
  if (clean.length < 2) return '';
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const bytes = new Uint8Array(padded.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16);
  }
  // UTF-16BE with BOM FEFF
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function cleanPdfPrintableChunk(raw) {
  const stripped = String(raw || '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return '';
  if (/%PDF-|\bendobj\b|\bstartxref\b|\bxref\b|\bendstream\b|\/FlateDecode|\/Type\s*\/Page/i.test(stripped)) {
    return '';
  }
  let printable = 0;
  for (let i = 0; i < stripped.length; i++) {
    const c = stripped.charCodeAt(i);
    if ((c >= 32 && c <= 126) || (c >= 160 && c <= 0x024f) || c === 0x2013 || c === 0x2014 || c === 0x2019) {
      printable++;
    }
  }
  if (printable / stripped.length < 0.85) return '';
  return stripped;
}

function extractTextFromPdfContent(content) {
  const parts = [];
  const btRe = /\bBT\b([\s\S]{1,16384}?)\bET\b/g;
  for (const block of content.matchAll(btRe)) {
    const body = block[1];
    const lineTokens = [];
    // Match TJ arrays [...] TJ, literal (...) Tj/', or hex <...> Tj/'
    const tokenRe = /\[([\s\S]{1,4096}?)\]\s*TJ|\(((?:\\.|[^\\()])*)\)\s*(?:Tj|')|<([0-9A-Fa-f\s]{2,1024})>\s*(?:Tj|')/g;
    for (const m of body.matchAll(tokenRe)) {
      if (m[1] !== undefined) {
        let arrText = '';
        for (const elem of m[1].matchAll(/\(((?:\\.|[^\\()])*)\)|<([0-9A-Fa-f\s]{2,1024})>/g)) {
          if (elem[1] !== undefined) arrText += unescapePdfLiteral(elem[1]);
          else if (elem[2] !== undefined) arrText += decodePdfHexString(elem[2]);
        }
        const cleaned = cleanPdfPrintableChunk(arrText);
        if (cleaned) lineTokens.push(cleaned);
      } else if (m[2] !== undefined) {
        const cleaned = cleanPdfPrintableChunk(unescapePdfLiteral(m[2]));
        if (cleaned) lineTokens.push(cleaned);
      } else if (m[3] !== undefined) {
        const cleaned = cleanPdfPrintableChunk(decodePdfHexString(m[3]));
        if (cleaned) lineTokens.push(cleaned);
      }
    }
    if (lineTokens.length) parts.push(lineTokens.join(' '));
  }
  return parts.join('\n').trim();
}

async function tryInflateFlateStreams(bytes, latin1) {
  if (typeof DecompressionStream !== 'function') return [];
  const out = [];
  const streamRe = /\/FlateDecode[\s\S]{0,200}?stream\r?\n/g;
  let totalDecompressed = 0;
  let attempts = 0;

  for (const m of latin1.matchAll(streamRe)) {
    if (attempts >= 16 || totalDecompressed >= 1_500_000) break;
    const dataStart = m.index + m[0].length;
    const endIdx = latin1.indexOf('endstream', dataStart);
    if (endIdx <= dataStart) continue;
    let dataEnd = endIdx;
    while (dataEnd > dataStart && (bytes[dataEnd - 1] === 0x0a || bytes[dataEnd - 1] === 0x0d)) {
      dataEnd--;
    }
    if (dataEnd - dataStart <= 2 || dataEnd - dataStart > 512_000) continue;
    attempts++;

    try {
      const slice = bytes.subarray(dataStart, dataEnd);
      const ds = new DecompressionStream('deflate');
      const writer = ds.writable.getWriter();
      writer.write(slice).catch(() => {});
      writer.close().catch(() => {});
      const reader = ds.readable.getReader();
      const chunks = [];
      let streamBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          streamBytes += value.length;
          if (streamBytes > 400_000) {
            await reader.cancel().catch(() => {});
            break;
          }
          chunks.push(value);
        }
      }
      totalDecompressed += streamBytes;
      let text = '';
      for (const ch of chunks) {
        for (let i = 0; i < ch.length; i++) text += String.fromCharCode(ch[i]);
      }
      const extracted = extractTextFromPdfContent(text);
      if (extracted) out.push(extracted);
    } catch {
      // Ignore malformed/non-zlib streams safely
    }
  }
  return out;
}

export async function extractPdfTextFallback(bytesInput, filename = 'document.pdf') {
  const bytes = bytesInput instanceof Uint8Array
    ? bytesInput
    : new Uint8Array(bytesInput || 0);

  // Decode bounded bytes via Latin-1 loop (avoids spread stack overflow)
  const scanLen = Math.min(bytes.length, 4 * 1024 * 1024);
  let latin1 = '';
  for (let i = 0; i < scanLen; i++) {
    latin1 += String.fromCharCode(bytes[i]);
  }

  const headerSlice = latin1.slice(0, 1024);
  const verMatch = headerSlice.match(/%PDF-(\d+\.\d+)/);
  const encrypted = /\/Encrypt\b/.test(latin1);

  // Page count
  let pageCount = 0;
  for (const m of latin1.matchAll(/\/Type\s*\/Pages\b[\s\S]{0,400}?\/Count\s+(\d+)/g)) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > pageCount) pageCount = n;
  }
  if (pageCount === 0) {
    const pageMatches = latin1.match(/\/Type\s*\/Page\b(?!s)/g);
    pageCount = pageMatches ? pageMatches.length : (verMatch ? 1 : 0);
  }

  const readInfoField = (key) => {
    const litRe = new RegExp(`\\/${key}\\s*\\(((?:\\\\.|[^\\\\()])*)\\)`);
    const litM = latin1.match(litRe);
    if (litM) {
      const cleaned = cleanPdfPrintableChunk(unescapePdfLiteral(litM[1]));
      if (cleaned) return cleaned;
    }
    const hexRe = new RegExp(`\\/${key}\\s*<([0-9A-Fa-f\\s]{2,512})>`);
    const hexM = latin1.match(hexRe);
    if (hexM) {
      const cleaned = cleanPdfPrintableChunk(decodePdfHexString(hexM[1]));
      if (cleaned) return cleaned;
    }
    return '';
  };

  const title = readInfoField('Title') || filename;
  const author = readInfoField('Author');
  const subject = readInfoField('Subject');
  const creator = readInfoField('Creator');
  const producer = readInfoField('Producer');

  const textBlocks = [];
  if (!encrypted) {
    const directText = extractTextFromPdfContent(latin1);
    if (directText) textBlocks.push(directText);
    if (/\/FlateDecode\b/.test(latin1)) {
      const inflated = await tryInflateFlateStreams(bytes, latin1);
      textBlocks.push(...inflated);
    }
  }

  const joined = textBlocks.join('\n\n').trim().slice(0, MAX_EXTRACTED_CHARS);
  const pdfPages = joined
    ? textBlocks.slice(0, MAX_PDF_PAGES).map((t, idx) => ({
        page: idx + 1,
        text: t.slice(0, 8000),
        charCount: t.length,
      }))
    : [];

  let notice = '';
  if (encrypted) {
    notice = 'PDF is encrypted or password-protected; embedded text cannot be extracted without unlocking.';
  } else if (!joined) {
    notice =
      'Offline fallback mode: PDF.js CDN unavailable to decode compressed font/CMap streams. Reconnect online or use the local MAJORIS daemon for full text extraction.';
  }

  return {
    pageCount: Math.max(pageCount, pdfPages.length),
    extractedPages: pdfPages.length,
    title,
    author,
    subject,
    creator,
    producer,
    pdfVersion: verMatch ? verMatch[1] : undefined,
    engine: 'pdf-fallback',
    encrypted,
    notice: notice || undefined,
    pdfPages,
    extractedText: joined,
  };
}

// ============================================================================
// Canonical Artifact Normalizer
// ============================================================================

export function normalizeArtifact(raw = {}, defaults = {}) {
  const merged = { ...defaults, ...raw };
  const kind = String(merged.kind || 'document').toLowerCase();
  const title = String(merged.title || 'Spatial Artifact').trim() || 'Spatial Artifact';
  const subtitle = String(merged.subtitle || merged.author || '').trim();
  const url = typeof merged.url === 'string' && merged.url.trim() ? merged.url.trim() : undefined;
  const mediaUrl = typeof merged.mediaUrl === 'string' && merged.mediaUrl.trim() ? merged.mediaUrl.trim() : undefined;
  const dataUrl = typeof merged.dataUrl === 'string' && merged.dataUrl.trim() ? merged.dataUrl.trim() : undefined;
  const mimeType = typeof (merged.mimeType || merged.mime) === 'string' ? (merged.mimeType || merged.mime) : undefined;

  const ytId = merged.ytId || (kind === 'youtube' && url ? extractYouTubeId(url) : undefined);
  let embedUrl = typeof merged.embedUrl === 'string' && merged.embedUrl.trim() ? merged.embedUrl.trim() : undefined;
  if (!embedUrl && ytId) {
    embedUrl = `https://www.youtube-nocookie.com/embed/${ytId}?enablejsapi=1&rel=0`;
  }

  const structuredData =
    merged.structuredData && typeof merged.structuredData === 'object'
      ? { ...merged.structuredData }
      : {};

  // Normalize chapters with seconds
  const rawChapters = Array.isArray(structuredData.chapters)
    ? structuredData.chapters
    : Array.isArray(merged.chapters)
      ? merged.chapters
      : [];
  const chapters = rawChapters
    .map((c) => {
      if (!c || typeof c !== 'object') return null;
      const time = String(c.time ?? formatDuration(c.seconds ?? 0));
      const seconds = Number.isFinite(c.seconds) ? Math.max(0, Math.floor(c.seconds)) : parseTimestampToSeconds(time);
      const label = String(c.label ?? c.title ?? '').trim();
      return label ? { time, seconds, label } : null;
    })
    .filter(Boolean);
  if (chapters.length) structuredData.chapters = chapters;

  const rawExtracted = String(
    merged.extractedText ?? merged.transcript ?? merged.description ?? merged.excerpt ?? ''
  ).slice(0, MAX_EXTRACTED_CHARS);
  const summary = String(
    merged.summary || merged.description || rawExtracted.slice(0, 420) || `${title} (${kind})`
  ).slice(0, 1200);
  const excerpt = String(merged.excerpt || rawExtracted || summary).slice(0, 2400);

  const kpis = sanitizeKpis(merged.kpis);
  const keywords = Array.isArray(merged.keywords) && merged.keywords.length
    ? merged.keywords.slice(0, 10)
    : topKeywords(`${title} ${subtitle} ${summary} ${rawExtracted.slice(0, 4000)}`);
  const tags = dedupeTags([
    ...(Array.isArray(merged.tags) ? merged.tags : []),
    ...keywords.map((k) => k?.word),
  ]);

  const paletteHexes = Array.isArray(merged.palette)
    ? merged.palette.map((p) => (typeof p === 'string' ? p : p?.hex)).filter(Boolean)
    : Array.isArray(structuredData.palette)
      ? structuredData.palette.map((p) => (typeof p === 'string' ? p : p?.hex)).filter(Boolean)
      : undefined;

  const artifact = {
    id: String(merged.id || makeArtifactId()),
    kind,
    title,
    subtitle,
    ...(url ? { url } : {}),
    ...(mediaUrl ? { mediaUrl } : {}),
    ...(dataUrl ? { dataUrl } : {}),
    ...(embedUrl ? { embedUrl } : {}),
    ...(mimeType ? { mimeType } : {}),
    kpis,
    summary,
    extractedText: rawExtracted,
    structuredData,
    tags,
    createdAt: String(merged.createdAt || new Date().toISOString()),

    // Legacy compatibility aliases
    source: String(merged.source || 'transposer'),
    ...(merged.author || subtitle ? { author: String(merged.author || subtitle) } : {}),
    ...(ytId ? { ytId } : {}),
    ...(merged.arxivId ? { arxivId: merged.arxivId } : {}),
    ...(merged.thumbnail ? { thumbnail: merged.thumbnail } : {}),
    ...(Number.isFinite(merged.bytes) ? { bytes: merged.bytes } : {}),
    ...(Number.isFinite(merged.width) ? { width: merged.width } : {}),
    ...(Number.isFinite(merged.height) ? { height: merged.height } : {}),
    ...(Number.isFinite(merged.meanLuminance) ? { meanLuminance: merged.meanLuminance } : {}),
    ...(paletteHexes ? { palette: paletteHexes } : {}),
    ...(chapters.length ? { chapters } : {}),
    description: String(merged.description ?? summary),
    ...(typeof merged.transcript === 'string' ? { transcript: merged.transcript } : {}),
    excerpt,
    wordCount: Number.isFinite(merged.wordCount) ? merged.wordCount : countWords(rawExtracted || summary),
    keywords,
    ...(merged.stats ? { stats: merged.stats } : {}),
    ...(merged.rows !== undefined ? { rows: merged.rows } : {}),
    ...(Array.isArray(merged.columns) ? { columns: merged.columns } : {}),
    ...(merged.lines !== undefined ? { lines: merged.lines } : {}),
    ...(merged.structure ? { structure: merged.structure } : {}),
    ...(Array.isArray(merged.keys) ? { keys: merged.keys } : {}),
    ...(Array.isArray(merged.symbols) ? { symbols: merged.symbols } : {}),
    ...(Array.isArray(merged.findings) ? { findings: merged.findings } : {}),
  };

  return artifact;
}

// ============================================================================
// Daemon Merging & Standalone URL Transposition
// ============================================================================

async function fetchJsonSafe(url, opts = {}, timeoutMs = 8000) {
  try {
    const res = await fetch(url, { ...opts, signal: timeoutSignal(timeoutMs) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function fetchTextSafe(url, opts = {}, timeoutMs = 8000) {
  try {
    const res = await fetch(url, { ...opts, signal: timeoutSignal(timeoutMs) });
    if (!res.ok) return null;
    const text = await res.text();
    return { text, contentType: res.headers?.get?.('content-type') || '' };
  } catch {
    return null;
  }
}

function reconstructOpenAlexAbstract(invIdx) {
  if (!invIdx || typeof invIdx !== 'object') return '';
  const pairs = [];
  for (const [word, positions] of Object.entries(invIdx)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      pairs.push([pos, word]);
    }
  }
  pairs.sort((a, b) => a[0] - b[0]);
  return pairs.map((p) => p[1]).join(' ').trim();
}

async function normalizeDaemonTranspose(d, originalUrl) {
  const kind = String(d.kind || '').toLowerCase();
  const ytId = d.ytId || extractYouTubeId(d.url || originalUrl);

  if (kind === 'youtube' || ytId) {
    let title = d.title || `YouTube Video (${ytId})`;
    let author = d.author || 'YouTube Creator';
    let thumbnail = d.thumbnail || (ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : undefined);

    if (ytId && /^YouTube Video\s*\(/i.test(title)) {
      const oembed = await fetchJsonSafe(
        `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${ytId}&format=json`,
        {},
        4500
      );
      if (oembed) {
        title = oembed.title || title;
        author = oembed.author_name || author;
        thumbnail = oembed.thumbnail_url || thumbnail;
      }
    }

    const transcript = String(d.transcript || '').slice(0, 24000);
    const chapters = Array.isArray(d.chapters)
      ? d.chapters.map((c) => ({
          time: String(c.time ?? formatDuration(c.seconds ?? 0)),
          seconds: Number.isFinite(c.seconds) ? c.seconds : parseTimestampToSeconds(c.time),
          label: String(c.label || ''),
        })).filter((c) => c.label)
      : [];
    const transcriptSegments = Array.isArray(d.transcriptSegments) ? d.transcriptSegments : undefined;
    const transcriptWords = countWords(transcript);
    const kpis = [
      { label: 'Channel', value: author },
      { label: 'Chapters', value: String(chapters.length) },
      { label: 'Transcript', value: transcriptWords ? `${transcriptWords} words` : 'Unavailable' },
    ];
    if (Number.isFinite(d.durationSec) && d.durationSec > 0) {
      kpis.push({ label: 'Duration', value: formatDuration(d.durationSec) });
    }

    return normalizeArtifact({
      kind: 'youtube',
      source: 'local-daemon',
      url: d.url || originalUrl,
      ytId,
      embedUrl: ytId ? `https://www.youtube-nocookie.com/embed/${ytId}?enablejsapi=1&rel=0` : undefined,
      title,
      subtitle: author,
      author,
      thumbnail,
      kpis,
      summary: d.summary || d.description || `YouTube video "${title}" by ${author}.`,
      description: d.description || d.summary || '',
      transcript,
      extractedText: transcript || d.description || d.excerpt || '',
      chapters,
      structuredData: {
        chapters,
        ...(transcriptSegments ? { transcriptSegments } : {}),
      },
      tags: ['youtube', ...(d.tags || [])],
    });
  }

  const gh = extractGitHubRepo(d.url || originalUrl);
  if (kind === 'github' || gh) {
    const owner = d.owner || gh?.owner || d.author || 'github';
    const repo = d.repo || gh?.repo || 'repo';
    const fullName = d.fullName || d.title || `${owner}/${repo}`;
    const branch = d.branch || d.default_branch || 'main';
    const stars = d.stars ?? d.stats?.stars ?? 0;
    const forks = d.forks ?? d.stats?.forks ?? 0;
    const issues = d.issues ?? d.stats?.issues ?? 0;
    const language = d.language || d.stats?.language || 'Multi';
    const license = d.license || '';
    const topics = Array.isArray(d.topics) ? d.topics : [];
    let readme = String(d.readme || d.readmeExcerpt || '');
    let tree = Array.isArray(d.tree) ? d.tree : Array.isArray(d.files) ? d.files : [];

    // Best-effort enrichment for README & file tree if daemon did not include them
    if (!readme && gh) {
      const r = await fetchTextSafe(`https://raw.githubusercontent.com/${owner}/${repo}/${branch}/README.md`, {}, 4500);
      if (r?.text) readme = r.text.slice(0, 16000);
    }
    if (!tree.length && gh) {
      const contents = await fetchJsonSafe(`https://api.github.com/repos/${owner}/${repo}/contents`, {}, 4500);
      if (Array.isArray(contents)) {
        tree = contents
          .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1))
          .slice(0, 60)
          .map((e) => ({ name: e.name, path: e.path || e.name, type: e.type, size: e.size || 0 }));
      }
    }

    const summary = d.summary || d.description || `${fullName} (${language}) — ${stars} stars, ${forks} forks.`;
    const extracted = [summary, readme ? `\n\nREADME:\n${readme}` : ''].join('').trim();

    return normalizeArtifact({
      kind: 'github',
      source: 'local-daemon',
      url: d.url || originalUrl,
      title: fullName,
      subtitle: `${language} repository`,
      author: owner,
      kpis: [
        { label: 'Stars', value: String(stars) },
        { label: 'Forks', value: String(forks) },
        { label: 'Language', value: String(language) },
        { label: 'Issues', value: String(issues) },
        ...(license ? [{ label: 'License', value: String(license) }] : []),
        ...(tree.length ? [{ label: 'Files', value: String(tree.length) }] : []),
      ],
      stats: { stars, forks, issues, language },
      summary,
      description: d.description || summary,
      extractedText: extracted,
      structuredData: {
        github: {
          owner,
          repo,
          fullName,
          branch,
          stars,
          forks,
          issues,
          language,
          license: license || undefined,
          topics,
          tree,
          readmeExcerpt: readme.slice(0, 4000),
          updatedAt: d.updatedAt || undefined,
        },
      },
      tags: ['github', language.toLowerCase(), ...topics],
    });
  }

  const arxivId = d.arxivId || extractArxivId(d.url || originalUrl);
  if (kind === 'arxiv' || arxivId) {
    const authors = Array.isArray(d.authors)
      ? d.authors
      : typeof d.author === 'string' && d.author.trim()
        ? d.author.split(',').map((s) => s.trim()).filter(Boolean)
        : [];
    const categories = Array.isArray(d.categories)
      ? d.categories
      : d.stats?.language
        ? [String(d.stats.language)]
        : ['arXiv'];
    const published = String(d.published || d.stats?.stars || '').slice(0, 10) || 'Preprint';
    const abstract = String(d.abstract || d.description || d.excerpt || '');

    return normalizeArtifact({
      kind: 'arxiv',
      source: 'local-daemon',
      url: d.url || originalUrl,
      arxivId,
      title: d.title || `arXiv:${arxivId}`,
      subtitle: authors.slice(0, 3).join(', ') || 'arXiv Preprint',
      author: authors.join(', ') || 'arXiv Preprint',
      kpis: [
        { label: 'arXiv ID', value: arxivId || 'Preprint' },
        { label: 'Published', value: published },
        { label: 'Authors', value: String(authors.length || 1) },
        { label: 'Category', value: categories[0] || 'arXiv' },
      ],
      stats: { stars: published, forks: String(authors.length || 1), language: categories[0] || 'arXiv', issues: arxivId || '' },
      summary: abstract.slice(0, 500) || `Scientific preprint arXiv:${arxivId}.`,
      description: abstract,
      extractedText: abstract,
      structuredData: {
        arxiv: {
          arxivId,
          authors,
          published,
          categories,
          abstract,
          pdfUrl: d.pdfUrl || (arxivId ? `https://arxiv.org/pdf/${arxivId}.pdf` : ''),
          doi: d.doi || undefined,
          source: 'local-daemon',
        },
      },
      tags: ['arxiv', 'research', ...categories.map((c) => c.toLowerCase())],
    });
  }

  let hostname = 'web';
  try {
    hostname = new URL(d.url || originalUrl).hostname;
  } catch { /* ignore */ }
  const extracted = String(d.extractedText || d.text || d.markdown || d.content || d.excerpt || '');

  return normalizeArtifact({
    kind: kind || 'web',
    source: 'local-daemon',
    url: d.url || originalUrl,
    title: d.title || hostname,
    subtitle: hostname,
    author: d.author || hostname,
    kpis: [
      { label: 'Host', value: hostname },
      { label: 'Words', value: String(countWords(extracted)) },
      { label: 'Source', value: 'Daemon' },
    ],
    summary: d.summary || d.description || extracted.slice(0, 400) || `Web page from ${hostname}`,
    extractedText: extracted,
    structuredData: {
      ...(d.structuredData || {}),
      web: {
        hostname,
        contentType: d.contentType || 'text/html',
        corsBlocked: false,
        source: 'local-daemon',
      },
    },
    tags: ['web', hostname],
  });
}

async function transposeGitHubStandalone(gh, url) {
  const { owner, repo } = gh;
  const repoData = await fetchJsonSafe(`https://api.github.com/repos/${owner}/${repo}`, {}, 6000);
  const branch = repoData?.default_branch || 'main';

  const [contentsData, readmeRes] = await Promise.all([
    fetchJsonSafe(`https://api.github.com/repos/${owner}/${repo}/contents`, {}, 6000),
    fetchTextSafe(`https://raw.githubusercontent.com/${owner}/${repo}/${branch}/README.md`, {}, 6000).then(
      async (r) => {
        if (r?.text) return r;
        const altBranch = branch === 'main' ? 'master' : 'main';
        return fetchTextSafe(`https://raw.githubusercontent.com/${owner}/${repo}/${altBranch}/README.md`, {}, 5000);
      }
    ),
  ]);

  const tree = Array.isArray(contentsData)
    ? contentsData
        .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1))
        .slice(0, 60)
        .map((e) => ({ name: e.name, path: e.path || e.name, type: e.type, size: e.size || 0 }))
    : [];

  const readme = readmeRes?.text ? readmeRes.text.slice(0, 16000) : '';
  const fullName = repoData?.full_name || `${owner}/${repo}`;
  const stars = repoData?.stargazers_count ?? 0;
  const forks = repoData?.forks_count ?? 0;
  const issues = repoData?.open_issues_count ?? 0;
  const language = repoData?.language || 'Multi';
  const license = repoData?.license?.spdx_id || repoData?.license?.name || '';
  const topics = Array.isArray(repoData?.topics) ? repoData.topics : [];
  const desc = repoData?.description || '';

  const summary = desc
    ? `${fullName}: ${desc}. Language: ${language}, Stars: ${stars}, Forks: ${forks}.`
    : `${fullName} repository (${language}).${readme ? ' README loaded.' : ' Connect the local MAJORIS daemon for authenticated GitHub API access.'}`;

  const treeText = tree.length
    ? `\n\nREPOSITORY FILES:\n${tree.slice(0, 30).map((f) => `${f.type === 'dir' ? '[dir]' : '[file]'} ${f.path}`).join('\n')}`
    : '';
  const extractedText = [summary, treeText, readme ? `\n\nREADME:\n${readme}` : ''].join('').trim();

  const kpis = [
    { label: 'Stars', value: repoData ? String(stars) : 'N/A' },
    { label: 'Forks', value: repoData ? String(forks) : 'N/A' },
    { label: 'Language', value: language },
    { label: 'Issues', value: repoData ? String(issues) : 'N/A' },
  ];
  if (license) kpis.push({ label: 'License', value: license });
  if (tree.length) kpis.push({ label: 'Files', value: String(tree.length) });

  return normalizeArtifact({
    kind: 'github',
    source: repoData ? 'github-api' : readme ? 'github-raw' : 'browser',
    url,
    title: fullName,
    subtitle: `${language} repository`,
    author: owner,
    kpis,
    stats: { stars, forks, issues, language },
    summary,
    description: desc || summary,
    extractedText,
    structuredData: {
      github: {
        owner,
        repo,
        fullName,
        branch,
        stars,
        forks,
        issues,
        language,
        license: license || undefined,
        topics,
        tree,
        readmeExcerpt: readme.slice(0, 4000),
        updatedAt: repoData?.updated_at || undefined,
      },
    },
    tags: ['github', language.toLowerCase(), ...topics],
  });
}

async function transposeArxivStandalone(arxivId, url) {
  const baseId = arxivId.replace(/v\d+$/i, '');

  // 1. Try real arXiv Atom XML API (works in Node 22 / daemon / CORS-permissive environments)
  const atomRes = await fetchTextSafe(
    `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(arxivId)}`,
    {},
    6500
  );
  if (atomRes?.text) {
    const parsed = parseArxivAtomXml(atomRes.text, arxivId);
    if (parsed) {
      return normalizeArtifact({
        kind: 'arxiv',
        source: 'arxiv-atom',
        url,
        arxivId: parsed.arxivId || arxivId,
        title: parsed.title,
        subtitle: parsed.authors.slice(0, 3).join(', ') || 'arXiv Preprint',
        author: parsed.authors.join(', ') || 'arXiv Preprint',
        kpis: [
          { label: 'arXiv ID', value: parsed.arxivId || arxivId },
          { label: 'Published', value: parsed.published || 'Preprint' },
          { label: 'Authors', value: String(parsed.authors.length || 1) },
          { label: 'Category', value: parsed.categories[0] || 'arXiv' },
        ],
        stats: {
          stars: parsed.published || 'Preprint',
          forks: String(parsed.authors.length || 1),
          language: parsed.categories[0] || 'arXiv',
          issues: parsed.arxivId || arxivId,
        },
        summary: parsed.abstract.slice(0, 500) || parsed.title,
        description: parsed.abstract,
        extractedText: `${parsed.title}\nAuthors: ${parsed.authors.join(', ')}\nPublished: ${parsed.published}\n\nAbstract:\n${parsed.abstract}`,
        structuredData: { arxiv: parsed },
        tags: ['arxiv', 'research', ...parsed.categories.map((c) => c.toLowerCase())],
      });
    }
  }

  // 2. CORS-open OpenAlex DOI fallback for standalone GitHub Pages PWA
  const openAlex = await fetchJsonSafe(
    `https://api.openalex.org/works/https://doi.org/10.48550/arXiv.${encodeURIComponent(baseId)}`,
    {},
    6500
  );
  if (openAlex && (openAlex.display_name || openAlex.title)) {
    const title = openAlex.display_name || openAlex.title;
    const authors = (openAlex.authorships || [])
      .map((a) => a?.author?.display_name)
      .filter(Boolean);
    const published = String(openAlex.publication_date || openAlex.publication_year || 'Preprint');
    const abstract = reconstructOpenAlexAbstract(openAlex.abstract_inverted_index);
    const categories = (openAlex.concepts || openAlex.topics || [])
      .slice(0, 5)
      .map((t) => t?.display_name)
      .filter(Boolean);
    const citedBy = Number.isFinite(openAlex.cited_by_count) ? openAlex.cited_by_count : undefined;

    const kpis = [
      { label: 'arXiv ID', value: arxivId },
      { label: 'Published', value: published },
      { label: 'Authors', value: String(authors.length || 1) },
      { label: 'Category', value: categories[0] || 'Research' },
    ];
    if (citedBy !== undefined) kpis.push({ label: 'Citations', value: String(citedBy) });

    return normalizeArtifact({
      kind: 'arxiv',
      source: 'openalex-api',
      url,
      arxivId,
      title,
      subtitle: authors.slice(0, 3).join(', ') || 'arXiv Preprint',
      author: authors.join(', ') || 'arXiv Preprint',
      kpis,
      stats: { stars: published, forks: String(authors.length || 1), language: categories[0] || 'arXiv', issues: arxivId },
      summary: abstract.slice(0, 500) || `Scientific preprint "${title}" (arXiv:${arxivId}).`,
      description: abstract || title,
      extractedText: `${title}\nAuthors: ${authors.join(', ')}\nPublished: ${published}\n\nAbstract:\n${abstract}`,
      structuredData: {
        arxiv: {
          arxivId,
          authors,
          published,
          categories,
          abstract,
          pdfUrl: `https://arxiv.org/pdf/${arxivId}.pdf`,
          doi: openAlex.doi || `10.48550/arXiv.${baseId}`,
          citedByCount: citedBy,
          source: 'openalex-api',
        },
      },
      tags: ['arxiv', 'research', ...categories.map((c) => c.toLowerCase())],
    });
  }

  // 3. Honest offline fallback
  const notice = `Indexed arXiv reference ${arxivId}. Direct metadata fetch was unavailable offline or blocked by CORS; connect the local MAJORIS daemon for full Atom XML & PDF extraction.`;
  return normalizeArtifact({
    kind: 'arxiv',
    source: 'browser',
    url,
    arxivId,
    title: `arXiv:${arxivId}`,
    subtitle: 'arXiv Preprint',
    author: 'arXiv Preprint',
    kpis: [
      { label: 'arXiv ID', value: arxivId },
      { label: 'Status', value: 'Metadata Pending' },
    ],
    stats: { stars: 'Preprint', forks: 'N/A', language: 'arXiv', issues: arxivId },
    summary: notice,
    extractedText: notice,
    structuredData: {
      arxiv: {
        arxivId,
        authors: [],
        published: '',
        categories: ['arXiv'],
        abstract: '',
        pdfUrl: `https://arxiv.org/pdf/${arxivId}.pdf`,
        source: 'offline',
      },
    },
    tags: ['arxiv', arxivId.toLowerCase()],
  });
}

async function transposeWebStandalone(url) {
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    return normalizeArtifact({
      kind: 'web',
      source: 'browser',
      url,
      title: url.slice(0, 64),
      summary: `Invalid or incomplete URL: ${url}`,
      extractedText: url,
      structuredData: { web: { hostname: 'unknown', corsBlocked: false, source: 'browser' } },
    });
  }

  const host = parsedUrl.hostname.toLowerCase();

  // 1. Wikipedia CORS-open REST API
  const wikiMatch = host.match(/^([a-z]{2,3})\.wikipedia\.org$/);
  if (wikiMatch && parsedUrl.pathname.startsWith('/wiki/')) {
    const langCode = wikiMatch[1];
    const slug = parsedUrl.pathname.slice('/wiki/'.length);
    const summaryData = await fetchJsonSafe(
      `https://${langCode}.wikipedia.org/api/rest_v1/page/summary/${slug}`,
      {},
      6000
    );
    if (summaryData && (summaryData.title || summaryData.extract)) {
      const text = summaryData.extract || '';
      return normalizeArtifact({
        kind: 'web',
        source: 'wikipedia-api',
        url,
        title: summaryData.title || decodeURIComponent(slug).replace(/_/g, ' '),
        subtitle: summaryData.description || `${langCode}.wikipedia.org`,
        kpis: [
          { label: 'Source', value: 'Wikipedia' },
          { label: 'Language', value: langCode.toUpperCase() },
          { label: 'Words', value: String(countWords(text)) },
        ],
        summary: text.slice(0, 500),
        extractedText: text,
        structuredData: {
          web: { hostname: host, contentType: 'application/json', corsBlocked: false, source: 'wikipedia-api' },
        },
        tags: ['wikipedia', 'web', langCode],
      });
    }
  }

  // 2. DOI / OpenAlex URLs
  if (host === 'doi.org' || host === 'dx.doi.org' || host === 'openalex.org') {
    const oaUrl = host === 'openalex.org'
      ? `https://api.openalex.org/works/${parsedUrl.pathname.replace(/^\/+/, '')}`
      : `https://api.openalex.org/works/https://doi.org${parsedUrl.pathname}`;
    const oa = await fetchJsonSafe(oaUrl, {}, 6000);
    if (oa && (oa.display_name || oa.title)) {
      const abstract = reconstructOpenAlexAbstract(oa.abstract_inverted_index);
      const authors = (oa.authorships || []).map((a) => a?.author?.display_name).filter(Boolean);
      return normalizeArtifact({
        kind: 'web',
        source: 'openalex-api',
        url,
        title: oa.display_name || oa.title,
        subtitle: authors.slice(0, 3).join(', ') || host,
        author: authors.join(', '),
        kpis: [
          { label: 'Source', value: 'OpenAlex' },
          { label: 'Year', value: String(oa.publication_year || 'N/A') },
          { label: 'Citations', value: String(oa.cited_by_count ?? 0) },
        ],
        summary: abstract.slice(0, 500) || oa.display_name || oa.title,
        extractedText: `${oa.display_name || oa.title}\n${authors.join(', ')}\n\n${abstract}`,
        structuredData: {
          web: { hostname: host, contentType: 'application/json', corsBlocked: false, source: 'openalex-api' },
        },
        tags: ['research', 'openalex'],
      });
    }
  }

  // 3. Direct fetch for CORS-open resources (JSON, CSV, Markdown, HTML, plain text)
  const direct = await fetchTextSafe(url, {}, 6500);
  if (direct && typeof direct.text === 'string') {
    const ct = direct.contentType.toLowerCase();
    const pathname = parsedUrl.pathname.toLowerCase();
    if (ct.includes('application/json') || pathname.endsWith('.json')) {
      return buildJsonArtifact(direct.text, { title: parsedUrl.pathname.split('/').pop() || host, url, source: 'browser-fetch' });
    }
    if (ct.includes('text/csv') || pathname.endsWith('.csv') || pathname.endsWith('.tsv')) {
      return buildCsvArtifact(direct.text, { title: parsedUrl.pathname.split('/').pop() || host, url, source: 'browser-fetch' });
    }
    if (ct.includes('text/markdown') || pathname.endsWith('.md')) {
      return buildMarkdownArtifact(direct.text, { title: parsedUrl.pathname.split('/').pop() || host, url, source: 'browser-fetch' });
    }
    const isHtml = ct.includes('text/html') || /<html\b|<body\b/i.test(direct.text.slice(0, 500));
    const pageTitle = isHtml ? extractHtmlTitle(direct.text) || host : host;
    const cleanText = isHtml ? stripHtmlToText(direct.text) : direct.text.trim();
    return normalizeArtifact({
      kind: 'web',
      source: 'browser-fetch',
      url,
      title: pageTitle,
      subtitle: host,
      mimeType: ct.split(';')[0] || 'text/plain',
      kpis: [
        { label: 'Host', value: host },
        { label: 'Words', value: String(countWords(cleanText)) },
        { label: 'Access', value: 'Direct CORS' },
      ],
      summary: cleanText.slice(0, 420) || `Fetched resource from ${host}.`,
      extractedText: cleanText.slice(0, MAX_EXTRACTED_CHARS),
      structuredData: {
        web: { hostname: host, contentType: ct.split(';')[0] || 'text/plain', corsBlocked: false, source: 'browser-fetch' },
      },
      tags: ['web', host],
    });
  }

  // 4. Honest CORS-blocked fallback
  const notice = `Standalone browser access to ${host} was blocked by CORS or network policy. Connect your local MAJORIS 2.0 daemon for full server-side extraction.`;
  return normalizeArtifact({
    kind: 'web',
    source: 'browser',
    url,
    title: host,
    subtitle: parsedUrl.pathname.slice(0, 48) || '/',
    kpis: [
      { label: 'Host', value: host },
      { label: 'Access', value: 'CORS Blocked' },
    ],
    summary: notice,
    extractedText: notice,
    structuredData: {
      web: { hostname: host, corsBlocked: true, source: 'browser', notice },
    },
    tags: ['web', host],
  });
}

export async function transposeUrl(url, opts = {}) {
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl) throw new Error('Empty URL.');
  let parsedScheme = '';
  try {
    const testUrl = new URL(/^https?:\/\//i.test(cleanUrl) ? cleanUrl : (cleanUrl.includes(':') ? cleanUrl : `https://${cleanUrl}`));
    parsedScheme = testUrl.protocol;
  } catch {
    throw new Error(`Invalid URL: ${cleanUrl.slice(0, 80)}`);
  }
  if (parsedScheme !== 'https:' && parsedScheme !== 'http:') {
    throw new Error(`Unsupported URL scheme: ${parsedScheme}`);
  }
  const base = String(opts.daemonUrl || opts.daemonBase || '').replace(/\/+$/, '');
  const headers = {
    'Content-Type': 'application/json',
    ...(opts.daemonToken ? { Authorization: `Bearer ${opts.daemonToken}` } : {}),
    ...(opts.daemonHeaders || {}),
  };

  // 1. Local Daemon CORS-free extraction first when configured
  if (base) {
    try {
      const res = await fetch(`${base}/api/transpose`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ url: cleanUrl, lang: opts.lang || 'en' }),
        signal: timeoutSignal(10000),
      });
      if (res.ok) {
        const d = await res.json();
        if (d && typeof d === 'object') {
          return await normalizeDaemonTranspose(d, cleanUrl);
        }
      }
    } catch { /* graceful standalone failover */ }
  }

  // 2. YouTube standalone (oEmbed + youtube-nocookie embed with enablejsapi=1)
  const ytId = extractYouTubeId(cleanUrl);
  if (ytId) {
    let title = `YouTube Video (${ytId})`;
    let author = 'YouTube Creator';
    let thumbnail = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
    const oembed = await fetchJsonSafe(
      `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${ytId}&format=json`,
      {},
      5500
    );
    if (oembed) {
      title = oembed.title || title;
      author = oembed.author_name || author;
      thumbnail = oembed.thumbnail_url || thumbnail;
    }

    const notice =
      `Live spatial YouTube projection (${ytId}) by ${author}. Standalone browser mode loads metadata via oEmbed; connect the local MAJORIS 2.0 daemon for automatic transcript and chapter extraction.`;

    return normalizeArtifact({
      kind: 'youtube',
      source: 'browser-oembed',
      url: cleanUrl,
      ytId,
      embedUrl: `https://www.youtube-nocookie.com/embed/${ytId}?enablejsapi=1&rel=0`,
      title,
      subtitle: author,
      author,
      thumbnail,
      kpis: [
        { label: 'Channel', value: author },
        { label: 'Chapters', value: '0' },
        { label: 'Transcript', value: 'Daemon Required' },
      ],
      summary: notice,
      description: notice,
      transcript: '',
      extractedText: `${title} — ${author}. ${notice}`,
      chapters: [],
      structuredData: { chapters: [] },
      tags: ['youtube', author.toLowerCase()],
    });
  }

  // 3. GitHub standalone (API + raw README + Contents tree)
  const gh = extractGitHubRepo(cleanUrl);
  if (gh) return transposeGitHubStandalone(gh, cleanUrl);

  // 4. arXiv standalone (Atom XML + OpenAlex CORS fallback)
  const arxivId = extractArxivId(cleanUrl);
  if (arxivId) return transposeArxivStandalone(arxivId, cleanUrl);

  // 5. Arbitrary Web URL (Wikipedia, OpenAlex, CORS-open direct fetch, honest CORS notice)
  return transposeWebStandalone(cleanUrl);
}

// ============================================================================
// Artifact Builders for Structured Text Formats
// ============================================================================

function buildCsvArtifact(text, { title = 'dataset.csv', bytes = 0, url, source = 'local-file', mimeType = 'text/csv' } = {}) {
  const isTsvHint = /\.tsv$/i.test(title) || /tab-separated-values/i.test(mimeType);
  const csv = parseCSV(text, { delimiter: isTsvHint ? '\t' : 'auto' });
  const numericCols = csv.columns.filter((c) => c.min !== null);
  const profileLines = numericCols.slice(0, 8).map(
    (c) => `${c.name}: min=${c.min}, max=${c.max}, mean=${c.mean}, nulls=${c.nullCount}`
  );
  const delimLabel = csv.delimiter === '\t' ? 'TSV' : csv.delimiter === ';' ? 'Semicolon' : 'Comma';
  const summary = `Tabular dataset "${title}" with ${csv.rowCount} rows and ${csv.colCount} columns (${delimLabel} delimited).${
    profileLines.length ? ` Numeric columns: ${numericCols.map((c) => c.name).slice(0, 4).join(', ')}.` : ''
  }`;
  const excerptParts = [];
  if (profileLines.length) excerptParts.push(`NUMERIC PROFILE:\n${profileLines.join('\n')}`);
  excerptParts.push(`HEADERS: ${csv.headers.join(', ')}`);
  excerptParts.push(`SAMPLE:\n${String(text).slice(0, 1400)}`);

  return normalizeArtifact({
    kind: 'csv',
    source,
    url,
    title,
    subtitle: `${csv.rowCount} rows x ${csv.colCount} cols`,
    mimeType,
    bytes: bytes || new TextEncoder().encode(String(text)).length,
    kpis: [
      { label: 'Rows', value: String(csv.rowCount) },
      { label: 'Columns', value: String(csv.colCount) },
      { label: 'Delimiter', value: delimLabel },
      { label: 'Numeric', value: String(numericCols.length) },
    ],
    summary,
    extractedText: String(text).slice(0, MAX_EXTRACTED_CHARS),
    excerpt: excerptParts.join('\n\n').slice(0, 2400),
    rows: csv.rowCount,
    columns: csv.headers,
    structuredData: {
      csv: {
        delimiter: csv.delimiter,
        rowCount: csv.rowCount,
        colCount: csv.colCount,
        headers: csv.headers,
        columns: csv.columns,
        previewRows: csv.previewRows,
        truncated: csv.truncated,
      },
    },
    tags: ['csv', 'data', ...csv.headers.slice(0, 6)],
  });
}

function buildJsonArtifact(text, { title = 'data.json', bytes = 0, url, source = 'local-file', mimeType = 'application/json' } = {}) {
  const jsonInfo = parseJsonStructure(text);
  const lineCount = String(text).split(/\r?\n/).length;
  const structure = !jsonInfo.valid
    ? `Malformed JSON: ${jsonInfo.error}`
    : jsonInfo.rootType === 'array' || jsonInfo.rootType === 'jsonl'
      ? `${jsonInfo.rootType.toUpperCase()} (${jsonInfo.arrayLength} items, depth ${jsonInfo.depth})`
      : `JSON ${jsonInfo.rootType} (${jsonInfo.topKeys.length} top keys, depth ${jsonInfo.depth})`;

  const summary = jsonInfo.valid
    ? `Structured ${structure}. Total keys: ${jsonInfo.keyCount}, nodes: ${jsonInfo.nodeCount}.`
    : `JSON file "${title}" could not be parsed cleanly (${jsonInfo.error}).`;

  return normalizeArtifact({
    kind: 'json',
    source,
    url,
    title,
    subtitle: structure,
    mimeType,
    bytes: bytes || new TextEncoder().encode(String(text)).length,
    lines: lineCount,
    structure,
    keys: jsonInfo.topKeys,
    kpis: [
      { label: 'Root', value: jsonInfo.rootType },
      { label: 'Depth', value: String(jsonInfo.depth) },
      { label: 'Keys', value: String(jsonInfo.keyCount) },
      ...(jsonInfo.arrayLength !== null
        ? [{ label: 'Items', value: String(jsonInfo.arrayLength) }]
        : [{ label: 'Nodes', value: String(jsonInfo.nodeCount) }]),
    ],
    summary,
    extractedText: String(text).slice(0, MAX_EXTRACTED_CHARS),
    structuredData: { json: jsonInfo },
    tags: ['json', ...jsonInfo.topKeys.slice(0, 6)],
  });
}

function buildMarkdownArtifact(text, { title = 'document.md', bytes = 0, url, source = 'local-file', mimeType = 'text/markdown' } = {}) {
  const md = parseMarkdownOutline(text);
  const docTitle = md.headings[0]?.text && title === 'Pasted Markdown' ? md.headings[0].text : title;
  const summary = `Markdown document "${docTitle}" (${md.wordCount} words, ${md.headings.length} headings, ${md.readingTimeMin} min read).`;

  return normalizeArtifact({
    kind: 'markdown',
    source,
    url,
    title: docTitle,
    subtitle: `${md.headings.length} headings · ${md.readingTimeMin} min read`,
    mimeType,
    bytes: bytes || new TextEncoder().encode(String(text)).length,
    lines: md.lineCount,
    wordCount: md.wordCount,
    kpis: [
      { label: 'Words', value: String(md.wordCount) },
      { label: 'Headings', value: String(md.headings.length) },
      { label: 'Read Time', value: `${md.readingTimeMin} min` },
      { label: 'Code Blocks', value: String(md.codeBlockCount) },
    ],
    summary,
    extractedText: String(text).slice(0, MAX_EXTRACTED_CHARS),
    structuredData: { markdown: md },
    tags: ['markdown', ...md.codeLanguages.slice(0, 4)],
  });
}

function buildCodeArtifact(text, { title = 'snippet.js', bytes = 0, source = 'local-file', mimeType = 'text/plain' } = {}) {
  const analysis = analyzeCodeStructure(text, title);
  const summary = `${analysis.language} source "${title}" (${analysis.lineCount} lines, ${analysis.functions.length} functions, ${analysis.classes.length} classes, ${analysis.imports.length} imports).`;

  return normalizeArtifact({
    kind: 'code',
    source,
    title,
    subtitle: `${analysis.language} · ${analysis.lineCount} lines`,
    mimeType,
    bytes: bytes || analysis.bytes,
    lines: analysis.lineCount,
    symbols: analysis.symbols,
    kpis: [
      { label: 'Language', value: analysis.language },
      { label: 'Lines', value: String(analysis.lineCount) },
      { label: 'Functions', value: String(analysis.functions.length) },
      { label: 'Classes', value: String(analysis.classes.length) },
    ],
    summary,
    extractedText: String(text).slice(0, MAX_EXTRACTED_CHARS),
    structuredData: { code: analysis },
    tags: ['code', analysis.language, ...analysis.symbols.slice(0, 5)],
  });
}

// ============================================================================
// Image Analysis, Vision Capture & Video Frame Capture
// ============================================================================

export async function analyzeImageCanvas(
  dataUrl,
  { title = 'Visual Frame', kind = 'image', bytes = 0, exif = null, dims = null, mimeType = 'image/png' } = {}
) {
  let width = dims?.width || exif?.width || 0;
  let height = dims?.height || exif?.height || 0;
  let meanLuminance = 0;
  let paletteObjects = [];
  let luminanceHistogram = new Array(16).fill(0);

  if (typeof document !== 'undefined' && typeof Image !== 'undefined' && typeof dataUrl === 'string' && dataUrl) {
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = dataUrl;
      });
      width = img.naturalWidth || width;
      height = img.naturalHeight || height;

      const sampleW = 64;
      const sampleH = 64;
      const canvas = document.createElement('canvas');
      canvas.width = sampleW;
      canvas.height = sampleH;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, sampleW, sampleH);
        const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
        const buckets = new Map();
        const hist = new Array(16).fill(0);
        const totalPixels = sampleW * sampleH;
        let lumSum = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          lumSum += lum;
          const bin = Math.min(15, Math.floor(lum / 16));
          hist[bin]++;
          const key = `${(r >> 5) << 5},${(g >> 5) << 5},${(b >> 5) << 5}`;
          buckets.set(key, (buckets.get(key) || 0) + 1);
        }

        meanLuminance = Math.round(lumSum / totalPixels);
        const maxBin = Math.max(1, ...hist);
        luminanceHistogram = hist.map((n) => Math.round((n / maxBin) * 1000) / 1000);
        paletteObjects = [...buckets.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([rgb, count]) => {
            const [r, g, b] = rgb.split(',').map(Number);
            const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
            return { hex, ratio: Math.round((count / totalPixels) * 1000) / 1000 };
          });
      }
    } catch { /* preserve binary dims & EXIF if image decode fails */ }
  }

  const paletteHexes = paletteObjects.map((p) => p.hex);
  const aspectRatio = width > 0 && height > 0 ? Number((width / height).toFixed(2)) : undefined;
  const kpis = [];
  if (width && height) kpis.push({ label: 'Resolution', value: `${width}x${height}` });
  if (bytes) kpis.push({ label: 'Size', value: formatBytes(bytes) });
  if (meanLuminance) kpis.push({ label: 'Luminance', value: `${meanLuminance}/255` });
  if (exif?.make || exif?.model) {
    kpis.push({ label: 'Camera', value: [exif.make, exif.model].filter(Boolean).join(' ').slice(0, 32) });
  }
  if (aspectRatio) kpis.push({ label: 'Aspect', value: `${aspectRatio}:1` });

  const exifNotes = [];
  if (exif?.make || exif?.model) exifNotes.push(`Camera: ${[exif.make, exif.model].filter(Boolean).join(' ')}`);
  if (exif?.orientationLabel) exifNotes.push(`Orientation: ${exif.orientationLabel}`);
  if (exif?.iso) exifNotes.push(`ISO ${exif.iso}`);
  if (exif?.fNumber) exifNotes.push(exif.fNumber);
  if (exif?.exposureTime) exifNotes.push(exif.exposureTime);
  if (exif?.dateTime) exifNotes.push(`Captured: ${exif.dateTime}`);

  const dimLabel = width && height ? `${width}x${height}px` : 'dimensions unavailable';
  const summary = `${title} (${dimLabel}${bytes ? `, ${formatBytes(bytes)}` : ''}${
    meanLuminance ? `, luminance ${meanLuminance}/255` : ''
  }${paletteHexes.length ? `, palette: ${paletteHexes.join(', ')}` : ''}${
    exifNotes.length ? `; ${exifNotes.join(', ')}` : ''
  }).`;

  return normalizeArtifact({
    kind,
    source: kind === 'vision' ? 'vision-capture' : 'local-file',
    title,
    subtitle: width && height ? `${width}x${height}px` : mimeType,
    dataUrl,
    mimeType,
    bytes,
    width,
    height,
    meanLuminance,
    palette: paletteHexes,
    kpis,
    summary,
    extractedText: summary,
    structuredData: {
      ...(exif ? { exif } : {}),
      ...(paletteObjects.length ? { palette: paletteObjects } : {}),
      luminanceHistogram,
      media: {
        width: width || undefined,
        height: height || undefined,
        aspectRatio,
        fileSize: bytes || undefined,
        fileSizeLabel: bytes ? formatBytes(bytes) : undefined,
      },
    },
    tags: [kind, ...paletteHexes],
  });
}

export async function captureVideoFrame(videoEl, { title = 'Video Frame', maxWidth = 960, quality = 0.85 } = {}) {
  if (typeof document === 'undefined' || !videoEl) return null;
  const vw = Number(videoEl.videoWidth) || 0;
  const vh = Number(videoEl.videoHeight) || 0;
  if (!vw || !vh) return null;

  const scale = Math.min(1, maxWidth / vw);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(vw * scale));
  canvas.height = Math.max(1, Math.round(vh * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return analyzeImageCanvas(dataUrl, {
    title,
    kind: 'vision',
    bytes: Math.round((dataUrl.length * 3) / 4),
    dims: { width: canvas.width, height: canvas.height },
    mimeType: 'image/jpeg',
  });
}

export async function captureVisionFrame(source = 'screen', opts = {}) {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof document === 'undefined') {
    throw new Error('Live vision capture requires a browser environment with navigator.mediaDevices.');
  }
  const stream = source === 'camera'
    ? await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 } },
        audio: false,
      })
    : await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 15 },
        audio: false,
      });

  try {
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await video.play();
    await new Promise((r) => setTimeout(r, 220));
    const frame = await captureVideoFrame(video, {
      title: opts.title || (source === 'camera' ? 'Live Camera Frame' : 'Live Screen Capture'),
      maxWidth: opts.maxWidth || 960,
      quality: opts.quality || 0.82,
    });
    if (!frame) throw new Error('Unable to capture frame from live media stream.');
    return frame;
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

async function probeMediaElementMetadata(kind, mediaUrl) {
  if (typeof document === 'undefined' || !mediaUrl) return {};
  return new Promise((resolve) => {
    const el = document.createElement(kind === 'video' ? 'video' : 'audio');
    el.preload = 'metadata';
    el.muted = true;
    let settled = false;
    const finish = (info) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      el.removeAttribute('src');
      if (typeof el.load === 'function') {
        try { el.load(); } catch { /* ignore */ }
      }
      resolve(info);
    };
    const timer = setTimeout(() => finish({}), 2500);
    el.onloadedmetadata = () => {
      const durationSec = Number.isFinite(el.duration) && el.duration > 0 ? Math.round(el.duration * 10) / 10 : undefined;
      const width = kind === 'video' && el.videoWidth ? el.videoWidth : undefined;
      const height = kind === 'video' && el.videoHeight ? el.videoHeight : undefined;
      finish({ durationSec, width, height });
    };
    el.onerror = () => finish({});
    el.src = mediaUrl;
  });
}

// ============================================================================
// Binary Guard & File Transposition (`transposeFile`)
// ============================================================================

function looksLikeBinary(bytes) {
  const sampleLen = Math.min(bytes.length, 8192);
  if (sampleLen === 0) return false;
  let nonPrintable = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i];
    if (b === 0x00) return true;
    if (b < 0x09 || (b > 0x0d && b < 0x20) || b === 0x7f) {
      nonPrintable++;
    }
  }
  return nonPrintable / sampleLen > 0.3;
}

function hexSignature(bytes, count = 8) {
  const len = Math.min(bytes.length, count);
  const parts = [];
  for (let i = 0; i < len; i++) {
    parts.push(bytes[i].toString(16).padStart(2, '0').toUpperCase());
  }
  return parts.join(' ');
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv', 'mkv']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus', 'weba']);
const CODE_EXTS = new Set(Object.keys(EXT_TO_LANG));

async function readFileBytes(file) {
  if (typeof file.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer());
  }
  if (typeof file.text === 'function') {
    return new TextEncoder().encode(await file.text());
  }
  throw new TypeError('Unsupported file object: missing arrayBuffer() and text()');
}

async function transposePdfFile(bytes, name, fileSize, opts = {}) {
  // 1. Try PDF.js (either injected pdfjsLoader or lazy CDN import)
  try {
    const pdfjs = await loadPdfJs(opts.pdfjsLoader);
    // Pass a copy because PDF.js transfers the ArrayBuffer to its worker
    const loadingTask = pdfjs.getDocument({
      data: bytes.slice(),
      useSystemFonts: true,
      isEvalSupported: false,
    });
    const doc = await loadingTask.promise;
    try {
      const pageCount = Number(doc.numPages) || 0;
      const extractedLimit = Math.min(pageCount, MAX_PDF_PAGES);
      let metaInfo = {};
      try {
        const meta = await doc.getMetadata?.();
        metaInfo = meta?.info || {};
      } catch { /* ignore metadata errors */ }

      const pdfPages = [];
      let totalChars = 0;

      for (let p = 1; p <= extractedLimit; p++) {
        const page = await doc.getPage(p);
        try {
          const textContent = await page.getTextContent();
          const items = Array.isArray(textContent?.items) ? textContent.items : [];
          let pageText = '';
          let prevY = null;
          for (const item of items) {
            const str = String(item?.str ?? '');
            const y = Array.isArray(item?.transform) ? item.transform[5] : null;
            if (prevY !== null && y !== null && Math.abs(y - prevY) > 4) {
              pageText += '\n';
            } else if (pageText && str && !pageText.endsWith(' ') && !pageText.endsWith('\n') && !str.startsWith(' ')) {
              pageText += ' ';
            }
            pageText += str;
            if (item?.hasEOL) pageText += '\n';
            if (y !== null) prevY = y;
          }
          const cleaned = pageText.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
          totalChars += cleaned.length;
          pdfPages.push({ page: p, text: cleaned.slice(0, 8000), charCount: cleaned.length });
        } finally {
          if (typeof page.cleanup === 'function') page.cleanup();
        }
      }

      const title = String(metaInfo.Title || '').trim() || name;
      const author = String(metaInfo.Author || '').trim();
      const extractedText = pdfPages
        .map((pg) => (pg.text ? `[Page ${pg.page}]\n${pg.text}` : ''))
        .filter(Boolean)
        .join('\n\n')
        .slice(0, MAX_EXTRACTED_CHARS);

      const isScanned = pageCount > 0 && totalChars < 20;
      const notice = isScanned
        ? 'No embedded text layer detected (likely scanned images). Capture or drop a page screenshot for visual analysis.'
        : undefined;

      const summary = isScanned
        ? `PDF "${title}" (${pageCount} pages, ${formatBytes(fileSize)}). ${notice}`
        : `PDF "${title}" (${pageCount} pages, ${countWords(extractedText)} words extracted via PDF.js).`;

      return normalizeArtifact({
        kind: 'pdf',
        source: 'pdfjs',
        title,
        subtitle: `${pageCount} pages${author ? ` · ${author}` : ''}`,
        author: author || undefined,
        mimeType: 'application/pdf',
        bytes: fileSize,
        kpis: [
          { label: 'Pages', value: String(pageCount) },
          { label: 'Extracted', value: `${pdfPages.length}/${pageCount}` },
          { label: 'Words', value: String(countWords(extractedText)) },
          { label: 'Size', value: formatBytes(fileSize) },
        ],
        summary,
        extractedText: extractedText || notice || '',
        structuredData: {
          pdfPages,
          pdfMeta: {
            pageCount,
            extractedPages: pdfPages.length,
            title,
            author: author || undefined,
            subject: metaInfo.Subject || undefined,
            creator: metaInfo.Creator || undefined,
            producer: metaInfo.Producer || undefined,
            engine: 'pdfjs',
            encrypted: false,
            ...(notice ? { notice } : {}),
          },
        },
        tags: ['pdf', 'document'],
      });
    } finally {
      if (typeof doc?.destroy === 'function') {
        await doc.destroy().catch(() => {});
      }
    }
  } catch (err) {
    if (err?.name === 'PasswordException') {
      const notice = 'PDF is encrypted or password-protected; unlock it before transposing.';
      return normalizeArtifact({
        kind: 'pdf',
        source: 'pdfjs',
        title: name,
        subtitle: 'Encrypted PDF',
        mimeType: 'application/pdf',
        bytes: fileSize,
        kpis: [
          { label: 'Status', value: 'Encrypted' },
          { label: 'Size', value: formatBytes(fileSize) },
        ],
        summary: notice,
        extractedText: notice,
        structuredData: {
          pdfPages: [],
          pdfMeta: {
            pageCount: 0,
            extractedPages: 0,
            title: name,
            engine: 'pdfjs',
            encrypted: true,
            notice,
          },
        },
        tags: ['pdf', 'encrypted'],
      });
    }
  }

  // 2. Pure-JS offline fallback (NEVER dumps raw %PDF- binary garbage)
  const fb = await extractPdfTextFallback(bytes, name);
  const summary = fb.extractedText
    ? `PDF "${fb.title}" (${fb.pageCount} pages, ${countWords(fb.extractedText)} words extracted offline).`
    : `PDF "${fb.title}" (${fb.pageCount} pages, ${formatBytes(fileSize)}). ${fb.notice || ''}`.trim();

  return normalizeArtifact({
    kind: 'pdf',
    source: 'pdf-fallback',
    title: fb.title || name,
    subtitle: `${fb.pageCount} pages${fb.author ? ` · ${fb.author}` : ''}`,
    author: fb.author || undefined,
    mimeType: 'application/pdf',
    bytes: fileSize,
    kpis: [
      { label: 'Pages', value: String(fb.pageCount) },
      { label: 'Words', value: String(countWords(fb.extractedText)) },
      { label: 'Engine', value: fb.encrypted ? 'Encrypted' : 'Offline' },
      { label: 'Size', value: formatBytes(fileSize) },
    ],
    summary,
    extractedText: fb.extractedText || fb.notice || '',
    structuredData: {
      pdfPages: fb.pdfPages,
      pdfMeta: {
        pageCount: fb.pageCount,
        extractedPages: fb.extractedPages,
        title: fb.title,
        author: fb.author || undefined,
        subject: fb.subject || undefined,
        creator: fb.creator || undefined,
        producer: fb.producer || undefined,
        engine: 'pdf-fallback',
        encrypted: fb.encrypted,
        ...(fb.notice ? { notice: fb.notice } : {}),
      },
    },
    tags: ['pdf', 'document'],
  });
}

export async function transposeFile(file, opts = {}) {
  if (!file || typeof file !== 'object') {
    throw new TypeError('transposeFile requires a File or Blob-like object');
  }
  const name = String(file.name || 'untitled');
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  const mime = String(file.type || '').toLowerCase();
  const fileSize = Number(file.size) || 0;

  // 1. PDF (real extraction via PDF.js + pure-JS offline fallback, NEVER file.text()!)
  if (mime === 'application/pdf' || ext === 'pdf') {
    const bytes = await readFileBytes(file);
    return transposePdfFile(bytes, name, fileSize || bytes.length, opts);
  }

  // 2. Images (EXIF + binary dimension sniffer + canvas palette/histogram + full dataUrl)
  if (mime.startsWith('image/') || IMAGE_EXTS.has(ext)) {
    const bytes = await readFileBytes(file);
    const resolvedMime = mime.startsWith('image/')
      ? mime
      : ext === 'jpg' || ext === 'jpeg'
        ? 'image/jpeg'
        : ext === 'webp'
          ? 'image/webp'
          : ext === 'gif'
            ? 'image/gif'
            : 'image/png';
    const exif = (resolvedMime === 'image/jpeg' || (bytes[0] === 0xff && bytes[1] === 0xd8))
      ? parseJpegExif(bytes)
      : null;
    const dims = sniffImageDimensions(bytes);
    const dataUrl = `data:${resolvedMime};base64,${bytesToBase64(bytes)}`;
    return analyzeImageCanvas(dataUrl, {
      title: name,
      kind: 'image',
      bytes: fileSize || bytes.length,
      exif,
      dims,
      mimeType: resolvedMime,
    });
  }

  // 3. Video (ObjectURL revoked by SpatialHud + metadata probe)
  if (mime.startsWith('video/') || VIDEO_EXTS.has(ext)) {
    const resolvedMime = mime || `video/${ext || 'mp4'}`;
    const mediaUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
      ? URL.createObjectURL(file)
      : undefined;
    const probe = await probeMediaElementMetadata('video', mediaUrl);
    const durationLabel = probe.durationSec ? formatDuration(probe.durationSec) : undefined;
    const aspectRatio = probe.width && probe.height ? Number((probe.width / probe.height).toFixed(2)) : undefined;
    const bitrateKbps = probe.durationSec && fileSize ? Math.round((fileSize * 8) / (probe.durationSec * 1000)) : undefined;

    const kpis = [
      { label: 'Size', value: formatBytes(fileSize) },
      { label: 'Format', value: (ext || resolvedMime.split('/')[1] || 'video').toUpperCase() },
    ];
    if (durationLabel) kpis.push({ label: 'Duration', value: durationLabel });
    if (probe.width && probe.height) kpis.push({ label: 'Resolution', value: `${probe.width}x${probe.height}` });

    const summary = `Local video "${name}" (${formatBytes(fileSize)}, ${resolvedMime}${
      durationLabel ? `, ${durationLabel}` : ''
    }${probe.width && probe.height ? `, ${probe.width}x${probe.height}` : ''}). Capture a frame in Spatial HUD for visual analysis.`;

    return normalizeArtifact({
      kind: 'video',
      source: 'local-file',
      title: name,
      subtitle: [durationLabel, probe.width && probe.height ? `${probe.width}x${probe.height}` : null, formatBytes(fileSize)]
        .filter(Boolean)
        .join(' · '),
      mediaUrl,
      mimeType: resolvedMime,
      bytes: fileSize,
      width: probe.width,
      height: probe.height,
      kpis,
      summary,
      extractedText: summary,
      structuredData: {
        media: {
          durationSec: probe.durationSec,
          durationLabel,
          width: probe.width,
          height: probe.height,
          aspectRatio,
          fileSize,
          fileSizeLabel: formatBytes(fileSize),
          bitrateKbps,
        },
      },
      tags: ['video', ext || 'media'],
    });
  }

  // 4. Audio (ObjectURL revoked by SpatialHud + metadata probe)
  if (mime.startsWith('audio/') || AUDIO_EXTS.has(ext)) {
    const resolvedMime = mime || `audio/${ext || 'mpeg'}`;
    const mediaUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
      ? URL.createObjectURL(file)
      : undefined;
    const probe = await probeMediaElementMetadata('audio', mediaUrl);
    const durationLabel = probe.durationSec ? formatDuration(probe.durationSec) : undefined;
    const bitrateKbps = probe.durationSec && fileSize ? Math.round((fileSize * 8) / (probe.durationSec * 1000)) : undefined;

    const kpis = [
      { label: 'Size', value: formatBytes(fileSize) },
      { label: 'Format', value: (ext || resolvedMime.split('/')[1] || 'audio').toUpperCase() },
    ];
    if (durationLabel) kpis.push({ label: 'Duration', value: durationLabel });
    if (bitrateKbps) kpis.push({ label: 'Bitrate', value: `${bitrateKbps} kbps` });

    const summary = `Local audio "${name}" (${formatBytes(fileSize)}, ${resolvedMime}${
      durationLabel ? `, ${durationLabel}` : ''
    }). Ready in spatial player.`;

    return normalizeArtifact({
      kind: 'audio',
      source: 'local-file',
      title: name,
      subtitle: [durationLabel, formatBytes(fileSize)].filter(Boolean).join(' · '),
      mediaUrl,
      mimeType: resolvedMime,
      bytes: fileSize,
      kpis,
      summary,
      extractedText: summary,
      structuredData: {
        media: {
          durationSec: probe.durationSec,
          durationLabel,
          fileSize,
          fileSizeLabel: formatBytes(fileSize),
          bitrateKbps,
        },
      },
      tags: ['audio', ext || 'media'],
    });
  }

  // 5. Read raw bytes first for Binary Guard before UTF-8 decoding
  const bytes = await readFileBytes(file);
  const actualSize = fileSize || bytes.length;
  const knownTextExt = ext === 'csv' || ext === 'tsv' || ext === 'json' || ext === 'jsonl' || ext === 'ndjson' || ext === 'md' || ext === 'markdown' || ext === 'txt' || CODE_EXTS.has(ext);
  if (!knownTextExt && !mime.startsWith('text/') && looksLikeBinary(bytes)) {
    const sig = hexSignature(bytes, 8);
    const notice = `Binary file "${name}" (${formatBytes(actualSize)}, signature ${sig}). Raw binary bytes are not decoded as text to prevent corruption.`;
    return normalizeArtifact({
      kind: 'binary',
      source: 'local-file',
      title: name,
      subtitle: `${formatBytes(actualSize)} · Binary`,
      mimeType: mime || 'application/octet-stream',
      bytes: actualSize,
      kpis: [
        { label: 'Size', value: formatBytes(actualSize) },
        { label: 'MIME', value: (mime || 'octet-stream').slice(0, 28) },
        { label: 'Header', value: sig.slice(0, 23) || 'EMPTY' },
      ],
      summary: notice,
      extractedText: notice,
      structuredData: {
        media: { fileSize: actualSize, fileSizeLabel: formatBytes(actualSize) },
      },
      tags: ['binary', ext || 'file'],
    });
  }

  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);

  // 6. CSV / TSV
  if (ext === 'csv' || ext === 'tsv' || mime === 'text/csv' || mime === 'text/tab-separated-values') {
    return buildCsvArtifact(text, {
      title: name,
      bytes: actualSize,
      mimeType: ext === 'tsv' ? 'text/tab-separated-values' : 'text/csv',
    });
  }

  // 7. JSON / JSONL
  if (ext === 'json' || ext === 'jsonl' || ext === 'ndjson' || mime === 'application/json') {
    return buildJsonArtifact(text, {
      title: name,
      bytes: actualSize,
      mimeType: 'application/json',
    });
  }

  // 8. Markdown
  if (ext === 'md' || ext === 'markdown' || mime === 'text/markdown') {
    return buildMarkdownArtifact(text, {
      title: name,
      bytes: actualSize,
      mimeType: 'text/markdown',
    });
  }

  // 9. Source code (by extension or detected language/symbols)
  const codeAnalysis = analyzeCodeStructure(text, name);
  if (CODE_EXTS.has(ext) || (codeAnalysis.language !== 'plaintext' && codeAnalysis.symbols.length > 0)) {
    return buildCodeArtifact(text, {
      title: name,
      bytes: actualSize,
      mimeType: mime || 'text/plain',
    });
  }

  // 10. Plain text document
  const lineCount = text.length ? text.split(/\r?\n/).length : 0;
  const wordCount = countWords(text);
  const summary = `Text document "${name}" (${lineCount} lines, ${wordCount} words, ${formatBytes(actualSize)}).`;

  return normalizeArtifact({
    kind: 'document',
    source: 'local-file',
    title: name,
    subtitle: `${lineCount} lines · ${wordCount} words`,
    mimeType: mime || 'text/plain',
    bytes: actualSize,
    lines: lineCount,
    wordCount,
    kpis: [
      { label: 'Lines', value: String(lineCount) },
      { label: 'Words', value: String(wordCount) },
      { label: 'Size', value: formatBytes(actualSize) },
    ],
    summary,
    extractedText: text.slice(0, MAX_EXTRACTED_CHARS),
    structuredData: {},
    tags: ['document', ext || 'text'],
  });
}

// ============================================================================
// Universal Entrypoint (`transposeInput`) & Clipboard (`transposeClipboardEvent`)
// ============================================================================

function looksLikeUrl(text) {
  const s = String(text || '').trim();
  if (!s || /\s/.test(s)) return false;
  if (/^https?:\/\/\S+/i.test(s)) return true;
  if (/^(?:www\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be|github\.com|arxiv\.org|doi\.org)\/\S+/i.test(s)) {
    return true;
  }
  if (/^arxiv:\s*(?:[0-9]{4}\.[0-9]{4,5}|[a-z-]+\/[0-9]{7})/i.test(s)) return true;
  return false;
}

export async function transposeInput(input, opts = {}) {
  if (input == null) {
    throw new TypeError('transposeInput requires a URL, File, ClipboardEvent, or text string');
  }

  // ClipboardEvent or DataTransfer
  if (typeof input === 'object' && (input.clipboardData || typeof input.getData === 'function')) {
    return transposeClipboardEvent(input, opts);
  }

  // File / Blob-like object
  if (
    typeof input === 'object' &&
    (typeof input.arrayBuffer === 'function' || typeof input.text === 'function')
  ) {
    return transposeFile(input, opts);
  }

  const text = String(input).trim();
  if (!text) {
    throw new RangeError('transposeInput received an empty string');
  }

  // Data URL image
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|bmp|avif);base64,/i.test(text)) {
    return analyzeImageCanvas(text, { title: 'Pasted Image', kind: 'image', bytes: Math.round((text.length * 3) / 4) });
  }

  // URL or arXiv identifier
  if (looksLikeUrl(text)) {
    const normalizedUrl = /^https?:\/\//i.test(text)
      ? text
      : /^arxiv:/i.test(text)
        ? `https://arxiv.org/abs/${extractArxivId(text)}`
        : `https://${text}`;
    return transposeUrl(normalizedUrl, opts);
  }

  // Structured JSON
  if ((text.startsWith('{') && text.endsWith('}')) || (text.startsWith('[') && text.endsWith(']'))) {
    const parsed = parseJsonStructure(text);
    if (parsed.valid) {
      return buildJsonArtifact(text, { title: 'Pasted JSON', source: 'clipboard' });
    }
  }

  // Structured CSV / TSV (at least 2 lines, >= 2 columns, consistent delimiter)
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length >= 2 && /[,;\t]/.test(lines[0])) {
    const csv = parseCSV(text);
    if (csv.colCount >= 2 && csv.rowCount >= 1) {
      const headerHasSpaceSentence = csv.headers.some((h) => h.length > 60);
      if (!headerHasSpaceSentence) {
        return buildCsvArtifact(text, { title: 'Pasted Table', source: 'clipboard' });
      }
    }
  }

  // Source code snippet
  const code = analyzeCodeStructure(text, '');
  if (code.language !== 'plaintext' && (code.functions.length > 0 || code.classes.length > 0 || code.imports.length > 0)) {
    return buildCodeArtifact(text, { title: `Pasted ${code.language}`, source: 'clipboard' });
  }

  // Markdown snippet
  if (/^\s{0,3}#{1,6}\s+\S/m.test(text) || /```/.test(text)) {
    return buildMarkdownArtifact(text, { title: 'Pasted Markdown', source: 'clipboard' });
  }

  // Plain text document
  const wordCount = countWords(text);
  return normalizeArtifact({
    kind: 'document',
    source: 'clipboard',
    title: text.split(/\r?\n/)[0].slice(0, 64) || 'Text Snippet',
    subtitle: `${lines.length} lines · ${wordCount} words`,
    lines: lines.length,
    wordCount,
    kpis: [
      { label: 'Lines', value: String(lines.length) },
      { label: 'Words', value: String(wordCount) },
      { label: 'Chars', value: String(text.length) },
    ],
    summary: text.slice(0, 400),
    extractedText: text.slice(0, MAX_EXTRACTED_CHARS),
    structuredData: {},
    tags: ['document', 'text'],
  });
}

export async function transposeClipboardEvent(clipboardOrEvent, opts = {}) {
  const data = clipboardOrEvent?.clipboardData || clipboardOrEvent;
  if (!data) return null;

  // 1. Pasted files or screenshots
  const files = [];
  if (data.files && data.files.length) {
    for (let i = 0; i < data.files.length; i++) {
      if (data.files[i]) files.push(data.files[i]);
    }
  } else if (data.items && data.items.length) {
    for (let i = 0; i < data.items.length; i++) {
      const it = data.items[i];
      if (it && it.kind === 'file' && typeof it.getAsFile === 'function') {
        const f = it.getAsFile();
        if (f) files.push(f);
      }
    }
  }

  if (files.length > 0) {
    const f = files[0];
    if (!f.name) {
      const ext = (String(f.type || '').split('/')[1] || 'bin').replace(/[^a-z0-9]/gi, '');
      const syntheticName = `clipboard-image-${Date.now()}.${ext}`;
      const wrapped = {
        name: syntheticName,
        type: f.type || 'application/octet-stream',
        size: f.size || 0,
        arrayBuffer: () => f.arrayBuffer(),
        text: () => f.text(),
      };
      const art = await transposeFile(wrapped, opts);
      art.source = 'clipboard';
      return art;
    }
    const art = await transposeFile(f, opts);
    art.source = 'clipboard';
    return art;
  }

  // 2. URI list
  if (typeof data.getData === 'function') {
    const uriList = String(data.getData('text/uri-list') || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#'));
    if (uriList) {
      return transposeInput(uriList, opts);
    }

    // 3. Plain text (URL, JSON, CSV, Code, Markdown, or text)
    const plain = String(data.getData('text/plain') || '').trim();
    if (plain) {
      return transposeInput(plain, opts);
    }

    // 4. HTML fallback
    const html = String(data.getData('text/html') || '').trim();
    if (html) {
      const clean = stripHtmlToText(html);
      if (clean) return transposeInput(clean, opts);
    }
  }

  return null;
}

// ============================================================================
// Context Compaction (`compactArtifactForContext`) — Zero Silent Drops
// ============================================================================

export function compactArtifactForContext(item, { maxTextChars = 2400 } = {}) {
  if (!item || typeof item !== 'object') return null;

  const art = normalizeArtifact(item);
  const sd = art.structuredData || {};
  const structuredSummary = {};
  const lines = [];

  lines.push(`ARTIFACT [${art.kind.toUpperCase()}]: ${art.title}`);
  if (art.url) lines.push(`URL: ${art.url}`);
  if (art.author) lines.push(`AUTHOR/SOURCE: ${art.author}`);
  if (art.kpis.length) {
    lines.push(`KPIS: ${art.kpis.slice(0, 8).map((k) => `${k.label}=${k.value}`).join(' | ')}`);
  }

  // CSV analytics
  if (sd.csv) {
    structuredSummary.csv = {
      delimiter: sd.csv.delimiter,
      rowCount: sd.csv.rowCount,
      colCount: sd.csv.colCount,
      headers: (sd.csv.headers || []).slice(0, 40),
      columns: (sd.csv.columns || []).slice(0, 30).map((c) => ({
        name: c.name,
        type: c.type,
        min: c.min,
        max: c.max,
        mean: c.mean,
        nullCount: c.nullCount,
      })),
      previewRows: (sd.csv.previewRows || []).slice(0, 5),
    };
    lines.push(
      `CSV: ${sd.csv.rowCount} rows x ${sd.csv.colCount} cols (${structuredSummary.csv.headers.join(', ')})`
    );
    const colText = structuredSummary.csv.columns
      .map((c) =>
        c.min !== null
          ? `${c.name}[${c.type} min=${c.min} max=${c.max} mean=${c.mean} nulls=${c.nullCount}]`
          : `${c.name}[${c.type} nulls=${c.nullCount}]`
      )
      .join('; ');
    if (colText) lines.push(`CSV STATS: ${colText}`);
  }

  // GitHub analytics
  if (sd.github) {
    const g = sd.github;
    structuredSummary.github = {
      fullName: g.fullName,
      branch: g.branch,
      stars: g.stars,
      forks: g.forks,
      issues: g.issues,
      language: g.language,
      license: g.license,
      topics: (g.topics || []).slice(0, 12),
      tree: (g.tree || []).slice(0, 30).map((e) => (typeof e === 'string' ? e : e.path || e.name)),
    };
    lines.push(
      `GITHUB: ${g.fullName} (${g.language}) stars=${g.stars} forks=${g.forks} issues=${g.issues}`
    );
    if (structuredSummary.github.tree.length) {
      lines.push(`FILES: ${structuredSummary.github.tree.slice(0, 20).join(', ')}`);
    }
  }

  // Image / Vision metadata (explicitly excludes megabyte base64 dataUrl!)
  if (art.kind === 'image' || art.kind === 'vision' || sd.exif || sd.palette) {
    const palHexes = Array.isArray(sd.palette)
      ? sd.palette.map((p) => (typeof p === 'string' ? p : p.hex)).filter(Boolean)
      : Array.isArray(art.palette)
        ? art.palette
        : [];
    structuredSummary.image = {
      width: art.width || sd.media?.width || sd.exif?.width || null,
      height: art.height || sd.media?.height || sd.exif?.height || null,
      aspectRatio: sd.media?.aspectRatio || null,
      fileSize: art.bytes || sd.media?.fileSize || null,
      meanLuminance: art.meanLuminance ?? null,
      palette: palHexes,
      ...(sd.exif ? { exif: sd.exif } : {}),
      hasImageData: Boolean(art.dataUrl),
    };
    const imgParts = [];
    if (structuredSummary.image.width && structuredSummary.image.height) {
      imgParts.push(`${structuredSummary.image.width}x${structuredSummary.image.height}px`);
    }
    if (palHexes.length) imgParts.push(`palette=${palHexes.join(',')}`);
    if (sd.exif?.make || sd.exif?.model) imgParts.push(`camera=${[sd.exif.make, sd.exif.model].filter(Boolean).join(' ')}`);
    if (sd.exif?.iso) imgParts.push(`ISO=${sd.exif.iso}`);
    if (sd.exif?.fNumber) imgParts.push(sd.exif.fNumber);
    if (sd.exif?.exposureTime) imgParts.push(sd.exif.exposureTime);
    if (imgParts.length) lines.push(`IMAGE META: ${imgParts.join(' | ')}`);
  }

  // Code symbols
  if (sd.code) {
    structuredSummary.code = {
      language: sd.code.language,
      lineCount: sd.code.lineCount,
      functions: (sd.code.functions || []).slice(0, 30),
      classes: (sd.code.classes || []).slice(0, 20),
      imports: (sd.code.imports || []).slice(0, 25),
      exports: (sd.code.exports || []).slice(0, 25),
    };
    lines.push(
      `CODE (${sd.code.language}, ${sd.code.lineCount} lines): classes=[${structuredSummary.code.classes.join(', ')}] functions=[${structuredSummary.code.functions.join(', ')}] exports=[${structuredSummary.code.exports.join(', ')}]`
    );
  }

  // PDF pages & metadata
  if (sd.pdfMeta || sd.pdfPages) {
    structuredSummary.pdf = {
      pageCount: sd.pdfMeta?.pageCount ?? (sd.pdfPages?.length || 0),
      extractedPages: sd.pdfMeta?.extractedPages ?? (sd.pdfPages?.length || 0),
      title: sd.pdfMeta?.title || art.title,
      author: sd.pdfMeta?.author || art.author,
      engine: sd.pdfMeta?.engine || art.source,
      encrypted: Boolean(sd.pdfMeta?.encrypted),
      ...(sd.pdfMeta?.notice ? { notice: sd.pdfMeta.notice } : {}),
      pdfPages: (sd.pdfPages || []).slice(0, 8).map((p) => ({
        page: p.page,
        snippet: String(p.text || '').slice(0, 240),
      })),
    };
    lines.push(`PDF: ${structuredSummary.pdf.pageCount} pages (engine=${structuredSummary.pdf.engine})`);
  }

  // JSON structure
  if (sd.json) {
    structuredSummary.json = {
      valid: sd.json.valid,
      rootType: sd.json.rootType,
      depth: sd.json.depth,
      keyCount: sd.json.keyCount,
      arrayLength: sd.json.arrayLength,
      topKeys: (sd.json.topKeys || []).slice(0, 24),
      schema: sd.json.schema,
    };
    lines.push(
      `JSON: root=${sd.json.rootType} depth=${sd.json.depth} keys=${sd.json.keyCount} topKeys=[${structuredSummary.json.topKeys.join(', ')}]`
    );
  }

  // Markdown outline
  if (sd.markdown) {
    structuredSummary.markdown = {
      headings: (sd.markdown.headings || []).slice(0, 25).map((h) => `${'#'.repeat(h.level)} ${h.text}`),
      wordCount: sd.markdown.wordCount,
      readingTimeMin: sd.markdown.readingTimeMin,
    };
    if (structuredSummary.markdown.headings.length) {
      lines.push(`HEADINGS: ${structuredSummary.markdown.headings.slice(0, 12).join(' | ')}`);
    }
  }

  // YouTube
  if (art.kind === 'youtube' || art.ytId) {
    structuredSummary.youtube = {
      ytId: art.ytId,
      embedUrl: art.embedUrl,
      chapters: (art.chapters || []).slice(0, 20),
      hasTranscript: Boolean(art.transcript),
    };
    if (structuredSummary.youtube.chapters.length) {
      lines.push(
        `CHAPTERS: ${structuredSummary.youtube.chapters.slice(0, 12).map((c) => `${c.time} ${c.label}`).join(' | ')}`
      );
    }
  }

  // arXiv
  if (sd.arxiv) {
    structuredSummary.arxiv = {
      arxivId: sd.arxiv.arxivId,
      authors: (sd.arxiv.authors || []).slice(0, 10),
      published: sd.arxiv.published,
      categories: (sd.arxiv.categories || []).slice(0, 8),
      citedByCount: sd.arxiv.citedByCount,
    };
    lines.push(
      `ARXIV: ${sd.arxiv.arxivId} (${sd.arxiv.published}) authors=[${structuredSummary.arxiv.authors.slice(0, 5).join(', ')}]`
    );
  }

  // Video / Audio media
  if (art.kind === 'video' || art.kind === 'audio') {
    structuredSummary.media = {
      durationSec: sd.media?.durationSec,
      durationLabel: sd.media?.durationLabel,
      width: sd.media?.width,
      height: sd.media?.height,
      fileSize: sd.media?.fileSize || art.bytes,
      mimeType: art.mimeType,
    };
    lines.push(
      `MEDIA: ${art.mimeType || art.kind}${sd.media?.durationLabel ? ` duration=${sd.media.durationLabel}` : ''}${
        sd.media?.width && sd.media?.height ? ` ${sd.media.width}x${sd.media.height}` : ''
      }`
    );
  }

  if (art.summary) lines.push(`SUMMARY: ${art.summary.slice(0, 900)}`);
  const textBudget = Math.max(400, Number(maxTextChars) || 2400);
  const textSlice = String(art.extractedText || '').slice(0, textBudget);
  if (textSlice && textSlice !== art.summary) {
    lines.push(`CONTENT:\n${textSlice}`);
  }

  const contextText = lines.join('\n').slice(0, textBudget + 1600);

  return {
    id: art.id,
    kind: art.kind,
    title: art.title,
    subtitle: art.subtitle,
    ...(art.url ? { url: art.url } : {}),
    ...(art.author ? { author: art.author } : {}),
    ...(art.mimeType ? { mimeType: art.mimeType } : {}),
    kpis: art.kpis.slice(0, 8),
    tags: art.tags.slice(0, 12),
    summary: art.summary.slice(0, 900),
    chapters: (art.chapters || []).slice(0, 20),
    structuredSummary,
    contextText,
    // Legacy daemon/llm.mjs & localBrain.js wire compatibility (NO base64 dataUrl!)
    description: art.summary.slice(0, 900),
    transcript: String(art.transcript || '').slice(0, textBudget),
    excerpt: contextText.slice(0, textBudget + 800),
  };
}

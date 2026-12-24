// MAJORIS 2.0 — Hardened Cross-Platform Local OS Tool Suite (40 Native Tools, Zero External Dependencies).
// Capabilities: Live telemetry, cross-platform processes, path-jailed FS (read/write/patch/glob/rg-search),
// hardened Git inspection, scrubbed-env Node/Python/Shell execution, SSRF-guarded web fetch & research,
// deep multimodal transposition (YouTube Innertube, GitHub+README+tree, arXiv, Readability, CSV/TSV, JSON, DOCX, PDF),
// OS bridges (clipboard, notifications, hardware), notes vault, hybrid memory, 24/7 missions, DAG workflows, and safe math.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { PolicyEngine, PolicyError } from './policy.mjs';

const execFileAsync = promisify(execFile);

const MAX_ZLIB_OUTPUT_BYTES = 10 * 1024 * 1024;
const MAX_FETCH_BYTES = 2 * 1024 * 1024;
const MAX_TRANSPOSE_FILE_BYTES = 10 * 1024 * 1024;

// ─── Complete 28-Code Open-Meteo WMO Weather Labels (EN / FR) ───────────────

export const WMO_LABELS = {
  0: ['Clear sky', 'Ciel dégagé'],
  1: ['Mainly clear', 'Globalement dégagé'],
  2: ['Partly cloudy', 'Partiellement nuageux'],
  3: ['Overcast', 'Couvert'],
  45: ['Fog', 'Brouillard'],
  48: ['Rime fog', 'Brouillard givrant'],
  51: ['Light drizzle', 'Bruine légère'],
  53: ['Drizzle', 'Bruine'],
  55: ['Dense drizzle', 'Bruine dense'],
  56: ['Light freezing drizzle', 'Bruine verglaçante légère'],
  57: ['Dense freezing drizzle', 'Bruine verglaçante dense'],
  61: ['Light rain', 'Pluie légère'],
  63: ['Moderate rain', 'Pluie modérée'],
  65: ['Heavy rain', 'Forte pluie'],
  66: ['Light freezing rain', 'Pluie verglaçante légère'],
  67: ['Heavy freezing rain', 'Forte pluie verglaçante'],
  71: ['Light snow', 'Neige légère'],
  73: ['Moderate snow', 'Neige modérée'],
  75: ['Heavy snow', 'Forte neige'],
  77: ['Snow grains', 'Grains de neige'],
  80: ['Rain showers', 'Averses'],
  81: ['Heavy showers', 'Fortes averses'],
  82: ['Violent rain showers', 'Averses violentes'],
  85: ['Slight snow showers', 'Averses de neige légères'],
  86: ['Heavy snow showers', 'Fortes averses de neige'],
  95: ['Thunderstorm', 'Orage'],
  96: ['Thunderstorm with slight hail', 'Orage avec grêle légère'],
  99: ['Thunderstorm with heavy hail', 'Orage avec forte grêle'],
};

// ─── Shared Atomic Write & Binary Helpers ───────────────────────────────────

function atomicWriteFileSync(targetPath, data, encoding = 'utf8') {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(tmpPath, data, encoding);
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch { /* ignore */ }
    throw err;
  }
}

function bufferContainsNullOrBinary(buf) {
  const sampleLen = Math.min(buf.length, 8192);
  if (sampleLen === 0) return false;
  let ctrl = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = buf[i];
    if (b === 0x00) return true;
    if (b < 9 || (b > 13 && b < 32)) ctrl += 1;
  }
  return ctrl / sampleLen > 0.3;
}

const binaryCache = new Map();

function findBinary(name) {
  if (binaryCache.has(name)) return binaryCache.get(name);
  const pathEnv = process.env.PATH || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32'
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : [''];

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, name.endsWith(ext.toLowerCase()) ? name : `${name}${ext}`);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        if (fs.statSync(candidate).isFile()) {
          binaryCache.set(name, candidate);
          return candidate;
        }
      } catch { /* continue */ }
    }
  }
  binaryCache.set(name, null);
  return null;
}

function isTermux() {
  return Boolean(process.env.TERMUX_VERSION || fs.existsSync('/data/data/com.termux'));
}

// ─── Cross-Platform Synchronous Host Telemetry ──────────────────────────────

function readCpuTimes() {
  const cpus = os.cpus() || [];
  let idle = 0;
  let total = 0;
  for (const c of cpus) {
    idle += c.times.idle;
    total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
  }
  return { idle, total, cores: Math.max(1, cpus.length) };
}

let prevCpuSnap = readCpuTimes();

function sampleCpuPct() {
  const cur = readCpuTimes();
  const dIdle = cur.idle - prevCpuSnap.idle;
  const dTotal = cur.total - prevCpuSnap.total;
  prevCpuSnap = cur;

  let pct;
  if (dTotal > 0) {
    pct = Math.round(((dTotal - dIdle) / dTotal) * 100);
  } else if (process.platform === 'win32') {
    pct = cur.total > 0 ? Math.round(((cur.total - cur.idle) / cur.total) * 100) : 0;
  } else {
    pct = Math.round(((os.loadavg()[0] || 0) / cur.cores) * 100);
  }
  if (!Number.isFinite(pct)) return 0;
  return Math.min(100, Math.max(0, pct));
}

function formatDiskBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0B';
  const units = ['B', 'K', 'M', 'G', 'T', 'P'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return idx === 0 ? `${Math.round(val)}B` : `${val.toFixed(1)}${units[idx]}`;
}

let diskCache = null;
let diskCacheAt = 0;

function getCachedDiskSync() {
  const now = Date.now();
  if (diskCache && now - diskCacheAt < 30_000) return diskCache;
  try {
    const rootPath = process.platform === 'win32'
      ? (path.parse(process.cwd()).root || 'C:\\')
      : '/';
    const st = fs.statfsSync(rootPath);
    const totalBytes = Number(st.blocks) * Number(st.bsize);
    const freeBytes = Number(st.bfree) * Number(st.bsize);
    const availBytes = Number(st.bavail) * Number(st.bsize);
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const pctNum = totalBytes > 0 ? Math.min(100, Math.max(0, Math.round((usedBytes / totalBytes) * 100))) : 0;
    diskCache = {
      mount: rootPath,
      size: formatDiskBytes(totalBytes),
      used: formatDiskBytes(usedBytes),
      avail: formatDiskBytes(availBytes),
      pct: `${pctNum}%`,
      pctNum,
      totalBytes,
      usedBytes,
      availBytes,
    };
    diskCacheAt = now;
  } catch {
    diskCache = null;
  }
  return diskCache;
}

export function getHostTelemetry() {
  const host = os.hostname();
  const cpus = os.cpus() || [];
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const memoryPct = totalMem > 0 ? Math.min(100, Math.max(0, Math.round((usedMem / totalMem) * 100))) : 0;

  const nets = [];
  for (const [iface, list] of Object.entries(os.networkInterfaces() || {})) {
    for (const a of list || []) {
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal) {
        nets.push({ iface, address: a.address });
      }
    }
  }

  const disk = getCachedDiskSync();
  return {
    host,
    hostname: host,
    platform: os.platform(),
    arch: os.arch(),
    release: os.release(),
    cpuModel: cpus[0]?.model || 'Unknown CPU',
    cpuCores: Math.max(1, cpus.length),
    cpuPct: sampleCpuPct(),
    loadAvg1m: Number((os.loadavg()[0] || 0).toFixed(2)),
    memoryUsedGB: Number((usedMem / (1024 ** 3)).toFixed(2)),
    memoryTotalGB: Number((totalMem / (1024 ** 3)).toFixed(2)),
    memoryPct,
    disk,
    diskPct: disk?.pctNum ?? 0,
    uptimeMinutes: Math.round(os.uptime() / 60),
    lanAddresses: nets,
    nodeVersion: process.version,
  };
}

// ─── Pure Recursive-Descent Safe Math Evaluator (Zero Dynamic Code Execution) ─

const MATH_CONSTANTS = new Map([
  ['pi', Math.PI],
  ['e', Math.E],
  ['tau', Math.PI * 2],
  ['ln2', Math.LN2],
  ['ln10', Math.LN10],
  ['sqrt2', Math.SQRT2],
]);

const MATH_FUNCTIONS = new Map([
  ['sin', { minArgs: 1, maxArgs: 1, fn: (a) => Math.sin(a) }],
  ['cos', { minArgs: 1, maxArgs: 1, fn: (a) => Math.cos(a) }],
  ['tan', { minArgs: 1, maxArgs: 1, fn: (a) => Math.tan(a) }],
  ['asin', { minArgs: 1, maxArgs: 1, fn: (a) => Math.asin(a) }],
  ['acos', { minArgs: 1, maxArgs: 1, fn: (a) => Math.acos(a) }],
  ['atan', { minArgs: 1, maxArgs: 1, fn: (a) => Math.atan(a) }],
  ['sinh', { minArgs: 1, maxArgs: 1, fn: (a) => Math.sinh(a) }],
  ['cosh', { minArgs: 1, maxArgs: 1, fn: (a) => Math.cosh(a) }],
  ['tanh', { minArgs: 1, maxArgs: 1, fn: (a) => Math.tanh(a) }],
  ['sqrt', { minArgs: 1, maxArgs: 1, fn: (a) => Math.sqrt(a) }],
  ['cbrt', { minArgs: 1, maxArgs: 1, fn: (a) => Math.cbrt(a) }],
  ['abs', { minArgs: 1, maxArgs: 1, fn: (a) => Math.abs(a) }],
  ['log', { minArgs: 1, maxArgs: 1, fn: (a) => Math.log(a) }],
  ['ln', { minArgs: 1, maxArgs: 1, fn: (a) => Math.log(a) }],
  ['log10', { minArgs: 1, maxArgs: 1, fn: (a) => Math.log10(a) }],
  ['log2', { minArgs: 1, maxArgs: 1, fn: (a) => Math.log2(a) }],
  ['exp', { minArgs: 1, maxArgs: 1, fn: (a) => Math.exp(a) }],
  ['round', { minArgs: 1, maxArgs: 1, fn: (a) => Math.round(a) }],
  ['floor', { minArgs: 1, maxArgs: 1, fn: (a) => Math.floor(a) }],
  ['ceil', { minArgs: 1, maxArgs: 1, fn: (a) => Math.ceil(a) }],
  ['trunc', { minArgs: 1, maxArgs: 1, fn: (a) => Math.trunc(a) }],
  ['sign', { minArgs: 1, maxArgs: 1, fn: (a) => Math.sign(a) }],
  ['pow', { minArgs: 2, maxArgs: 2, fn: (a, b) => a ** b }],
  ['atan2', { minArgs: 2, maxArgs: 2, fn: (a, b) => Math.atan2(a, b) }],
  ['min', { minArgs: 1, maxArgs: 64, fn: (...xs) => Math.min(...xs) }],
  ['max', { minArgs: 1, maxArgs: 64, fn: (...xs) => Math.max(...xs) }],
  ['hypot', { minArgs: 1, maxArgs: 64, fn: (...xs) => Math.hypot(...xs) }],
]);

function tokenizeMath(expr) {
  const tokens = [];
  let i = 0;
  const len = expr.length;

  while (i < len) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (tokens.length >= 256) {
      throw new Error('Mathematical expression exceeds maximum token limit.');
    }

    if ((ch >= '0' && ch <= '9') || ch === '.') {
      const start = i;
      let hasDigits = false;
      let hasDot = false;
      while (i < len && expr[i] >= '0' && expr[i] <= '9') {
        hasDigits = true;
        i += 1;
      }
      if (i < len && expr[i] === '.') {
        hasDot = true;
        i += 1;
        while (i < len && expr[i] >= '0' && expr[i] <= '9') {
          hasDigits = true;
          i += 1;
        }
      }
      if (!hasDigits || (i < len && expr[i] === '.')) {
        throw new Error(`Invalid numeric literal near index ${start}.`);
      }
      if (i < len && (expr[i] === 'e' || expr[i] === 'E')) {
        i += 1;
        if (i < len && (expr[i] === '+' || expr[i] === '-')) i += 1;
        let expDigits = false;
        while (i < len && expr[i] >= '0' && expr[i] <= '9') {
          expDigits = true;
          i += 1;
        }
        if (!expDigits) {
          throw new Error(`Invalid scientific notation exponent near index ${start}.`);
        }
      }
      if (hasDot && expr[i - 1] === '.') {
        throw new Error(`Invalid trailing decimal point near index ${start}.`);
      }
      const raw = expr.slice(start, i);
      const value = Number(raw);
      if (!Number.isFinite(value)) throw new Error(`Non-finite numeric literal "${raw}".`);
      tokens.push({ type: 'NUMBER', value });
      continue;
    }

    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
      const start = i;
      i += 1;
      while (i < len && ((expr[i] >= 'a' && expr[i] <= 'z') || (expr[i] >= 'A' && expr[i] <= 'Z') || (expr[i] >= '0' && expr[i] <= '9'))) {
        i += 1;
      }
      tokens.push({ type: 'IDENT', value: expr.slice(start, i) });
      continue;
    }

    if (ch === '*' && i + 1 < len && expr[i + 1] === '*') {
      tokens.push({ type: 'OP', value: '^' });
      i += 2;
      continue;
    }

    if ('+-*/%^(),'.includes(ch)) {
      tokens.push({ type: ch === '(' || ch === ')' || ch === ',' ? ch : 'OP', value: ch });
      i += 1;
      continue;
    }

    throw new Error(`Unsupported character "${ch}" in mathematical expression.`);
  }

  return tokens;
}

export function safeMathEval(expression) {
  if (typeof expression !== 'string') {
    throw new Error('Mathematical expression must be a string.');
  }
  const cleaned = expression.trim();
  if (!cleaned || cleaned.length > 512) {
    throw new Error('Mathematical expression must be between 1 and 512 characters.');
  }

  const tokens = tokenizeMath(cleaned);
  if (tokens.length === 0) {
    throw new Error('Empty mathematical expression.');
  }

  let pos = 0;
  let depth = 0;

  const peek = () => tokens[pos] || null;
  const consume = () => tokens[pos++];
  const checkFinite = (v) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new Error('Expression did not evaluate to a finite number.');
    }
    return v;
  };
  const enter = () => {
    depth += 1;
    if (depth > 64) throw new Error('Mathematical expression exceeds maximum nesting depth.');
  };
  const leave = () => {
    depth -= 1;
  };

  function parseAdd() {
    enter();
    try {
      let left = parseMul();
      while (peek()?.type === 'OP' && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const right = parseMul();
        left = checkFinite(op === '+' ? left + right : left - right);
      }
      return left;
    } finally {
      leave();
    }
  }

  function parseMul() {
    enter();
    try {
      let left = parseUnary();
      while (peek()?.type === 'OP' && (peek().value === '*' || peek().value === '/' || peek().value === '%')) {
        const op = consume().value;
        const right = parseUnary();
        if (op === '*') left = checkFinite(left * right);
        else if (op === '/') {
          if (right === 0) throw new Error('Division by zero.');
          left = checkFinite(left / right);
        } else {
          if (right === 0) throw new Error('Modulo by zero.');
          left = checkFinite(left % right);
        }
      }
      return left;
    } finally {
      leave();
    }
  }

  function parseUnary() {
    enter();
    try {
      if (peek()?.type === 'OP' && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const val = parseUnary();
        return checkFinite(op === '-' ? -val : val);
      }
      return parsePow();
    } finally {
      leave();
    }
  }

  function parsePow() {
    enter();
    try {
      const base = parsePrimary();
      if (peek()?.type === 'OP' && peek().value === '^') {
        consume();
        const exp = parseUnary();
        return checkFinite(base ** exp);
      }
      return base;
    } finally {
      leave();
    }
  }

  function parsePrimary() {
    enter();
    try {
      const tok = peek();
      if (!tok) throw new Error('Unexpected end of mathematical expression.');

      if (tok.type === 'NUMBER') {
        consume();
        return checkFinite(tok.value);
      }

      if (tok.type === '(') {
        consume();
        const val = parseAdd();
        if (peek()?.type !== ')') throw new Error('Missing closing parenthesis ")".');
        consume();
        return val;
      }

      if (tok.type === 'IDENT') {
        consume();
        const key = tok.value.toLowerCase();
        if (peek()?.type === '(') {
          const fnSpec = MATH_FUNCTIONS.get(key);
          if (!fnSpec) throw new Error(`Unknown math function "${tok.value}".`);
          consume(); // '('
          const args = [];
          if (peek()?.type !== ')') {
            while (true) {
              args.push(parseAdd());
              if (args.length > fnSpec.maxArgs) {
                throw new Error(`Too many arguments for function "${tok.value}".`);
              }
              if (peek()?.type === ',') {
                consume();
                continue;
              }
              break;
            }
          }
          if (peek()?.type !== ')') throw new Error(`Missing closing parenthesis for "${tok.value}(...)".`);
          consume();
          if (args.length < fnSpec.minArgs || args.length > fnSpec.maxArgs) {
            throw new Error(`Invalid argument count (${args.length}) for function "${tok.value}".`);
          }
          return checkFinite(fnSpec.fn(...args));
        }
        if (MATH_CONSTANTS.has(key)) {
          return checkFinite(MATH_CONSTANTS.get(key));
        }
        throw new Error(`Unknown identifier "${tok.value}".`);
      }

      throw new Error(`Unexpected token "${tok.value}" in mathematical expression.`);
    } finally {
      leave();
    }
  }

  const result = parseAdd();
  if (pos !== tokens.length) {
    throw new Error(`Unexpected trailing token "${tokens[pos].value}".`);
  }
  return checkFinite(result);
}

// ─── Media & Text Extraction Utilities ──────────────────────────────────────

export function extractYouTubeId(input) {
  const s = String(input || '').trim();
  const patterns = [
    /(?:youtube\.com\/watch\?(?:[^#]*&)?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/embed\/|youtube\.com\/live\/)([A-Za-z0-9_-]{11})/,
    /^([A-Za-z0-9_-]{11})$/,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) return m[1];
  }
  return null;
}

export function extractArxivId(input) {
  const m = String(input || '').match(/arxiv\.org\/(?:abs|pdf)\/([0-9]{4}\.[0-9]{4,5}(?:v\d+)?)/i);
  return m ? m[1] : null;
}

const HTML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  copy: '©',
  reg: '®',
  trade: '™',
};

function decodeEntities(str) {
  return String(str || '').replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/g, (match, hex, dec, named) => {
    if (hex) {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    if (dec) {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    const low = named.toLowerCase();
    return Object.hasOwn(HTML_ENTITIES, low) ? HTML_ENTITIES[low] : match;
  });
}

function stripHtmlSimple(html) {
  return decodeEntities(
    String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function topKeywords(text, limit = 8) {
  const stop = /^(https?|www|youtube|watch|video|this|that|with|from|your|have|more|about|into|they|their|will|what|when|there|which|where|been|were|also|pour|dans|avec|plus|sans|cette|sont|nous|vous|mais|comme)$/i;
  const freq = new Map();
  for (const w of String(text || '').toLowerCase().match(/[a-z\u00C0-\u024F]{4,}/g) || []) {
    if (stop.test(w)) continue;
    freq.set(w, (freq.get(w) || 0) + 1);
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([word, count]) => ({ word, count }));
}

function formatTimestamp(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

// ─── Zero-Dep Readability HTML Extractor ────────────────────────────────────

function extractMetaContent(html, key) {
  const patterns = [
    new RegExp(`<meta\\s+[^>]*(?:name|property)=["']${key}["'][^>]*content=["']([^"']+)["'][^>]*>`, 'i'),
    new RegExp(`<meta\\s+[^>]*content=["']([^"']+)["'][^>]*(?:name|property)=["']${key}["'][^>]*>`, 'i'),
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m) return decodeEntities(m[1]).trim();
  }
  return '';
}

function htmlToMarkdown(fragment, baseUrl = '', includeLinks = true) {
  let s = String(fragment || '');
  s = s.replace(/<pre[^>]*>\s*<code[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi, (_, code) => {
    const clean = decodeEntities(code.replace(/<[^>]+>/g, '')).trim();
    return `\n\n\`\`\`\n${clean}\n\`\`\`\n\n`;
  });
  for (let level = 1; level <= 6; level++) {
    const hashes = '#'.repeat(level);
    s = s.replace(new RegExp(`<h${level}[^>]*>([\\s\\S]*?)<\\/h${level}>`, 'gi'), (_, inner) => {
      const txt = stripHtmlSimple(inner);
      return txt ? `\n\n${hashes} ${txt}\n\n` : '\n';
    });
  }
  s = s.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => {
    const txt = stripHtmlSimple(inner);
    return txt ? `\n\n> ${txt}\n\n` : '\n';
  });
  s = s.replace(/<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, inner) => {
    const text = stripHtmlSimple(inner);
    if (!text) return '';
    if (!includeLinks) return text;
    try {
      const resolved = baseUrl ? new URL(href, baseUrl).toString() : href;
      if (/^https?:\/\//i.test(resolved)) return `[${text}](${resolved})`;
    } catch { /* fallback to text */ }
    return text;
  });
  s = s.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => {
    const txt = stripHtmlSimple(inner);
    return txt ? `\n- ${txt}` : '';
  });
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(?:p|div|section|article|tr|ul|ol|table)>/gi, '\n\n');
  s = s.replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  s = s
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return s;
}

export function extractReadableHtml(html, baseUrl = '', { includeLinks = true } = {}) {
  const raw = String(html || '');
  const titleTag = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '';
  const title = extractMetaContent(raw, 'og:title') || decodeEntities(titleTag).replace(/\s+/g, ' ').trim();
  const description = extractMetaContent(raw, 'description') || extractMetaContent(raw, 'og:description');
  const siteName = extractMetaContent(raw, 'og:site_name');
  const author = extractMetaContent(raw, 'author');
  const published = extractMetaContent(raw, 'article:published_time');
  const canonical = raw.match(/<link\s+[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["'][^>]*>/i)?.[1] || '';

  // Remove noisy boilerplate blocks
  let cleaned = raw
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg|iframe|nav|header|footer|aside|form)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<([a-z0-9]+)\b[^>]*role=["'](?:navigation|banner|contentinfo|complementary|search)["'][^>]*>[\s\S]*?<\/\1>/gi, ' ');

  const candidates = [];
  const blockRe = /<(article|main|section|div)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match;
  while ((match = blockRe.exec(cleaned)) !== null) {
    const tag = match[1].toLowerCase();
    const inner = match[2];
    const plain = stripHtmlSimple(inner);
    if (plain.length < 40) continue;

    const pCount = (inner.match(/<p\b/gi) || []).length;
    const sentCount = (plain.match(/[.!?](?:\s|$)/g) || []).length;
    let anchorTextLen = 0;
    for (const am of inner.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
      anchorTextLen += stripHtmlSimple(am[1]).length;
    }
    const linkDensity = Math.min(0.95, anchorTextLen / Math.max(1, plain.length));
    const bonus = tag === 'article' || tag === 'main' ? 250 : 0;
    const score = (plain.length + pCount * 80 + sentCount * 25 + bonus) * (1 - linkDensity);
    candidates.push({ inner, score });
  }

  candidates.sort((a, b) => b.score - a.score);
  const bodyMatch = cleaned.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const chosenHtml = candidates[0]?.inner || bodyMatch?.[1] || cleaned;

  const markdown = htmlToMarkdown(chosenHtml, baseUrl, includeLinks);
  const text = markdown.replace(/```[\s\S]*?```/g, (b) => b.replace(/```/g, '')).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/^[#>-]\s*/gm, '').replace(/\n{2,}/g, '\n').trim();
  const wordCount = text.split(/\s+/).filter(Boolean).length;

  return {
    title,
    description,
    siteName,
    author,
    published,
    canonical,
    markdown,
    text,
    wordCount,
  };
}

// ─── Zero-Dep RFC-4180 CSV / TSV Parser ─────────────────────────────────────

function detectCsvDelimiter(text) {
  const candidates = [',', ';', '\t', '|'];
  const sampleLines = [];
  let inQuotes = false;
  let start = 0;
  for (let i = 0; i < text.length && sampleLines.length < 10; i++) {
    const ch = text[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      const line = text.slice(start, i).trim();
      if (line) sampleLines.push(line);
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      start = i + 1;
    }
  }
  if (sampleLines.length < 10 && start < text.length) {
    const tail = text.slice(start).trim();
    if (tail) sampleLines.push(tail);
  }
  if (sampleLines.length === 0) return ',';

  let bestDelim = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = sampleLines.map((line) => {
      let c = 0;
      let q = false;
      for (let i = 0; i < line.length; i++) {
        if (line[i] === '"') q = !q;
        else if (!q && line[i] === delim) c += 1;
      }
      return c + 1;
    });
    const sorted = [...counts].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    if (median < 2) continue;
    const consistent = counts.filter((c) => c === median).length / counts.length;
    const score = consistent * 100 + median;
    if (score > bestScore) {
      bestScore = score;
      bestDelim = delim;
    }
  }

  return bestDelim;
}

function parseDelimitedRows(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

const CSV_NULL_TOKENS = new Set(['', 'null', 'na', 'n/a', 'nan', 'none']);

function parseCsvNumber(raw, delimiter) {
  let s = String(raw || '').trim();
  if (!s) return NaN;
  if (delimiter === ';' && /^-?\d+,\d+$/.test(s)) {
    s = s.replace(',', '.');
  }
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

export function parseCsvTsv(text) {
  const cleaned = String(text || '').replace(/^\uFEFF/, '');
  const delimiter = detectCsvDelimiter(cleaned);
  const allRows = parseDelimitedRows(cleaned, delimiter);
  if (allRows.length === 0) {
    return {
      delimiter,
      columns: [],
      rows: 0,
      sampleRows: [],
      schema: [],
      numericStats: {},
    };
  }

  const columns = allRows[0].map((c, idx) => String(c || '').trim() || `col_${idx + 1}`);
  const dataRows = allRows.slice(1);
  const schema = [];
  const numericStats = {};

  for (let colIdx = 0; colIdx < columns.length; colIdx++) {
    const colName = columns[colIdx];
    let nullCount = 0;
    let numCount = 0;
    let boolCount = 0;
    let dateCount = 0;
    let strCount = 0;
    let sum = 0;
    let min = Infinity;
    let max = -Infinity;
    const unique = new Set();

    for (const r of dataRows) {
      const raw = r[colIdx] !== undefined ? String(r[colIdx]).trim() : '';
      if (CSV_NULL_TOKENS.has(raw.toLowerCase())) {
        nullCount += 1;
        continue;
      }
      unique.add(raw);
      const numVal = parseCsvNumber(raw, delimiter);
      if (Number.isFinite(numVal)) {
        numCount += 1;
        sum += numVal;
        if (numVal < min) min = numVal;
        if (numVal > max) max = numVal;
      } else if (/^(?:true|false|yes|no)$/i.test(raw)) {
        boolCount += 1;
      } else if (/^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2})?/.test(raw)) {
        dateCount += 1;
      } else {
        strCount += 1;
      }
    }

    const nonNull = dataRows.length - nullCount;
    let type = 'empty';
    if (nonNull > 0) {
      if (numCount === nonNull) type = 'number';
      else if (boolCount === nonNull) type = 'boolean';
      else if (dateCount === nonNull) type = 'date';
      else if (strCount === nonNull) type = 'string';
      else type = 'mixed';
    }

    if (type === 'number' && numCount > 0) {
      const stats = {
        min,
        max,
        mean: Number((sum / numCount).toFixed(4)),
        sum: Number(sum.toFixed(4)),
        count: numCount,
        nullCount,
      };
      numericStats[colName] = stats;
      schema.push({ name: colName, type, ...stats });
    } else {
      schema.push({
        name: colName,
        type,
        uniqueCount: unique.size,
        nullCount,
        sampleValues: [...unique].slice(0, 5),
      });
    }
  }

  const sampleRows = dataRows.slice(0, 10).map((r) => {
    const obj = {};
    for (let i = 0; i < columns.length; i++) obj[columns[i]] = r[i] ?? '';
    return obj;
  });

  return {
    delimiter,
    columns,
    rows: dataRows.length,
    sampleRows,
    schema,
    numericStats,
  };
}

// ─── Zero-Dep JSON Schema & Depth Analyzer ──────────────────────────────────

function jsonValueType(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

export function analyzeJson(text) {
  let parsed;
  try {
    parsed = typeof text === 'string' ? JSON.parse(text) : text;
  } catch (err) {
    return {
      kind: 'json',
      valid: false,
      error: err.message,
      rootType: 'invalid',
      recordCount: 0,
      maxDepth: 0,
      keys: [],
      keyTypes: {},
      schema: null,
      structure: 'Malformed JSON',
    };
  }

  const MAX_DEPTH = 32;
  let maxDepth = 0;

  function measureDepth(val, depth) {
    if (depth > maxDepth) maxDepth = depth;
    if (depth >= MAX_DEPTH || val === null || typeof val !== 'object') return;
    if (Array.isArray(val)) {
      const lim = Math.min(val.length, 50);
      for (let i = 0; i < lim; i++) measureDepth(val[i], depth + 1);
    } else {
      const keys = Object.keys(val).slice(0, 100);
      for (const k of keys) measureDepth(val[k], depth + 1);
    }
  }

  function summarizeSchema(val, depth) {
    const t = jsonValueType(val);
    if (t !== 'object' && t !== 'array') return t;
    if (depth >= 4) return t;
    if (t === 'array') {
      if (val.length === 0) return ['unknown'];
      return [summarizeSchema(val[0], depth + 1)];
    }
    const out = {};
    for (const k of Object.keys(val).slice(0, 40)) {
      out[k] = summarizeSchema(val[k], depth + 1);
    }
    return out;
  }

  measureDepth(parsed, 0);
  const rootType = Array.isArray(parsed)
    ? 'array'
    : (parsed !== null && typeof parsed === 'object' ? 'object' : 'primitive');

  const keyTypeSets = new Map();
  let recordCount = 1;

  if (rootType === 'array') {
    recordCount = parsed.length;
    const lim = Math.min(parsed.length, 50);
    for (let i = 0; i < lim; i++) {
      const row = parsed[i];
      if (row && typeof row === 'object' && !Array.isArray(row)) {
        for (const [k, v] of Object.entries(row)) {
          if (!keyTypeSets.has(k)) keyTypeSets.set(k, new Set());
          keyTypeSets.get(k).add(jsonValueType(v));
        }
      }
    }
  } else if (rootType === 'object') {
    const entries = Object.entries(parsed);
    recordCount = entries.length;
    for (const [k, v] of entries) {
      keyTypeSets.set(k, new Set([jsonValueType(v)]));
    }
  }

  const keys = [...keyTypeSets.keys()];
  const keyTypes = {};
  for (const [k, set] of keyTypeSets.entries()) {
    keyTypes[k] = [...set].sort().join(' | ');
  }

  const structure = rootType === 'array'
    ? `JSON Array (${recordCount} records, depth ${maxDepth})`
    : rootType === 'object'
      ? `JSON Object (${recordCount} keys, depth ${maxDepth})`
      : `JSON Primitive (${jsonValueType(parsed)})`;

  return {
    kind: 'json',
    valid: true,
    rootType,
    recordCount,
    maxDepth,
    keys,
    keyTypes,
    schema: summarizeSchema(parsed, 0),
    structure,
  };
}

// ─── Zero-Dep DOCX Extractor (ZIP + zlib.inflateRawSync + XML) ──────────────

export function extractDocxText(inputBuffer) {
  const buf = Buffer.isBuffer(inputBuffer) ? inputBuffer : Buffer.from(inputBuffer);
  if (buf.length < 22) throw new Error('Invalid DOCX buffer: file too small to be a ZIP archive.');

  const minEocd = Math.max(0, buf.length - 65557);
  let eocdPos = -1;
  for (let pos = buf.length - 22; pos >= minEocd; pos--) {
    if (buf.readUInt32LE(pos) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(pos + 20);
      if (pos + 22 + commentLen === buf.length) {
        eocdPos = pos;
        break;
      }
    }
  }
  if (eocdPos === -1) throw new Error('Invalid DOCX archive: End of Central Directory record not found.');

  const entryCount = buf.readUInt16LE(eocdPos + 10);
  const cdSize = buf.readUInt32LE(eocdPos + 12);
  const cdOffset = buf.readUInt32LE(eocdPos + 16);
  if (cdOffset + cdSize > eocdPos) {
    throw new Error('Invalid DOCX archive: Central Directory exceeds archive bounds.');
  }

  const targets = new Map();
  let offset = cdOffset;
  for (let i = 0; i < entryCount && offset + 46 <= cdOffset + cdSize; i++) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8');
    offset += 46 + nameLen + extraLen + commentLen;

    if (name === 'word/document.xml' || name === 'docProps/core.xml') {
      if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
        throw new Error(`Corrupt DOCX local header for "${name}".`);
      }
      const lhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
      const lhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
      if (dataStart + compressedSize > buf.length) {
        throw new Error(`Truncated DOCX entry data for "${name}".`);
      }
      const slice = buf.subarray(dataStart, dataStart + compressedSize);
      let decoded;
      if (method === 0) {
        if (slice.length > MAX_ZLIB_OUTPUT_BYTES) throw new Error('DOCX entry exceeds maximum allowed size.');
        decoded = slice;
      } else if (method === 8) {
        decoded = zlib.inflateRawSync(slice, { maxOutputLength: MAX_ZLIB_OUTPUT_BYTES });
      } else {
        throw new Error(`Unsupported ZIP compression method ${method} in DOCX entry "${name}".`);
      }
      targets.set(name, decoded.toString('utf8'));
    }
  }

  const docXml = targets.get('word/document.xml');
  if (!docXml) throw new Error('Invalid DOCX archive: word/document.xml not found.');

  const coreXml = targets.get('docProps/core.xml') || '';
  const metadata = {
    title: decodeEntities(coreXml.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i)?.[1] || '').trim(),
    creator: decodeEntities(coreXml.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i)?.[1] || '').trim(),
    subject: decodeEntities(coreXml.match(/<dc:subject[^>]*>([\s\S]*?)<\/dc:subject>/i)?.[1] || '').trim(),
    created: decodeEntities(coreXml.match(/<dcterms:created[^>]*>([\s\S]*?)<\/dcterms:created>/i)?.[1] || '').trim(),
  };

  const formatted = decodeEntities(
    docXml
      .replace(/<w:br\b[^>]*\/>/gi, '\n')
      .replace(/<w:tab\b[^>]*\/>/gi, '\t')
      .replace(/<\/w:tc>/gi, '\t')
      .replace(/<\/w:tr>/gi, '\n')
      .replace(/<\/w:p>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  );

  const paragraphs = formatted
    .split('\n')
    .map((p) => p.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);
  const text = paragraphs.join('\n');
  const wordCount = text.split(/\s+/).filter(Boolean).length;

  return { text, paragraphs, metadata, wordCount };
}

// ─── Zero-Dep PDF Text Extractor (Uncompressed + FlateDecode + ToUnicode) ───

function decodePdfLiteralString(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    i += 1;
    if (i >= raw.length) break;
    const esc = raw[i];
    if (esc === 'n') out += '\n';
    else if (esc === 'r') out += '\r';
    else if (esc === 't') out += '\t';
    else if (esc === 'b') out += '\b';
    else if (esc === 'f') out += '\f';
    else if (esc === '(' || esc === ')' || esc === '\\') out += esc;
    else if (esc === '\r') {
      if (raw[i + 1] === '\n') i += 1;
    } else if (esc === '\n') {
      // line continuation
    } else if (esc >= '0' && esc <= '7') {
      let oct = esc;
      if (i + 1 < raw.length && raw[i + 1] >= '0' && raw[i + 1] <= '7') {
        oct += raw[++i];
        if (i + 1 < raw.length && raw[i + 1] >= '0' && raw[i + 1] <= '7') {
          oct += raw[++i];
        }
      }
      out += String.fromCharCode(parseInt(oct, 8) & 0xff);
    } else {
      out += esc;
    }
  }
  return out;
}

function decodePdfHexString(hexRaw, cmap = null) {
  let hex = String(hexRaw || '').replace(/\s+/g, '');
  if (!hex) return '';
  if (hex.length % 2 === 1) hex += '0';

  if (cmap && cmap.size > 0) {
    // Try 4-hex-digit (2-byte CID) then 2-hex-digit (1-byte) CMap lookup
    if (hex.length >= 4 && hex.length % 4 === 0) {
      let mapped = '';
      let hits = 0;
      for (let i = 0; i < hex.length; i += 4) {
        const key = hex.slice(i, i + 4).toUpperCase();
        if (cmap.has(key)) {
          mapped += cmap.get(key);
          hits += 1;
        }
      }
      if (hits > 0 && hits === hex.length / 4) return mapped;
    }
    let mapped2 = '';
    let hits2 = 0;
    for (let i = 0; i < hex.length; i += 2) {
      const key = hex.slice(i, i + 2).toUpperCase();
      if (cmap.has(key)) {
        mapped2 += cmap.get(key);
        hits2 += 1;
      }
    }
    if (hits2 > 0 && hits2 === hex.length / 2) return mapped2;
  }

  const bytes = Buffer.from(hex, 'hex');
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  return bytes.toString('latin1');
}

function parseToUnicodeCmap(streamText, cmap) {
  for (const m of streamText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of m[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const src = pair[1].toUpperCase();
      const dstHex = pair[2];
      let val = '';
      for (let i = 0; i + 3 < dstHex.length; i += 4) {
        val += String.fromCharCode(parseInt(dstHex.slice(i, i + 4), 16));
      }
      if (!val && dstHex.length >= 2) {
        val = Buffer.from(dstHex, 'hex').toString('latin1');
      }
      cmap.set(src, val);
    }
  }
  for (const m of streamText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const range of m[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const start = parseInt(range[1], 16);
      const end = parseInt(range[2], 16);
      let dst = parseInt(range[3], 16);
      const width = range[1].length;
      if (end - start <= 256) {
        for (let code = start; code <= end; code++, dst++) {
          cmap.set(code.toString(16).toUpperCase().padStart(width, '0'), String.fromCodePoint(dst));
        }
      }
    }
  }
}

function extractPdfMetaField(latin1, key) {
  const litRe = new RegExp(`\\/${key}\\s*\\(((?:\\\\.|[^\\\\()])*)\\)`);
  const lm = latin1.match(litRe);
  if (lm) return decodePdfLiteralString(lm[1]).trim();
  const hexRe = new RegExp(`\\/${key}\\s*<([0-9a-fA-F\\s]+)>`);
  const hm = latin1.match(hexRe);
  if (hm) return decodePdfHexString(hm[1]).trim();
  return '';
}

function parsePdfContentStream(content, cmap) {
  const chunks = [];
  const btRe = /\bBT\b([\s\S]*?)\bET\b/g;
  let blockMatch;

  while ((blockMatch = btRe.exec(content)) !== null) {
    const block = blockMatch[1];
    const operands = [];
    let i = 0;

    const readLiteral = () => {
      i += 1; // skip '('
      let depth = 1;
      let raw = '';
      while (i < block.length && depth > 0) {
        const ch = block[i];
        if (ch === '\\') {
          raw += ch;
          if (i + 1 < block.length) raw += block[++i];
        } else if (ch === '(') {
          depth += 1;
          raw += ch;
        } else if (ch === ')') {
          depth -= 1;
          if (depth > 0) raw += ch;
        } else {
          raw += ch;
        }
        i += 1;
      }
      return decodePdfLiteralString(raw);
    };

    const readHex = () => {
      i += 1; // skip '<'
      const start = i;
      while (i < block.length && block[i] !== '>') i += 1;
      const hex = block.slice(start, i);
      if (i < block.length && block[i] === '>') i += 1;
      return decodePdfHexString(hex, cmap);
    };

    while (i < block.length) {
      const ch = block[i];
      if (/\s/.test(ch)) {
        i += 1;
        continue;
      }
      if (ch === '%') {
        while (i < block.length && block[i] !== '\n' && block[i] !== '\r') i += 1;
        continue;
      }
      if (ch === '(') {
        operands.push({ type: 'str', value: readLiteral() });
        continue;
      }
      if (ch === '<' && block[i + 1] !== '<') {
        operands.push({ type: 'str', value: readHex() });
        continue;
      }
      if (ch === '[') {
        i += 1;
        const arr = [];
        while (i < block.length && block[i] !== ']') {
          if (/\s/.test(block[i])) {
            i += 1;
          } else if (block[i] === '(') {
            arr.push({ type: 'str', value: readLiteral() });
          } else if (block[i] === '<' && block[i + 1] !== '<') {
            arr.push({ type: 'str', value: readHex() });
          } else {
            const start = i;
            while (i < block.length && !/[\s\]()<>]/.test(block[i])) i += 1;
            const num = Number(block.slice(start, i));
            if (Number.isFinite(num)) arr.push({ type: 'num', value: num });
          }
        }
        if (block[i] === ']') i += 1;
        operands.push({ type: 'arr', value: arr });
        continue;
      }

      const start = i;
      while (i < block.length && !/[\s()<>[\]/%]/.test(block[i])) i += 1;
      if (i === start) {
        // Handle '/' names or stray delimiters
        if (block[i] === '/') {
          i += 1;
          while (i < block.length && !/[\s()<>[\]/%]/.test(block[i])) i += 1;
          operands.push({ type: 'name', value: block.slice(start, i) });
        } else {
          i += 1;
        }
        continue;
      }

      const tok = block.slice(start, i);
      if (tok === 'Tj') {
        const last = operands.pop();
        if (last?.type === 'str') chunks.push(last.value);
        operands.length = 0;
      } else if (tok === 'TJ') {
        const last = operands.pop();
        if (last?.type === 'arr') {
          let line = '';
          for (const el of last.value) {
            if (el.type === 'str') line += el.value;
            else if (el.type === 'num' && el.value < -120) line += ' ';
          }
          chunks.push(line);
        }
        operands.length = 0;
      } else if (tok === "'" || tok === '"') {
        const last = operands.pop();
        chunks.push('\n');
        if (last?.type === 'str') chunks.push(last.value);
        operands.length = 0;
      } else if (tok === 'T*') {
        chunks.push('\n');
        operands.length = 0;
      } else if (tok === 'Td' || tok === 'TD') {
        const ty = operands.length >= 1 ? Number(operands[operands.length - 1]?.value) : 0;
        if (Number.isFinite(ty) && Math.abs(ty) > 0.1) chunks.push('\n');
        operands.length = 0;
      } else {
        const num = Number(tok);
        if (Number.isFinite(num)) operands.push({ type: 'num', value: num });
        else operands.length = 0;
      }
    }
    chunks.push('\n');
  }

  return chunks.join('');
}

export function extractPdfText(inputBuffer) {
  const buf = Buffer.isBuffer(inputBuffer) ? inputBuffer : Buffer.from(inputBuffer);
  const latin1 = buf.toString('latin1');
  if (!latin1.includes('%PDF-')) {
    throw new Error('Invalid PDF buffer: missing %PDF- header.');
  }

  const metadata = {
    title: extractPdfMetaField(latin1, 'Title'),
    author: extractPdfMetaField(latin1, 'Author'),
    subject: extractPdfMetaField(latin1, 'Subject'),
    creator: extractPdfMetaField(latin1, 'Creator'),
  };

  const pageMatches = latin1.match(/\/Type\s*\/Page\b(?!s)/g);
  let pageCount = pageMatches ? pageMatches.length : 0;
  if (pageCount === 0) {
    const countMatch = latin1.match(/\/Type\s*\/Pages[\s\S]{0,400}?\/Count\s+(\d+)/);
    if (countMatch) pageCount = Number(countMatch[1]) || 0;
  }

  const decodedStreams = [];
  const cmap = new Map();
  let streamsProcessed = 0;

  // Byte-accurate stream scanner on latin1 (1 char === 1 byte)
  const streamStartRe = /(?<![A-Za-z])stream(?:\r\n|\n|\r)/g;
  let m;
  while ((m = streamStartRe.exec(latin1)) !== null) {
    const streamKeywordIdx = m.index;
    const dataStart = streamKeywordIdx + m[0].length;
    const endIdx = latin1.indexOf('endstream', dataStart);
    if (endIdx === -1) break;

    // Locate preceding dictionary << ... >>
    let dictText = '';
    const lookbackStart = Math.max(0, streamKeywordIdx - 2048);
    const before = latin1.slice(lookbackStart, streamKeywordIdx);
    const closeDictIdx = before.lastIndexOf('>>');
    if (closeDictIdx !== -1) {
      let depth = 0;
      let openDictIdx = -1;
      for (let j = closeDictIdx + 1; j >= 1; j--) {
        if (before[j] === '>' && before[j - 1] === '>') {
          depth += 1;
          j -= 1;
        } else if (before[j] === '<' && before[j - 1] === '<') {
          depth -= 1;
          j -= 1;
          if (depth === 0) {
            openDictIdx = j;
            break;
          }
        }
      }
      if (openDictIdx !== -1) {
        dictText = before.slice(openDictIdx, closeDictIdx + 2);
      }
    }

    streamStartRe.lastIndex = endIdx + 9;

    if (/\/Subtype\s*\/Image\b|\/DCTDecode\b|\/JPXDecode\b|\/JBIG2Decode\b|\/CCITTFaxDecode\b/.test(dictText)) {
      continue;
    }

    let dataEnd = endIdx;
    const lenMatch = dictText.match(/\/Length\s+(\d+)(?!\s+\d+\s+R\b)/);
    if (lenMatch) {
      const declaredLen = Number(lenMatch[1]);
      if (Number.isSafeInteger(declaredLen) && declaredLen >= 0 && dataStart + declaredLen <= endIdx) {
        dataEnd = dataStart + declaredLen;
      }
    }
    if (dataEnd === endIdx) {
      if (dataEnd >= dataStart + 2 && buf[dataEnd - 2] === 0x0d && buf[dataEnd - 1] === 0x0a) {
        dataEnd -= 2;
      } else if (dataEnd >= dataStart + 1 && (buf[dataEnd - 1] === 0x0a || buf[dataEnd - 1] === 0x0d)) {
        dataEnd -= 1;
      }
    }
    const rawSlice = buf.subarray(dataStart, dataEnd);
    let streamStr = '';

    if (/\/Filter\b/.test(dictText)) {
      if (/\/FlateDecode\b|\/Fl\b/.test(dictText)) {
        try {
          streamStr = zlib.inflateSync(rawSlice, { maxOutputLength: MAX_ZLIB_OUTPUT_BYTES }).toString('latin1');
        } catch {
          try {
            streamStr = zlib.inflateRawSync(rawSlice, { maxOutputLength: MAX_ZLIB_OUTPUT_BYTES }).toString('latin1');
          } catch {
            continue;
          }
        }
      } else {
        continue;
      }
    } else {
      streamStr = rawSlice.toString('latin1');
    }

    streamsProcessed += 1;
    if (streamStr.includes('beginbfchar') || streamStr.includes('beginbfrange')) {
      parseToUnicodeCmap(streamStr, cmap);
    }
    decodedStreams.push(streamStr);
  }

  const extractedParts = [];
  for (const s of decodedStreams) {
    if (s.includes('BT') && s.includes('ET')) {
      const parsed = parsePdfContentStream(s, cmap).trim();
      if (parsed) extractedParts.push(parsed);
    }
  }

  const text = extractedParts
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const wordCount = text.split(/\s+/).filter(Boolean).length;

  return {
    text,
    pageCount,
    metadata,
    wordCount,
    streamsProcessed,
  };
}

// ─── SSRF-Guarded Redirect-Safe Fetch Helper ────────────────────────────────

async function safeFetch(rawUrl, policy, { timeoutMs = 8000, maxBytes = MAX_FETCH_BYTES, maxRedirects = 5, headers = {}, signal = null, method = 'GET', body = undefined } = {}) {
  let currentUrl = policy.checkUrl(rawUrl).toString();

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const signals = [AbortSignal.timeout(timeoutMs)];
    if (signal) signals.push(signal);
    const combinedSignal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];

    const res = await fetch(currentUrl, {
      method,
      body,
      redirect: 'manual',
      headers: {
        'User-Agent': 'MAJORIS/2.2 Autonomous Agent',
        ...headers,
      },
      signal: combinedSignal,
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error(`Redirect response (HTTP ${res.status}) missing Location header.`);
      if (hop >= maxRedirects) throw new Error(`Exceeded maximum redirect hops (${maxRedirects}).`);
      const nextUrl = new URL(loc, currentUrl).toString();
      currentUrl = policy.checkUrl(nextUrl).toString();
      try { await res.body?.cancel(); } catch { /* ignore */ }
      continue;
    }

    const contentType = res.headers.get('content-type') || '';
    let buffer;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunkBuf = Buffer.from(value);
          total += chunkBuf.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new Error(`Response body exceeded maximum allowed size (${maxBytes} bytes).`);
          }
          chunks.push(chunkBuf);
        }
      } finally {
        reader.releaseLock();
      }
      buffer = Buffer.concat(chunks, total);
    } else {
      const ab = await res.arrayBuffer();
      if (ab.byteLength > maxBytes) {
        throw new Error(`Response body exceeded maximum allowed size (${maxBytes} bytes).`);
      }
      buffer = Buffer.from(ab);
    }

    return {
      res,
      status: res.status,
      ok: res.ok,
      finalUrl: currentUrl,
      contentType,
      buffer,
      text: buffer.toString('utf8'),
    };
  }

  throw new Error(`Exceeded maximum redirect hops (${maxRedirects}).`);
}

// ─── Balanced-Brace JSON Extractor & YouTube Caption Helpers ────────────────

function extractAssignedJsonObject(source, marker) {
  const idx = source.indexOf(marker);
  if (idx === -1) return null;
  const startBrace = source.indexOf('{', idx + marker.length);
  if (startBrace === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startBrace; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(source.slice(startBrace, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function selectCaptionTrack(tracks, lang = 'en') {
  if (!Array.isArray(tracks) || tracks.length === 0) return null;
  const prefs = lang === 'fr' ? ['fr', 'en'] : ['en', 'fr'];
  let best = null;
  let bestScore = -1;

  for (const track of tracks) {
    if (!track?.baseUrl) continue;
    const code = String(track.languageCode || '').toLowerCase();
    let score = 0;
    if (code === prefs[0] || code.startsWith(`${prefs[0]}-`)) score += 100;
    else if (code === prefs[1] || code.startsWith(`${prefs[1]}-`)) score += 50;
    if (track.kind !== 'asr') score += 20;
    if (score > bestScore) {
      bestScore = score;
      best = track;
    }
  }
  return best || tracks[0];
}

function parseYouTubeCaptionXml(xml) {
  const segments = [];
  const textMatches = [...String(xml || '').matchAll(/<text\b[^>]*start="([^"]+)"(?:[^>]*dur="([^"]+)")?[^>]*>([\s\S]*?)<\/text>/gi)];
  if (textMatches.length > 0) {
    for (const m of textMatches) {
      const startSec = Number(m[1]) || 0;
      const durSec = Number(m[2]) || 0;
      const text = decodeEntities(m[3].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
      if (!text) continue;
      segments.push({ startSec, durSec, time: formatTimestamp(startSec), text });
      if (segments.length >= 300) break;
    }
    return segments;
  }

  const pMatches = [...String(xml || '').matchAll(/<p\b[^>]*t="(\d+)"(?:[^>]*d="(\d+)")?[^>]*>([\s\S]*?)<\/p>/gi)];
  for (const m of pMatches) {
    const startSec = Number((Number(m[1]) / 1000).toFixed(2));
    const durSec = Number(((Number(m[2]) || 0) / 1000).toFixed(2));
    const text = decodeEntities(m[3].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    segments.push({ startSec, durSec, time: formatTimestamp(startSec), text });
    if (segments.length >= 300) break;
  }
  return segments;
}

// ─── Zero-Dep Glob Matcher ──────────────────────────────────────────────────

function expandBraces(pattern) {
  const m = pattern.match(/\{([^{}]+)\}/);
  if (!m) return [pattern];
  const opts = m[1].split(',');
  const results = [];
  for (const opt of opts) {
    const replaced = pattern.slice(0, m.index) + opt + pattern.slice(m.index + m[0].length);
    results.push(...expandBraces(replaced));
  }
  return results;
}

function globToRegex(pattern) {
  const expanded = expandBraces(String(pattern || '').replace(/\\/g, '/'));
  const parts = expanded.map((pat) => {
    let re = '';
    for (let i = 0; i < pat.length; i++) {
      const ch = pat[i];
      if (ch === '*') {
        if (pat[i + 1] === '*') {
          if (pat[i + 2] === '/') {
            re += '(?:.*/)?';
            i += 2;
          } else {
            re += '.*';
            i += 1;
          }
        } else {
          re += '[^/]*';
        }
      } else if (ch === '?') {
        re += '[^/]';
      } else if (ch === '[') {
        const end = pat.indexOf(']', i + 1);
        if (end !== -1) {
          let cls = pat.slice(i + 1, end);
          if (cls.startsWith('!')) cls = `^${cls.slice(1)}`;
          re += `[${cls}]`;
          i = end;
        } else {
          re += '\\[';
        }
      } else if ('.+^${}()|\\'.includes(ch)) {
        re += `\\${ch}`;
      } else {
        re += ch;
      }
    }
    return `^${re}$`;
  });
  return new RegExp(parts.join('|'));
}

// ─── Unified Diff Helper for fs.patch ───────────────────────────────────────

function buildUnifiedDiff(fileName, before, after) {
  const aLines = before.split('\n');
  const bLines = after.split('\n');
  let start = 0;
  while (start < aLines.length && start < bLines.length && aLines[start] === bLines[start]) {
    start += 1;
  }
  let endA = aLines.length - 1;
  let endB = bLines.length - 1;
  while (endA >= start && endB >= start && aLines[endA] === bLines[endB]) {
    endA -= 1;
    endB -= 1;
  }
  const ctxStart = Math.max(0, start - 2);
  const ctxEndA = Math.min(aLines.length - 1, endA + 2);
  const ctxEndB = Math.min(bLines.length - 1, endB + 2);

  const out = [
    `--- a/${fileName}`,
    `+++ b/${fileName}`,
    `@@ -${ctxStart + 1},${Math.max(0, ctxEndA - ctxStart + 1)} +${ctxStart + 1},${Math.max(0, ctxEndB - ctxStart + 1)} @@`,
  ];
  for (let i = ctxStart; i < start; i++) out.push(` ${aLines[i]}`);
  for (let i = start; i <= endA; i++) out.push(`-${aLines[i]}`);
  for (let i = start; i <= endB; i++) out.push(`+${bLines[i]}`);
  for (let i = endA + 1; i <= ctxEndA; i++) out.push(` ${aLines[i]}`);
  return out.join('\n').slice(0, 8000);
}

// ─── Persistent DAG Workflow Catalog & WorkflowStore ────────────────────────

export const WORKFLOW_CATALOG = [
  {
    id: 'system-health-audit',
    name: 'System Health & Process Audit',
    description: 'Inspect host CPU, RAM, disk capacity, uptime, and top resource-consuming OS processes.',
    builtin: true,
    steps: [
      { id: 'telemetry', tool: 'sys.telemetry', args: {}, dependsOn: [] },
      { id: 'processes', tool: 'sys.processes', args: {}, dependsOn: [] },
    ],
  },
  {
    id: 'workspace-code-review',
    name: 'Workspace Architecture & Git Audit',
    description: 'Analyze Git branch/changes, map workspace files, and search for TODO/FIXME markers.',
    builtin: true,
    steps: [
      { id: 'git', tool: 'git.status', args: { dir: '.' }, dependsOn: [] },
      { id: 'files', tool: 'fs.list', args: { dir: '.' }, dependsOn: [] },
      { id: 'markers', tool: 'fs.search', args: { query: 'TODO|FIXME', regex: true, dir: '.', maxResults: 15 }, dependsOn: [] },
    ],
  },
  {
    id: 'deep-research-brief',
    name: 'Multi-Source Research & Knowledge Brief',
    description: 'Query Wikipedia, DuckDuckGo, and arXiv for a topic, save a Markdown vault note, and index into memory.',
    builtin: true,
    steps: [
      { id: 'search', tool: 'web.search', args: { query: '{{topic}}', lang: '{{lang}}' }, dependsOn: [] },
      {
        id: 'note',
        tool: 'notes.create',
        args: {
          title: 'Brief: {{topic}}',
          content: '{{search.output.excerpt}}',
          tags: ['workflow', 'deep-research-brief'],
        },
        dependsOn: ['search'],
      },
    ],
  },
  {
    id: 'daily-executive-brief',
    name: 'Executive System & Memory Briefing',
    description: 'Compile host telemetry, active 24/7 missions, recent workspace Git commits, and top memory nodes.',
    builtin: true,
    steps: [
      { id: 'telemetry', tool: 'sys.telemetry', args: {}, dependsOn: [] },
      { id: 'commits', tool: 'git.log', args: { dir: '.', count: 8 }, dependsOn: [] },
      { id: 'missions', tool: 'mission.list', args: {}, dependsOn: [] },
      { id: 'graph', tool: 'memory.graph', args: {}, dependsOn: [] },
    ],
  },
];

const BUILTIN_WF_IDS = new Set(WORKFLOW_CATALOG.map((w) => w.id));
const FORBIDDEN_TEMPLATE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function normalizeDagSteps(steps) {
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new Error('Workflow must define at least one step.');
  }
  const normalized = [];
  const seenIds = new Set();

  for (let i = 0; i < steps.length; i++) {
    const raw = steps[i];
    const step = typeof raw === 'string'
      ? { id: `step_${i}`, tool: raw.trim(), args: {}, dependsOn: [] }
      : {
          id: String(raw?.id || `step_${i}`).trim(),
          tool: String(raw?.tool || '').trim(),
          args: raw?.args && typeof raw.args === 'object' ? { ...raw.args } : {},
          dependsOn: Array.isArray(raw?.dependsOn) ? raw.dependsOn.map((d) => String(d).trim()).filter(Boolean) : [],
        };

    if (!step.id) throw new Error(`Workflow step at index ${i} has an empty id.`);
    if (!step.tool) throw new Error(`Workflow step "${step.id}" is missing a tool name.`);
    if (seenIds.has(step.id)) throw new Error(`Duplicate workflow step id "${step.id}".`);
    seenIds.add(step.id);
    normalized.push(step);
  }

  // Validate dependencies & build topological waves via Kahn's algorithm
  const inDegree = new Map();
  const dependents = new Map();
  const byId = new Map();

  for (const s of normalized) {
    byId.set(s.id, s);
    inDegree.set(s.id, 0);
    dependents.set(s.id, []);
  }

  for (const s of normalized) {
    for (const dep of s.dependsOn) {
      if (dep === s.id) {
        throw new Error(`Workflow step "${s.id}" cannot depend on itself.`);
      }
      if (!byId.has(dep)) {
        throw new Error(`Workflow step "${s.id}" references unknown dependency "${dep}".`);
      }
      dependents.get(dep).push(s.id);
      inDegree.set(s.id, inDegree.get(s.id) + 1);
    }
  }

  const waves = [];
  let ready = normalized.filter((s) => inDegree.get(s.id) === 0).map((s) => s.id);
  let scheduled = 0;

  while (ready.length > 0) {
    waves.push(ready.map((id) => byId.get(id)));
    scheduled += ready.length;
    const nextReady = [];
    for (const id of ready) {
      for (const childId of dependents.get(id)) {
        const rem = inDegree.get(childId) - 1;
        inDegree.set(childId, rem);
        if (rem === 0) nextReady.push(childId);
      }
    }
    ready = nextReady;
  }

  if (scheduled !== normalized.length) {
    throw new Error('Workflow DAG contains a cycle.');
  }

  return { steps: normalized, waves };
}

function resolveTemplatePath(pathExpr, context) {
  const parts = String(pathExpr || '').trim().split('.').filter(Boolean);
  if (parts.length === 0) return '';
  let cur = context;
  for (const key of parts) {
    if (FORBIDDEN_TEMPLATE_KEYS.has(key)) return '';
    if (cur === null || cur === undefined || typeof cur !== 'object') return '';
    if (!Object.hasOwn(cur, key)) return '';
    cur = cur[key];
  }
  return cur;
}

function interpolateValue(val, context) {
  if (typeof val === 'string') {
    const exactMatch = val.match(/^\{\{([^{}]+)\}\}$/);
    if (exactMatch) {
      const resolved = resolveTemplatePath(exactMatch[1], context);
      if (resolved === undefined || resolved === null) return '';
      return typeof resolved === 'object' ? JSON.stringify(resolved) : resolved;
    }
    return val.replace(/\{\{([^{}]+)\}\}/g, (_, expr) => {
      const resolved = resolveTemplatePath(expr, context);
      if (resolved === undefined || resolved === null) return '';
      return typeof resolved === 'object' ? JSON.stringify(resolved) : String(resolved);
    });
  }
  if (Array.isArray(val)) {
    return val.map((item) => interpolateValue(item, context));
  }
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (FORBIDDEN_TEMPLATE_KEYS.has(k)) continue;
      out[k] = interpolateValue(v, context);
    }
    return out;
  }
  return val;
}

export class WorkflowStore {
  constructor(dataDir = null) {
    if (dataDir === null || dataDir === '' || dataDir === false) {
      this.filePath = null;
    } else if (typeof dataDir === 'string' && dataDir.toLowerCase().endsWith('.json')) {
      this.filePath = path.resolve(dataDir);
    } else if (typeof dataDir === 'string') {
      this.filePath = path.join(path.resolve(dataDir), 'workflows.json');
    } else {
      this.filePath = path.join(os.homedir(), '.majoris', 'workflows.json');
    }
    this.custom = [];
    this.load();
  }

  load() {
    if (!this.filePath) {
      this.custom = [];
      return;
    }
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (Array.isArray(raw.workflows)) {
          this.custom = raw.workflows.filter((w) => w && w.id && !BUILTIN_WF_IDS.has(w.id));
        }
      }
    } catch {
      this.custom = [];
    }
  }

  save() {
    if (!this.filePath) return;
    atomicWriteFileSync(
      this.filePath,
      JSON.stringify({ version: 2, updatedAt: new Date().toISOString(), workflows: this.custom }, null, 2),
      'utf8'
    );
  }

  list() {
    return [
      ...WORKFLOW_CATALOG.map((w) => ({ ...w, steps: w.steps.map((s) => ({ ...s, args: { ...s.args }, dependsOn: [...s.dependsOn] })) })),
      ...this.custom.map((w) => ({ ...w, steps: w.steps.map((s) => ({ ...s, args: { ...s.args }, dependsOn: [...s.dependsOn] })) })),
    ];
  }

  get(id) {
    const target = String(id || '').trim();
    const found = WORKFLOW_CATALOG.find((w) => w.id === target) || this.custom.find((w) => w.id === target);
    if (!found) return null;
    return { ...found, steps: found.steps.map((s) => ({ ...s, args: { ...s.args }, dependsOn: [...s.dependsOn] })) };
  }

  planWaves(workflow) {
    return normalizeDagSteps(workflow.steps);
  }

  create({ id = '', name = '', description = '', steps = [] } = {}) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Workflow name is required.');
    const rawId = String(id || '').trim() ||
      cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) ||
      `wf-${crypto.randomBytes(3).toString('hex')}`;

    if (BUILTIN_WF_IDS.has(rawId)) {
      throw new Error(`Cannot overwrite built-in workflow "${rawId}".`);
    }

    const { steps: normalizedSteps } = normalizeDagSteps(steps);
    const nowIso = new Date().toISOString();
    const existingIdx = this.custom.findIndex((w) => w.id === rawId);
    const record = {
      id: rawId,
      name: cleanName,
      description: String(description || `Custom DAG workflow (${normalizedSteps.length} steps)`).trim(),
      builtin: false,
      steps: normalizedSteps,
      createdAt: existingIdx !== -1 ? this.custom[existingIdx].createdAt : nowIso,
      updatedAt: nowIso,
    };

    if (existingIdx !== -1) this.custom[existingIdx] = record;
    else this.custom.unshift(record);

    this.save();
    return record;
  }

  delete(id) {
    const target = String(id || '').trim();
    if (BUILTIN_WF_IDS.has(target)) {
      throw new Error(`Cannot delete built-in workflow "${target}".`);
    }
    const before = this.custom.length;
    this.custom = this.custom.filter((w) => w.id !== target);
    const removed = this.custom.length !== before;
    if (removed) this.save();
    return removed;
  }
}

// ─── Strict Notes Vault Basename Jail ───────────────────────────────────────

function resolveNotePath(notesDir, fileName) {
  const raw = String(fileName || '').trim();
  if (!raw || raw.includes('\0') || raw.includes('/') || raw.includes('\\') || raw === '.' || raw === '..' || raw.includes('..')) {
    throw new PolicyError('PATH_OUTSIDE_WORKSPACE', `Invalid note filename "${fileName}".`);
  }
  const baseDir = path.resolve(notesDir);
  const full = path.resolve(baseDir, raw);
  const rel = path.relative(baseDir, full);
  if (!rel || path.isAbsolute(rel) || rel.startsWith('..') || rel.includes(path.sep)) {
    throw new PolicyError('PATH_OUTSIDE_WORKSPACE', `Note path escapes vault: "${fileName}".`);
  }
  return full;
}

// ─── Cross-Platform OS Bridge Helpers ───────────────────────────────────────

function detectClipboardBackend() {
  if (isTermux() && findBinary('termux-clipboard-get')) return 'termux';
  if (process.platform === 'darwin' && findBinary('pbpaste')) return 'macos';
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'linux') {
    if (process.env.WAYLAND_DISPLAY && findBinary('wl-paste')) return 'wayland';
    if (process.env.DISPLAY && findBinary('xclip')) return 'xclip';
    if (process.env.DISPLAY && findBinary('xsel')) return 'xsel';
  }
  return 'none';
}

function detectNotifyBackend() {
  if (isTermux() && findBinary('termux-notification')) return 'termux';
  if (process.platform === 'darwin' && findBinary('osascript')) return 'macos';
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'linux' && findBinary('notify-send')) return 'linux';
  return 'none';
}

function resolvePythonCommand() {
  if (process.platform === 'win32') {
    const py = findBinary('py');
    if (py) return { bin: py, prefixArgs: ['-3'] };
    const python = findBinary('python') || findBinary('python3');
    if (python) return { bin: python, prefixArgs: [] };
    return { bin: 'python', prefixArgs: [] };
  }
  const py3 = findBinary('python3') || findBinary('python');
  return { bin: py3 || 'python3', prefixArgs: [] };
}

function spawnWithInput(bin, args, { input = '', timeoutMs = 2500, env, ignoreStdout = false, ignoreStderr = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      stdio: ['pipe', ignoreStdout ? 'ignore' : 'pipe', ignoreStderr ? 'ignore' : 'pipe'],
      env,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(val);
    };

    const timer = setTimeout(() => {
      try { child.stdin?.destroy(); } catch { /* ignore */ }
      try { child.stdout?.destroy(); } catch { /* ignore */ }
      try { child.stderr?.destroy(); } catch { /* ignore */ }
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      try { child.unref(); } catch { /* ignore */ }
      done(reject, new Error(`Process "${bin}" timed out after ${timeoutMs} ms.`));
    }, timeoutMs);
    timer.unref?.();

    if (!ignoreStdout && child.stdout) {
      child.stdout.on('data', (chunk) => {
        if (stdout.length < 131072) stdout += chunk.toString('utf8');
      });
    }
    if (!ignoreStderr && child.stderr) {
      child.stderr.on('data', (chunk) => {
        if (stderr.length < 16384) stderr += chunk.toString('utf8');
      });
    }
    child.on('error', (err) => done(reject, err));
    if (ignoreStdout && ignoreStderr) {
      child.on('exit', (code) => {
        try { child.unref(); } catch { /* ignore */ }
        done(resolve, { exitCode: code ?? 0, stdout, stderr });
      });
    }
    child.on('close', (code) => {
      done(resolve, { exitCode: code ?? 0, stdout, stderr });
    });

    if (child.stdin) {
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    }
  });
}

function spawnCappedShell(command, { cwd, env, timeoutMs = 15000, maxBytes = 1024 * 1024, signal = null } = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const isWin = process.platform === 'win32';
    const shellBin = isWin ? (process.env.COMSPEC || 'cmd.exe') : '/bin/sh';
    const shellArgs = isWin ? ['/d', '/s', '/c', command] : ['-c', command];

    const child = spawn(shellBin, shellArgs, {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let outBytes = 0;
    let errBytes = 0;
    let truncated = false;
    let timedOut = false;
    let aborted = false;
    let settled = false;

    const killChild = () => {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      const force = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
      }, 400);
      force.unref?.();
    };

    const onAbort = () => {
      aborted = true;
      killChild();
    };

    const finish = (exitCode, extraErr = '') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      const errOut = [stderr, extraErr].filter(Boolean).join('\n').trim();
      resolve({
        command,
        cwd,
        exitCode,
        durationMs: Date.now() - t0,
        stdout: stdout.slice(0, 8000),
        stderr: errOut.slice(0, 4000),
        truncated,
        timedOut,
        aborted,
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killChild();
    }, timeoutMs);
    timer.unref?.();

    if (signal) {
      if (signal.aborted) {
        aborted = true;
        killChild();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    child.stdout.on('data', (chunk) => {
      outBytes += chunk.byteLength;
      if (outBytes <= maxBytes) {
        stdout += chunk.toString('utf8');
      } else if (!truncated) {
        truncated = true;
        killChild();
      }
    });

    child.stderr.on('data', (chunk) => {
      errBytes += chunk.byteLength;
      if (errBytes <= maxBytes) {
        stderr += chunk.toString('utf8');
      } else if (!truncated) {
        truncated = true;
      }
    });

    child.on('error', (err) => finish(1, err.message));
    child.on('close', (code) => {
      if (timedOut) finish(124, `Command timed out after ${timeoutMs} ms.`);
      else if (aborted) finish(130, 'Command aborted by caller signal.');
      else finish(code ?? 0);
    });
  });
}

// ─── Main Tool Registry Factory (All 40 Hardened Tools) ─────────────────────

export function createToolRegistry({
  workspaceRoot = process.cwd(),
  dataDir = null,
  notesDir = null,
  memory = null,
  scheduler = null,
  policy = null,
  onProgress = null,
  mcpClient = null,
  workflowStore = null,
} = {}) {
  const resolvedRoot = path.resolve(workspaceRoot || process.cwd());
  const resolvedDataDir = dataDir
    ? path.resolve(dataDir)
    : (memory?.dataDir || scheduler?.dataDir || path.join(os.homedir(), '.majoris'));
  const resolvedNotesDir = notesDir
    ? path.resolve(notesDir)
    : path.join(resolvedDataDir, 'notes');

  const activePolicy = policy || new PolicyEngine({ workspaceRoot: resolvedRoot });
  const activeWorkflowStore = workflowStore || new WorkflowStore(resolvedDataDir);

  const enforceToolPolicy = async (toolName, args, ctx) => {
    const classification = activePolicy.classifyTool(toolName, args);
    if (classification.risk === 'deny') {
      throw new PolicyError('POLICY_DENIED', classification.reason);
    }
    if (ctx?.enforceConfirm === true && classification.risk === 'confirm') {
      const decision = await activePolicy.authorize({
        toolName,
        args,
        sessionId: ctx.sessionId,
        signal: ctx.signal,
        timeoutMs: ctx.timeoutMs,
      });
      if (!decision.approved) {
        throw new PolicyError('APPROVAL_DENIED', decision.reason || `Execution denied (${decision.decision}).`);
      }
    }
  };

  const defineTool = (name, spec) => ({
    name,
    description: spec.description,
    risk: spec.risk,
    readOnly: Boolean(spec.readOnly),
    inputSchema: {
      type: 'object',
      properties: spec.properties || {},
      required: spec.required || [],
    },
    async run(args = {}, ctx = {}) {
      const safeArgs = args && typeof args === 'object' ? args : {};
      const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
      await enforceToolPolicy(name, safeArgs, safeCtx);
      return spec.handler(safeArgs, safeCtx);
    },
  });

  const tools = {};

  // 1. sys.telemetry
  tools['sys.telemetry'] = defineTool('sys.telemetry', {
    description: 'Read live local OS telemetry: hostname, CPU model/cores/usage, load average, RAM, disk capacity, uptime, and LAN IPv4 addresses.',
    risk: 'safe',
    readOnly: true,
    properties: {},
    required: [],
    async handler() {
      return getHostTelemetry();
    },
  });

  // 2. live.weather
  tools['live.weather'] = defineTool('live.weather', {
    description: 'Fetch real-time weather conditions and 3-day forecast for any city using Open-Meteo (zero API key).',
    risk: 'safe',
    readOnly: true,
    properties: {
      city: { type: 'string', description: 'City name to query (default: Paris).' },
      lang: { type: 'string', enum: ['en', 'fr'], description: 'Response condition language (en or fr).' },
    },
    required: [],
    async handler({ city = 'Paris', lang = 'en' }, ctx) {
      const q = String(city || 'Paris').trim();
      const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=${lang === 'fr' ? 'fr' : 'en'}`;
      const geo = await safeFetch(geoUrl, activePolicy, { timeoutMs: 4500, signal: ctx.signal });
      if (!geo.ok) throw new Error(`Geocoding failed (HTTP ${geo.status})`);
      const geoJson = JSON.parse(geo.text);
      const place = geoJson.results?.[0];
      if (!place) throw new Error(`City not found: ${q}`);

      const wxUrl = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=3`;
      const wxRes = await safeFetch(wxUrl, activePolicy, { timeoutMs: 4500, signal: ctx.signal });
      if (!wxRes.ok) throw new Error(`Forecast failed (HTTP ${wxRes.status})`);
      const wx = JSON.parse(wxRes.text);
      const cur = wx.current || {};
      const pair = WMO_LABELS[cur.weather_code] || ['Variable conditions', 'Conditions variables'];
      const daily = (wx.daily?.time || []).map((date, i) => ({
        date,
        minC: wx.daily.temperature_2m_min?.[i],
        maxC: wx.daily.temperature_2m_max?.[i],
      }));
      return {
        city: place.name,
        country: place.country || '',
        timezone: wx.timezone || 'UTC',
        tempC: cur.temperature_2m,
        feelsC: cur.apparent_temperature,
        humidityPct: cur.relative_humidity_2m,
        windKmh: cur.wind_speed_10m,
        condition: lang === 'fr' ? pair[1] : pair[0],
        weatherCode: cur.weather_code,
        forecast: daily,
      };
    },
  });

  // 3. sys.processes
  tools['sys.processes'] = defineTool('sys.processes', {
    description: 'Inspect top live OS processes sorted by CPU utilization across Linux, macOS, and Windows.',
    risk: 'safe',
    readOnly: true,
    properties: {
      limit: { type: 'integer', minimum: 3, maximum: 25, description: 'Maximum number of processes to return (default: 10).' },
    },
    required: [],
    async handler({ limit = 10 }) {
      const cap = Math.max(3, Math.min(25, Number(limit) || 10));
      const env = activePolicy.scrubEnv();
      try {
        if (process.platform === 'win32') {
          const psCmd = `Get-Process | Sort-Object CPU -Descending | Select-Object -First ${cap} Id,CPU,WorkingSet64,ProcessName | ConvertTo-Json -Compress`;
          const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], { timeout: 4500, env });
          const parsed = JSON.parse(stdout.trim() || '[]');
          const arr = Array.isArray(parsed) ? parsed : [parsed];
          const totalMem = os.totalmem() || 1;
          const processes = arr.filter(Boolean).slice(0, cap).map((p) => ({
            pid: Number(p.Id) || 0,
            cpuPct: Number((Number(p.CPU) || 0).toFixed(2)),
            memPct: Number((((Number(p.WorkingSet64) || 0) / totalMem) * 100).toFixed(2)),
            command: String(p.ProcessName || 'unknown'),
          }));
          return { count: processes.length, processes };
        }

        const psArgs = process.platform === 'darwin' || process.platform === 'freebsd' || process.platform === 'openbsd'
          ? ['-axo', 'pid,pcpu,pmem,comm', '-r']
          : ['-eo', 'pid,pcpu,pmem,comm', '--sort=-pcpu'];

        const { stdout } = await execFileAsync('ps', psArgs, { timeout: 3500, env });
        const lines = stdout.trim().split('\n').slice(1, cap + 1);
        const processes = lines
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => {
            const [pid, cpu, mem, ...rest] = line.split(/\s+/);
            return {
              pid: Number(pid) || 0,
              cpuPct: Number(String(cpu || '0').replace(',', '.')) || 0,
              memPct: Number(String(mem || '0').replace(',', '.')) || 0,
              command: rest.join(' '),
            };
          });
        return { count: processes.length, processes };
      } catch {
        const rss = process.memoryUsage().rss || 0;
        const memPct = Number(((rss / (os.totalmem() || 1)) * 100).toFixed(2));
        return {
          count: 1,
          fallback: true,
          processes: [{ pid: process.pid, cpuPct: 0, memPct, command: 'node (majoris)' }],
        };
      }
    },
  });

  // 4. fs.list
  tools['fs.list'] = defineTool('fs.list', {
    description: 'List files and directories inside a workspace-jailed local path.',
    risk: 'safe',
    readOnly: true,
    properties: {
      dir: { type: 'string', description: 'Directory path relative to workspace root (default: ".").' },
      recursive: { type: 'boolean', description: 'Whether to recursively list subdirectories (default: false).' },
      maxEntries: { type: 'integer', minimum: 1, maximum: 500, description: 'Maximum entries to return (default: 120).' },
      includeHidden: { type: 'boolean', description: 'Include dotfiles and hidden directories (default: false).' },
    },
    required: [],
    async handler({ dir = '.', recursive = false, maxEntries = 120, includeHidden = false }) {
      const target = activePolicy.checkPath(dir || '.', { write: false });
      const cap = Math.max(1, Math.min(500, Number(maxEntries) || 120));
      const entries = [];
      const visited = new Set([target]);

      const walk = (curr, depth) => {
        if (entries.length >= cap || depth > 6) return;
        let items;
        try {
          items = fs.readdirSync(curr, { withFileTypes: true });
        } catch {
          return;
        }
        for (const d of items) {
          if (entries.length >= cap) break;
          if (!includeHidden && d.name.startsWith('.')) continue;
          const full = path.join(curr, d.name);
          let st = null;
          let real = full;
          try {
            real = activePolicy.checkPath(full, { write: false });
            st = fs.statSync(real);
          } catch {
            continue;
          }
          const isDir = st.isDirectory();
          const relPath = path.relative(target, full).split(path.sep).join('/');
          entries.push({
            name: recursive ? relPath : d.name,
            relativePath: relPath,
            type: isDir ? 'dir' : 'file',
            size: isDir ? 0 : st.size,
            mtime: st.mtime.toISOString(),
          });
          if (recursive && isDir && d.name !== '.git' && d.name !== 'node_modules' && !visited.has(real)) {
            visited.add(real);
            walk(real, depth + 1);
          }
        }
      };

      walk(target, 0);
      return { path: target, count: entries.length, entries };
    },
  });

  // 5. fs.read
  tools['fs.read'] = defineTool('fs.read', {
    description: 'Read a local text/code/JSON/Markdown file inside the workspace with byte capping, binary detection, and optional line slicing.',
    risk: 'safe',
    readOnly: true,
    properties: {
      filePath: { type: 'string', description: 'Workspace file path to read.' },
      startLine: { type: 'integer', minimum: 1, description: 'Optional 1-indexed start line.' },
      endLine: { type: 'integer', minimum: 1, description: 'Optional 1-indexed inclusive end line.' },
      maxBytes: { type: 'integer', minimum: 256, maximum: 262144, description: 'Maximum bytes to read from disk (default: 65536).' },
    },
    required: ['filePath'],
    async handler({ filePath, startLine = null, endLine = null, maxBytes = 65536 }) {
      if (!filePath) throw new Error('filePath is required.');
      const target = activePolicy.checkPath(filePath, { write: false });
      const stat = fs.statSync(target);
      if (!stat.isFile()) throw new Error(`Path is not a file: ${filePath}`);

      const cap = Math.max(256, Math.min(262144, Number(maxBytes) || 65536));
      const toRead = Math.min(stat.size, cap);
      const buf = Buffer.allocUnsafe(toRead);
      let bytesRead = 0;
      const fd = fs.openSync(target, 'r');
      try {
        if (toRead > 0) {
          bytesRead = fs.readSync(fd, buf, 0, toRead, 0);
        }
      } finally {
        fs.closeSync(fd);
      }

      const sliceBuf = buf.subarray(0, bytesRead);
      const isBinary = bufferContainsNullOrBinary(sliceBuf);
      if (isBinary) {
        return {
          path: target,
          bytes: stat.size,
          bytesRead,
          lines: 0,
          truncated: stat.size > bytesRead,
          isBinary: true,
          content: '',
        };
      }

      const fullText = sliceBuf.toString('utf8');
      const allLines = fullText.split('\n');
      let outText = fullText;
      let actualStart = 1;
      let actualEnd = allLines.length;

      if (startLine !== null || endLine !== null) {
        actualStart = Math.max(1, Number(startLine) || 1);
        actualEnd = Math.min(allLines.length, Number(endLine) || allLines.length);
        outText = actualStart <= actualEnd ? allLines.slice(actualStart - 1, actualEnd).join('\n') : '';
      }

      return {
        path: target,
        bytes: stat.size,
        bytesRead,
        lines: outText === '' ? 0 : outText.split('\n').length,
        startLine: actualStart,
        endLine: actualEnd,
        truncated: stat.size > bytesRead,
        isBinary: false,
        content: outText,
      };
    },
  });

  // 6. fs.write
  tools['fs.write'] = defineTool('fs.write', {
    description: 'Atomically create or overwrite a file inside the workspace.',
    risk: 'confirm',
    readOnly: false,
    properties: {
      filePath: { type: 'string', description: 'Workspace file path to write.' },
      content: { type: 'string', description: 'UTF-8 file content to write.' },
    },
    required: ['filePath', 'content'],
    async handler({ filePath, content = '' }) {
      if (!filePath) throw new Error('filePath is required.');
      const target = activePolicy.checkPath(filePath, { write: true });
      const text = String(content);
      atomicWriteFileSync(target, text, 'utf8');
      return {
        path: target,
        bytesWritten: Buffer.byteLength(text, 'utf8'),
        atomic: true,
      };
    },
  });

  // 7. fs.patch
  tools['fs.patch'] = defineTool('fs.patch', {
    description: 'Apply an exact search-and-replace patch to a workspace text file atomically and return a unified diff.',
    risk: 'confirm',
    readOnly: false,
    properties: {
      filePath: { type: 'string', description: 'Workspace file path to patch.' },
      search: { type: 'string', description: 'Exact literal substring to match.' },
      replace: { type: 'string', description: 'Replacement string (literal, $-safe).' },
      replaceAll: { type: 'boolean', description: 'Replace all occurrences instead of requiring a single unambiguous match (default: false).' },
    },
    required: ['filePath', 'search', 'replace'],
    async handler({ filePath, search, replace, replaceAll = false }) {
      if (!filePath) throw new Error('filePath is required.');
      if (typeof search !== 'string' || search.length === 0) throw new Error('search must be a non-empty string.');
      if (typeof replace !== 'string') throw new Error('replace must be a string.');

      const target = activePolicy.checkPath(filePath, { write: true });
      const stat = fs.statSync(target);
      if (!stat.isFile()) throw new Error(`Path is not a file: ${filePath}`);
      if (stat.size > 2 * 1024 * 1024) throw new Error('File exceeds 2 MB limit for fs.patch.');

      const buf = fs.readFileSync(target);
      if (bufferContainsNullOrBinary(buf)) throw new Error('Cannot patch binary file.');

      const before = buf.toString('utf8');
      const parts = before.split(search);
      const matchCount = parts.length - 1;
      if (matchCount === 0) {
        throw new Error(`Search string not found in "${filePath}".`);
      }
      if (matchCount > 1 && !replaceAll) {
        throw new Error(`Ambiguous patch: search string matched ${matchCount} times in "${filePath}". Pass replaceAll: true to replace all occurrences.`);
      }

      const after = replaceAll
        ? parts.join(replace)
        : before.replace(search, () => replace);

      atomicWriteFileSync(target, after, 'utf8');
      const diff = buildUnifiedDiff(path.basename(target), before, after);

      return {
        path: target,
        replacements: replaceAll ? matchCount : 1,
        bytesWritten: Buffer.byteLength(after, 'utf8'),
        atomic: true,
        diff,
      };
    },
  });

  // 8. fs.glob
  tools['fs.glob'] = defineTool('fs.glob', {
    description: 'Match workspace files using glob patterns (*, **, ?, [abc], {a,b}) while skipping .git and node_modules.',
    risk: 'safe',
    readOnly: true,
    properties: {
      pattern: { type: 'string', description: 'Glob pattern (e.g. "**/*.mjs", "src/*.{js,ts}").' },
      dir: { type: 'string', description: 'Base directory inside workspace (default: ".").' },
      maxResults: { type: 'integer', minimum: 1, maximum: 500, description: 'Maximum matches to return (default: 100).' },
      includeHidden: { type: 'boolean', description: 'Include hidden files/directories (default: false).' },
    },
    required: ['pattern'],
    async handler({ pattern, dir = '.', maxResults = 100, includeHidden = false }) {
      if (!pattern) throw new Error('pattern is required.');
      const root = activePolicy.checkPath(dir || '.', { write: false });
      const cap = Math.max(1, Math.min(500, Number(maxResults) || 100));
      const re = globToRegex(pattern);
      const skipDirs = new Set(['.git', 'node_modules']);
      const visited = new Set([root]);
      const matches = [];

      const walk = (curr, depth) => {
        if (matches.length >= cap || depth > 12) return;
        let entries;
        try {
          entries = fs.readdirSync(curr, { withFileTypes: true });
        } catch {
          return;
        }
        for (const d of entries) {
          if (matches.length >= cap) break;
          if (skipDirs.has(d.name)) continue;
          if (!includeHidden && d.name.startsWith('.')) continue;

          const full = path.join(curr, d.name);
          let real;
          let st;
          try {
            real = activePolicy.checkPath(full, { write: false });
            st = fs.statSync(real);
          } catch {
            continue;
          }

          if (st.isDirectory()) {
            if (!visited.has(real)) {
              visited.add(real);
              walk(real, depth + 1);
            }
          } else if (st.isFile()) {
            const rel = path.relative(root, full).split(path.sep).join('/');
            if (re.test(rel)) {
              matches.push(rel);
            }
          }
        }
      };

      walk(root, 0);
      matches.sort();
      return { pattern, root, count: matches.length, matches };
    },
  });

  // 9. fs.search
  tools['fs.search'] = defineTool('fs.search', {
    description: 'Recursively search local workspace text files for a literal string or regex pattern (ripgrep-accelerated with safe JS fallback).',
    risk: 'safe',
    readOnly: true,
    properties: {
      query: { type: 'string', description: 'Literal query or regex pattern to search for.' },
      dir: { type: 'string', description: 'Directory inside workspace to search (default: ".").' },
      regex: { type: 'boolean', description: 'Interpret query as a regular expression instead of literal text (default: false).' },
      caseSensitive: { type: 'boolean', description: 'Perform case-sensitive search (default: false).' },
      glob: { type: 'string', description: 'Optional file glob filter (e.g. "*.mjs").' },
      maxResults: { type: 'integer', minimum: 1, maximum: 200, description: 'Maximum matches to return (default: 25).' },
      contextLines: { type: 'integer', minimum: 0, maximum: 5, description: 'Optional surrounding context lines (default: 0).' },
    },
    required: ['query'],
    async handler({ query, dir = '.', regex = false, caseSensitive = false, glob = '', maxResults = 25, contextLines = 0 }) {
      const q = String(query ?? '');
      if (!q) throw new Error('query is required.');
      const root = activePolicy.checkPath(dir || '.', { write: false });
      const cap = Math.max(1, Math.min(200, Number(maxResults) || 25));
      const ctxLines = Math.max(0, Math.min(5, Number(contextLines) || 0));

      // Validate regex early if requested
      let compiledRe = null;
      if (regex) {
        if (q.length > 256) throw new Error('Regex pattern exceeds maximum length (256 chars).');
        compiledRe = new RegExp(q, caseSensitive ? '' : 'i');
      }

      const rgBin = findBinary('rg');
      if (rgBin && ctxLines === 0) {
        const rgArgs = [
          '--with-filename',
          '--line-number',
          '--no-heading',
          '--color=never',
          '--max-filesize=512K',
          '--glob=!.git/**',
          '--glob=!node_modules/**',
        ];
        if (!regex) rgArgs.push('--fixed-strings');
        if (!caseSensitive) rgArgs.push('--ignore-case');
        if (glob && typeof glob === 'string' && !glob.startsWith('-')) {
          rgArgs.push(`--glob=${glob}`);
        }
        rgArgs.push('--', q, root);

        try {
          const { stdout } = await execFileAsync(rgBin, rgArgs, {
            timeout: 5000,
            maxBuffer: 2 * 1024 * 1024,
            env: activePolicy.scrubEnv(),
          });
          const matches = [];
          for (const line of stdout.split('\n')) {
            if (!line) continue;
            const parsed = line.match(/^(.+?):(\d+):(.*)$/);
            if (!parsed) continue;
            const fileAbs = parsed[1];
            const lineNum = Number(parsed[2]) || 1;
            const preview = parsed[3].trim().slice(0, 160);
            matches.push({
              file: path.relative(root, fileAbs).split(path.sep).join('/'),
              line: lineNum,
              preview,
            });
            if (matches.length >= cap) break;
          }
          return { query: q, root, engine: 'rg', matchCount: matches.length, matches };
        } catch (err) {
          if (err && err.code === 1) {
            return { query: q, root, engine: 'rg', matchCount: 0, matches: [] };
          }
          // Fall through to pure-JS search on unexpected rg error
        }
      }

      // Pure-JS binary-skipping fallback
      const matches = [];
      const skipDirs = new Set(['.git', 'node_modules', 'dist', 'build', '.venv', 'assets']);
      const globRe = glob ? globToRegex(glob) : null;
      const needleLower = caseSensitive ? q : q.toLowerCase();
      const visited = new Set([root]);

      const walk = (curr, depth) => {
        if (depth > 8 || matches.length >= cap) return;
        let items;
        try { items = fs.readdirSync(curr, { withFileTypes: true }); } catch { return; }
        for (const it of items) {
          if (matches.length >= cap) break;
          const full = path.join(curr, it.name);
          let real;
          let st;
          try {
            real = activePolicy.checkPath(full, { write: false });
            st = fs.statSync(real);
          } catch {
            continue;
          }
          if (st.isDirectory()) {
            if (!skipDirs.has(it.name) && !visited.has(real)) {
              visited.add(real);
              walk(real, depth + 1);
            }
          } else if (st.isFile()) {
            if (st.size === 0 || st.size > 512_000) continue;
            const rel = path.relative(root, full).split(path.sep).join('/');
            if (globRe && !globRe.test(rel) && !globRe.test(it.name)) continue;
            try {
              const buf = fs.readFileSync(real);
              if (bufferContainsNullOrBinary(buf)) continue;
              const lines = buf.toString('utf8').split('\n');
              for (let i = 0; i < lines.length; i++) {
                const lineText = lines[i];
                const hit = regex
                  ? compiledRe.test(lineText)
                  : (caseSensitive ? lineText.includes(needleLower) : lineText.toLowerCase().includes(needleLower));
                if (hit) {
                  const entry = {
                    file: rel,
                    line: i + 1,
                    preview: lineText.trim().slice(0, 160),
                  };
                  if (ctxLines > 0) {
                    entry.context = lines.slice(Math.max(0, i - ctxLines), Math.min(lines.length, i + ctxLines + 1));
                  }
                  matches.push(entry);
                  if (matches.length >= cap) break;
                }
              }
            } catch { /* skip unreadable */ }
          }
        }
      };

      walk(root, 0);
      return { query: q, root, engine: 'js', matchCount: matches.length, matches };
    },
  });

  // 10. git.status
  tools['git.status'] = defineTool('git.status', {
    description: 'Inspect current Git repository branch, ahead/behind counts, staged/unstaged/untracked files, and working tree status.',
    risk: 'safe',
    readOnly: true,
    properties: {
      dir: { type: 'string', description: 'Repository directory inside workspace (default: ".").' },
    },
    required: [],
    async handler({ dir = '.' }) {
      const cwd = activePolicy.checkPath(dir || '.', { write: false });
      const env = activePolicy.scrubEnv();
      try {
        const [branchRes, statusRes] = await Promise.all([
          execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, timeout: 3000, env }),
          execFileAsync('git', ['status', '--porcelain=v1', '--branch'], { cwd, timeout: 3000, env }),
        ]);
        const lines = statusRes.stdout.split('\n').filter(Boolean);
        let ahead = 0;
        let behind = 0;
        const changes = [];
        const staged = [];
        const unstaged = [];
        const untracked = [];

        for (const line of lines) {
          if (line.startsWith('## ')) {
            const aheadM = line.match(/ahead (\d+)/);
            const behindM = line.match(/behind (\d+)/);
            if (aheadM) ahead = Number(aheadM[1]) || 0;
            if (behindM) behind = Number(behindM[1]) || 0;
            continue;
          }
          if (changes.length < 50) changes.push(line);
          const x = line[0];
          const y = line[1];
          const file = line.slice(3).trim();
          if (x === '?' && y === '?') untracked.push(file);
          else {
            if (x && x !== ' ') staged.push(file);
            if (y && y !== ' ') unstaged.push(file);
          }
        }

        return {
          repo: cwd,
          isGitRepo: true,
          branch: branchRes.stdout.trim(),
          clean: changes.length === 0,
          changeCount: changes.length,
          changes,
          staged,
          unstaged,
          untracked,
          ahead,
          behind,
        };
      } catch {
        return { repo: cwd, isGitRepo: false, message: 'Not a git repository or git unavailable.' };
      }
    },
  });

  // 11. git.log
  tools['git.log'] = defineTool('git.log', {
    description: 'Read recent Git commit history in the local workspace.',
    risk: 'safe',
    readOnly: true,
    properties: {
      dir: { type: 'string', description: 'Repository directory inside workspace (default: ".").' },
      count: { type: 'integer', minimum: 1, maximum: 50, description: 'Number of commits to retrieve (default: 8).' },
    },
    required: [],
    async handler({ dir = '.', count = 8 }) {
      const cwd = activePolicy.checkPath(dir || '.', { write: false });
      const n = Math.max(1, Math.min(50, Number(count) || 8));
      const env = activePolicy.scrubEnv();
      try {
        const { stdout } = await execFileAsync(
          'git',
          ['log', '-n', String(n), '--pretty=format:%h%x1f%cr%x1f%an%x1f%s'],
          { cwd, timeout: 3000, env }
        );
        const commits = stdout
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => {
            const [hash, when, author, ...rest] = line.split('\x1f');
            return { hash, when, author, subject: rest.join(' ') };
          });
        return { count: commits.length, commits };
      } catch {
        return { count: 0, commits: [] };
      }
    },
  });

  // 12. git.diff
  tools['git.diff'] = defineTool('git.diff', {
    description: 'Inspect working tree or staged Git diffs inside the workspace.',
    risk: 'safe',
    readOnly: true,
    properties: {
      dir: { type: 'string', description: 'Repository directory inside workspace (default: ".").' },
      staged: { type: 'boolean', description: 'Show staged (--cached) diff (default: false).' },
      filePath: { type: 'string', description: 'Optional specific file path to diff.' },
      base: { type: 'string', description: 'Optional base Git ref/commit (must not start with "-").' },
      maxChars: { type: 'integer', minimum: 500, maximum: 100000, description: 'Maximum diff characters returned (default: 24000).' },
    },
    required: [],
    async handler({ dir = '.', staged = false, filePath = '', base = '', maxChars = 24000 }) {
      const cwd = activePolicy.checkPath(dir || '.', { write: false });
      const cap = Math.max(500, Math.min(100000, Number(maxChars) || 24000));
      const args = ['diff'];
      if (staged) args.push('--cached');
      if (base) {
        const ref = String(base).trim();
        if (ref.startsWith('-') || /[\s\0]/.test(ref)) {
          throw new Error(`Invalid git base ref "${base}".`);
        }
        args.push(ref);
      }
      if (filePath) {
        const safeFile = activePolicy.checkPath(path.isAbsolute(filePath) ? filePath : path.join(cwd, filePath), { write: false });
        args.push('--', path.relative(cwd, safeFile));
      }
      const { stdout } = await execFileAsync('git', args, {
        cwd,
        timeout: 5000,
        maxBuffer: 2 * 1024 * 1024,
        env: activePolicy.scrubEnv(),
      });
      return {
        repo: cwd,
        staged: Boolean(staged),
        truncated: stdout.length > cap,
        diff: stdout.slice(0, cap),
      };
    },
  });

  // 13. git.show
  tools['git.show'] = defineTool('git.show', {
    description: 'Inspect metadata and optional patch for a specific Git commit or ref.',
    risk: 'safe',
    readOnly: true,
    properties: {
      rev: { type: 'string', description: 'Git revision/commit hash (default: "HEAD", must not start with "-").' },
      dir: { type: 'string', description: 'Repository directory inside workspace (default: ".").' },
      includePatch: { type: 'boolean', description: 'Include full commit diff patch (default: true).' },
      maxChars: { type: 'integer', minimum: 500, maximum: 100000, description: 'Maximum characters returned (default: 24000).' },
    },
    required: [],
    async handler({ rev = 'HEAD', dir = '.', includePatch = true, maxChars = 24000 }) {
      const cwd = activePolicy.checkPath(dir || '.', { write: false });
      const ref = String(rev || 'HEAD').trim();
      if (!ref || ref.startsWith('-') || /[\s\0]/.test(ref)) {
        throw new Error(`Invalid git revision "${rev}".`);
      }
      const cap = Math.max(500, Math.min(100000, Number(maxChars) || 24000));
      const args = ['show', '--stat'];
      if (!includePatch) args.push('--no-patch');
      args.push(ref, '--');

      const { stdout } = await execFileAsync('git', args, {
        cwd,
        timeout: 5000,
        maxBuffer: 2 * 1024 * 1024,
        env: activePolicy.scrubEnv(),
      });
      return {
        repo: cwd,
        rev: ref,
        truncated: stdout.length > cap,
        output: stdout.slice(0, cap),
      };
    },
  });

  // 14. code.run
  tools['code.run'] = defineTool('code.run', {
    description: 'Execute a local JavaScript (Node.js), Python, or Bash code snippet with scrubbed environment, path-jailed cwd, and timeout.',
    risk: 'confirm',
    readOnly: false,
    properties: {
      language: { type: 'string', enum: ['js', 'javascript', 'node', 'python', 'py', 'bash', 'sh'], description: 'Runtime language (default: "js").' },
      code: { type: 'string', description: 'Source code snippet to execute.' },
      cwd: { type: 'string', description: 'Optional working directory inside workspace.' },
      timeoutMs: { type: 'integer', minimum: 500, maximum: 30000, description: 'Execution timeout in milliseconds (default: 10000).' },
    },
    required: ['code'],
    async handler({ language = 'js', code = '', cwd = '.', timeoutMs = 10000 }, ctx) {
      const src = String(code || '').trim();
      if (!src) throw new Error('code is required.');
      const safeCwd = activePolicy.checkPath(cwd || '.', { write: false });
      const waitMs = Math.max(500, Math.min(30000, Number(timeoutMs) || 10000));
      const rawLang = String(language || 'js').toLowerCase();
      const lang = /^py/.test(rawLang) ? 'python' : /^(?:sh|bash)$/.test(rawLang) ? 'bash' : 'js';

      let bin;
      let args;
      if (lang === 'python') {
        const py = resolvePythonCommand();
        bin = py.bin;
        args = [...py.prefixArgs, '-c', src];
      } else if (lang === 'bash') {
        bin = '/bin/sh';
        args = ['-c', src];
      } else {
        bin = process.execPath;
        args = ['-e', src];
      }

      const t0 = Date.now();
      try {
        const { stdout, stderr } = await execFileAsync(bin, args, {
          cwd: safeCwd,
          timeout: waitMs,
          maxBuffer: 1024 * 1024,
          env: activePolicy.scrubEnv(),
          signal: ctx.signal,
        });
        return {
          language: lang,
          code: src,
          cwd: safeCwd,
          exitCode: 0,
          durationMs: Date.now() - t0,
          stdout: stdout.trim().slice(0, 6000),
          stderr: stderr.trim().slice(0, 2000),
        };
      } catch (err) {
        return {
          language: lang,
          code: src,
          cwd: safeCwd,
          exitCode: typeof err.code === 'number' ? err.code : 1,
          durationMs: Date.now() - t0,
          stdout: String(err.stdout || '').trim().slice(0, 3000),
          stderr: String(err.stderr || err.message || '').trim().slice(0, 3000),
        };
      }
    },
  });

  // 15. shell.exec
  tools['shell.exec'] = defineTool('shell.exec', {
    description: 'Execute a local OS shell command inside the workspace with scrubbed environment, catastrophic-command denylist, and output cap.',
    risk: 'confirm',
    readOnly: false,
    properties: {
      command: { type: 'string', description: 'Shell command to execute.' },
      cwd: { type: 'string', description: 'Working directory inside workspace (default: ".").' },
      timeoutMs: { type: 'integer', minimum: 500, maximum: 60000, description: 'Execution timeout in milliseconds (default: 15000).' },
    },
    required: ['command'],
    async handler({ command, cwd = '.', timeoutMs = 15000 }, ctx) {
      if (!command || !String(command).trim()) throw new Error('command is required.');
      const safeCwd = activePolicy.checkPath(cwd || '.', { write: false });
      const waitMs = Math.max(500, Math.min(60000, Number(timeoutMs) || 15000));
      return spawnCappedShell(String(command), {
        cwd: safeCwd,
        env: activePolicy.scrubEnv(),
        timeoutMs: waitMs,
        maxBytes: 1024 * 1024,
        signal: ctx.signal,
      });
    },
  });

  // 16. web.fetch
  tools['web.fetch'] = defineTool('web.fetch', {
    description: 'Fetch a public web URL with strict SSRF & redirect protection, byte capping, and Readability Markdown/text extraction.',
    risk: 'safe',
    readOnly: true,
    properties: {
      url: { type: 'string', description: 'Public http(s) URL to fetch.' },
      maxChars: { type: 'integer', minimum: 500, maximum: 50000, description: 'Maximum content characters to return (default: 12000).' },
      format: { type: 'string', enum: ['markdown', 'text'], description: 'Output extraction format (default: "markdown").' },
      includeLinks: { type: 'boolean', description: 'Preserve inline Markdown links (default: true).' },
    },
    required: ['url'],
    async handler({ url, maxChars = 12000, format = 'markdown', includeLinks = true }, ctx) {
      if (!url) throw new Error('url is required.');
      const cap = Math.max(500, Math.min(50000, Number(maxChars) || 12000));
      const fetched = await safeFetch(url, activePolicy, { timeoutMs: 8000, maxBytes: MAX_FETCH_BYTES, maxRedirects: 5, signal: ctx.signal });
      if (!fetched.ok) throw new Error(`HTTP ${fetched.status} fetching ${fetched.finalUrl}`);

      const ct = fetched.contentType.toLowerCase();
      if (ct.includes('application/json') || ct.includes('+json')) {
        const content = fetched.text.slice(0, cap);
        return {
          url: fetched.finalUrl,
          status: fetched.status,
          contentType: fetched.contentType,
          title: fetched.finalUrl,
          format,
          wordCount: content.split(/\s+/).filter(Boolean).length,
          truncated: fetched.text.length > cap,
          content,
        };
      }

      if (ct.includes('text/html') || /<html|<body|<article|<p\b/i.test(fetched.text.slice(0, 2000))) {
        const readable = extractReadableHtml(fetched.text, fetched.finalUrl, { includeLinks });
        const rawOut = format === 'text' ? readable.text : readable.markdown;
        return {
          url: fetched.finalUrl,
          status: fetched.status,
          contentType: fetched.contentType,
          title: readable.title || fetched.finalUrl,
          description: readable.description,
          author: readable.author,
          siteName: readable.siteName,
          published: readable.published,
          format,
          wordCount: readable.wordCount,
          truncated: rawOut.length > cap,
          content: rawOut.slice(0, cap),
        };
      }

      const content = fetched.text.slice(0, cap);
      return {
        url: fetched.finalUrl,
        status: fetched.status,
        contentType: fetched.contentType,
        title: fetched.finalUrl,
        format,
        wordCount: content.split(/\s+/).filter(Boolean).length,
        truncated: fetched.text.length > cap,
        content,
      };
    },
  });

  // 17. web.search
  tools['web.search'] = defineTool('web.search', {
    description: 'Run zero-key live multi-source research across Wikipedia, DuckDuckGo Instant/Lite, and arXiv, indexing verified non-empty findings into memory.',
    risk: 'safe',
    readOnly: true,
    properties: {
      query: { type: 'string', description: 'Topic or search query.' },
      lang: { type: 'string', enum: ['en', 'fr'], description: 'Preferred Wikipedia language (en or fr).' },
      maxResults: { type: 'integer', minimum: 1, maximum: 15, description: 'Maximum deduplicated findings to return (default: 8).' },
    },
    required: ['query'],
    async handler({ query, lang = 'en', maxResults = 8 }, ctx) {
      const q = String(query || '').trim();
      if (!q) throw new Error('query is required.');
      const cap = Math.max(1, Math.min(15, Number(maxResults) || 8));
      const wikiLang = lang === 'fr' ? 'fr' : 'en';

      const cleanedTopic = q
        .replace(/^(?:please\s+|explain\s+|what is\s+|what are\s+|who is\s+|who was\s+|how does\s+|define\s+|explique(?:[- ]moi)?\s+|dis[- ]moi\s+|parle[- ]moi\s+(?:de\s+|du\s+|des\s+|d')?|qu'est[- ]ce que?\s+|c'est quoi\s+|qui est\s+|comment fonctionne(?:nt)?\s+)/i, '')
        .replace(/^(?:a\s+|an\s+|the\s+|le\s+|la\s+|les\s+|un\s+|une\s+|des\s+|l')/i, '')
        .replace(/[?!.]+$/g, '')
        .trim() || q;

      const wikiFetch = async () => {
        const sUrl = `https://${wikiLang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanedTopic)}&srlimit=2&format=json`;
        const sRes = await safeFetch(sUrl, activePolicy, { timeoutMs: 4500, signal: ctx.signal });
        if (!sRes.ok) return null;
        const sj = JSON.parse(sRes.text);
        const hit = sj.query?.search?.[0]?.title;
        if (!hit) return null;
        const eUrl = `https://${wikiLang}.wikipedia.org/w/api.php?action=query&prop=extracts|info&inprop=url&exintro=1&explaintext=1&titles=${encodeURIComponent(hit)}&format=json`;
        const eRes = await safeFetch(eUrl, activePolicy, { timeoutMs: 4500, signal: ctx.signal });
        if (!eRes.ok) return null;
        const ej = JSON.parse(eRes.text);
        const page = Object.values(ej.query?.pages || {})[0];
        return page?.extract ? { title: page.title, extract: page.extract, url: page.fullurl || '' } : null;
      };

      const ddgInstantFetch = async () => {
        const r = await safeFetch(
          `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanedTopic)}&format=json&no_html=1&skip_disambig=1`,
          activePolicy,
          { timeoutMs: 5000, signal: ctx.signal }
        );
        return r.ok ? JSON.parse(r.text) : null;
      };

      const ddgLiteFetch = async () => {
        const r = await safeFetch(
          `https://html.duckduckgo.com/html/?q=${encodeURIComponent(cleanedTopic)}`,
          activePolicy,
          { timeoutMs: 5000, signal: ctx.signal }
        );
        return r.ok ? r.text : '';
      };

      const arxivFetch = async () => {
        const r = await safeFetch(
          `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(cleanedTopic)}&start=0&max_results=2`,
          activePolicy,
          { timeoutMs: 5500, signal: ctx.signal }
        );
        return r.ok ? r.text : '';
      };

      const [wikiRes, ddgRes, ddgHtmlRes, arxivRes] = await Promise.allSettled([
        wikiFetch(),
        ddgInstantFetch(),
        ddgLiteFetch(),
        arxivFetch(),
      ]);

      const rawFindings = [];

      if (wikiRes.status === 'fulfilled' && wikiRes.value?.extract) {
        rawFindings.push({
          source: 'Wikipedia',
          title: wikiRes.value.title,
          url: wikiRes.value.url,
          snippet: wikiRes.value.extract.slice(0, 1100),
        });
      }

      if (ddgRes.status === 'fulfilled' && ddgRes.value) {
        const d = ddgRes.value;
        if (d.AbstractText) {
          rawFindings.push({
            source: d.AbstractSource || 'DuckDuckGo',
            title: d.Heading || q,
            url: d.AbstractURL || '',
            snippet: d.AbstractText.slice(0, 600),
          });
        } else if (Array.isArray(d.RelatedTopics) && d.RelatedTopics.length) {
          const texts = d.RelatedTopics.filter((t) => t.Text).slice(0, 3).map((t) => t.Text);
          if (texts.length) {
            rawFindings.push({ source: 'DuckDuckGo', title: q, url: '', snippet: texts.join(' · ').slice(0, 650) });
          }
        }
      }

      if (ddgHtmlRes.status === 'fulfilled' && ddgHtmlRes.value) {
        const html = ddgHtmlRes.value;
        const linkMatches = [...html.matchAll(/<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
        const snippetMatches = [...html.matchAll(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\//gi)];
        for (let i = 0; i < Math.min(4, linkMatches.length); i++) {
          let href = decodeEntities(linkMatches[i][1]);
          try {
            const parsedHref = new URL(href.startsWith('//') ? `https:${href}` : href, 'https://html.duckduckgo.com');
            const uddg = parsedHref.searchParams.get('uddg');
            if (uddg) href = uddg;
          } catch { /* keep raw */ }
          const resTitle = stripHtmlSimple(linkMatches[i][2]);
          const resSnippet = snippetMatches[i] ? stripHtmlSimple(snippetMatches[i][1]).slice(0, 420) : '';
          if (resTitle) {
            rawFindings.push({ source: 'DuckDuckGo Web', title: resTitle, url: href, snippet: resSnippet });
          }
        }
      }

      if (arxivRes.status === 'fulfilled' && arxivRes.value) {
        const entries = [...arxivRes.value.matchAll(/<entry>([\s\S]*?)<\/entry>/g)];
        for (const [, block] of entries.slice(0, 2)) {
          const title = (block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '').replace(/\s+/g, ' ').trim();
          const summary = (block.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] || '').replace(/\s+/g, ' ').trim();
          const idUrl = (block.match(/<id>([\s\S]*?)<\/id>/)?.[1] || '').trim();
          if (title) {
            rawFindings.push({ source: 'arXiv', title, url: idUrl, snippet: summary.slice(0, 420) });
          }
        }
      }

      // Deduplicate by URL / lowercase title
      const findings = [];
      const seenKeys = new Set();
      for (const f of rawFindings) {
        const key = (f.url ? f.url.toLowerCase().replace(/\/+$/, '') : '') || f.title.toLowerCase();
        if (!key || seenKeys.has(key)) continue;
        seenKeys.add(key);
        findings.push(f);
        if (findings.length >= cap) break;
      }

      if (findings.length === 0) {
        return {
          kind: 'research',
          query: q,
          title: `Research Dossier: ${q}`,
          findingCount: 0,
          findings: [],
          excerpt: '',
          keywords: [],
          memoryId: null,
        };
      }

      const compiled = findings.map((f) => `[${f.source}] ${f.title}: ${f.snippet}`).join('\n\n');
      const memEntry = memory
        ? memory.add({
            kind: 'research',
            title: `Research: ${q}`,
            content: compiled,
            tags: ['research', ...q.toLowerCase().split(/\s+/).filter((w) => w.length > 3).slice(0, 4)],
          })
        : null;

      return {
        kind: 'research',
        query: q,
        title: `Research Dossier: ${q}`,
        findingCount: findings.length,
        findings,
        excerpt: compiled.slice(0, 1500),
        keywords: topKeywords(compiled, 6),
        memoryId: memEntry?.id || null,
      };
    },
  });

  // 18. media.transpose
  tools['media.transpose'] = defineTool('media.transpose', {
    description: 'Transpose any YouTube video, GitHub repository, arXiv paper, public webpage, CSV/TSV, JSON, DOCX, PDF, or text into structured X-Ray data and index it into memory.',
    risk: 'safe',
    readOnly: true,
    properties: {
      url: { type: 'string', description: 'Optional public URL (YouTube, GitHub, arXiv, or webpage).' },
      filePath: { type: 'string', description: 'Optional local workspace file path (PDF, DOCX, CSV, TSV, JSON, text).' },
      rawText: { type: 'string', description: 'Optional raw text, CSV, or JSON payload.' },
      base64Data: { type: 'string', description: 'Optional base64-encoded binary file payload (PDF or DOCX).' },
      title: { type: 'string', description: 'Optional display title.' },
      filename: { type: 'string', description: 'Optional filename hint for MIME/format dispatch.' },
      mimeType: { type: 'string', description: 'Optional MIME type hint.' },
      lang: { type: 'string', enum: ['en', 'fr'], description: 'Preferred caption/extraction language (default: "en").' },
    },
    required: [],
    async handler({ url = '', filePath = '', rawText = '', text = '', content = '', base64Data = '', title = '', filename = '', mimeType = '', kind = '', lang = 'en' }, ctx) {
      rawText = rawText || text || content || '';
      if (!filename && title && /\.(?:csv|tsv|json|pdf|docx|md|txt)$/i.test(title)) {
        filename = title;
      }
      if (!mimeType && kind) {
        if (kind === 'csv') mimeType = 'text/csv';
        else if (kind === 'tsv') mimeType = 'text/tab-separated-values';
        else if (kind === 'json') mimeType = 'application/json';
      }
      const urlStr = String(url || '').trim();
      const langNorm = lang === 'fr' ? 'fr' : 'en';

      // Helper to transpose structured binary buffers (PDF / DOCX / text)
      const transposeBuffer = (buf, nameHint, mimeHint) => {
        const ext = path.extname(String(nameHint || '')).toLowerCase();
        const mimeLow = String(mimeHint || '').toLowerCase();
        const isPdf = ext === '.pdf' || mimeLow.includes('pdf') || buf.subarray(0, 5).toString('latin1') === '%PDF-';
        const isZipDocx =
          ext === '.docx' ||
          mimeLow.includes('wordprocessingml') ||
          (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04);

        if (isPdf) {
          const parsed = extractPdfText(buf);
          const docTitle = title || parsed.metadata.title || nameHint || 'PDF Document';
          const memEntry = memory
            ? memory.add({
                kind: 'pdf',
                title: docTitle,
                content: parsed.text.slice(0, 24000),
                tags: ['pdf', 'document'],
                metadata: { filename: nameHint, pageCount: parsed.pageCount, ...parsed.metadata },
              })
            : null;
          return {
            kind: 'pdf',
            title: docTitle,
            pageCount: parsed.pageCount,
            metadata: parsed.metadata,
            streamsProcessed: parsed.streamsProcessed,
            wordCount: parsed.wordCount,
            excerpt: parsed.text.slice(0, 2500),
            text: parsed.text.slice(0, 12000),
            keywords: topKeywords(parsed.text, 8),
            memoryId: memEntry?.id || null,
          };
        }

        if (isZipDocx) {
          const parsed = extractDocxText(buf);
          const docTitle = title || parsed.metadata.title || nameHint || 'DOCX Document';
          const memEntry = memory
            ? memory.add({
                kind: 'docx',
                title: docTitle,
                content: parsed.text.slice(0, 24000),
                tags: ['docx', 'document'],
                metadata: { filename: nameHint, paragraphCount: parsed.paragraphs.length, ...parsed.metadata },
              })
            : null;
          return {
            kind: 'docx',
            title: docTitle,
            metadata: parsed.metadata,
            paragraphCount: parsed.paragraphs.length,
            paragraphs: parsed.paragraphs.slice(0, 100),
            wordCount: parsed.wordCount,
            excerpt: parsed.text.slice(0, 2500),
            text: parsed.text.slice(0, 12000),
            keywords: topKeywords(parsed.text, 8),
            memoryId: memEntry?.id || null,
          };
        }

        return transposeTextPayload(buf.toString('utf8'), nameHint, mimeHint);
      };

      const transposeTextPayload = (textData, nameHint, mimeHint) => {
        const cleaned = String(textData || '').trim();
        const ext = path.extname(String(nameHint || '')).toLowerCase();
        const mimeLow = String(mimeHint || '').toLowerCase();

        // CSV / TSV
        if (ext === '.csv' || ext === '.tsv' || mimeLow.includes('csv') || mimeLow.includes('tab-separated')) {
          const parsed = parseCsvTsv(cleaned);
          const docTitle = title || nameHint || 'Tabular Dataset';
          const summaryText = `Columns (${parsed.columns.length}): ${parsed.columns.join(', ')}\nRows: ${parsed.rows}\nNumeric stats: ${JSON.stringify(parsed.numericStats)}`;
          const memEntry = memory
            ? memory.add({
                kind: 'csv',
                title: docTitle,
                content: `${summaryText}\n\n${cleaned.slice(0, 8000)}`,
                tags: ['csv', 'data', ...parsed.columns.slice(0, 4)],
                metadata: { filename: nameHint, rows: parsed.rows, columns: parsed.columns },
              })
            : null;
          return {
            kind: 'csv',
            title: docTitle,
            delimiter: parsed.delimiter,
            rows: parsed.rows,
            columns: parsed.columns,
            schema: parsed.schema,
            numericStats: parsed.numericStats,
            sampleRows: parsed.sampleRows,
            wordCount: cleaned.split(/\s+/).filter(Boolean).length,
            excerpt: summaryText.slice(0, 1800),
            keywords: topKeywords(cleaned, 7),
            memoryId: memEntry?.id || null,
          };
        }

        // JSON
        const looksJson =
          ext === '.json' ||
          mimeLow.includes('json') ||
          ((cleaned.startsWith('{') && cleaned.endsWith('}')) || (cleaned.startsWith('[') && cleaned.endsWith(']')));
        if (looksJson) {
          const analyzed = analyzeJson(cleaned);
          if (analyzed.valid || ext === '.json' || mimeLow.includes('json')) {
            const docTitle = title || nameHint || 'JSON Artifact';
            const excerpt = `${analyzed.structure}${analyzed.keys.length ? `\nKeys: ${analyzed.keys.slice(0, 20).join(', ')}` : ''}`;
            const memEntry = memory
              ? memory.add({
                  kind: 'json',
                  title: docTitle,
                  content: `${excerpt}\n\n${cleaned.slice(0, 8000)}`,
                  tags: ['json', 'data', ...analyzed.keys.slice(0, 4)],
                  metadata: { filename: nameHint, structure: analyzed.structure, recordCount: analyzed.recordCount },
                })
              : null;
            return {
              ...analyzed,
              title: docTitle,
              wordCount: cleaned.split(/\s+/).filter(Boolean).length,
              excerpt: excerpt.slice(0, 1800),
              text: cleaned.slice(0, 8000),
              keywords: topKeywords(`${analyzed.keys.join(' ')} ${cleaned.slice(0, 2000)}`, 7),
              memoryId: memEntry?.id || null,
            };
          }
        }

        // Plain document / code / markdown
        const words = cleaned.split(/\s+/).filter(Boolean);
        const docTitle = title || nameHint || 'Transposed Artifact';
        const memEntry = memory
          ? memory.add({
              kind: 'document',
              title: docTitle,
              content: cleaned.slice(0, 12000),
              tags: ['artifact', 'transposed'],
              metadata: nameHint ? { filename: nameHint } : {},
            })
          : null;
        return {
          kind: 'document',
          title: docTitle,
          wordCount: words.length,
          lines: cleaned ? cleaned.split('\n').length : 0,
          keywords: topKeywords(cleaned, 7),
          excerpt: cleaned.slice(0, 1400),
          memoryId: memEntry?.id || null,
        };
      };

      // 1. YouTube URL
      const ytId = extractYouTubeId(urlStr);
      if (ytId) {
        const meta = {
          title: title || `YouTube Video (${ytId})`,
          author: 'YouTube Creator',
          thumbnail: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
          provider: 'YouTube',
        };
        let description = '';
        let transcript = '';
        let segments = [];
        let captionLanguage = '';
        let captionTracks = [];
        let lengthSeconds = 0;
        let viewCount = '';
        const chapters = [];

        // Step 1: oEmbed
        try {
          const oRes = await safeFetch(
            `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${ytId}&format=json`,
            activePolicy,
            { timeoutMs: 5000, signal: ctx.signal }
          );
          if (oRes.ok) {
            const j = JSON.parse(oRes.text);
            meta.title = j.title || meta.title;
            meta.author = j.author_name || meta.author;
            meta.thumbnail = j.thumbnail_url || meta.thumbnail;
            meta.provider = j.provider_name || 'YouTube';
          }
        } catch { /* fallback */ }

        // Step 2: Innertube Player API
        try {
          const innerRes = await safeFetch(
            'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
            activePolicy,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                videoId: ytId,
                context: {
                  client: {
                    clientName: 'ANDROID',
                    clientVersion: '19.29.37',
                    hl: langNorm,
                    gl: langNorm === 'fr' ? 'FR' : 'US',
                  },
                },
              }),
              timeoutMs: 6500,
              signal: ctx.signal,
            }
          );
          if (innerRes.ok) {
            const player = JSON.parse(innerRes.text);
            const vd = player?.videoDetails;
            if (vd) {
              if (vd.title) meta.title = vd.title;
              if (vd.author) meta.author = vd.author;
              if (vd.shortDescription) description = String(vd.shortDescription).slice(0, 4000);
              if (vd.lengthSeconds) lengthSeconds = Number(vd.lengthSeconds) || 0;
              if (vd.viewCount) viewCount = String(vd.viewCount);
            }
            const tracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
            if (Array.isArray(tracks) && tracks.length > 0) captionTracks = tracks;
          }
        } catch { /* fall through to watch page HTML fallback */ }

        // Step 3: Watch-page HTML fallback using balanced-brace JSON extraction
        if (!description || captionTracks.length === 0) {
          try {
            const pageRes = await safeFetch(
              `https://www.youtube.com/watch?v=${ytId}&hl=${langNorm}`,
              activePolicy,
              {
                headers: { Cookie: 'CONSENT=YES+cb' },
                timeoutMs: 6500,
                signal: ctx.signal,
              }
            );
            if (pageRes.ok) {
              const player =
                extractAssignedJsonObject(pageRes.text, 'ytInitialPlayerResponse =') ||
                extractAssignedJsonObject(pageRes.text, 'var ytInitialPlayerResponse =') ||
                extractAssignedJsonObject(pageRes.text, 'window["ytInitialPlayerResponse"] =');
              if (player) {
                const vd = player.videoDetails;
                if (vd) {
                  if (vd.title) meta.title = vd.title;
                  if (vd.author) meta.author = vd.author;
                  if (!description && vd.shortDescription) description = String(vd.shortDescription).slice(0, 4000);
                  if (!lengthSeconds && vd.lengthSeconds) lengthSeconds = Number(vd.lengthSeconds) || 0;
                  if (!viewCount && vd.viewCount) viewCount = String(vd.viewCount);
                }
                const tracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
                if (captionTracks.length === 0 && Array.isArray(tracks) && tracks.length > 0) {
                  captionTracks = tracks;
                }
              }
              if (!description) {
                const ogDesc = extractMetaContent(pageRes.text, 'og:description') || extractMetaContent(pageRes.text, 'description');
                if (ogDesc) description = ogDesc.slice(0, 2500);
              }
            }
          } catch { /* graceful fallback */ }
        }

        // Step 4: EN/FR caption track selection & XML segment parsing
        const chosenTrack = selectCaptionTrack(captionTracks, langNorm);
        if (chosenTrack?.baseUrl) {
          captionLanguage = String(chosenTrack.languageCode || '');
          const capUrl = String(chosenTrack.baseUrl).replace(/\\u0026/g, '&');
          try {
            const capRes = await safeFetch(capUrl, activePolicy, { timeoutMs: 5500, signal: ctx.signal });
            if (capRes.ok) {
              segments = parseYouTubeCaptionXml(capRes.text);
              transcript = segments.length > 0
                ? segments.map((s) => s.text).join(' ')
                : stripHtmlSimple(capRes.text.replace(/<\/text>/gi, ' '));
            }
          } catch { /* ignore caption download error */ }
        }

        // Step 5: Parse chapters from description
        if (description) {
          for (const line of description.split('\n')) {
            const cm = line.match(/(\d{1,2}:\d{2}(?::\d{2})?)\s*[-–—:|]?\s*(.+)/);
            if (cm && chapters.length < 30) {
              const label = cm[2].trim();
              if (label) chapters.push({ time: cm[1], label });
            }
          }
        }

        const memoryContent = [
          `Title: ${meta.title}`,
          `Channel: ${meta.author}`,
          description ? `Description: ${description.slice(0, 1500)}` : '',
          transcript ? `Transcript: ${transcript.slice(0, 24000)}` : '',
        ].filter(Boolean).join('\n');

        const memEntry = memory
          ? memory.add({
              kind: 'youtube',
              title: meta.title,
              content: memoryContent,
              tags: ['youtube', 'video', ytId, meta.author],
              metadata: { ytId, url: urlStr, ...meta, chapters, captionLanguage },
            })
          : null;

        return {
          kind: 'youtube',
          ytId,
          url: urlStr,
          ...meta,
          lengthSeconds,
          viewCount,
          captionLanguage,
          chapters,
          segments,
          keywords: topKeywords(`${meta.title} ${description} ${transcript}`, 8),
          description: description.slice(0, 2500),
          transcript: transcript.slice(0, 12000),
          wordCount: `${description} ${transcript}`.trim().split(/\s+/).filter(Boolean).length,
          memoryId: memEntry?.id || null,
        };
      }

      // 2. arXiv Scientific Paper (clean semantic fields — NO shoehorned stars/forks)
      const arxivId = extractArxivId(urlStr);
      if (arxivId) {
        const res = await safeFetch(
          `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(arxivId)}`,
          activePolicy,
          { timeoutMs: 6500, signal: ctx.signal }
        );
        if (res.ok) {
          const xml = res.text;
          const entry = xml.match(/<entry>([\s\S]*?)<\/entry>/)?.[1] || '';
          const paperTitle = decodeEntities((entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] || `arXiv:${arxivId}`).replace(/\s+/g, ' ').trim());
          const abstract = decodeEntities((entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] || '').replace(/\s+/g, ' ').trim());
          const authors = [...entry.matchAll(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/g)].map((m) => decodeEntities(m[1].trim()));
          const published = (entry.match(/<published>([\s\S]*?)<\/published>/)?.[1] || '').slice(0, 10);
          const updated = (entry.match(/<updated>([\s\S]*?)<\/updated>/)?.[1] || '').slice(0, 10);
          const primaryCategory = entry.match(/<arxiv:primary_category[^>]*term="([^"]+)"/i)?.[1] || '';
          const categories = [...new Set([...entry.matchAll(/<category[^>]*term="([^"]+)"/g)].map((m) => m[1]))];
          const doi = (entry.match(/<arxiv:doi[^>]*>([\s\S]*?)<\/arxiv:doi>/i)?.[1] || '').trim();
          const pdfUrl = `https://arxiv.org/pdf/${arxivId}.pdf`;
          const excerpt = `Authors: ${authors.slice(0, 6).join(', ')}\nPublished: ${published}\nPrimary Category: ${primaryCategory || categories[0] || 'arXiv'}\n\nAbstract:\n${abstract}`;

          const memEntry = memory
            ? memory.add({
                kind: 'arxiv',
                title: paperTitle,
                content: excerpt,
                tags: ['arxiv', 'paper', ...categories.slice(0, 4)],
                metadata: { arxivId, url: `https://arxiv.org/abs/${arxivId}`, authors, published, primaryCategory, categories, doi },
              })
            : null;

          return {
            kind: 'arxiv',
            arxivId,
            url: `https://arxiv.org/abs/${arxivId}`,
            pdfUrl,
            doi,
            title: paperTitle,
            author: authors.slice(0, 3).join(', '),
            authors,
            authorCount: authors.length,
            published,
            updated,
            primaryCategory: primaryCategory || categories[0] || 'arXiv',
            categories,
            description: abstract.slice(0, 2000),
            abstract,
            excerpt: excerpt.slice(0, 2000),
            kpis: [
              { label: 'Published', value: published || '—' },
              { label: 'Authors', value: String(authors.length) },
              { label: 'Category', value: primaryCategory || categories[0] || 'arXiv' },
              { label: 'arXiv ID', value: arxivId },
            ],
            keywords: topKeywords(`${paperTitle} ${abstract}`, 7),
            wordCount: abstract.split(/\s+/).filter(Boolean).length,
            memoryId: memEntry?.id || null,
          };
        }
      }

      // 3. GitHub Repository (API + README + Top-Level Tree + HTML fallback)
      const ghMatch = urlStr.match(/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i);
      if (ghMatch) {
        const [, owner, rawRepo] = ghMatch;
        const repo = rawRepo.replace(/\.git$/, '');
        const ghHeaders = { Accept: 'application/vnd.github+json' };

        const [repoRes, readmeRes, treeRes] = await Promise.allSettled([
          safeFetch(`https://api.github.com/repos/${owner}/${repo}`, activePolicy, { headers: ghHeaders, timeoutMs: 5500, signal: ctx.signal }),
          safeFetch(`https://api.github.com/repos/${owner}/${repo}/readme`, activePolicy, { headers: ghHeaders, timeoutMs: 5500, signal: ctx.signal }),
          safeFetch(`https://api.github.com/repos/${owner}/${repo}/contents`, activePolicy, { headers: ghHeaders, timeoutMs: 5500, signal: ctx.signal }),
        ]);

        let ghData = null;
        if (repoRes.status === 'fulfilled' && repoRes.value.ok) {
          const j = JSON.parse(repoRes.value.text);
          ghData = {
            title: j.full_name || `${owner}/${repo}`,
            url: j.html_url || urlStr,
            description: j.description || `GitHub repository ${owner}/${repo}`,
            branch: j.default_branch || 'main',
            license: j.license?.spdx_id || 'Unknown',
            topics: Array.isArray(j.topics) ? j.topics : [],
            stats: {
              stars: j.stargazers_count ?? 0,
              forks: j.forks_count ?? 0,
              language: j.language || 'Multi',
              issues: j.open_issues_count ?? 0,
            },
          };
        }

        let readme = '';
        if (readmeRes.status === 'fulfilled' && readmeRes.value.ok) {
          try {
            const rj = JSON.parse(readmeRes.value.text);
            if (rj.content && rj.encoding === 'base64') {
              readme = Buffer.from(String(rj.content).replace(/\s+/g, ''), 'base64').toString('utf8').slice(0, 12000);
            }
          } catch { /* ignore */ }
        }
        if (!readme) {
          try {
            const rawBranch = ghData?.branch || 'main';
            const rawRes = await safeFetch(
              `https://raw.githubusercontent.com/${owner}/${repo}/${rawBranch}/README.md`,
              activePolicy,
              { timeoutMs: 4500, signal: ctx.signal }
            );
            if (rawRes.ok) readme = rawRes.text.slice(0, 12000);
          } catch { /* ignore */ }
        }

        let tree = [];
        if (treeRes.status === 'fulfilled' && treeRes.value.ok) {
          try {
            const arr = JSON.parse(treeRes.value.text);
            if (Array.isArray(arr)) {
              tree = arr.slice(0, 80).map((it) => ({
                name: it.name,
                type: it.type,
                size: it.size ?? 0,
                path: it.path || it.name,
              }));
            }
          } catch { /* ignore */ }
        }

        if (!ghData) {
          try {
            const htmlRes = await safeFetch(`https://github.com/${owner}/${repo}`, activePolicy, { timeoutMs: 5500, signal: ctx.signal });
            if (htmlRes.ok) {
              const html = htmlRes.text;
              const ogDesc = extractMetaContent(html, 'og:description') || extractMetaContent(html, 'description');
              const cleanDesc = ogDesc
                ? ogDesc.replace(/\s*-\s*[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+.*$/i, '').replace(/\. Contribute to .*$/i, '').trim()
                : `GitHub repository ${owner}/${repo}`;
              const starM = html.match(/id="repo-stars-counter-star"[^>]*>([^<]+)</i);
              const forkM = html.match(/id="repo-network-counter"[^>]*>([^<]+)</i);
              const langMatches = [...html.matchAll(/itemprop="programmingLanguage"[^>]*>([^<]+)</gi)].map((m) => m[1].trim());
              const topicMatches = [...html.matchAll(/data-octo-click="topic_click"[^>]*>([^<]+)</gi)].map((m) => m[1].trim());
              ghData = {
                title: `${owner}/${repo}`,
                url: `https://github.com/${owner}/${repo}`,
                description: cleanDesc,
                branch: 'main',
                license: 'Unknown',
                topics: [...new Set(topicMatches)].slice(0, 6),
                stats: {
                  stars: starM ? starM[1].trim() : 0,
                  forks: forkM ? forkM[1].trim() : 0,
                  language: langMatches[0] || 'Multi',
                  issues: 0,
                },
              };
            }
          } catch { /* ignore */ }
        }

        if (ghData) {
          const treeSummary = tree.length ? `\nTop-level files: ${tree.slice(0, 20).map((t) => t.name).join(', ')}` : '';
          const excerpt = `${ghData.description}\nBranch: ${ghData.branch} · License: ${ghData.license}${ghData.topics.length ? `\nTopics: ${ghData.topics.join(', ')}` : ''}${treeSummary}`;
          const memContent = readme ? `${excerpt}\n\nREADME:\n${readme}` : excerpt;
          const kwList = ghData.topics.length
            ? ghData.topics.slice(0, 6).map((word) => ({ word, count: 1 }))
            : topKeywords(`${ghData.description} ${readme.slice(0, 2000)}`, 6);

          const memEntry = memory
            ? memory.add({
                kind: 'github',
                title: ghData.title,
                content: memContent.slice(0, 20000),
                tags: ['github', owner, repo, ...ghData.topics.slice(0, 5)],
                metadata: { url: ghData.url, stats: ghData.stats, branch: ghData.branch, license: ghData.license },
              })
            : null;

          return {
            kind: 'github',
            url: ghData.url,
            title: ghData.title,
            author: owner,
            description: ghData.description,
            branch: ghData.branch,
            license: ghData.license,
            topics: ghData.topics,
            stats: ghData.stats,
            readme,
            tree,
            excerpt,
            keywords: kwList,
            memoryId: memEntry?.id || null,
          };
        }
      }

      // 4. Generic Public HTTP(S) URL (SSRF-guarded + Readability)
      if (urlStr && /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(urlStr)) {
        const fetched = await safeFetch(urlStr, activePolicy, { timeoutMs: 7500, maxBytes: MAX_FETCH_BYTES, maxRedirects: 5, signal: ctx.signal });
        if (!fetched.ok) throw new Error(`HTTP ${fetched.status} fetching ${fetched.finalUrl}`);
        const ct = fetched.contentType.toLowerCase();
        if (ct.includes('pdf') || ct.includes('wordprocessingml')) {
          return transposeBuffer(fetched.buffer, path.basename(new URL(fetched.finalUrl).pathname), ct);
        }
        if (ct.includes('json') || ct.includes('csv') || ct.includes('tab-separated')) {
          return transposeTextPayload(fetched.text, path.basename(new URL(fetched.finalUrl).pathname), ct);
        }

        const readable = extractReadableHtml(fetched.text, fetched.finalUrl);
        const pageTitle = title || readable.title || fetched.finalUrl;
        const text = readable.markdown || readable.text;
        const hostTag = new URL(fetched.finalUrl).hostname;
        const memEntry = memory
          ? memory.add({
              kind: 'web',
              title: pageTitle,
              content: text.slice(0, 12000),
              tags: ['web', hostTag],
              metadata: { url: fetched.finalUrl, contentType: fetched.contentType, author: readable.author },
            })
          : null;

        return {
          kind: 'web',
          url: fetched.finalUrl,
          title: pageTitle,
          description: readable.description,
          author: readable.author,
          wordCount: readable.wordCount,
          keywords: topKeywords(text, 7),
          excerpt: text.slice(0, 1500),
          memoryId: memEntry?.id || null,
        };
      }

      // 5. Local Workspace File Path (path-jailed, <= 10 MB)
      if (filePath) {
        const safePath = activePolicy.checkPath(filePath, { write: false });
        const st = fs.statSync(safePath);
        if (!st.isFile()) throw new Error(`Path is not a file: ${filePath}`);
        if (st.size > MAX_TRANSPOSE_FILE_BYTES) {
          throw new Error(`File exceeds maximum transposition size (${MAX_TRANSPOSE_FILE_BYTES} bytes).`);
        }
        const buf = fs.readFileSync(safePath);
        return transposeBuffer(buf, filename || path.basename(safePath), mimeType);
      }

      // 6. Base64 Binary Payload (<= 10 MB)
      if (base64Data) {
        const cleanB64 = String(base64Data).replace(/^data:[^;]+;base64,/, '').trim();
        const buf = Buffer.from(cleanB64, 'base64');
        if (buf.length > MAX_TRANSPOSE_FILE_BYTES) {
          throw new Error(`Decoded base64 payload exceeds maximum size (${MAX_TRANSPOSE_FILE_BYTES} bytes).`);
        }
        return transposeBuffer(buf, filename, mimeType);
      }

      // 7. Raw Text / CSV / JSON
      return transposeTextPayload(rawText, filename, mimeType);
    },
  });

  // 19. os.clipboard.read
  tools['os.clipboard.read'] = defineTool('os.clipboard.read', {
    description: 'Read text from the local OS clipboard with graceful capability detection across Linux, macOS, Windows, and Termux.',
    risk: 'safe',
    readOnly: true,
    properties: {
      maxChars: { type: 'integer', minimum: 64, maximum: 100000, description: 'Maximum clipboard characters to return (default: 16000).' },
    },
    required: [],
    async handler({ maxChars = 16000 }) {
      const cap = Math.max(64, Math.min(100000, Number(maxChars) || 16000));
      const backend = detectClipboardBackend();
      if (backend === 'none') {
        return {
          available: false,
          platform: process.platform,
          backend: 'none',
          text: '',
          reason: 'No active clipboard backend or display server detected in this environment.',
        };
      }

      const env = activePolicy.scrubEnv();
      try {
        let res;
        if (backend === 'termux') {
          res = await execFileAsync('termux-clipboard-get', [], { timeout: 2500, env });
        } else if (backend === 'macos') {
          res = await execFileAsync('pbpaste', [], { timeout: 2500, env });
        } else if (backend === 'windows') {
          res = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-Clipboard -Raw'], { timeout: 3000, env });
        } else if (backend === 'wayland') {
          res = await execFileAsync('wl-paste', ['--no-newline'], { timeout: 2500, env });
        } else if (backend === 'xclip') {
          res = await execFileAsync('xclip', ['-selection', 'clipboard', '-o'], { timeout: 2500, env });
        } else {
          res = await execFileAsync('xsel', ['--clipboard', '--output'], { timeout: 2500, env });
        }
        const text = String(res.stdout || '');
        return {
          available: true,
          platform: process.platform,
          backend,
          truncated: text.length > cap,
          text: text.slice(0, cap),
        };
      } catch (err) {
        return {
          available: false,
          platform: process.platform,
          backend,
          text: '',
          reason: err.message,
        };
      }
    },
  });

  // 20. os.clipboard.write
  tools['os.clipboard.write'] = defineTool('os.clipboard.write', {
    description: 'Write text to the local OS clipboard with graceful capability detection across Linux, macOS, Windows, and Termux.',
    risk: 'confirm',
    readOnly: false,
    properties: {
      text: { type: 'string', description: 'Text to place on the OS clipboard.' },
    },
    required: ['text'],
    async handler({ text }) {
      const payload = String(text ?? '');
      const backend = detectClipboardBackend();
      if (backend === 'none') {
        return {
          available: false,
          written: false,
          platform: process.platform,
          backend: 'none',
          bytes: 0,
          reason: 'No active clipboard backend or display server detected in this environment.',
        };
      }

      const env = activePolicy.scrubEnv();
      try {
        let bin;
        let args;
        if (backend === 'termux') { bin = 'termux-clipboard-set'; args = []; }
        else if (backend === 'macos') { bin = 'pbcopy'; args = []; }
        else if (backend === 'windows') { bin = 'clip.exe'; args = []; }
        else if (backend === 'wayland') { bin = 'wl-copy'; args = []; }
        else if (backend === 'xclip') { bin = 'xclip'; args = ['-selection', 'clipboard', '-i']; }
        else { bin = 'xsel'; args = ['--clipboard', '--input']; }

        const res = await spawnWithInput(bin, args, {
          input: payload,
          timeoutMs: 2500,
          env,
          ignoreStdout: true,
          ignoreStderr: backend === 'xclip' || backend === 'xsel' || backend === 'wayland',
        });
        if (res.exitCode !== 0) {
          return {
            available: false,
            written: false,
            platform: process.platform,
            backend,
            bytes: 0,
            reason: res.stderr.trim() || `Clipboard backend exited with code ${res.exitCode}.`,
          };
        }
        return {
          available: true,
          written: true,
          platform: process.platform,
          backend,
          bytes: Buffer.byteLength(payload, 'utf8'),
        };
      } catch (err) {
        return {
          available: false,
          written: false,
          platform: process.platform,
          backend,
          bytes: 0,
          reason: err.message,
        };
      }
    },
  });

  // 21. os.notify
  tools['os.notify'] = defineTool('os.notify', {
    description: 'Send a native OS desktop or mobile notification safely across macOS, Linux, Windows, and Termux.',
    risk: 'safe',
    readOnly: false,
    properties: {
      title: { type: 'string', description: 'Notification title (default: "MAJORIS 2.0").' },
      message: { type: 'string', description: 'Notification message body.' },
      urgency: { type: 'string', enum: ['low', 'normal', 'critical'], description: 'Urgency level (default: "normal").' },
    },
    required: ['message'],
    async handler({ title = 'MAJORIS 2.0', message = '', urgency = 'normal' }) {
      const cleanTitle = String(title || 'MAJORIS 2.0').slice(0, 120);
      const cleanMsg = String(message || '').slice(0, 500);
      if (!cleanMsg) throw new Error('message is required.');
      const cleanUrgency = ['low', 'normal', 'critical'].includes(urgency) ? urgency : 'normal';
      const backend = detectNotifyBackend();

      if (backend === 'none') {
        return {
          delivered: false,
          available: false,
          platform: process.platform,
          backend: 'none',
          title: cleanTitle,
          message: cleanMsg,
          reason: 'No native notification binary available in this environment.',
        };
      }

      const env = activePolicy.scrubEnv();
      try {
        if (backend === 'termux') {
          await execFileAsync('termux-notification', ['--title', cleanTitle, '--content', cleanMsg], { timeout: 2500, env });
        } else if (backend === 'macos') {
          await execFileAsync(
            'osascript',
            ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', '--', cleanTitle, cleanMsg],
            { timeout: 2500, env }
          );
        } else if (backend === 'linux') {
          await execFileAsync('notify-send', ['-u', cleanUrgency, '--', cleanTitle, cleanMsg], { timeout: 2500, env });
        } else if (backend === 'windows') {
          const psScript = `
            [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
            $t = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
            $t.GetElementsByTagName('text')[0].AppendChild($t.CreateTextNode($env:MAJORIS_NOTIFY_TITLE)) > $null
            $t.GetElementsByTagName('text')[1].AppendChild($t.CreateTextNode($env:MAJORIS_NOTIFY_MSG)) > $null
            [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('MAJORIS 2.0').Show([Windows.UI.Notifications.ToastNotification]::new($t))
          `;
          await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
            timeout: 3000,
            env: { ...env, MAJORIS_NOTIFY_TITLE: cleanTitle, MAJORIS_NOTIFY_MSG: cleanMsg },
          });
        }
        return {
          delivered: true,
          available: true,
          platform: process.platform,
          backend,
          title: cleanTitle,
          message: cleanMsg,
          urgency: cleanUrgency,
        };
      } catch (err) {
        return {
          delivered: false,
          available: false,
          platform: process.platform,
          backend,
          title: cleanTitle,
          message: cleanMsg,
          reason: err.message,
        };
      }
    },
  });

  // 22. os.hardware
  tools['os.hardware'] = defineTool('os.hardware', {
    description: 'Inspect local hardware inventory: CPU, RAM, battery, thermal sensors, GPUs, network interfaces, and OS tool capabilities.',
    risk: 'safe',
    readOnly: true,
    properties: {},
    required: [],
    async handler() {
      const cpus = os.cpus() || [];
      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      const env = activePolicy.scrubEnv();

      const network = [];
      for (const [iface, list] of Object.entries(os.networkInterfaces() || {})) {
        for (const a of list || []) {
          if (!a.internal) network.push({ iface, family: String(a.family), address: a.address, mac: a.mac });
        }
      }

      // Battery probe (best-effort)
      let battery = null;
      try {
        if (isTermux() && findBinary('termux-battery-status')) {
          const { stdout } = await execFileAsync('termux-battery-status', [], { timeout: 1500, env });
          const j = JSON.parse(stdout);
          battery = { levelPct: j.percentage, status: j.status, temperatureC: j.temperature };
        } else if (process.platform === 'linux' && fs.existsSync('/sys/class/power_supply')) {
          const bats = fs.readdirSync('/sys/class/power_supply').filter((d) => d.startsWith('BAT'));
          if (bats.length > 0) {
            const base = path.join('/sys/class/power_supply', bats[0]);
            const cap = fs.existsSync(path.join(base, 'capacity')) ? Number(fs.readFileSync(path.join(base, 'capacity'), 'utf8').trim()) : null;
            const status = fs.existsSync(path.join(base, 'status')) ? fs.readFileSync(path.join(base, 'status'), 'utf8').trim() : 'unknown';
            battery = { name: bats[0], levelPct: cap, status };
          }
        } else if (process.platform === 'darwin' && findBinary('pmset')) {
          const { stdout } = await execFileAsync('pmset', ['-g', 'batt'], { timeout: 1500, env });
          const pctM = stdout.match(/(\d+)%/);
          const stateM = stdout.match(/;\s*([^;]+);/);
          if (pctM) battery = { levelPct: Number(pctM[1]), status: stateM ? stateM[1].trim() : 'unknown' };
        }
      } catch { /* optional */ }

      // Thermal zones probe (Linux)
      const thermalZones = [];
      try {
        if (process.platform === 'linux' && fs.existsSync('/sys/class/thermal')) {
          const zones = fs.readdirSync('/sys/class/thermal').filter((z) => z.startsWith('thermal_zone')).slice(0, 8);
          for (const z of zones) {
            const base = path.join('/sys/class/thermal', z);
            const tempPath = path.join(base, 'temp');
            if (!fs.existsSync(tempPath)) continue;
            const milliC = Number(fs.readFileSync(tempPath, 'utf8').trim());
            const type = fs.existsSync(path.join(base, 'type')) ? fs.readFileSync(path.join(base, 'type'), 'utf8').trim() : z;
            if (Number.isFinite(milliC)) {
              thermalZones.push({ zone: z, type, tempC: Number((milliC / 1000).toFixed(1)) });
            }
          }
        }
      } catch { /* optional */ }

      // GPU probe
      const gpus = [];
      try {
        if (findBinary('nvidia-smi')) {
          const { stdout } = await execFileAsync(
            'nvidia-smi',
            ['--query-gpu=name,memory.total,temperature.gpu', '--format=csv,noheader'],
            { timeout: 1500, env }
          );
          for (const line of stdout.trim().split('\n').filter(Boolean)) {
            const [name, vram, temp] = line.split(',').map((x) => x.trim());
            gpus.push({ vendor: 'NVIDIA', name, vram, tempC: Number(temp) || null });
          }
        } else if (process.platform === 'linux' && fs.existsSync('/sys/class/drm')) {
          const cards = fs.readdirSync('/sys/class/drm').filter((c) => /^card\d+$/.test(c));
          for (const c of cards.slice(0, 4)) {
            const vendorPath = path.join('/sys/class/drm', c, 'device', 'vendor');
            const vendor = fs.existsSync(vendorPath) ? fs.readFileSync(vendorPath, 'utf8').trim() : 'drm';
            gpus.push({ name: c, vendor });
          }
        }
      } catch { /* optional */ }

      return {
        platform: os.platform(),
        arch: os.arch(),
        hostname: os.hostname(),
        cpu: {
          model: cpus[0]?.model || 'Unknown CPU',
          cores: Math.max(1, cpus.length),
          speedMHz: cpus[0]?.speed || 0,
          endianness: os.endianness(),
        },
        memory: {
          totalBytes: totalMem,
          freeBytes: freeMem,
          totalGB: Number((totalMem / (1024 ** 3)).toFixed(2)),
          usedPct: totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 100) : 0,
        },
        battery,
        thermalZones,
        gpus,
        network,
        capabilities: {
          isTermux: isTermux(),
          clipboardBackend: detectClipboardBackend(),
          notifyBackend: detectNotifyBackend(),
          hasRipgrep: Boolean(findBinary('rg')),
          pythonBin: resolvePythonCommand().bin,
        },
      };
    },
  });

  // 23. notes.create
  tools['notes.create'] = defineTool('notes.create', {
    description: 'Save a structured Markdown note to the local Knowledge Vault without colliding with existing same-day notes, and index it into semantic memory.',
    risk: 'safe',
    readOnly: false,
    properties: {
      title: { type: 'string', description: 'Note title.' },
      content: { type: 'string', description: 'Markdown body content.' },
      tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags for indexing.' },
      overwrite: { type: 'boolean', description: 'Overwrite same-day note with identical slug if it exists (default: false).' },
    },
    required: ['content'],
    async handler({ title = 'Untitled Note', content = '', body = '', tags = ['note'], overwrite = false }) {
      content = content || body || '';
      fs.mkdirSync(resolvedNotesDir, { recursive: true });
      const cleanTitle = String(title || 'Untitled Note').trim();
      const slug = cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'note';
      const stamp = new Date().toISOString().slice(0, 10);

      let fileName = `${stamp}-${slug}.md`;
      let fullPath = resolveNotePath(resolvedNotesDir, fileName);
      if (!overwrite && fs.existsSync(fullPath)) {
        let suffix = 2;
        while (fs.existsSync(fullPath) && suffix < 1000) {
          fileName = `${stamp}-${slug}-${suffix}.md`;
          fullPath = resolveNotePath(resolvedNotesDir, fileName);
          suffix += 1;
        }
      }

      const md = `# ${cleanTitle}\n\n_Created by MAJORIS 2.0 · ${new Date().toISOString()}_\n\n${content}\n`;
      atomicWriteFileSync(fullPath, md, 'utf8');

      const memEntry = memory
        ? memory.add({
            kind: 'note',
            title: cleanTitle,
            content: String(content || ''),
            tags: ['note', ...(Array.isArray(tags) ? tags : [])],
            metadata: { filePath: fullPath, fileName },
          })
        : null;

      return { fileName, filePath: fullPath, memoryId: memEntry?.id || null, title: cleanTitle };
    },
  });

  // 24. notes.read
  tools['notes.read'] = defineTool('notes.read', {
    description: 'Read a Markdown note from the local Knowledge Vault (strictly jailed to notesDir).',
    risk: 'safe',
    readOnly: true,
    properties: {
      fileName: { type: 'string', description: 'Exact note filename (e.g. "2026-01-01-plan.md").' },
    },
    required: ['fileName'],
    async handler({ fileName }) {
      if (!fileName) throw new Error('fileName is required.');
      const fullPath = resolveNotePath(resolvedNotesDir, fileName);
      if (!fs.existsSync(fullPath)) throw new Error(`Note not found: ${fileName}`);
      const content = fs.readFileSync(fullPath, 'utf8');
      return {
        fileName,
        filePath: fullPath,
        bytes: Buffer.byteLength(content, 'utf8'),
        content,
      };
    },
  });

  // 25. notes.list
  tools['notes.list'] = defineTool('notes.list', {
    description: 'List saved Markdown notes in the local Knowledge Vault sorted newest first.',
    risk: 'safe',
    readOnly: true,
    properties: {
      limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Maximum notes to list (default: 30).' },
    },
    required: [],
    async handler({ limit = 30 }) {
      const cap = Math.max(1, Math.min(200, Number(limit) || 30));
      if (!fs.existsSync(resolvedNotesDir)) return { count: 0, notes: [] };
      const files = fs
        .readdirSync(resolvedNotesDir)
        .filter((f) => f.endsWith('.md'))
        .sort()
        .reverse()
        .slice(0, cap);
      return {
        count: files.length,
        notes: files.map((f) => {
          const fp = path.join(resolvedNotesDir, f);
          return { fileName: f, filePath: fp, bytes: fs.statSync(fp).size };
        }),
      };
    },
  });

  // 26. notes.delete
  tools['notes.delete'] = defineTool('notes.delete', {
    description: 'Delete a Markdown note from the local Knowledge Vault (strictly jailed to notesDir).',
    risk: 'confirm',
    readOnly: false,
    properties: {
      fileName: { type: 'string', description: 'Exact note filename to delete.' },
    },
    required: ['fileName'],
    async handler({ fileName }) {
      if (!fileName) throw new Error('fileName is required.');
      const fullPath = resolveNotePath(resolvedNotesDir, fileName);
      if (!fs.existsSync(fullPath)) {
        return { deleted: false, fileName };
      }
      fs.unlinkSync(fullPath);
      return { deleted: true, fileName, filePath: fullPath };
    },
  });

  // 27. math.eval
  tools['math.eval'] = defineTool('math.eval', {
    description: 'Evaluate exact arithmetic, algebraic, and scientific expressions using a pure recursive-descent parser.',
    risk: 'safe',
    readOnly: true,
    properties: {
      expression: { type: 'string', description: 'Mathematical expression to evaluate.' },
    },
    required: ['expression'],
    async handler({ expression }) {
      const value = safeMathEval(expression);
      return { expression, result: value };
    },
  });

  // 28. memory.save
  tools['memory.save'] = defineTool('memory.save', {
    description: 'Persist an explicit fact, preference, or insight into long-term local hybrid RAG memory.',
    risk: 'safe',
    readOnly: false,
    properties: {
      title: { type: 'string', description: 'Short memory title.' },
      content: { type: 'string', description: 'Memory content to store.' },
      kind: { type: 'string', description: 'Item category (default: "fact").' },
      tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags.' },
      pinned: { type: 'boolean', description: 'Protect memory item from pruning (default: false).' },
    },
    required: ['content'],
    async handler({ title = '', content = '', kind = 'fact', tags = ['fact'], pinned = false }) {
      if (!memory) throw new Error('MemoryGraph is not configured.');
      const text = String(content || '');
      return memory.add({
        kind: kind || 'fact',
        title: title || text.slice(0, 48),
        content: text,
        tags: Array.isArray(tags) ? tags : ['fact'],
        pinned: Boolean(pinned),
      });
    },
  });

  // 29. memory.search
  tools['memory.search'] = defineTool('memory.search', {
    description: 'Search local hybrid BM25 + optional vector RAG memory graph for relevant knowledge.',
    risk: 'safe',
    readOnly: true,
    properties: {
      query: { type: 'string', description: 'Search query text.' },
      limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Maximum hits to return (default: 6).' },
      hybrid: { type: 'boolean', description: 'Use hybrid BM25 + vector RRF search when available (default: false).' },
      kinds: { type: 'array', items: { type: 'string' }, description: 'Optional item kinds filter.' },
    },
    required: ['query'],
    async handler({ query, limit = 6, hybrid = false, kinds = null }) {
      if (!memory) throw new Error('MemoryGraph is not configured.');
      const cap = Math.max(1, Math.min(50, Number(limit) || 6));
      let rawHits;
      if (hybrid && typeof memory.hybridSearch === 'function') {
        rawHits = await memory.hybridSearch(query, { limit: cap, kinds });
      } else {
        rawHits = memory.search(query, kinds ? { limit: cap, kinds } : cap);
      }
      const hits = rawHits.map(({ tf: _tf, embedding: _emb, ...rest }) => rest);
      return { query, count: hits.length, hits };
    },
  });

  // 30. memory.graph
  tools['memory.graph'] = defineTool('memory.graph', {
    description: 'Return semantic memory nodes and structural/lexical/semantic similarity edges for Knowledge Graph visualization.',
    risk: 'safe',
    readOnly: true,
    properties: {
      limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Maximum nodes to include (default: 24).' },
    },
    required: [],
    async handler({ limit = 24 }) {
      if (!memory) throw new Error('MemoryGraph is not configured.');
      const cap = Math.max(1, Math.min(100, Number(limit) || 24));
      if (typeof memory.graph === 'function') {
        return memory.graph({ limit: cap });
      }
      const nodes = memory.list(cap).map(({ id, kind, title, tags, createdAt }) => ({
        id, kind, title, tags: tags || [], createdAt,
      }));
      return { nodeCount: nodes.length, edgeCount: 0, nodes, edges: [] };
    },
  });

  // 31. memory.index_folder
  tools['memory.index_folder'] = defineTool('memory.index_folder', {
    description: 'Incrementally index text/code files inside a workspace folder into local hybrid RAG memory.',
    risk: 'safe',
    readOnly: false,
    properties: {
      dir: { type: 'string', description: 'Workspace directory path to index (default: ".").' },
      maxFiles: { type: 'integer', minimum: 1, maximum: 1000, description: 'Maximum files to index (default: 200).' },
      maxFileBytes: { type: 'integer', minimum: 128, maximum: 2097152, description: 'Maximum size per file in bytes (default: 131072).' },
      extensions: { type: 'array', items: { type: 'string' }, description: 'Optional file extensions list.' },
    },
    required: [],
    async handler({ dir = '.', maxFiles = 200, maxFileBytes = 131072, extensions = undefined }) {
      if (!memory || typeof memory.indexFolder !== 'function') {
        throw new Error('MemoryGraph.indexFolder is not available.');
      }
      const safeDir = activePolicy.checkPath(dir || '.', { write: false });
      return memory.indexFolder(safeDir, { maxFiles, maxFileBytes, extensions });
    },
  });

  // 32. mission.create
  tools['mission.create'] = defineTool('mission.create', {
    description: 'Create and arm a persistent 24/7 autonomous mission (interval, cron, fs_watch, threshold, or webhook trigger).',
    risk: 'confirm',
    readOnly: false,
    properties: {
      name: { type: 'string', description: 'Mission display name.' },
      prompt: { type: 'string', description: 'Autonomous task prompt to execute.' },
      triggerType: { type: 'string', enum: ['interval', 'cron', 'fs_watch', 'threshold', 'webhook'], description: 'Mission trigger type.' },
      intervalSec: { type: 'integer', minimum: 10, description: 'Interval in seconds for interval trigger.' },
      cronExpr: { type: 'string', description: '5-field cron expression for cron trigger.' },
      watchPath: { type: 'string', description: 'Workspace path to watch for fs_watch trigger.' },
      debounceMs: { type: 'integer', minimum: 20, description: 'Debounce milliseconds for fs_watch trigger.' },
      metric: { type: 'string', enum: ['cpuPct', 'memoryPct', 'diskPct'], description: 'Telemetry metric for threshold trigger.' },
      threshold: { type: 'number', description: 'Numeric threshold value.' },
      cooldownSec: { type: 'integer', minimum: 1, description: 'Cooldown seconds for threshold alerts.' },
      webhookUrl: { type: 'string', description: 'Optional public outbound webhook URL.' },
      webhookSecret: { type: 'string', description: 'Optional inbound webhook verification secret.' },
    },
    required: ['prompt'],
    async handler(args) {
      if (!scheduler) throw new Error('MissionScheduler is not configured.');
      if (!args.prompt || !String(args.prompt).trim()) throw new Error('prompt is required.');
      if (args.webhookUrl) activePolicy.checkUrl(args.webhookUrl);
      const spec = { ...args };
      if (spec.watchPath) {
        spec.watchPath = activePolicy.checkPath(spec.watchPath, { write: false });
      }
      if (spec.triggerType && !spec.trigger) spec.trigger = spec.triggerType;
      const mission = scheduler.create(spec);
      return { mission };
    },
  });

  // 33. mission.list
  tools['mission.list'] = defineTool('mission.list', {
    description: 'List all active and paused 24/7 autonomous background missions.',
    risk: 'safe',
    readOnly: true,
    properties: {},
    required: [],
    async handler() {
      if (!scheduler) throw new Error('MissionScheduler is not configured.');
      const missions = scheduler.list();
      return { count: missions.length, missions };
    },
  });

  // 34. mission.run
  tools['mission.run'] = defineTool('mission.run', {
    description: 'Trigger an autonomous mission immediately by ID.',
    risk: 'confirm',
    readOnly: false,
    properties: {
      id: { type: 'string', description: 'Mission ID.' },
      payload: { type: 'object', description: 'Optional payload passed to the mission run.' },
    },
    required: ['id'],
    async handler({ id, payload = null }) {
      if (!scheduler) throw new Error('MissionScheduler is not configured.');
      const res = await scheduler.triggerNow(id, payload);
      if (!res) throw new Error(`Mission not found or scheduler has no runner: ${id}`);
      return { mission: res };
    },
  });

  // 35. mission.toggle
  tools['mission.toggle'] = defineTool('mission.toggle', {
    description: 'Enable or pause an autonomous mission by ID.',
    risk: 'confirm',
    readOnly: false,
    properties: {
      id: { type: 'string', description: 'Mission ID.' },
      enabled: { type: 'boolean', description: 'Optional explicit enabled state; toggles if omitted.' },
    },
    required: ['id'],
    async handler({ id, enabled = undefined }) {
      if (!scheduler) throw new Error('MissionScheduler is not configured.');
      const res = scheduler.toggle(id, enabled);
      if (!res) throw new Error(`Mission not found: ${id}`);
      return { mission: res };
    },
  });

  // 36. mission.delete
  tools['mission.delete'] = defineTool('mission.delete', {
    description: 'Delete a 24/7 autonomous mission by ID.',
    risk: 'confirm',
    readOnly: false,
    properties: {
      id: { type: 'string', description: 'Mission ID.' },
    },
    required: ['id'],
    async handler({ id }) {
      if (!scheduler) throw new Error('MissionScheduler is not configured.');
      const deleted = typeof scheduler.delete === 'function' ? scheduler.delete(id) : scheduler.remove(id);
      return { deleted: Boolean(deleted), id };
    },
  });

  // 37. workflow.list
  tools['workflow.list'] = defineTool('workflow.list', {
    description: 'List all built-in and custom persistent DAG workflow playbooks.',
    risk: 'safe',
    readOnly: true,
    properties: {},
    required: [],
    async handler() {
      const workflows = activeWorkflowStore.list();
      return { count: workflows.length, workflows };
    },
  });

  // 38. workflow.create
  tools['workflow.create'] = defineTool('workflow.create', {
    description: 'Create and persist a custom DAG workflow playbook with dependency validation and cycle detection.',
    risk: 'confirm',
    readOnly: false,
    properties: {
      id: { type: 'string', description: 'Optional lowercase workflow identifier.' },
      name: { type: 'string', description: 'Human-readable workflow name.' },
      description: { type: 'string', description: 'Workflow description.' },
      steps: { type: 'array', items: { type: 'object' }, description: 'Array of DAG steps ({ id, tool, args, dependsOn }).' },
    },
    required: ['name', 'steps'],
    async handler({ id = '', name = '', description = '', steps = [] }) {
      const workflow = activeWorkflowStore.create({ id, name, description, steps });
      return { workflow };
    },
  });

  // 39. workflow.run
  tools['workflow.run'] = defineTool('workflow.run', {
    description: 'Execute a built-in or custom DAG workflow playbook in parallel topological waves with {{topic}}/{{step.output}} interpolation.',
    risk: 'confirm',
    readOnly: false,
    properties: {
      workflowId: { type: 'string', description: 'Workflow ID (default: "system-health-audit").' },
      topic: { type: 'string', description: 'Optional topic variable interpolated into {{topic}}.' },
      lang: { type: 'string', enum: ['en', 'fr'], description: 'Optional language variable interpolated into {{lang}}.' },
      inputs: { type: 'object', description: 'Optional key-value inputs interpolated into {{inputs.*}}.' },
    },
    required: [],
    async handler({ workflowId = 'system-health-audit', topic = 'Autonomous AI Systems', lang = 'en', inputs = {} }, ctx) {
      const depth = Number(ctx.workflowDepth) || 0;
      if (depth >= 2) {
        throw new Error('Workflow recursion depth limit exceeded.');
      }

      const wf = activeWorkflowStore.get(workflowId);
      if (!wf) throw new Error(`Workflow not found: ${workflowId}`);

      const { waves } = activeWorkflowStore.planWaves(wf);
      const templateContext = {
        topic: String(topic || 'Autonomous AI Systems'),
        lang: lang === 'fr' ? 'fr' : 'en',
        inputs: inputs && typeof inputs === 'object' ? { ...inputs } : {},
      };

      const stepResults = [];
      const waveSummaries = [];

      for (let waveIdx = 0; waveIdx < waves.length; waveIdx++) {
        const wave = waves[waveIdx];
        const waveOutcomes = await Promise.all(
          wave.map(async (step) => {
            const toolDef = tools[step.tool];
            if (!toolDef) throw new Error(`Workflow step "${step.id}" references unknown tool "${step.tool}".`);
            const resolvedArgs = interpolateValue(step.args || {}, templateContext);
            const t0 = Date.now();
            onProgress?.({
              phase: 'workflow.step',
              workflowId: wf.id,
              wave: waveIdx,
              stepId: step.id,
              tool: step.tool,
              status: 'running',
            });

            const out = await toolDef.run(resolvedArgs, {
              ...ctx,
              workflowDepth: depth + 1,
            });
            const durationMs = Date.now() - t0;

            onProgress?.({
              phase: 'workflow.step',
              workflowId: wf.id,
              wave: waveIdx,
              stepId: step.id,
              tool: step.tool,
              status: 'completed',
              durationMs,
            });

            return { id: step.id, tool: step.tool, wave: waveIdx, durationMs, output: out };
          })
        );

        for (const outcome of waveOutcomes) {
          templateContext[outcome.id] = { output: outcome.output };
          stepResults.push(outcome);
        }
        waveSummaries.push(waveOutcomes.map((o) => o.id));
      }

      return {
        workflowId: wf.id,
        name: wf.name,
        stepsExecuted: stepResults.length,
        wavesExecuted: waves.length,
        waves: waveSummaries,
        results: stepResults,
      };
    },
  });

  // 40. workflow.delete
  tools['workflow.delete'] = defineTool('workflow.delete', {
    description: 'Delete a custom persisted DAG workflow by ID (built-in catalog playbooks are protected).',
    risk: 'confirm',
    readOnly: false,
    properties: {
      id: { type: 'string', description: 'Custom workflow ID to delete.' },
    },
    required: ['id'],
    async handler({ id }) {
      if (!id) throw new Error('id is required.');
      const deleted = activeWorkflowStore.delete(id);
      return { deleted, id };
    },
  });

  // Optional external MCP client bridge tools (forwarded if provided by M2)
  if (mcpClient && typeof mcpClient.getExternalTools === 'function') {
    for (const extTool of mcpClient.getExternalTools()) {
      if (extTool?.name && !tools[extTool.name]) {
        tools[extTool.name] = defineTool(extTool.name, {
          description: extTool.description || `External MCP tool ${extTool.name}`,
          risk: 'confirm',
          readOnly: false,
          properties: extTool.inputSchema?.properties || {},
          required: extTool.inputSchema?.required || [],
          async handler(args, ctx) {
            return mcpClient.callTool(extTool.name, args, ctx);
          },
        });
      }
    }
  }

  return tools;
}

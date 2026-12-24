// MAJORIS 2.0 — Standalone Browser-Native Autonomous Brain, Safe Math Parser, SSE BYOK Streaming,
// Persistent Multi-Session/Notes Vault, Foreground Mission Loop, and Smart Zero-Key Utilities.

import { detectLang } from './voice.js';
import * as transposer from './transposer.js';

export { detectLang };

const STORAGE_MEM = 'majoris_v2_memory';
const STORAGE_MISSIONS = 'majoris_v2_missions';
const STORAGE_SESSIONS = 'majoris_v2_sessions';
const STORAGE_ACTIVE_SESSION = 'majoris_v2_active_session';
const STORAGE_NOTES = 'majoris_v2_notes';

export const BUILTIN_WORKFLOWS = [
  { id: 'system-health-audit', name: 'System Health & Process Audit', description: 'Inspect hardware telemetry, memory nodes, and active processes.' },
  { id: 'workspace-code-review', name: 'Workspace Architecture & Git Audit', description: 'Audit Git status, workspace files, and TODO/FIXME markers (Local Daemon).' },
  { id: 'deep-research-brief', name: 'Multi-Source Research & Knowledge Brief', description: 'Synthesize local memory, artifacts, and verified sources into a structured brief.' },
  { id: 'daily-executive-brief', name: 'Executive System & Memory Briefing', description: 'Compile telemetry, active missions, notes, and top memory nodes.' },
];

const CITY_TZ = {
  paris: 'Europe/Paris', lyon: 'Europe/Paris', marseille: 'Europe/Paris',
  london: 'Europe/London', londres: 'Europe/London',
  'new york': 'America/New_York', nyc: 'America/New_York', boston: 'America/New_York', miami: 'America/New_York',
  'los angeles': 'America/Los_Angeles', la: 'America/Los_Angeles', 'san francisco': 'America/Los_Angeles', seattle: 'America/Los_Angeles',
  chicago: 'America/Chicago', montreal: 'America/Toronto', toronto: 'America/Toronto',
  tokyo: 'Asia/Tokyo', osaka: 'Asia/Tokyo', seoul: 'Asia/Seoul', beijing: 'Asia/Shanghai', shanghai: 'Asia/Shanghai',
  singapore: 'Asia/Singapore', singapour: 'Asia/Singapore', 'hong kong': 'Asia/Hong_Kong',
  dubai: 'Asia/Dubai', 'dubaï': 'Asia/Dubai', mumbai: 'Asia/Kolkata', delhi: 'Asia/Kolkata',
  sydney: 'Australia/Sydney', melbourne: 'Australia/Melbourne',
  berlin: 'Europe/Berlin', madrid: 'Europe/Madrid', rome: 'Europe/Rome', amsterdam: 'Europe/Amsterdam',
  zurich: 'Europe/Zurich', geneva: 'Europe/Zurich', brussels: 'Europe/Brussels', bruxelles: 'Europe/Brussels',
  lisbon: 'Europe/Lisbon', lisbonne: 'Europe/Lisbon', cairo: 'Africa/Cairo', dakar: 'Africa/Dakar',
  casablanca: 'Africa/Casablanca', algiers: 'Africa/Algiers', alger: 'Africa/Algiers', tunis: 'Africa/Tunis',
  'sao paulo': 'America/Sao_Paulo', mexico: 'America/Mexico_City',
};

const WMO_LABELS = {
  0: ['Clear sky', 'Ciel dégagé'], 1: ['Mainly clear', 'Globalement dégagé'], 2: ['Partly cloudy', 'Partiellement nuageux'],
  3: ['Overcast', 'Couvert'], 45: ['Fog', 'Brouillard'], 51: ['Light drizzle', 'Bruine légère'],
  61: ['Light rain', 'Pluie légère'], 63: ['Moderate rain', 'Pluie modérée'], 65: ['Heavy rain', 'Forte pluie'],
  71: ['Light snow', 'Neige légère'], 80: ['Rain showers', 'Averses'], 95: ['Thunderstorm', 'Orage'],
};

// ---------------------------------------------------------------------------
// Pure Zero-Dependency Recursive-Descent Math Evaluator (ZERO eval / Function)
// ---------------------------------------------------------------------------
const MAX_EXPR_LENGTH = 512;
const MAX_TOKENS = 256;
const MAX_DEPTH = 48;
const MAX_FUNC_ARGS = 32;

const MATH_CONSTANTS = Object.assign(Object.create(null), {
  pi: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
  ln2: Math.LN2,
  ln10: Math.LN10,
  sqrt2: Math.SQRT2,
});

const MATH_FUNCTIONS = Object.assign(Object.create(null), {
  sin:   { min: 1, max: 1, fn: Math.sin },
  cos:   { min: 1, max: 1, fn: Math.cos },
  tan:   { min: 1, max: 1, fn: Math.tan },
  asin:  { min: 1, max: 1, fn: Math.asin },
  acos:  { min: 1, max: 1, fn: Math.acos },
  atan:  { min: 1, max: 1, fn: Math.atan },
  atan2: { min: 2, max: 2, fn: Math.atan2 },
  sinh:  { min: 1, max: 1, fn: Math.sinh },
  cosh:  { min: 1, max: 1, fn: Math.cosh },
  tanh:  { min: 1, max: 1, fn: Math.tanh },
  sqrt:  { min: 1, max: 1, fn: Math.sqrt },
  cbrt:  { min: 1, max: 1, fn: Math.cbrt },
  abs:   { min: 1, max: 1, fn: Math.abs },
  log:   { min: 1, max: 2, fn: (x, base) => {
    if (base !== undefined && (base <= 0 || base === 1)) return NaN;
    return base === undefined ? Math.log(x) : Math.log(x) / Math.log(base);
  } },
  ln:    { min: 1, max: 1, fn: Math.log },
  log10: { min: 1, max: 1, fn: Math.log10 },
  log2:  { min: 1, max: 1, fn: Math.log2 },
  exp:   { min: 1, max: 1, fn: Math.exp },
  floor: { min: 1, max: 1, fn: Math.floor },
  ceil:  { min: 1, max: 1, fn: Math.ceil },
  round: { min: 1, max: 1, fn: Math.round },
  trunc: { min: 1, max: 1, fn: Math.trunc },
  sign:  { min: 1, max: 1, fn: Math.sign },
  pow:   { min: 2, max: 2, fn: Math.pow },
  min:   { min: 1, max: MAX_FUNC_ARGS, fn: (...args) => Math.min(...args) },
  max:   { min: 1, max: MAX_FUNC_ARGS, fn: (...args) => Math.max(...args) },
  hypot: { min: 1, max: MAX_FUNC_ARGS, fn: (...args) => Math.hypot(...args) },
});

function tokenizeMath(input) {
  const tokens = [];
  let pos = 0;
  const len = input.length;

  while (pos < len) {
    const ch = input[pos];
    if (/\s/.test(ch)) {
      pos += 1;
      continue;
    }

    if (tokens.length >= MAX_TOKENS) {
      throw new RangeError(`Math expression exceeds maximum token count (${MAX_TOKENS})`);
    }

    // Number literal (integer, decimal, leading dot, scientific notation)
    if ((ch >= '0' && ch <= '9') || (ch === '.' && pos + 1 < len && input[pos + 1] >= '0' && input[pos + 1] <= '9')) {
      const slice = input.slice(pos);
      const m = slice.match(/^(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/);
      if (!m) throw new SyntaxError(`Invalid numeric literal at position ${pos}`);
      const raw = m[0];
      const nextPos = pos + raw.length;
      if (nextPos < len && input[nextPos] === '.') {
        throw new SyntaxError(`Unexpected '.' at position ${nextPos}`);
      }
      const num = Number(raw);
      if (!Number.isFinite(num)) {
        throw new RangeError(`Non-finite numeric literal: ${raw}`);
      }
      tokens.push({ type: 'NUMBER', value: num, pos });
      pos = nextPos;
      continue;
    }

    // Identifier (strictly alphanumeric starting with ASCII letter — forbids _, $, .)
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
      const slice = input.slice(pos);
      const m = slice.match(/^[a-zA-Z][a-zA-Z0-9]*/);
      const raw = m[0];
      tokens.push({ type: 'IDENT', value: raw.toLowerCase(), pos });
      pos += raw.length;
      continue;
    }

    // Power operator '**' must be checked before '*'
    if (ch === '*' && pos + 1 < len && input[pos + 1] === '*') {
      tokens.push({ type: 'OP', value: '**', pos });
      pos += 2;
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '%' || ch === '^') {
      tokens.push({ type: 'OP', value: ch, pos });
      pos += 1;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: '(', pos });
      pos += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ')', pos });
      pos += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'COMMA', value: ',', pos });
      pos += 1;
      continue;
    }

    throw new SyntaxError(`Unexpected character '${ch}' at position ${pos}`);
  }

  tokens.push({ type: 'EOF', value: null, pos });
  return tokens;
}

/**
 * Pure zero-dependency recursive-descent mathematical expression evaluator.
 * Supports arithmetic, right-associative ^ / **, standard unary precedence, whitelisted constants & functions.
 * Strictly rejects code injection, prototype access, non-finite outputs, and excessive nesting.
 */
export function safeMathEval(expr) {
  if (typeof expr !== 'string') {
    throw new TypeError('Expression must be a string');
  }
  const normalized = expr
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/[−–]/g, '-')
    .replace(/π/g, 'pi')
    .trim();

  if (!normalized) {
    throw new SyntaxError('Empty mathematical expression');
  }
  if (normalized.length > MAX_EXPR_LENGTH) {
    throw new RangeError(`Expression exceeds maximum length (${MAX_EXPR_LENGTH})`);
  }

  const tokens = tokenizeMath(normalized);
  let idx = 0;

  const peek = () => tokens[idx];
  const consume = () => tokens[idx++];

  function parseAddSub(depth) {
    if (depth > MAX_DEPTH) throw new RangeError('Expression nesting too deep');
    let left = parseMulDiv(depth);
    while (peek().type === 'OP' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseMulDiv(depth);
      left = op === '+' ? left + right : left - right;
      if (!Number.isFinite(left)) throw new RangeError('Non-finite intermediate result');
    }
    return left;
  }

  function parseMulDiv(depth) {
    if (depth > MAX_DEPTH) throw new RangeError('Expression nesting too deep');
    let left = parseUnary(depth);
    while (peek().type === 'OP' && (peek().value === '*' || peek().value === '/' || peek().value === '%')) {
      const op = consume().value;
      const right = parseUnary(depth);
      if ((op === '/' || op === '%') && right === 0) {
        throw new RangeError('Division by zero');
      }
      left = op === '*' ? left * right : (op === '/' ? left / right : left % right);
      if (!Number.isFinite(left)) throw new RangeError('Non-finite intermediate result');
    }
    return left;
  }

  function parseUnary(depth) {
    if (depth > MAX_DEPTH) throw new RangeError('Expression nesting too deep');
    if (peek().type === 'OP' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const val = parseUnary(depth + 1);
      return op === '-' ? -val : +val;
    }
    return parsePower(depth);
  }

  function parsePower(depth) {
    if (depth > MAX_DEPTH) throw new RangeError('Expression nesting too deep');
    const base = parsePrimary(depth);
    if (peek().type === 'OP' && (peek().value === '^' || peek().value === '**')) {
      consume();
      // Right-associative power with unary exponent support: 2 ^ 3 ^ 2 = 512, 2 ^ -3 = 0.125
      const exp = parseUnary(depth + 1);
      const val = Math.pow(base, exp);
      if (!Number.isFinite(val)) throw new RangeError('Non-finite exponentiation result');
      return val;
    }
    return base;
  }

  function parsePrimary(depth) {
    if (depth > MAX_DEPTH) throw new RangeError('Expression nesting too deep');
    const tok = peek();

    if (tok.type === 'NUMBER') {
      consume();
      return tok.value;
    }

    if (tok.type === 'IDENT') {
      consume();
      const name = tok.value;
      if (peek().type === 'LPAREN') {
        consume(); // '('
        const spec = MATH_FUNCTIONS[name];
        if (!spec) {
          throw new Error(`Unknown function: ${name}`);
        }
        if (peek().type === 'RPAREN') {
          throw new SyntaxError(`Function '${name}' requires at least ${spec.min} argument(s)`);
        }
        const args = [];
        args.push(parseAddSub(depth + 1));
        while (peek().type === 'COMMA') {
          consume();
          if (args.length >= MAX_FUNC_ARGS) {
            throw new RangeError(`Too many arguments to '${name}'`);
          }
          args.push(parseAddSub(depth + 1));
        }
        if (peek().type !== 'RPAREN') {
          throw new SyntaxError(`Expected ')' after arguments to '${name}'`);
        }
        consume(); // ')'
        if (args.length < spec.min || args.length > spec.max) {
          throw new RangeError(`Function '${name}' expects ${spec.min}..${spec.max} argument(s), got ${args.length}`);
        }
        const res = spec.fn(...args);
        if (typeof res !== 'number' || !Number.isFinite(res)) {
          throw new RangeError(`Non-finite result from '${name}'`);
        }
        return res;
      }

      if (name in MATH_CONSTANTS) {
        return MATH_CONSTANTS[name];
      }
      throw new Error(`Unknown identifier: ${name}`);
    }

    if (tok.type === 'LPAREN') {
      consume();
      const val = parseAddSub(depth + 1);
      if (peek().type !== 'RPAREN') {
        throw new SyntaxError("Missing closing ')'");
      }
      consume();
      return val;
    }

    throw new SyntaxError(`Unexpected token '${tok.value ?? tok.type}' at position ${tok.pos}`);
  }

  const result = parseAddSub(0);
  if (peek().type !== 'EOF') {
    throw new SyntaxError(`Unexpected trailing token '${peek().value ?? peek().type}' at position ${peek().pos}`);
  }
  if (typeof result !== 'number' || !Number.isFinite(result)) {
    throw new RangeError('Expression evaluated to a non-finite number');
  }
  return Object.is(result, -0) ? 0 : result;
}

// ---------------------------------------------------------------------------
// Internal Helpers (Node 22 & Browser Safe)
// ---------------------------------------------------------------------------
function foldText(str) {
  return String(str || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function createAbortError(message = 'Operation aborted') {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function isAbortError(err) {
  return Boolean(err && (err.name === 'AbortError' || err.code === 'ABORT_ERR'));
}

function fallbackExtractYouTubeId(url) {
  const m = String(url || '').match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

function encodeBase64Utf8(str) {
  const bytes = new TextEncoder().encode(String(str || ''));
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function decodeBase64Utf8(b64) {
  const clean = String(b64 || '').trim();
  if (!clean || !/^[A-Za-z0-9+/=\s]+$/.test(clean)) {
    throw new Error('Invalid Base64 string');
  }
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(clean, 'base64');
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

function createStorageAdapter(storageImpl) {
  if (storageImpl && typeof storageImpl.getItem === 'function' && typeof storageImpl.setItem === 'function') {
    return storageImpl;
  }
  try {
    if (typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch { /* private browsing */ }
  const mem = new Map();
  return {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, String(v)); },
    removeItem: (k) => { mem.delete(k); },
  };
}

function cleanTopicQuery(prompt) {
  return String(prompt || '')
    .replace(/^(?:wikipedia\s+|please\s+|can you\s+|could you\s+|tell me\s+|explain\s+(?:to me\s+)?|what is\s+|what are\s+|who is\s+|who was\s+|define\s+|qui est\s+|qui [eé]tait\s+|qu'est[- ]ce que?\s+|c'est quoi\s+)/i, '')
    .replace(/^(?:a\s+|an\s+|the\s+|le\s+|la\s+|les\s+|un\s+|une\s+|des\s+|l')/i, '')
    .replace(/[?!.]+$/g, '')
    .trim();
}

function convertUnit(val, fromRaw, toRaw) {
  const f = fromRaw.toLowerCase();
  const t = toRaw.toLowerCase();
  const normLen = { m: 1, km: 1000, cm: 0.01, mm: 0.001, mi: 1609.344, mile: 1609.344, miles: 1609.344, ft: 0.3048, foot: 0.3048, feet: 0.3048, in: 0.0254, yd: 0.9144 };
  const normWt = { g: 1, kg: 1000, mg: 0.001, lb: 453.59237, lbs: 453.59237, oz: 28.349523 };
  const normData = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4, ko: 1024, mo: 1024 ** 2, go: 1024 ** 3, to: 1024 ** 4 };
  const normSpeed = { 'm/s': 1, 'km/h': 1 / 3.6, kmh: 1 / 3.6, mph: 0.44704, kt: 0.514444, knots: 0.514444 };
  const normTime = { s: 1, sec: 1, min: 60, h: 3600, hr: 3600, d: 86400, day: 86400 };
  const normVol = { l: 1, ml: 0.001, cl: 0.01, gal: 3.785411784 };

  if (f in normLen && t in normLen) return { value: (val * normLen[f]) / normLen[t], unit: t };
  if (f in normWt && t in normWt) return { value: (val * normWt[f]) / normWt[t], unit: t };
  if (f in normData && t in normData) return { value: (val * normData[f]) / normData[t], unit: t.toUpperCase() };
  if (f in normSpeed && t in normSpeed) return { value: (val * normSpeed[f]) / normSpeed[t], unit: toRaw };
  if (f in normTime && t in normTime) return { value: (val * normTime[f]) / normTime[t], unit: t };
  if (f in normVol && t in normVol) return { value: (val * normVol[f]) / normVol[t], unit: toRaw };

  if ((f === 'c' || f === '°c') && (t === 'f' || t === '°f')) return { value: (val * 9) / 5 + 32, unit: '°F' };
  if ((f === 'f' || f === '°f') && (t === 'c' || t === '°c')) return { value: ((val - 32) * 5) / 9, unit: '°C' };
  if ((f === 'c' || f === '°c') && t === 'k') return { value: val + 273.15, unit: 'K' };
  if (f === 'k' && (t === 'c' || t === '°c')) return { value: val - 273.15, unit: '°C' };
  if ((f === 'f' || f === '°f') && t === 'k') return { value: ((val - 32) * 5) / 9 + 273.15, unit: 'K' };
  if (f === 'k' && (t === 'f' || t === '°f')) return { value: ((val - 273.15) * 9) / 5 + 32, unit: '°F' };
  return null;
}

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function extractMathExpression(prompt) {
  const trimmed = String(prompt || '').trim();
  if (!trimmed) return null;

  // Guard ISO dates (e.g. 2026-12-23) and unit conversion prompts
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  if (/\b(?:to|in|en|vers)\s+[a-zA-Z°/]{1,6}\b/i.test(trimmed) && !/^(?:calc|calculate|calcule|compute|=)/i.test(trimmed)) {
    return null;
  }

  const prefixed = trimmed.match(/^(?:calc|calculate|calcule|compute|=)\s*:?\s*(.+)$/i);
  if (prefixed) {
    const candidate = prefixed[1].replace(/[?!]+$/g, '').trim();
    if (candidate) return candidate;
  }

  // Standalone expression containing math operator or known math function call
  const hasOp = /[+\-*/^%×÷]/.test(trimmed);
  const hasFunc = /\b(?:sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|sqrt|cbrt|abs|log|ln|log10|log2|exp|floor|ceil|round|trunc|sign|pow|min|max|hypot)\s*\(/i.test(trimmed);
  if ((hasOp || hasFunc) && /^[0-9a-zA-Z+\-*/^%×÷−–π().,\s]+$/.test(trimmed)) {
    // Reject plain English sentences that happen to have a hyphenated word
    if (/[a-zA-Z]{2,}\s+[a-zA-Z]{2,}/.test(trimmed) && !hasFunc) return null;
    if (/^\d{4}-\d{1,2}-\d{1,2}/.test(trimmed)) return null;
    return trimmed;
  }

  return null;
}

// ---------------------------------------------------------------------------
// LocalBrain Class (Backwards-Compatible Alias: BrowserBrain)
// ---------------------------------------------------------------------------
export class LocalBrain {
  constructor({ storage = null, neuralEngine = null, now = () => Date.now(), fetchImpl = null } = {}) {
    this._storage = createStorageAdapter(storage);
    this._now = typeof now === 'function' ? now : () => Date.now();
    this._fetch = fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this.neuralEngine = neuralEngine || null;

    this.memory = this.#loadJson(STORAGE_MEM, [], Array.isArray);
    this.missions = this.#loadJson(STORAGE_MISSIONS, [
      {
        id: 'msn_health',
        name: 'System & Memory Integrity Watch',
        prompt: 'Inspect system telemetry and active memory nodes',
        intervalSec: 120,
        scope: 'foreground',
        enabled: true,
        runCount: 1,
        lastRunTs: this._now(),
        lastRunAt: new Date(this._now()).toISOString(),
        lastSummary: 'Foreground watch active (tab-active) · link local daemon for true 24/7 background execution',
        lastError: null,
      },
    ], Array.isArray);

    this.notes = this.#loadJson(STORAGE_NOTES, {}, (v) => v && typeof v === 'object' && !Array.isArray(v));

    const loadedSessions = this.#loadJson(STORAGE_SESSIONS, [], Array.isArray);
    this.sessions = loadedSessions.length
      ? loadedSessions
      : [this.#makeSessionObj('New Session')];

    const savedActiveId = this.#loadRaw(STORAGE_ACTIVE_SESSION);
    this.activeSessionId = this.sessions.some((s) => s.id === savedActiveId)
      ? savedActiveId
      : this.sessions[0].id;

    this.activeArtifact = null;

    // Foreground mission loop state
    this.missionLoopActive = false;
    this._missionTimer = null;
    this._missionOnRun = null;
    this._missionInFlight = new Set();

    this.#save();
  }

  // Keep this.history synchronized with the active session (preserving brain.history = [] in main.js)
  get history() {
    const sess = this.getSession(this.activeSessionId);
    return sess ? sess.messages : [];
  }

  set history(arr) {
    const sess = this.getSession(this.activeSessionId);
    if (!sess) return;
    sess.messages = Array.isArray(arr) ? arr : [];
    sess.updatedAt = new Date(this._now()).toISOString();
    this.#save();
  }

  setActiveArtifact(item) {
    this.activeArtifact = item || null;
  }

  #makeSessionObj(title = 'New Session') {
    const iso = new Date(this._now()).toISOString();
    return {
      id: `sess_${Math.random().toString(16).slice(2, 10)}`,
      title: String(title || 'New Session').trim() || 'New Session',
      createdAt: iso,
      updatedAt: iso,
      messages: [],
    };
  }

  #loadRaw(key) {
    try {
      return this._storage.getItem(key);
    } catch {
      return null;
    }
  }

  #loadJson(key, fallback, validator = null) {
    try {
      const raw = this._storage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (!validator || validator(parsed)) return parsed;
      }
    } catch { /* ignore storage or JSON errors */ }
    return fallback;
  }

  #save() {
    try {
      this._storage.setItem(STORAGE_MEM, JSON.stringify(this.memory.slice(0, 140)));
      this._storage.setItem(STORAGE_MISSIONS, JSON.stringify(this.missions.slice(0, 40)));
      this._storage.setItem(STORAGE_SESSIONS, JSON.stringify(this.sessions.slice(0, 50)));
      this._storage.setItem(STORAGE_ACTIVE_SESSION, String(this.activeSessionId || ''));
      this._storage.setItem(STORAGE_NOTES, JSON.stringify(this.notes));
    } catch { /* ignore quota errors */ }
  }

  // -------------------------------------------------------------------------
  // Persistent Multi-Session Conversation CRUD
  // -------------------------------------------------------------------------
  listSessions() {
    return this.sessions.map((s) => ({
      id: s.id,
      title: s.title,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      messageCount: Array.isArray(s.messages) ? s.messages.length : 0,
    }));
  }

  createSession(title = 'New Session') {
    const s = this.#makeSessionObj(title);
    this.sessions.unshift(s);
    this.activeSessionId = s.id;
    this.#save();
    return s;
  }

  getSession(id = this.activeSessionId) {
    return this.sessions.find((s) => s.id === id) || null;
  }

  setActiveSession(id) {
    const found = this.getSession(id);
    if (!found) return null;
    this.activeSessionId = found.id;
    this.#save();
    return found;
  }

  renameSession(id, title) {
    const found = this.getSession(id);
    if (!found) return null;
    const clean = String(title || '').trim();
    if (clean) {
      found.title = clean.slice(0, 80);
      found.updatedAt = new Date(this._now()).toISOString();
      this.#save();
    }
    return found;
  }

  appendSessionMessage(msgOrSessionId, maybeMsg = null) {
    let sess;
    let msg;
    if (typeof msgOrSessionId === 'string' && maybeMsg && typeof maybeMsg === 'object') {
      sess = this.getSession(msgOrSessionId);
      msg = maybeMsg;
    } else {
      sess = this.getSession(this.activeSessionId);
      msg = msgOrSessionId;
    }
    if (!sess || !msg || typeof msg !== 'object') return null;

    const entry = {
      role: msg.role || 'user',
      content: String(msg.content || ''),
      ts: msg.ts || new Date(this._now()).toISOString(),
    };
    sess.messages.push(entry);
    sess.updatedAt = entry.ts;

    if (entry.role === 'user' && sess.title === 'New Session' && entry.content.trim()) {
      sess.title = entry.content.trim().replace(/\s+/g, ' ').slice(0, 48);
    }

    this.#save();
    return entry;
  }

  deleteSession(id) {
    const before = this.sessions.length;
    this.sessions = this.sessions.filter((s) => s.id !== id);
    if (this.sessions.length === before) return false;
    if (!this.sessions.length) {
      const fresh = this.#makeSessionObj('New Session');
      this.sessions.push(fresh);
      this.activeSessionId = fresh.id;
    } else if (this.activeSessionId === id) {
      this.activeSessionId = this.sessions[0].id;
    }
    this.#save();
    return true;
  }

  clearSession(id = this.activeSessionId) {
    const sess = this.getSession(id);
    if (!sess) return false;
    sess.messages = [];
    sess.updatedAt = new Date(this._now()).toISOString();
    this.#save();
    return true;
  }

  searchSessions(query) {
    const q = foldText(query).trim();
    if (!q) return this.listSessions();
    const words = q.split(/\s+/).filter(Boolean);
    return this.sessions
      .filter((s) => {
        const hay = foldText(`${s.title} ${(s.messages || []).map((m) => m.content).join(' ')}`);
        return words.every((w) => hay.includes(w));
      })
      .map((s) => ({
        id: s.id,
        title: s.title,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        messageCount: s.messages.length,
      }));
  }

  exportSession(id = this.activeSessionId, format = 'markdown') {
    const sess = this.getSession(id);
    if (!sess) return '';
    if (format === 'json') {
      return JSON.stringify(sess, null, 2);
    }
    const header = `# ${sess.title}\n\n- **Session ID:** \`${sess.id}\`\n- **Updated:** ${sess.updatedAt}\n`;
    const body = (sess.messages || [])
      .map((m) => `\n## ${m.role === 'assistant' ? 'MAJORIS 2.0' : 'User'}\n\n${m.content}\n`)
      .join('\n');
    return `${header}${body}`.trim() + '\n';
  }

  // -------------------------------------------------------------------------
  // Memory & Notes Vault CRUD
  // -------------------------------------------------------------------------
  remember({ kind = 'fact', title, content, tags = [], meta = {}, metadata = null }) {
    const text = String(content || '');
    const item = {
      id: `mem_${Math.random().toString(16).slice(2, 8)}`,
      kind,
      title: title || text.slice(0, 56),
      content: text,
      tags: tags.length ? tags : [kind],
      meta: metadata || meta || {},
      createdAt: new Date(this._now()).toISOString(),
    };
    this.memory.unshift(item);
    this.#save();
    return item;
  }

  listMemory() {
    return [...this.memory];
  }

  deleteMemory(id) {
    const before = this.memory.length;
    this.memory = this.memory.filter((m) => m.id !== id);
    if (this.memory.length !== before) {
      this.#save();
      return true;
    }
    return false;
  }

  clearMemory() {
    this.memory = [];
    this.#save();
  }

  searchMemory(query, limit = 4) {
    const words = foldText(query)
      .replace(/[^a-z0-9]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3);
    if (!words.length) return this.memory.slice(0, limit);
    return this.memory
      .map((item) => {
        const hay = foldText(`${item.title} ${item.content} ${(item.tags || []).join(' ')}`);
        let score = 0;
        for (const w of words) {
          if (hay.includes(w)) score += 1;
        }
        return { item, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((x) => ({ ...x.item, score: x.score }));
  }

  buildMemoryGraph(limit = 20) {
    const nodes = this.memory.slice(0, limit).map(({ id, kind, title, tags }) => ({
      id,
      kind,
      title,
      tags: tags || [kind],
    }));
    const edges = [];
    for (let i = 0; i < nodes.length; i++) {
      const a = new Set([...(nodes[i].tags || []), nodes[i].kind]);
      for (let j = i + 1; j < nodes.length; j++) {
        const shared = [...(nodes[j].tags || []), nodes[j].kind].filter((t) => a.has(t));
        if (shared.length) edges.push({ source: nodes[i].id, target: nodes[j].id, label: shared[0] });
      }
    }
    return { nodes, edges };
  }

  listNotes() {
    return Object.values(this.notes).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  }

  saveNote(name, content) {
    const cleanName = String(name || '').trim().replace(/[^\w\s.-]/g, '').slice(0, 64) || `note-${this._now()}`;
    const key = cleanName.toLowerCase();
    const iso = new Date(this._now()).toISOString();
    const note = {
      name: cleanName,
      content: String(content || ''),
      createdAt: this.notes[key]?.createdAt || iso,
      updatedAt: iso,
    };
    this.notes[key] = note;
    this.#save();
    return note;
  }

  getNote(name) {
    const key = String(name || '').trim().toLowerCase();
    return this.notes[key] || null;
  }

  deleteNote(name) {
    const key = String(name || '').trim().toLowerCase();
    if (!(key in this.notes)) return false;
    delete this.notes[key];
    this.#save();
    return true;
  }

  purgeLocalData() {
    this.stopMissionLoop();
    this.memory = [];
    this.missions = [];
    this.notes = {};
    const fresh = this.#makeSessionObj('New Session');
    this.sessions = [fresh];
    this.activeSessionId = fresh.id;
    this.activeArtifact = null;
    try {
      this._storage.removeItem(STORAGE_MEM);
      this._storage.removeItem(STORAGE_MISSIONS);
      this._storage.removeItem(STORAGE_SESSIONS);
      this._storage.removeItem(STORAGE_ACTIVE_SESSION);
      this._storage.removeItem(STORAGE_NOTES);
    } catch { /* ignore */ }
  }

  // -------------------------------------------------------------------------
  // Missions CRUD + Active Foreground Interval Loop
  // -------------------------------------------------------------------------
  addMission({ name, prompt, intervalSec = 120, webhookUrl = '' }) {
    const m = {
      id: `msn_${Math.random().toString(16).slice(2, 8)}`,
      name: name || String(prompt || '').slice(0, 42),
      prompt: String(prompt || ''),
      intervalSec: Math.max(15, Number(intervalSec) || 120),
      webhookUrl,
      scope: 'foreground',
      enabled: true,
      runCount: 0,
      lastRunTs: 0,
      lastRunAt: null,
      lastSummary: 'Armed (foreground / tab-active) · link local daemon for true 24/7 background execution',
      lastError: null,
    };
    this.missions.unshift(m);
    this.#save();
    return m;
  }

  toggleMission(id) {
    const m = this.missions.find((x) => x.id === id);
    if (!m) return null;
    m.enabled = !m.enabled;
    this.#save();
    return m;
  }

  deleteMission(id) {
    this.missions = this.missions.filter((x) => x.id !== id);
    this.#save();
  }

  startMissionLoop(onRun = null, { tickMs = 1000 } = {}) {
    this.stopMissionLoop();
    this._missionOnRun = typeof onRun === 'function' ? onRun : null;
    this.missionLoopActive = true;
    const interval = Math.max(10, Number(tickMs) || 1000);
    this._missionTimer = setInterval(() => {
      this.tickMissions().catch(() => {});
    }, interval);
    this._missionTimer.unref?.();
    return true;
  }

  stopMissionLoop() {
    if (this._missionTimer) {
      clearInterval(this._missionTimer);
      this._missionTimer = null;
    }
    this.missionLoopActive = false;
  }

  async tickMissions() {
    const nowTs = this._now();
    const candidates = [...this.missions].filter((m) => {
      if (!m || !m.enabled) return false;
      if (this._missionInFlight.has(m.id)) return false;
      const lastTs = Number(m.lastRunTs || 0);
      return lastTs === 0 || (nowTs - lastTs) >= (Number(m.intervalSec) || 120) * 1000;
    });

    const executed = [];
    await Promise.all(candidates.map(async (m) => {
      this._missionInFlight.add(m.id);
      try {
        const res = this._missionOnRun
          ? await this._missionOnRun(m)
          : await this.run(m.prompt, { lang: 'auto' });
        const finishTs = this._now();
        m.runCount = Number(m.runCount || 0) + 1;
        m.lastRunTs = finishTs;
        m.lastRunAt = new Date(finishTs).toISOString();
        m.lastError = null;
        const summary = typeof res === 'string'
          ? res
          : (res?.reply || res?.summary || 'Cycle completed');
        m.lastSummary = String(summary).replace(/\s+/g, ' ').slice(0, 180);
        executed.push(m.id);
      } catch (err) {
        const finishTs = this._now();
        m.lastRunTs = finishTs;
        m.lastRunAt = new Date(finishTs).toISOString();
        m.lastError = err?.message || String(err);
        m.lastSummary = `Error: ${m.lastError}`.slice(0, 180);
      } finally {
        this._missionInFlight.delete(m.id);
        this.#save();
      }
    }));

    return executed;
  }

  // -------------------------------------------------------------------------
  // Signal Composition & True SSE BYOK Streaming
  // -------------------------------------------------------------------------
  #composeSignal(userSignal = null, stallMs = 30000) {
    if (userSignal?.aborted) {
      throw createAbortError('Request aborted');
    }
    const controller = new AbortController();
    let stallTimer = null;

    const resetStall = () => {
      if (stallTimer) clearTimeout(stallTimer);
      if (stallMs > 0) {
        stallTimer = setTimeout(() => {
          controller.abort(new Error(`Stream stalled after ${stallMs}ms`));
        }, stallMs);
        stallTimer.unref?.();
      }
    };

    const onUserAbort = () => {
      controller.abort(userSignal.reason || createAbortError('Aborted by caller'));
    };

    userSignal?.addEventListener?.('abort', onUserAbort, { once: true });
    resetStall();

    const cleanup = () => {
      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }
      userSignal?.removeEventListener?.('abort', onUserAbort);
    };

    return { signal: controller.signal, resetStall, cleanup };
  }

  async #streamByokCompletion({ cfg, messages, imageDataUrl, signal, onToken }) {
    if (!this._fetch) return null;
    const rawBase = String(cfg.baseUrl || cfg.openaiBase || cfg.endpoint || '').trim();
    if (!rawBase) return null;

    const apiKey = String(cfg.apiKey || cfg.openaiKey || '').trim();
    const model = String(cfg.model || 'llama3.2').trim();
    const temperature = typeof cfg.temperature === 'number' ? cfg.temperature : 0.45;
    const url = /\/chat\/completions$/i.test(rawBase)
      ? rawBase
      : `${rawBase.replace(/\/$/, '')}/chat/completions`;

    const lastMsg = messages[messages.length - 1];
    const reqMsgs = imageDataUrl
      ? [
          ...messages.slice(0, -1),
          {
            role: 'user',
            content: [
              { type: 'text', text: lastMsg.content },
              { type: 'image_url', image_url: { url: imageDataUrl } },
            ],
          },
        ]
      : messages;

    const composed = this.#composeSignal(signal, 30000);
    const t0 = typeof performance !== 'undefined' ? performance.now() : this._now();
    let reader = null;

    try {
      const res = await this._fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          messages: reqMsgs,
          temperature,
          stream: true,
        }),
        signal: composed.signal,
      });

      if (!res.ok) {
        throw new Error(`BYOK endpoint returned HTTP ${res.status}`);
      }

      const contentType = String(res.headers?.get?.('Content-Type') || '').toLowerCase();
      if (contentType.includes('application/json') || !res.body || typeof res.body.getReader !== 'function') {
        const json = await res.json();
        const reply = String(json?.choices?.[0]?.message?.content || json?.choices?.[0]?.text || '').trim();
        if (!reply) return null;
        const durationMs = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : this._now()) - t0));
        const tokCount = Math.max(1, reply.split(/\s+/).length);
        const tokPerSec = Math.round(tokCount / Math.max(0.05, durationMs / 1000));
        onToken?.(reply, reply, tokPerSec);
        return { reply, model, tokPerSec, durationMs };
      }

      reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buf = '';
      let rawAccum = '';
      let full = '';
      let tokenCount = 0;
      let firstTokenAt = 0;
      let sawDataPrefix = false;

      const processLine = (line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(':') || trimmed.startsWith('event:')) return false;
        if (!trimmed.startsWith('data:')) return false;
        sawDataPrefix = true;
        const payload = trimmed.slice(5).trim();
        if (!payload) return false;
        if (payload === '[DONE]') return true;

        try {
          const parsed = JSON.parse(payload);
          const choice = parsed?.choices?.[0];
          const delta = choice?.delta?.content ?? choice?.text ?? choice?.message?.content ?? '';
          if (delta) {
            if (!firstTokenAt) firstTokenAt = typeof performance !== 'undefined' ? performance.now() : this._now();
            full += delta;
            tokenCount += 1;
            const elapsedSec = Math.max(0.05, ((typeof performance !== 'undefined' ? performance.now() : this._now()) - t0) / 1000);
            const tokPerSec = Math.round(tokenCount / elapsedSec);
            onToken?.(delta, full, tokPerSec);
          }
        } catch { /* ignore malformed SSE JSON frame */ }
        return false;
      };

      const readWithAbort = () => {
        if (composed.signal.aborted) {
          reader.cancel(composed.signal.reason).catch(() => {});
          return Promise.reject(createAbortError('Stream aborted by caller'));
        }
        return new Promise((resolve, reject) => {
          const onAbort = () => {
            reader.cancel(composed.signal.reason).catch(() => {});
            reject(createAbortError('Stream aborted by caller'));
          };
          composed.signal.addEventListener('abort', onAbort, { once: true });
          reader.read().then(
            (res) => { composed.signal.removeEventListener('abort', onAbort); resolve(res); },
            (err) => { composed.signal.removeEventListener('abort', onAbort); reject(err); }
          );
        });
      };

      while (true) {
        if (signal?.aborted || composed.signal.aborted) {
          throw createAbortError('Stream aborted by caller');
        }
        const { done, value } = await readWithAbort();
        if (done) break;
        composed.resetStall();
        const chunkText = decoder.decode(value, { stream: true });
        rawAccum += chunkText;
        buf += chunkText.replace(/\r\n/g, '\n');

        let nlIdx;
        let finished = false;
        while ((nlIdx = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, nlIdx);
          buf = buf.slice(nlIdx + 1);
          if (processLine(line)) {
            finished = true;
            break;
          }
        }
        if (finished) break;
      }

      // Flush decoder and any trailing buffered line
      const tail = decoder.decode();
      if (tail) {
        rawAccum += tail;
        buf += tail.replace(/\r\n/g, '\n');
      }
      if (buf.trim()) {
        processLine(buf);
      }

      // Fallback if endpoint ignored stream:true and returned plain JSON without SSE data: lines
      if (!full && !sawDataPrefix && rawAccum.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(rawAccum.trim());
          const reply = String(parsed?.choices?.[0]?.message?.content || parsed?.choices?.[0]?.text || '').trim();
          if (reply) {
            full = reply;
            tokenCount = Math.max(1, reply.split(/\s+/).length);
            const durSec = Math.max(0.05, ((typeof performance !== 'undefined' ? performance.now() : this._now()) - t0) / 1000);
            onToken?.(reply, reply, Math.round(tokenCount / durSec));
          }
        } catch { /* not JSON */ }
      }

      const reply = full.trim();
      if (!reply) return null;
      const durationMs = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : this._now()) - t0));
      const tokPerSec = Math.round(Math.max(1, tokenCount) / Math.max(0.05, durationMs / 1000));
      return { reply, model, tokPerSec, durationMs };
    } catch (err) {
      if (reader) {
        try { await reader.cancel(); } catch { /* ignore */ }
      }
      if (signal?.aborted || isAbortError(err)) {
        throw createAbortError('BYOK stream aborted');
      }
      throw err;
    } finally {
      composed.cleanup();
    }
  }

  // -------------------------------------------------------------------------
  // Live CORS Helpers (Weather & Explicit Encyclopedic Wikipedia with Relevance Guard)
  // -------------------------------------------------------------------------
  async liveWeather(city, lang = 'en', { signal = null } = {}) {
    if (!this._fetch) return null;
    const composed = this.#composeSignal(signal, 6000);
    try {
      const g = await this._fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=${lang === 'fr' ? 'fr' : 'en'}`,
        { signal: composed.signal },
      );
      if (!g.ok) return null;
      const gj = await g.json();
      const place = gj.results?.[0];
      if (!place) return null;

      const w = await this._fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=3`,
        { signal: composed.signal },
      );
      if (!w.ok) return null;
      const wx = await w.json();
      const cur = wx.current || {};
      const pair = WMO_LABELS[cur.weather_code] || ['Variable conditions', 'Conditions variables'];
      const daily = (wx.daily?.time || [])
        .map((date, i) => `${date}: ${wx.daily.temperature_2m_min?.[i]}°/${wx.daily.temperature_2m_max?.[i]}°C`)
        .join(' · ');
      return lang === 'fr'
        ? `**Météo — ${place.name}${place.country ? `, ${place.country}` : ''}**\n\n- **Actuellement :** ${cur.temperature_2m}°C (ressenti ${cur.apparent_temperature}°C) — ${pair[1]}\n- **Vent :** ${cur.wind_speed_10m} km/h · **Humidité :** ${cur.relative_humidity_2m}%\n- **Prévisions 3 jours :** ${daily}`
        : `**Weather — ${place.name}${place.country ? `, ${place.country}` : ''}**\n\n- **Current:** ${cur.temperature_2m}°C (feels ${cur.apparent_temperature}°C) — ${pair[0]}\n- **Wind:** ${cur.wind_speed_10m} km/h · **Humidity:** ${cur.relative_humidity_2m}%\n- **3-day outlook:** ${daily}`;
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) throw createAbortError('Weather request aborted');
      return null;
    } finally {
      composed.cleanup();
    }
  }

  async liveWikipediaKnowledge(rawQuery, lang = 'en', { signal = null } = {}) {
    if (!this._fetch) return null;
    const topic = cleanTopicQuery(rawQuery) || rawQuery;
    const topicTokens = foldText(topic).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
    if (!topicTokens.length) return null;

    const wikiLang = lang === 'fr' ? 'fr' : 'en';
    const composed = this.#composeSignal(signal, 5000);
    try {
      const searchUrl = `https://${wikiLang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(topic)}&srlimit=3&format=json&origin=*`;
      const sRes = await this._fetch(searchUrl, { signal: composed.signal });
      if (!sRes.ok) return null;
      const sJson = await sRes.json();
      const topHit = sJson.query?.search?.[0];
      if (!topHit?.title) return null;

      // Strict relevance guard: reject unrelated Wikipedia hits
      const titleFold = foldText(topHit.title);
      const hasTopicOverlap = topicTokens.some((tok) => titleFold.includes(tok));
      if (!hasTopicOverlap) return null;

      const extUrl = `https://${wikiLang}.wikipedia.org/w/api.php?action=query&prop=extracts|info&inprop=url&exintro=1&explaintext=1&titles=${encodeURIComponent(topHit.title)}&format=json&origin=*`;
      const eRes = await this._fetch(extUrl, { signal: composed.signal });
      if (!eRes.ok) return null;
      const eJson = await eRes.json();
      const page = Object.values(eJson.query?.pages || {})[0];
      if (!page?.extract) return null;

      return {
        title: page.title,
        url: page.fullurl || `https://${wikiLang}.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/\s+/g, '_'))}`,
        extract: page.extract.trim().slice(0, 1400),
        related: (sJson.query?.search || []).slice(1).map((r) => r.title),
      };
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) throw createAbortError('Knowledge lookup aborted');
      return null;
    } finally {
      composed.cleanup();
    }
  }

  // -------------------------------------------------------------------------
  // Artifact & Memory Grounding (Supports BOTH M4 Standard & Legacy Schemas)
  // -------------------------------------------------------------------------
  #buildArtifactPromptContext(art) {
    if (!art?.title) return '';
    const parts = [`[Active Transposed Artifact: ${art.title} (${art.kind || 'artifact'})]`];
    if (art.subtitle || art.author) parts.push(`Source: ${art.subtitle || art.author}`);
    if (art.url) parts.push(`URL: ${art.url}`);
    if (Array.isArray(art.kpis) && art.kpis.length) {
      parts.push(`KPIs: ${art.kpis.map((k) => `${k.label}=${k.value}`).join(' | ')}`);
    }
    if (art.summary) parts.push(`Summary: ${String(art.summary).slice(0, 600)}`);
    const body = String(art.extractedText || art.content || art.transcript || art.description || art.excerpt || '').trim();
    if (body) parts.push(body.slice(0, 2200));
    if (art.structuredData) {
      try {
        parts.push(`StructuredData: ${JSON.stringify(art.structuredData).slice(0, 1200)}`);
      } catch { /* ignore */ }
    }
    return `\n\n${parts.join('\n')}`;
  }

  #answerFromArtifact(prompt, art, fr) {
    if (!art?.title) return '';
    const qWords = foldText(prompt).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
    const lines = [
      fr
        ? `**Analyse de « ${art.title} »** (${art.kind || 'artefact'})`
        : `**Analysis of "${art.title}"** (${art.kind || 'artifact'})`,
    ];

    const source = art.author || art.subtitle;
    if (source) lines.push(fr ? `- **Source :** ${source}` : `- **Source:** ${source}`);
    if (art.url) lines.push(`- **URL:** ${art.url}`);

    if (Array.isArray(art.kpis) && art.kpis.length) {
      const kpiText = art.kpis.slice(0, 6).map((k) => `**${k.label}:** ${k.value}`).join(' · ');
      lines.push(`- ${kpiText}`);
    }

    const sd = art.structuredData || {};

    // CSV / TSV structured table stats (supports M4 { headers, columns:[{name}], previewRows } and legacy { columns:string[], rows })
    const csvData = sd.csv || (art.columns ? { columns: art.columns, rows: art.rows, stats: art.stats } : null);
    if (csvData) {
      const cols = Array.isArray(csvData.headers) && csvData.headers.length
        ? csvData.headers
        : (Array.isArray(csvData.columns)
          ? csvData.columns.map((c) => (typeof c === 'string' ? c : c?.name)).filter(Boolean)
          : []);
      const rowList = Array.isArray(csvData.rows) ? csvData.rows : (Array.isArray(csvData.previewRows) ? csvData.previewRows : []);
      const rowCount = csvData.rowCount ?? rowList.length;
      lines.push(fr
        ? `- **Tableau CSV :** ${rowCount} ligne(s), ${cols.length} colonne(s) (\`${cols.slice(0, 8).join('`, `')}\`)`
        : `- **CSV Table:** ${rowCount} row(s), ${cols.length} column(s) (\`${cols.slice(0, 8).join('`, `')}\`)`);
      if (rowList.length) {
        const matchedRows = rowList
          .map((r) => {
            const rowStr = Array.isArray(r) ? r.join(' | ') : JSON.stringify(r);
            const fRow = foldText(rowStr);
            const hits = qWords.filter((w) => fRow.includes(w)).length;
            return { rowStr, hits };
          })
          .sort((a, b) => b.hits - a.hits)
          .slice(0, 4);
        if (matchedRows.length) {
          lines.push(fr ? '- **Lignes pertinentes :**' : '- **Matching rows:**');
          for (const mr of matchedRows) lines.push(`  - ${mr.rowStr}`);
        }
      }
    }

    // JSON schema overview
    const jsonData = sd.json || (art.structure ? { structure: art.structure, keys: art.keys } : null);
    if (jsonData) {
      const keys = Array.isArray(jsonData.keys) ? jsonData.keys : Object.keys(jsonData.schema || {});
      lines.push(fr
        ? `- **Schéma JSON :** ${keys.length ? `clés principales \`${keys.slice(0, 10).join('`, `')}\`` : 'structure JSON détectée'}`
        : `- **JSON Schema:** ${keys.length ? `top keys \`${keys.slice(0, 10).join('`, `')}\`` : 'structured JSON object'}`);
    }

    // Code symbol outline
    const codeData = sd.code || (art.symbols ? { symbols: art.symbols, lines: art.lines, language: art.language } : null);
    if (codeData) {
      const syms = Array.isArray(codeData.symbols) ? codeData.symbols : [];
      const symNames = syms.slice(0, 12).map((s) => (typeof s === 'string' ? s : `${s.kind || 'fn'} ${s.name}`)).join(', ');
      lines.push(fr
        ? `- **Code (${codeData.language || 'source'}) :** ${codeData.lines || '?'} lignes${symNames ? ` · Symboles : \`${symNames}\`` : ''}`
        : `- **Code (${codeData.language || 'source'}):** ${codeData.lines || '?'} lines${symNames ? ` · Symbols: \`${symNames}\`` : ''}`);
    }

    // PDF pages with page citations
    if (Array.isArray(sd.pdfPages) && sd.pdfPages.length) {
      lines.push(fr
        ? `- **Document PDF :** ${sd.pdfPages.length} page(s) extraites`
        : `- **PDF Document:** ${sd.pdfPages.length} extracted page(s)`);
      const scoredPages = sd.pdfPages
        .map((p, idx) => {
          const text = typeof p === 'string' ? p : String(p.text || '');
          const pageNum = typeof p === 'object' && p.page ? p.page : idx + 1;
          const folded = foldText(text);
          const hits = qWords.filter((w) => folded.includes(w)).length;
          return { pageNum, text: text.replace(/\s+/g, ' ').trim(), hits };
        })
        .sort((a, b) => (b.hits - a.hits) || (a.pageNum - b.pageNum))
        .slice(0, 3);
      for (const sp of scoredPages) {
        if (sp.text) lines.push(`  - **[p. ${sp.pageNum}]** ${sp.text.slice(0, 320)}`);
      }
    }

    // Chapters (M4 structuredData.chapters or legacy art.chapters)
    const chapters = sd.chapters || art.chapters;
    if (Array.isArray(chapters) && chapters.length) {
      lines.push(fr
        ? `- **Chapitres (${chapters.length}) :**\n${chapters.slice(0, 8).map((c) => `  - \`${c.time}\` ${c.label}`).join('\n')}`
        : `- **Chapters (${chapters.length}):**\n${chapters.slice(0, 8).map((c) => `  - \`${c.time}\` ${c.label}`).join('\n')}`);
    }

    // Visual / Image EXIF & palette
    const palette = sd.palette || art.palette;
    if (art.width || art.height || palette?.length || sd.exif) {
      const dims = art.width && art.height ? `${art.width}×${art.height}` : '';
      const pal = Array.isArray(palette) && palette.length ? palette.slice(0, 5).join(', ') : '';
      const lum = typeof art.meanLuminance === 'number' ? `lum ${Math.round(art.meanLuminance)}` : '';
      const details = [dims, lum, pal ? `palette: ${pal}` : ''].filter(Boolean).join(' · ');
      if (details) lines.push(fr ? `- **Métadonnées visuelles :** ${details}` : `- **Visual metadata:** ${details}`);
    }

    // GitHub / arXiv / Markdown metadata
    if (sd.github) {
      lines.push(`- **GitHub:** ${sd.github.stars ?? 0} stars · ${sd.github.language || 'multi-lang'}`);
    }
    if (sd.arxiv) {
      lines.push(`- **arXiv:** ${sd.arxiv.id || ''} ${sd.arxiv.authors ? `(${sd.arxiv.authors})` : ''}`);
    }

    // Accent-folded sentence ranking over full extracted text / content / transcript / summary
    const raw = String(art.extractedText || art.content || art.transcript || art.summary || art.description || art.excerpt || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (raw) {
      const sents = raw.split(/(?<=[.!?])\s+/).filter((s) => s.length > 14);
      const picked = sents
        .map((s, idx) => {
          const fs = foldText(s);
          const hits = qWords.filter((w) => fs.includes(w)).length;
          return { s, idx, hits };
        })
        .sort((a, b) => (b.hits - a.hits) || (a.idx - b.idx))
        .slice(0, 5)
        .sort((a, b) => a.idx - b.idx)
        .map((x) => x.s);
      lines.push('', picked.length ? picked.join(' ') : raw.slice(0, 860));
    } else if (art.kind === 'youtube') {
      lines.push(
        '',
        fr
          ? '*Note : en mode autonome navigateur (oEmbed), seules les métadonnées publiques YouTube sont accessibles sans transcription. Connectez le daemon local MAJORIS 2.0 pour extraire les sous-titres complets.*'
          : '*Note: in standalone browser mode (oEmbed), only public YouTube metadata is available without captions. Link the local MAJORIS 2.0 daemon to extract full timestamped transcripts.*',
      );
    }

    return lines.join('\n');
  }

  #answerFromTransposedMemory(prompt, memHits, fr) {
    if (!memHits.length) return '';
    const top = memHits[0];
    const queryWords = foldText(prompt).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
    const sentences = String(top.content || '').split(/(?<=[.!?])\s+/).filter((s) => s.length > 16);
    const ranked = sentences
      .map((s) => {
        const fs = foldText(s);
        return { s, hits: queryWords.filter((w) => fs.includes(w)).length };
      })
      .sort((a, b) => b.hits - a.hits)
      .slice(0, 4)
      .map((x) => x.s);
    const body = ranked.length ? ranked.join(' ') : String(top.content || '').slice(0, 560);
    return fr
      ? `**Analyse basée sur la mémoire « ${top.title} » :**\n\n${body}`
      : `**Grounded analysis from memory "${top.title}":**\n\n${body}`;
  }

  #runBuiltinWorkflow(wfId, fr) {
    const wf = BUILTIN_WORKFLOWS.find((w) => w.id === wfId);
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    const cores = nav?.hardwareConcurrency || 'n/a';
    const memGB = nav?.deviceMemory || 'n/a';
    const activeMissions = this.missions.filter((m) => m.enabled).length;
    const noteCount = Object.keys(this.notes).length;

    if (wfId === 'system-health-audit') {
      return fr
        ? `**Playbook : Audit Santé Système**\n\n- **Cœurs CPU (navigateur) :** ${cores} · **Mémoire appareil :** ${memGB} Go\n- **Nœuds mémoire :** ${this.memory.length} · **Notes :** ${noteCount}\n- **Missions actives (premier plan) :** ${activeMissions}\n- **Mode :** Autonome PWA (liez le daemon local pour l'audit complet des processus OS)`
        : `**Playbook: System Health & Process Audit**\n\n- **Browser CPU Cores:** ${cores} · **Device Memory:** ${memGB} GB\n- **Memory Nodes:** ${this.memory.length} · **Notes:** ${noteCount}\n- **Active Missions (foreground):** ${activeMissions}\n- **Mode:** Standalone PWA (link local daemon for full OS process inspection)`;
    }

    if (wfId === 'daily-executive-brief') {
      const topMem = this.memory.slice(0, 3).map((m) => `  - **${m.title}** (\`${m.kind}\`)`).join('\n') || (fr ? '  - Aucun nœud récent' : '  - No recent nodes');
      return fr
        ? `**Briefing Exécutif MAJORIS 2.0**\n\n- **Sessions enregistrées :** ${this.sessions.length} · **Notes :** ${noteCount} · **Missions actives (premier plan) :** ${activeMissions}\n- **Mémoire récente :**\n${topMem}`
        : `**MAJORIS 2.0 Executive Briefing**\n\n- **Saved Sessions:** ${this.sessions.length} · **Notes:** ${noteCount} · **Active Missions (foreground):** ${activeMissions}\n- **Recent Memory:**\n${topMem}`;
    }

    const title = wf ? wf.name : wfId;
    return fr
      ? `**Playbook exécuté : ${title}**\n\n- **Mémoire analysée :** ${this.memory.length} nœud(s)\n- **Notes indexées :** ${noteCount}\n- **Missions (premier plan) :** ${activeMissions}\n- *Astuce : connectez le daemon local MAJORIS 2.0 pour l'accès Git/fichiers complet.*`
      : `**Playbook Executed: ${title}**\n\n- **Memory Analyzed:** ${this.memory.length} node(s)\n- **Indexed Notes:** ${noteCount}\n- **Missions (foreground):** ${activeMissions}\n- *Tip: link the local MAJORIS 2.0 daemon for full Git and filesystem tooling.*`;
  }

  #buildStructuredHelperResponse(prompt, persona, fr) {
    const low = foldText(prompt);
    const isCoding = /\b(code|bug|debug|fix|script|function|fonction|regex|sql|python|javascript|typescript|rust|docker|api|refactor|test|tests|unit|algorithm|algorithme|error|erreur|crash)\b/i.test(low);
    const isPlanning = /\b(plan|audit|strategy|strategie|roadmap|checklist|compare|comparer|architecture|design|workflow|migration|review|security|securite|optimize|optimiser)\b/i.test(low);

    if (isCoding) {
      return fr
        ? `**Plan d'ingénierie — ${prompt.slice(0, 80)}**\n\n1. **Clarifier le contrat :** isolez les entrées, les cas limites et les invariants attendus avant d'éditer.\n2. **Implémentation ciblée :** privilégiez des fonctions pures, testables et sans effets de bord globaux.\n3. **Vérification locale :** exécutez un test reproductible (entrée nominale, cas limite, cas d'erreur) et validez la syntaxe.\n\n*Mode autonome sans clé actif — chargez **Qwen 2.5 (Local AI)** ou connectez **Ollama / BYOK** pour générer du code complet en streaming.*`
        : `**Engineering Breakdown — ${prompt.slice(0, 80)}**\n\n1. **Define the Contract:** Isolate inputs, edge cases, and failure invariants before modifying code.\n2. **Targeted Implementation:** Keep logic modular, deterministic, and free of hidden side effects.\n3. **Local Verification:** Write a minimal reproduction covering nominal, boundary, and error paths.\n\n*Zero-key standalone mode active — load **Local AI (Qwen 2.5)** or connect **Ollama / BYOK** for full generative code synthesis.*`;
    }

    if (isPlanning) {
      return fr
        ? `**Plan d'action structuré (${persona}) — ${prompt.slice(0, 80)}**\n\n- **Objectif :** ${prompt}\n- **Étape 1 — Diagnostic :** vérifiez l'état actuel, les métriques et les contraintes critiques.\n- **Étape 2 — Exécution incrémentale :** priorisez les actions à fort impact avec points de contrôle vérifiables.\n- **Étape 3 — Validation :** mesurez le résultat et enregistrez les conclusions dans la mémoire MAJORIS (\`note:\` ou \`retiens:\`).\n\n*Pour une synthèse générative approfondie, activez **Local AI (Qwen 2.5)** ou reliez **Ollama / BYOK**.*`
        : `**Structured Action Plan (${persona}) — ${prompt.slice(0, 80)}**\n\n- **Objective:** ${prompt}\n- **Phase 1 — Baseline:** Audit current state, constraints, and measurable KPIs.\n- **Phase 2 — Execution:** Sequence high-leverage changes with clear verification checkpoints.\n- **Phase 3 — Validation:** Verify outcomes and persist key findings via \`note:\` or \`remember:\`.\n\n*For unrestricted generative synthesis, load **Local AI (Qwen 2.5)** or link **Ollama / BYOK**.*`;
    }

    return fr
      ? `**Synthèse autonome MAJORIS 2.0 (${persona})**\n\nVotre demande : « ${prompt} »\n\n- **Actions immédiates sans clé :** calculs exacts (\`calc\`), conversions d'unités/devises, horloge mondiale, météo, crypto (UUID, SHA-256, Base64, mots de passe), notes, mémoire et analyse d'artefacts transposés.\n- **Raisonnement génératif complet :** chargez **Local AI (Qwen 2.5 WebGPU/WASM)** ou connectez votre **daemon local / Ollama / BYOK**.`
      : `**MAJORIS 2.0 Standalone Brief (${persona})**\n\nPrompt: "${prompt}"\n\n- **Instant zero-key tools:** exact math (\`calc\`), unit/FX conversion, world clock, live weather, crypto (UUID, SHA-256, Base64, passwords), notes, memory recall, and transposed artifact Q&A.\n- **Full generative reasoning:** load **Local AI (Qwen 2.5 WebGPU/WASM)** or connect your **local daemon / Ollama / BYOK**.`;
  }

  // -------------------------------------------------------------------------
  // Main Execution Pipeline (PATH 1 BYOK SSE -> PATH 2 NeuralEngine -> PATH 3 Zero-Key)
  // -------------------------------------------------------------------------
  async run(prompt, options = {}) {
    const {
      lang = undefined,
      langPref = 'auto',
      persona = 'core',
      history = null,
      activeArtifact = undefined,
      imageDataUrl = '',
      signal = null,
      byokConfig = null,
      llmConfig = null,
      neuralEngine = null,
      neuralLLM = null,
      onTrace = null,
      onToken = null,
      onTransposeResult = null,
    } = options;

    if (signal?.aborted) {
      throw createAbortError('Run aborted before start');
    }

    const t0 = typeof performance !== 'undefined' ? performance.now() : this._now();
    const resolvedLangPref = lang ?? langPref ?? 'auto';
    const resolvedLang = resolvedLangPref === 'auto' ? detectLang(prompt) : (resolvedLangPref === 'fr' ? 'fr' : 'en');
    const fr = resolvedLang === 'fr';
    const low = String(prompt || '').toLowerCase().trim();
    const activeArt = activeArtifact !== undefined ? activeArtifact : this.activeArtifact;

    onTrace?.({ phase: 'intent', thought: `Parsed [${resolvedLang.toUpperCase()} · ${persona}] intent — checking tools & semantic memory.` });

    const memHits = this.searchMemory(prompt, 4);
    if (memHits.length) {
      onTrace?.({ phase: 'memory', hits: memHits.map((h) => ({ title: h.title, kind: h.kind, score: h.score })) });
    }

    const toolResults = [];
    const urlMatch = String(prompt || '').match(/https?:\/\/[^\s<>"]+/i);

    if (urlMatch) {
      const url = urlMatch[0];
      const ytExtract = transposer.extractYouTubeId || fallbackExtractYouTubeId;
      const transposeFn = transposer.transposeUrl || transposer.transposeInput;
      onTrace?.({
        phase: 'tool.call',
        tool: 'media.transpose',
        args: { url },
        rationale: ytExtract(url) ? 'Transposing YouTube video into X-Ray HUD' : 'Transposing URL into X-Ray HUD',
      });
      if (typeof transposeFn === 'function') {
        const res = await transposeFn(url, { lang: resolvedLang });
        this.activeArtifact = res;
        this.remember({
          kind: res.kind || 'web',
          title: res.title || url,
          content: `${res.title || url} — ${res.summary || res.description || res.excerpt || ''}`,
          tags: [res.kind || 'web'],
          meta: { url },
        });
        onTransposeResult?.(res);
        toolResults.push({ tool: 'media.transpose', output: res });
        onTrace?.({
          phase: 'tool.result',
          tool: 'media.transpose',
          ok: true,
          durationMs: Math.round((typeof performance !== 'undefined' ? performance.now() : this._now()) - t0),
          output: { title: res.title, kind: res.kind },
        });
      }
    }

    // Foreground mission creation
    if (/(every\s+\d+|toutes les\s+\d+|24\/7|schedule\s+mission|cron|arm mission|cr[eé]e.*mission)/i.test(low)) {
      const secMatch = low.match(/(\d+)\s*(s|sec|second|m|min|minute|h|hour|heure)/i);
      let intervalSec = 120;
      if (secMatch) {
        const n = parseInt(secMatch[1], 10);
        intervalSec = /^h/i.test(secMatch[2]) ? n * 3600 : /^m/i.test(secMatch[2]) ? n * 60 : n;
      }
      const m = this.addMission({ name: prompt.slice(0, 44), prompt, intervalSec });
      toolResults.push({ tool: 'mission.create', output: { mission: m } });
      onTrace?.({ phase: 'tool.result', tool: 'mission.create', ok: true, durationMs: 2, output: m });
    }

    // Hardware telemetry (100% Node 22 safe — guarded window & navigator)
    if (/(cpu|ram|system telemetry|t[eé]l[eé]m[eé]trie|device status|hardware|m[eé]moire vive)/i.test(low)) {
      const nav = typeof navigator !== 'undefined' ? navigator : null;
      const win = typeof window !== 'undefined' ? window : null;
      const out = {
        platform: nav?.platform || 'Node/Web',
        cpuCores: nav?.hardwareConcurrency || 'n/a',
        deviceMemoryGB: nav?.deviceMemory || 'n/a',
        online: typeof nav?.onLine === 'boolean' ? nav.onLine : true,
        viewport: win ? `${win.innerWidth}×${win.innerHeight}` : 'headless',
        memoryNodes: this.memory.length,
        activeMissions: this.missions.filter((m) => m.enabled).length,
      };
      toolResults.push({ tool: 'sys.telemetry', output: out });
      onTrace?.({ phase: 'tool.result', tool: 'sys.telemetry', ok: true, durationMs: 1, output: out });
    }

    // Explicit Memory Save
    const remMatch = String(prompt || '').match(/^(?:remember|memorize|rappelle[- ]toi|m[eé]morise|retiens)\s*:?\s*(.+)$/i);
    if (remMatch) {
      const saved = this.remember({ kind: 'fact', title: remMatch[1].slice(0, 56), content: remMatch[1], tags: ['fact', persona] });
      toolResults.push({ tool: 'memory.save', output: saved });
      onTrace?.({ phase: 'tool.result', tool: 'memory.save', ok: true, durationMs: 1, output: saved });
    }

    // Exact Math via Pure Zero-Dep Recursive-Descent safeMathEval
    const mathExpr = extractMathExpression(prompt);
    if (mathExpr) {
      try {
        const val = safeMathEval(mathExpr);
        toolResults.push({ tool: 'math.eval', output: { expression: mathExpr, result: val } });
        onTrace?.({ phase: 'tool.result', tool: 'math.eval', ok: true, durationMs: 1, output: { expression: mathExpr, result: val } });
      } catch { /* not a valid math expression -> continue normal routing */ }
    }

    // Build message context for PATH 1 (BYOK) & PATH 2 (Local Browser LLM)
    const effectiveArt = activeArt || this.activeArtifact;
    const artifactCtx = this.#buildArtifactPromptContext(effectiveArt);
    const systemContent = fr
      ? `Tu es MAJORIS 2.0 (mode ${persona}), un assistant IA local autonome, précis, calme et bilingue. Réponds en français structuré en Markdown.`
      : `You are MAJORIS 2.0 (${persona} mode), a local-first autonomous AI OS. Reply in clear, composed, structured Markdown.`;
    const contextSnippet = (toolResults.length || memHits.length || artifactCtx)
      ? `${artifactCtx}\n\n[Live Context]\n${JSON.stringify({
          toolResults,
          memory: memHits.slice(0, 3).map((m) => ({ title: m.title, content: m.content.slice(0, 500) })),
        }).slice(0, 3500)}`
      : '';
    const histList = Array.isArray(history) ? history : this.history;
    const messages = [
      { role: 'system', content: systemContent },
      ...histList.slice(-6).map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: `${prompt}${contextSnippet}` },
    ];

    // PATH 1: Configured OpenAI-Compatible / Ollama / BYOK Endpoint with Real SSE Streaming
    const resolvedByok = byokConfig || llmConfig || {};
    if (resolvedByok.baseUrl || resolvedByok.openaiBase || resolvedByok.endpoint) {
      try {
        const label = resolvedByok.model || resolvedByok.baseUrl || resolvedByok.openaiBase;
        onTrace?.({ phase: 'llm', backend: label, thought: `Streaming SSE from ${label}…` });
        const streamed = await this.#streamByokCompletion({
          cfg: resolvedByok,
          messages,
          imageDataUrl,
          signal,
          onToken,
        });
        if (streamed?.reply) {
          this.appendSessionMessage({ role: 'user', content: prompt });
          this.appendSessionMessage({ role: 'assistant', content: streamed.reply });
          onTrace?.({
            phase: 'response',
            backend: streamed.model || 'custom-llm',
            durationMs: streamed.durationMs,
            tokPerSec: streamed.tokPerSec,
          });
          return {
            lang: resolvedLang,
            persona,
            reply: streamed.reply,
            toolResults,
            backend: streamed.model || 'custom-llm',
            durationMs: streamed.durationMs,
            tokPerSec: streamed.tokPerSec,
          };
        }
      } catch (err) {
        if (signal?.aborted || isAbortError(err)) throw createAbortError('BYOK request aborted');
        onTrace?.({ phase: 'error', tool: 'byok.llm', thought: `BYOK LLM error: ${err.message}` });
      }
    }

    // PATH 2: Real On-Device Off-Thread Browser Neural LLM (NeuralEngine / BrowserNeuralLLM)
    const activeEngine = neuralEngine || neuralLLM || this.neuralEngine;
    const engineReady = Boolean(
      activeEngine && (
        activeEngine.isReady
        || activeEngine.getStatus?.()?.ready
        || activeEngine.getStatus?.()?.status === 'ready'
      ),
    );
    if (engineReady) {
      try {
        const modelName = activeEngine.modelId || activeEngine.activeModel || 'local-llm';
        const rtName = activeEngine.runtime || activeEngine.backend || 'wasm';
        onTrace?.({ phase: 'llm', backend: modelName, thought: `Streaming locally on ${String(rtName).toUpperCase()} (${modelName})…` });
        const out = typeof activeEngine.generateStream === 'function'
          ? await activeEngine.generateStream(messages, { signal, onToken })
          : await activeEngine.streamChat({ messages, onToken, signal });
        const reply = String(out?.text || out || '').trim();
        if (reply) {
          this.appendSessionMessage({ role: 'user', content: prompt });
          this.appendSessionMessage({ role: 'assistant', content: reply });
          const bName = `${rtName}:${String(modelName).split('-')[0]}`;
          const durationMs = out?.durationMs || Math.round((typeof performance !== 'undefined' ? performance.now() : this._now()) - t0);
          onTrace?.({ phase: 'response', backend: bName, durationMs, tokPerSec: out?.tokPerSec || 0 });
          return {
            lang: resolvedLang,
            persona,
            reply,
            toolResults,
            backend: bName,
            durationMs,
            tokPerSec: out?.tokPerSec || 0,
          };
        }
      } catch (err) {
        if (signal?.aborted || isAbortError(err)) throw createAbortError('Local neural generation aborted');
        onTrace?.({ phase: 'error', tool: 'neural.llm', thought: `Local browser LLM error: ${err.message}` });
      }
    }

    // PATH 3: Instant Zero-Key Utilities + Tool Output + Notes + Workflows + Artifact Grounding + Structured Helpers
    const chunks = [];
    for (const r of toolResults) {
      const d = r.output;
      if (r.tool === 'media.transpose') {
        chunks.push(fr
          ? `**Transposition terminée :** « ${d.title} ».\n\nLe calque X-Ray cyan est ouvert et verrouillé. Posez-moi n'importe quelle question sur son contenu.`
          : `**Transposition complete:** "${d.title}".\n\nThe cyan X-Ray HUD window is locked into context. Ask any question about its contents.`);
      } else if (r.tool === 'mission.create') {
        chunks.push(fr
          ? `**Mission armée (premier plan / onglet actif) :** « ${d.mission.name} » (cycle \`${d.mission.intervalSec}s\`). *Liez le daemon local pour une exécution 24/7 en arrière-plan.*`
          : `**Mission armed (foreground / tab-active):** "${d.mission.name}" (every \`${d.mission.intervalSec}s\`). *Link the local daemon for true 24/7 background execution.*`);
      } else if (r.tool === 'sys.telemetry') {
        chunks.push(fr
          ? `**Télémétrie locale :**\n- **CPU :** ${d.cpuCores} cœurs · **RAM :** ${d.deviceMemoryGB} Go\n- **Mémoire :** ${d.memoryNodes} nœud(s) · **Missions (premier plan) :** ${d.activeMissions}`
          : `**Local Hardware Telemetry:**\n- **CPU:** ${d.cpuCores} cores · **RAM:** ${d.deviceMemoryGB} GB\n- **Memory:** ${d.memoryNodes} node(s) · **Missions (foreground):** ${d.activeMissions}`);
      } else if (r.tool === 'memory.save') {
        chunks.push(fr ? `**Mémorisé** (\`${d.id}\`) : ${d.title}` : `**Saved to memory** (\`${d.id}\`): ${d.title}`);
      } else if (r.tool === 'math.eval') {
        chunks.push(fr ? `**Résultat exact :** \`${d.expression}\` = **${d.result}**` : `**Exact result:** \`${d.expression}\` = **${d.result}**`);
      }
    }

    // 3.1 Builtin Workflow Playbooks (`workflow:<id>`)
    if (!chunks.length) {
      const wfMatch = String(prompt || '').match(/^workflow\s*:\s*([a-z0-9-]+)$/i);
      if (wfMatch) {
        chunks.push(this.#runBuiltinWorkflow(wfMatch[1].toLowerCase(), fr));
      }
    }

    // 3.2 Standalone Notes Vault CRUD
    if (!chunks.length) {
      const noteCreate = String(prompt || '').match(/^(?:save note|note)\s*:\s*(.+)$/i);
      const noteList = /^(?:list notes|show notes|affiche mes notes|liste des notes)$/i.test(low);
      const noteRead = String(prompt || '').match(/^(?:read note|open note|lire note|affiche note)\s+(.+)$/i);
      const noteDel = String(prompt || '').match(/^(?:delete note|remove note|supprime note|efface note)\s+(.+)$/i);

      if (noteCreate) {
        const rawBody = noteCreate[1].trim();
        const colonIdx = rawBody.indexOf('::');
        const noteName = colonIdx > 0 ? rawBody.slice(0, colonIdx).trim() : rawBody.slice(0, 36);
        const noteBody = colonIdx > 0 ? rawBody.slice(colonIdx + 2).trim() : rawBody;
        const saved = this.saveNote(noteName, noteBody);
        this.remember({ kind: 'note', title: saved.name, content: saved.content, tags: ['note'] });
        chunks.push(fr ? `**Note enregistrée :** \`${saved.name}\`` : `**Note saved:** \`${saved.name}\``);
      } else if (noteList) {
        const list = this.listNotes();
        chunks.push(list.length
          ? (fr ? '**Notes enregistrées :**\n\n' : '**Saved Notes:**\n\n') + list.map((n) => `- \`${n.name}\` — ${n.content.slice(0, 90)}`).join('\n')
          : (fr ? 'Aucune note enregistrée. Utilisez `note: contenu` pour en créer une.' : 'No saved notes yet. Use `note: content` to create one.'));
      } else if (noteRead) {
        const found = this.getNote(noteRead[1].trim());
        chunks.push(found
          ? `**Note \`${found.name}\`**\n\n${found.content}`
          : (fr ? `Note introuvable : \`${noteRead[1].trim()}\`.` : `Note not found: \`${noteRead[1].trim()}\`.`));
      } else if (noteDel) {
        const ok = this.deleteNote(noteDel[1].trim());
        chunks.push(ok
          ? (fr ? `**Note supprimée :** \`${noteDel[1].trim()}\`` : `**Note deleted:** \`${noteDel[1].trim()}\``)
          : (fr ? `Note introuvable : \`${noteDel[1].trim()}\`.` : `Note not found: \`${noteDel[1].trim()}\`.`));
      }
    }

    // 3.3 Explicit Memory Recall & Listing
    if (!chunks.length && /^(?:what do you remember|search memory|show memory|list memory|affiche ma m[eé]moire|cherche dans la m[eé]moire|qu'as[- ]tu m[eé]moris[eé])/i.test(low)) {
      const q = String(prompt || '').replace(/^(?:what do you remember(?:\s+about)?|search memory(?:\s+for)?|show memory|list memory|affiche ma m[eé]moire|cherche dans la m[eé]moire|qu'as[- ]tu m[eé]moris[eé])\s*:?\s*/i, '').trim();
      const hits = q ? this.searchMemory(q, 6) : this.memory.slice(0, 6);
      chunks.push(hits.length
        ? (fr ? '**Mémoire locale MAJORIS :**\n\n' : '**MAJORIS Local Memory:**\n\n') + hits.map((h) => `- **${h.title}** (\`${h.kind}\`) — ${h.content.slice(0, 120)}`).join('\n')
        : (fr ? 'Aucun nœud correspondant en mémoire locale.' : 'No matching entries found in local memory.'));
    }

    // 3.4 World Clock & Date
    if (!chunks.length && /\b(time|clock|date|heure|quel jour)\b/i.test(low)) {
      const matchedCity = Object.keys(CITY_TZ).find((c) => low.includes(c));
      const tz = matchedCity ? CITY_TZ[matchedCity] : Intl.DateTimeFormat().resolvedOptions().timeZone;
      const nowDate = new Date(this._now());
      const fmt = new Intl.DateTimeFormat(fr ? 'fr-FR' : 'en-GB', { timeZone: tz, dateStyle: 'full', timeStyle: 'medium' }).format(nowDate);
      const label = matchedCity ? matchedCity.replace(/\b\w/g, (c) => c.toUpperCase()) : tz;
      chunks.push(fr ? `**Horloge (${label}) :** ${fmt}` : `**World Clock (${label}):** ${fmt}`);
    }

    // 3.5 Live Weather (Open-Meteo CORS)
    if (!chunks.length) {
      const wxMatch = String(prompt || '').match(/(?:weather|forecast|temperature|m[eé]t[eé]o|temp[eé]rature)\s+(?:in|at|for|[àa]|de|d')?\s*([a-zA-Z\u00C0-\u024F\s'-]{2,40})/i);
      if (wxMatch) {
        const city = wxMatch[1].replace(/[?!.]+$/g, '').trim();
        onTrace?.({ phase: 'tool.call', tool: 'live.weather', args: { city }, rationale: `Querying Open-Meteo live forecast for ${city}` });
        const wxMd = await this.liveWeather(city, resolvedLang, { signal });
        if (wxMd) {
          chunks.push(wxMd);
          onTrace?.({ phase: 'tool.result', tool: 'live.weather', ok: true, durationMs: Math.round((typeof performance !== 'undefined' ? performance.now() : this._now()) - t0) });
        } else {
          chunks.push(fr
            ? `Impossible de récupérer la météo en direct pour **${city}** (hors ligne ou ville introuvable).`
            : `Unable to fetch live weather for **${city}** (offline or location unavailable).`);
        }
      }
    }

    // 3.6 Scientific Units & Live FX (Frankfurter CORS)
    if (!chunks.length) {
      const convMatch = String(prompt || '').match(/(?:convert(?:is)?\s+)?(-?\d+(?:[.,]\d+)?)\s*([a-zA-Z°/]{1,6})\s+(?:to|in|en|vers)\s+([a-zA-Z°/]{1,6})\b/i);
      if (convMatch) {
        const val = parseFloat(convMatch[1].replace(',', '.'));
        const from = convMatch[2];
        const to = convMatch[3];
        const unitRes = convertUnit(val, from, to);
        if (unitRes) {
          chunks.push(fr
            ? `**Conversion exacte :** ${val} ${from} = **${unitRes.value.toFixed(4).replace(/\.?0+$/, '')} ${unitRes.unit}**`
            : `**Exact conversion:** ${val} ${from} = **${unitRes.value.toFixed(4).replace(/\.?0+$/, '')} ${unitRes.unit}**`);
        } else if (/^[a-z]{3}$/i.test(from) && /^[a-z]{3}$/i.test(to) && this._fetch) {
          const composed = this.#composeSignal(signal, 5000);
          try {
            const fx = await this._fetch(
              `https://api.frankfurter.app/latest?amount=${val}&from=${from.toUpperCase()}&to=${to.toUpperCase()}`,
              { signal: composed.signal },
            );
            if (fx.ok) {
              const j = await fx.json();
              const out = j.rates?.[to.toUpperCase()];
              if (out !== undefined) {
                chunks.push(fr
                  ? `**Taux de change en direct (${j.date}) :** ${val} ${from.toUpperCase()} = **${out} ${to.toUpperCase()}**`
                  : `**Live FX rate (${j.date}):** ${val} ${from.toUpperCase()} = **${out} ${to.toUpperCase()}**`);
              }
            }
          } catch (err) {
            if (signal?.aborted || isAbortError(err)) throw createAbortError('FX request aborted');
          } finally {
            composed.cleanup();
          }
        }
      }
    }

    // 3.7 Web Crypto & Dev Utilities (UUID, Password, SHA-256, UTF-8 Base64, JSON format, Unix Timestamp)
    if (!chunks.length) {
      if (/\b(uuid|guid)\b/i.test(low)) {
        chunks.push(`**UUID v4:** \`${crypto.randomUUID()}\``);
      } else if (/(password|mot de passe)/i.test(low)) {
        const lenMatch = low.match(/\b(1[2-9]|[2-5][0-9]|6[0-4])\b/);
        const len = lenMatch ? Number(lenMatch[1]) : 24;
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*_-';
        const arr = new Uint32Array(len);
        crypto.getRandomValues(arr);
        const pwd = [...arr].map((n) => chars[n % chars.length]).join('');
        chunks.push(fr ? `**Mot de passe cryptographique (${len} car.) :** \`${pwd}\`` : `**Cryptographic password (${len} chars):** \`${pwd}\``);
      } else {
        const shaM = String(prompt || '').match(/^(?:sha-?256|hash)\s*:?\s+(.+)$/i);
        const b64dM = String(prompt || '').match(/^(?:base64\s+decode|decode\s+base64)\s+(.+)$/i);
        const b64eM = String(prompt || '').match(/^base64\s+(?:encode\s+)?(.+)$/i);
        const jsonM = String(prompt || '').match(/^(?:json|format json|validate json)\s*:?\s*([\s\S]+)$/i);
        const tsM = String(prompt || '').match(/^(?:timestamp|unix|epoch)\s*:?\s*(\d{10,13}|\d{4}-\d{2}-\d{2}T[\S]+)$/i);

        if (shaM) {
          chunks.push(`**SHA-256:** \`${await sha256Hex(shaM[1].trim())}\``);
        } else if (b64dM) {
          try {
            chunks.push(`**Base64 decoded:** \`${decodeBase64Utf8(b64dM[1].trim())}\``);
          } catch {
            chunks.push(fr ? 'Chaîne Base64 UTF-8 invalide.' : 'Invalid UTF-8 Base64 string.');
          }
        } else if (b64eM) {
          chunks.push(`**Base64 encoded:** \`${encodeBase64Utf8(b64eM[1].trim())}\``);
        } else if (jsonM) {
          try {
            const parsed = JSON.parse(jsonM[1].trim());
            chunks.push(`**Valid JSON:**\n\n\`\`\`json\n${JSON.stringify(parsed, null, 2)}\n\`\`\``);
          } catch (err) {
            chunks.push(`**Invalid JSON:** ${err.message}`);
          }
        } else if (tsM) {
          const v = tsM[1].trim();
          if (/^\d{10,13}$/.test(v)) {
            const ms = v.length === 10 ? Number(v) * 1000 : Number(v);
            chunks.push(`**Timestamp \`${v}\`:** \`${new Date(ms).toISOString()}\``);
          } else {
            const ms = Date.parse(v);
            chunks.push(Number.isFinite(ms)
              ? `**ISO \`${v}\`:** \`${Math.floor(ms / 1000)}\` (s) · \`${ms}\` (ms)`
              : 'Invalid ISO date string.');
          }
        }
      }
    }

    // 3.8 Greetings & Identity
    if (!chunks.length && /^(bonjour|salut|bonsoir|coucou|hello|hi|hey|yo|good morning|good evening)[\s!.,?]*$/i.test(low)) {
      chunks.push(fr
        ? `Bonjour. **MAJORIS 2.0** est opérationnel.\n\nPosez n'importe quelle question (voix ou texte), demandez la **météo**, l'**heure mondiale**, une **conversion**, un **hash SHA-256**, ou glissez **vos vidéos, liens YouTube, images et fichiers** sur le réacteur central.`
        : `Hello. **MAJORIS 2.0** is online.\n\nAsk anything by voice or text, check live **weather**, **world clock**, **FX/unit conversions**, **crypto utilities**, or drop **your own videos, YouTube links, images, and code** onto the cyan arc core.`);
    } else if (!chunks.length && /(qui es[- ]tu|who are you|what can you do|que peux[- ]tu faire|pr[eé]sente[- ]toi)/i.test(low)) {
      chunks.push(fr
        ? `Je suis **MAJORIS 2.0**, système d'intelligence autonome local :\n\n- **IA locale en streaming** : **Qwen 2.5 (WebGPU/WASM en Web Worker)** ou **Ollama / BYOK**.\n- **Voix humaine neuronale (EN/FR)** : **Piper VITS** en Worker avec Cache API local (zéro clé API) + **Kokoro-82M**.\n- **HUD spatial & X-Ray** : transparence réglable, zoom pincé, faisceau optique vers le noyau.\n- **Outils & utilitaires live** : télémétrie, météo, FX, crypto, notes, mémoire persistante et missions.`
        : `I am **MAJORIS 2.0**, a local-first autonomous AI OS:\n\n- **Streaming Local AI**: **Qwen 2.5 (WebGPU/WASM Web Worker)** or **Ollama / BYOK**.\n- **Human Neural Voice (EN/FR)**: Worker-isolated **Piper VITS** cached via Cache API (zero API key) + **Kokoro-82M**.\n- **Spatial X-Ray HUD**: adjustable dual-layer X-Ray peel, pinch zoom, optical tether to the arc core.\n- **Live utilities & tools**: telemetry, weather, FX, crypto, notes, persistent sessions, and missions.`);
    }

    // 3.9 ALWAYS Ground Directly on Active Artifact (Brittle Keyword Trigger Regex Removed!)
    if (!chunks.length && effectiveArt?.title) {
      chunks.push(this.#answerFromArtifact(prompt, effectiveArt, fr));
    }

    // 3.10 Strong Local Memory Grounding
    if (!chunks.length && memHits.length && memHits[0].score >= 2) {
      chunks.push(this.#answerFromTransposedMemory(prompt, memHits, fr));
    }

    // 3.11 Explicit Encyclopedic Lookup ONLY (with relevance verification) -> else Structured Helper
    if (!chunks.length) {
      const explicitEncyclopedic = /^(?:wikipedia\s+|who is\s+|who was\s+|what is\s+|define\s+|qui est\s+|qui [eé]tait\s+|qu'est[- ]ce que?\s+|c'est quoi\s+)/i.test(low);
      if (explicitEncyclopedic) {
        onTrace?.({ phase: 'tool.call', tool: 'knowledge.live', args: { query: prompt }, rationale: `Querying live ${resolvedLang.toUpperCase()} Wikipedia for "${cleanTopicQuery(prompt)}"` });
        const wiki = await this.liveWikipediaKnowledge(prompt, resolvedLang, { signal });
        if (wiki) {
          this.remember({ kind: 'research', title: wiki.title, content: wiki.extract, tags: ['knowledge', resolvedLang] });
          onTrace?.({ phase: 'tool.result', tool: 'knowledge.live', ok: true, durationMs: Math.round((typeof performance !== 'undefined' ? performance.now() : this._now()) - t0), output: { title: wiki.title } });
          const relatedLine = wiki.related.length
            ? (fr ? `\n\n**Sujets liés :** ${wiki.related.join(' · ')}` : `\n\n**Related topics:** ${wiki.related.join(' · ')}`)
            : '';
          chunks.push(`**${wiki.title}**\n\n${wiki.extract}${relatedLine}\n\n*Source: [${wiki.title}](${wiki.url})*`);
        }
      }

      if (!chunks.length) {
        chunks.push(this.#buildStructuredHelperResponse(prompt, persona, fr));
      }
    }

    const reply = chunks.join('\n\n');
    const durationMs = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : this._now()) - t0));
    onToken?.(reply, reply, 0);
    this.appendSessionMessage({ role: 'user', content: prompt });
    this.appendSessionMessage({ role: 'assistant', content: reply });
    onTrace?.({ phase: 'response', backend: 'majoris-local-brain', durationMs });
    return {
      lang: resolvedLang,
      persona,
      reply,
      toolResults,
      backend: 'majoris-local-brain',
      durationMs,
      tokPerSec: 0,
    };
  }
}

// Backwards-compatible alias for web/js/main.js
export { LocalBrain as BrowserBrain };

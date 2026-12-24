// MAJORIS 2.0 — 24/7 Autonomous Mission Scheduler (Interval, Cron, FS Watch, Threshold, Webhook, Backoff & Circuit Breaker).
// Zero external dependencies; Node.js 22+ built-in modules only.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const CRON_SHORTHANDS = {
  '@hourly': '0 * * * *',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@weekly': '0 0 * * 0',
  '@monthly': '0 0 1 * *',
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
};

const MONTH_NAMES = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

const DOW_NAMES = {
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
};

const VALID_TRIGGERS = new Set(['interval', 'cron', 'fs_watch', 'threshold', 'webhook']);
const VALID_METRICS = new Set(['cpuPct', 'memoryPct', 'diskPct']);
const VALID_OPERATORS = new Set(['>=', '>', '<=', '<']);

function parseCronValue(token, { min, max, names, isDow = false, isRangeEnd = false, rangeStart = 0 }) {
  const low = String(token || '').trim().toLowerCase();
  if (!low) throw new Error('Empty cron value.');
  if (names && Object.hasOwn(names, low)) {
    let val = names[low];
    if (isDow && isRangeEnd && low === 'sun' && rangeStart > 0) val = 7;
    return val;
  }
  if (!/^\d+$/.test(low)) {
    throw new Error(`Invalid cron token "${token}".`);
  }
  const num = Number(low);
  if (!Number.isSafeInteger(num) || num < min || num > max) {
    throw new Error(`Cron value ${num} out of bounds [${min}, ${max}].`);
  }
  return num;
}

function parseCronField(fieldStr, spec) {
  const trimmed = String(fieldStr || '').trim();
  if (!trimmed) throw new Error(`Empty cron field for ${spec.name}.`);

  const parts = trimmed.split(',');
  const values = new Set();

  for (const part of parts) {
    if (!part) throw new Error(`Empty segment in cron field "${fieldStr}".`);
    const slashParts = part.split('/');
    if (slashParts.length > 2) {
      throw new Error(`Multiple step delimiters in cron segment "${part}".`);
    }

    const base = slashParts[0];
    let step = 1;
    const hasStep = slashParts.length === 2;
    if (hasStep) {
      const stepStr = slashParts[1];
      if (!/^\d+$/.test(stepStr)) {
        throw new Error(`Invalid cron step "${stepStr}" in "${part}".`);
      }
      step = Number(stepStr);
      if (!Number.isSafeInteger(step) || step < 1) {
        throw new Error(`Cron step must be >= 1 in "${part}".`);
      }
    }

    let rangeStart;
    let rangeEnd;

    if (base === '*') {
      rangeStart = spec.min;
      rangeEnd = spec.max;
    } else if (base.includes('-')) {
      const dashParts = base.split('-');
      if (dashParts.length !== 2 || !dashParts[0] || !dashParts[1]) {
        throw new Error(`Invalid cron range "${base}".`);
      }
      rangeStart = parseCronValue(dashParts[0], spec);
      rangeEnd = parseCronValue(dashParts[1], { ...spec, isRangeEnd: true, rangeStart });
      if (rangeStart > rangeEnd) {
        throw new Error(`Inverted cron range "${base}" (${rangeStart} > ${rangeEnd}).`);
      }
    } else {
      const single = parseCronValue(base, spec);
      rangeStart = single;
      rangeEnd = hasStep ? spec.max : single;
    }

    for (let v = rangeStart; v <= rangeEnd; v += step) {
      const normalized = spec.isDow && v === 7 ? 0 : v;
      values.add(normalized);
    }
  }

  if (values.size === 0) {
    throw new Error(`Cron field "${fieldStr}" produced no matching values.`);
  }
  return values;
}

export function parseCron(expr) {
  if (typeof expr !== 'string' || !expr.trim()) {
    throw new Error('Cron expression must be a non-empty string.');
  }
  const rawTrimmed = expr.trim();
  const expanded = CRON_SHORTHANDS[rawTrimmed.toLowerCase()] || rawTrimmed;
  const fields = expanded.split(/\s+/);
  if (fields.length !== 5) {
    throw new Error(`Cron expression must have exactly 5 fields, got ${fields.length}: "${expr}".`);
  }

  const [minF, hourF, domF, monF, dowF] = fields;
  const minute = parseCronField(minF, { name: 'minute', min: 0, max: 59 });
  const hour = parseCronField(hourF, { name: 'hour', min: 0, max: 23 });
  const dom = parseCronField(domF, { name: 'dom', min: 1, max: 31 });
  const month = parseCronField(monF, { name: 'month', min: 1, max: 12, names: MONTH_NAMES });
  const dow = parseCronField(dowF, { name: 'dow', min: 0, max: 7, names: DOW_NAMES, isDow: true });

  return {
    expr: rawTrimmed,
    minute,
    hour,
    dom,
    month,
    dow,
    domWildcard: domF === '*',
    dowWildcard: dowF === '*',
  };
}

function matchesDay(parsed, date) {
  if (parsed.domWildcard && parsed.dowWildcard) return true;
  if (parsed.domWildcard) return parsed.dow.has(date.getDay());
  if (parsed.dowWildcard) return parsed.dom.has(date.getDate());
  return parsed.dom.has(date.getDate()) || parsed.dow.has(date.getDay());
}

export function matchesCron(parsed, date = new Date()) {
  const p = typeof parsed === 'string' ? parseCron(parsed) : parsed;
  if (!p || !p.minute) return false;
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return false;
  if (!p.minute.has(d.getMinutes())) return false;
  if (!p.hour.has(d.getHours())) return false;
  if (!p.month.has(d.getMonth() + 1)) return false;
  return matchesDay(p, d);
}

export function nextCronTime(parsed, afterMs = Date.now()) {
  const p = typeof parsed === 'string' ? parseCron(parsed) : parsed;
  const startMs = Math.floor(Number(afterMs) / 60_000) * 60_000 + 60_000;
  const limitMs = startMs + 4 * 366 * 86_400_000;
  const d = new Date(startMs);
  d.setSeconds(0, 0);

  while (d.getTime() <= limitMs) {
    if (!p.month.has(d.getMonth() + 1)) {
      d.setMonth(d.getMonth() + 1, 1);
      d.setHours(0, 0, 0, 0);
      continue;
    }
    if (!matchesDay(p, d)) {
      d.setDate(d.getDate() + 1);
      d.setHours(0, 0, 0, 0);
      continue;
    }
    if (!p.hour.has(d.getHours())) {
      d.setHours(d.getHours() + 1, 0, 0, 0);
      continue;
    }
    if (!p.minute.has(d.getMinutes())) {
      d.setMinutes(d.getMinutes() + 1, 0, 0);
      continue;
    }
    return d.getTime();
  }
  return null;
}

function localMinuteKey(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function extractMetricValue(tel, metric) {
  if (!tel || typeof tel !== 'object') return NaN;
  if (metric === 'cpuPct') return Number(tel.cpuPct);
  if (metric === 'memoryPct') return Number(tel.memoryPct);
  if (metric === 'diskPct') {
    if (typeof tel.diskPct === 'number') return tel.diskPct;
    if (typeof tel.disk?.pctNum === 'number') return tel.disk.pctNum;
    return parseFloat(String(tel.disk?.pct || ''));
  }
  return NaN;
}

function compareThreshold(value, operator, threshold) {
  if (!Number.isFinite(value) || !Number.isFinite(threshold)) return false;
  switch (operator) {
    case '>': return value > threshold;
    case '<=': return value <= threshold;
    case '<': return value < threshold;
    case '>=':
    default:
      return value >= threshold;
  }
}

function sha256Buf(str) {
  return crypto.createHash('sha256').update(String(str || ''), 'utf8').digest();
}

export class MissionScheduler {
  constructor(dataDirOrOpts = undefined, opts = {}) {
    let cfg = opts && typeof opts === 'object' ? { ...opts } : {};

    if (dataDirOrOpts !== null && typeof dataDirOrOpts === 'object') {
      // Legacy 1-arg object form: new MissionScheduler({ filePath, onRunMission, onEvent, ... })
      cfg = { ...dataDirOrOpts, ...cfg };
      if (cfg.filePath === '' || cfg.dataDir === '' || cfg.inMemory === true) {
        this.dataDir = null;
        this.filePath = null;
        this.runsLogPath = null;
      } else if (typeof cfg.filePath === 'string' && cfg.filePath.trim()) {
        this.filePath = path.resolve(cfg.filePath.trim());
        this.dataDir = path.dirname(this.filePath);
        this.runsLogPath = path.join(this.dataDir, 'mission-runs.jsonl');
      } else if (typeof cfg.dataDir === 'string' && cfg.dataDir.trim()) {
        this.dataDir = path.resolve(cfg.dataDir.trim());
        this.filePath = path.join(this.dataDir, 'missions.json');
        this.runsLogPath = path.join(this.dataDir, 'mission-runs.jsonl');
      } else {
        this.dataDir = path.join(os.homedir(), '.majoris');
        this.filePath = path.join(this.dataDir, 'missions.json');
        this.runsLogPath = path.join(this.dataDir, 'mission-runs.jsonl');
      }
    } else if (dataDirOrOpts === null || dataDirOrOpts === '' || dataDirOrOpts === false) {
      // Pure in-memory mode
      this.dataDir = null;
      this.filePath = null;
      this.runsLogPath = null;
    } else if (dataDirOrOpts === undefined) {
      // 0-arg default persistence
      this.dataDir = path.join(os.homedir(), '.majoris');
      this.filePath = path.join(this.dataDir, 'missions.json');
      this.runsLogPath = path.join(this.dataDir, 'mission-runs.jsonl');
    } else {
      // Explicit string path (either .json file or dataDir)
      const str = String(dataDirOrOpts).trim();
      const isJsonFile = str.toLowerCase().endsWith('.json') || (fs.existsSync(str) && fs.statSync(str).isFile());
      if (isJsonFile) {
        this.filePath = path.resolve(str);
        this.dataDir = path.dirname(this.filePath);
      } else {
        this.dataDir = path.resolve(str);
        this.filePath = path.join(this.dataDir, 'missions.json');
      }
      this.runsLogPath = path.join(this.dataDir, 'mission-runs.jsonl');
    }

    this.onRun = typeof cfg.onRun === 'function' ? cfg.onRun : (typeof cfg.onRunMission === 'function' ? cfg.onRunMission : null);
    this.onRunMission = this.onRun;
    this.onEvent = typeof cfg.onEvent === 'function' ? cfg.onEvent : null;
    this.onAlert = typeof cfg.onAlert === 'function' ? cfg.onAlert : null;
    this.getTelemetry = typeof cfg.getTelemetry === 'function' ? cfg.getTelemetry : null;
    this.workspaceRoot = cfg.workspaceRoot ? path.resolve(cfg.workspaceRoot) : process.cwd();
    this.policy = cfg.policy || null;

    this.maxConsecutiveErrors = Math.max(1, Number(cfg.maxConsecutiveErrors) || 5);
    this.baseBackoffMs = Math.max(10, Number(cfg.baseBackoffMs) || 5000);
    this.maxBackoffMs = Math.max(this.baseBackoffMs, Number(cfg.maxBackoffMs) || 300_000);

    this.missions = [];
    this.inFlight = new Set();
    this.watchers = new Map();
    this.timer = null;
    this._started = false;
    this._pollMs = 2000;
    this._lastTickAt = 0;
    this._thresholdBusy = false;
    this._memoryRunLog = [];

    this.load();
  }

  load() {
    if (!this.filePath) {
      this.missions = [];
      return;
    }
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (Array.isArray(raw.missions)) {
          this.missions = raw.missions.map((m) => this.#hydrateMission(m));
        }
      }
    } catch {
      this.missions = [];
    }
  }

  #hydrateMission(raw) {
    const trigger = VALID_TRIGGERS.has(raw?.trigger || raw?.triggerType)
      ? (raw.trigger || raw.triggerType)
      : 'interval';
    const intervalSec = Math.max(10, Number(raw?.intervalSec) || 300);
    return {
      id: raw?.id || `msn_${crypto.randomBytes(3).toString('hex')}`,
      name: String(raw?.name || raw?.prompt || 'Mission').slice(0, 64),
      prompt: String(raw?.prompt || ''),
      trigger,
      triggerType: trigger,
      intervalSec,
      cronExpr: raw?.cronExpr || '',
      watchPath: raw?.watchPath || '',
      debounceMs: Math.max(20, Number(raw?.debounceMs) || 300),
      metric: raw?.metric || '',
      threshold: typeof raw?.threshold === 'number' ? raw.threshold : null,
      operator: VALID_OPERATORS.has(raw?.operator) ? raw.operator : '>=',
      cooldownSec: Math.max(1, Number(raw?.cooldownSec) || 60),
      webhookUrl: String(raw?.webhookUrl || '').trim(),
      webhookSecret: String(raw?.webhookSecret || ''),
      enabled: raw?.enabled !== false,
      runCount: Number(raw?.runCount) || 0,
      errorCount: Number(raw?.errorCount) || 0,
      consecutiveErrors: Number(raw?.consecutiveErrors) || 0,
      circuitOpen: Boolean(raw?.circuitOpen),
      backoffUntil: raw?.backoffUntil ?? null,
      lastRunAt: raw?.lastRunAt ?? null,
      lastCronMinuteKey: raw?.lastCronMinuteKey ?? null,
      lastThresholdFiredAt: raw?.lastThresholdFiredAt ?? 0,
      nextRunAt: raw?.nextRunAt ?? null,
      lastSummary: String(raw?.lastSummary || 'Armed — awaiting next autonomous cycle'),
      history: Array.isArray(raw?.history) ? raw.history.slice(0, 12) : [],
      createdAt: raw?.createdAt || new Date().toISOString(),
      updatedAt: raw?.updatedAt || raw?.createdAt || new Date().toISOString(),
    };
  }

  save() {
    if (!this.filePath) return;
    const tmpPath = `${this.filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const payload = JSON.stringify(
        { version: 3, updatedAt: new Date().toISOString(), missions: this.missions },
        null,
        2
      );
      fs.writeFileSync(tmpPath, payload, 'utf8');
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch { /* ignore */ }
    }
  }

  #appendRunLog(record) {
    this._memoryRunLog.push(record);
    if (this._memoryRunLog.length > 500) {
      this._memoryRunLog.splice(0, this._memoryRunLog.length - 500);
    }
    if (!this.runsLogPath) return;
    try {
      fs.mkdirSync(path.dirname(this.runsLogPath), { recursive: true });
      fs.appendFileSync(this.runsLogPath, `${JSON.stringify(record)}\n`, 'utf8');
    } catch { /* non-fatal */ }
  }

  #inferTrigger(spec) {
    const explicit = spec.trigger || spec.triggerType;
    if (explicit) {
      if (!VALID_TRIGGERS.has(explicit)) {
        throw new Error(`Invalid mission trigger "${explicit}". Expected one of: ${[...VALID_TRIGGERS].join(', ')}.`);
      }
      return explicit;
    }
    if (spec.cronExpr) return 'cron';
    if (spec.watchPath) return 'fs_watch';
    if (spec.metric) return 'threshold';
    if (spec.webhookSecret !== undefined && spec.intervalSec === undefined) return 'webhook';
    return 'interval';
  }

  #resolveWatchPath(watchPath) {
    const raw = String(watchPath || '').trim();
    if (!raw) throw new Error('watchPath is required for fs_watch mission.');
    if (this.policy) {
      return this.policy.checkPath(raw, { write: false });
    }
    return path.resolve(this.workspaceRoot, raw);
  }

  #validateAndNormalizeSpec(spec, existing = null) {
    const merged = existing ? { ...existing, ...spec } : { ...spec };
    const trigger = this.#inferTrigger(spec.trigger || spec.triggerType ? spec : merged);
    const now = Date.now();

    const webhookUrl = String(merged.webhookUrl || '').trim();
    if (webhookUrl && this.policy) {
      this.policy.checkUrl(webhookUrl);
    }

    const base = {
      name: String(merged.name || merged.prompt || 'Autonomous Mission').trim().slice(0, 64),
      prompt: String(merged.prompt || '').trim(),
      trigger,
      triggerType: trigger,
      intervalSec: Math.max(10, Number(merged.intervalSec) || 300),
      cronExpr: '',
      watchPath: '',
      debounceMs: Math.max(20, Number(merged.debounceMs) || 300),
      metric: '',
      threshold: null,
      operator: VALID_OPERATORS.has(merged.operator) ? merged.operator : '>=',
      cooldownSec: Math.max(1, Number(merged.cooldownSec) || 60),
      webhookUrl,
      webhookSecret: String(merged.webhookSecret || ''),
      nextRunAt: null,
    };

    if (trigger === 'interval') {
      base.nextRunAt = now + base.intervalSec * 1000;
    } else if (trigger === 'cron') {
      const parsed = parseCron(merged.cronExpr);
      base.cronExpr = parsed.expr;
      base.nextRunAt = nextCronTime(parsed, now);
    } else if (trigger === 'fs_watch') {
      base.watchPath = this.#resolveWatchPath(merged.watchPath);
      base.nextRunAt = null;
    } else if (trigger === 'threshold') {
      const metric = String(merged.metric || '').trim();
      if (!VALID_METRICS.has(metric)) {
        throw new Error(`Invalid threshold metric "${metric}". Expected one of: cpuPct, memoryPct, diskPct.`);
      }
      const thresholdVal = Number(merged.threshold);
      if (merged.threshold === undefined || merged.threshold === null || merged.threshold === '' || !Number.isFinite(thresholdVal)) {
        throw new Error('threshold must be a finite number for threshold missions.');
      }
      base.metric = metric;
      base.threshold = thresholdVal;
      base.nextRunAt = null;
    } else if (trigger === 'webhook') {
      base.nextRunAt = null;
    }

    return base;
  }

  list() {
    return this.missions;
  }

  get(id) {
    return this.missions.find((x) => x.id === id) || null;
  }

  create(spec = {}) {
    const normalized = this.#validateAndNormalizeSpec(spec);
    const nowIso = new Date().toISOString();
    const m = {
      id: `msn_${crypto.randomBytes(3).toString('hex')}`,
      ...normalized,
      enabled: spec.enabled !== undefined ? Boolean(spec.enabled) : true,
      runCount: 0,
      errorCount: 0,
      consecutiveErrors: 0,
      circuitOpen: false,
      backoffUntil: null,
      lastRunAt: null,
      lastCronMinuteKey: null,
      lastThresholdFiredAt: 0,
      lastSummary: 'Armed — awaiting next autonomous cycle',
      history: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.missions.unshift(m);
    this.save();
    if (this._started && m.enabled && m.trigger === 'fs_watch') {
      this.#attachWatcher(m);
    }
    this.onEvent?.({ type: 'mission.updated', mission: m });
    return m;
  }

  update(id, patch = {}) {
    const m = this.missions.find((x) => x.id === id);
    if (!m) return null;

    const prevEnabled = m.enabled;
    const normalized = this.#validateAndNormalizeSpec(patch, m);
    Object.assign(m, normalized);

    if (patch.enabled !== undefined) {
      m.enabled = Boolean(patch.enabled);
    }
    if (m.enabled && !prevEnabled) {
      m.circuitOpen = false;
      m.consecutiveErrors = 0;
      m.backoffUntil = null;
    }
    m.updatedAt = new Date().toISOString();

    this.#detachWatcher(m.id);
    if (this._started && m.enabled && m.trigger === 'fs_watch') {
      this.#attachWatcher(m);
    }

    this.save();
    this.onEvent?.({ type: 'mission.updated', mission: m });
    return m;
  }

  toggle(id, enabled = undefined) {
    const m = this.missions.find((x) => x.id === id);
    if (!m) return null;

    m.enabled = enabled !== undefined ? Boolean(enabled) : !m.enabled;
    m.updatedAt = new Date().toISOString();

    if (m.enabled) {
      m.circuitOpen = false;
      m.consecutiveErrors = 0;
      m.backoffUntil = null;
      const now = Date.now();
      if (m.trigger === 'interval') {
        m.nextRunAt = now + m.intervalSec * 1000;
      } else if (m.trigger === 'cron' && m.cronExpr) {
        m.nextRunAt = nextCronTime(parseCron(m.cronExpr), now);
      } else if (m.trigger === 'fs_watch' && this._started) {
        this.#attachWatcher(m);
      }
    } else {
      this.#detachWatcher(m.id);
    }

    this.save();
    this.onEvent?.({ type: 'mission.updated', mission: m });
    return m;
  }

  delete(id) {
    const before = this.missions.length;
    this.#detachWatcher(id);
    this.missions = this.missions.filter((x) => x.id !== id);
    const removed = this.missions.length !== before;
    if (removed) {
      this.save();
      this.onEvent?.({ type: 'mission.deleted', id });
    }
    return removed;
  }

  remove(id) {
    return this.delete(id);
  }

  verifyWebhookSecret(id, provided) {
    const m = this.missions.find((x) => x.id === id);
    if (!m) return false;
    if (!m.webhookSecret) return true;
    const expectedHash = sha256Buf(m.webhookSecret);
    const providedHash = sha256Buf(String(provided || ''));
    return crypto.timingSafeEqual(expectedHash, providedHash);
  }

  async triggerWebhook(id, { secret = '', payload = null } = {}) {
    const m = this.missions.find((x) => x.id === id);
    if (!m) return null;
    if (m.webhookSecret && !this.verifyWebhookSecret(id, secret)) {
      throw new Error('Invalid webhook secret.');
    }
    return this.triggerNow(id, { trigger: 'webhook', payload });
  }

  #computeBaseNextRun(m, now) {
    if (m.trigger === 'interval') return now + m.intervalSec * 1000;
    if (m.trigger === 'cron' && m.cronExpr) {
      try {
        return nextCronTime(parseCron(m.cronExpr), now);
      } catch {
        return null;
      }
    }
    return null;
  }

  async triggerNow(id, payload = null) {
    const m = this.missions.find((x) => x.id === id);
    if (!m || !this.onRun) return null;

    if (this.inFlight.has(m.id)) {
      this.onEvent?.({ type: 'mission.skipped', id: m.id, name: m.name, reason: 'in_flight' });
      return { ...m, skipped: true, reason: 'in_flight' };
    }

    this.inFlight.add(m.id);
    const t0 = Date.now();
    this.onEvent?.({ type: 'mission.running', id: m.id, name: m.name, trigger: m.trigger });

    try {
      const result = await this.onRun(m, payload);
      const durationMs = Date.now() - t0;
      const now = Date.now();
      const nowIso = new Date(now).toISOString();

      m.runCount = (m.runCount || 0) + 1;
      m.consecutiveErrors = 0;
      m.circuitOpen = false;
      m.backoffUntil = null;
      m.lastRunAt = nowIso;
      m.updatedAt = nowIso;
      m.nextRunAt = this.#computeBaseNextRun(m, now);

      const rawReply = typeof result === 'string'
        ? result
        : (result?.reply || result?.summary || 'Cycle completed');
      const fullSummary = String(rawReply).slice(0, 2000);
      m.lastSummary = fullSummary.slice(0, 260);

      m.history.unshift({ at: nowIso, durationMs, ok: true, summary: m.lastSummary });
      if (m.history.length > 12) m.history.length = 12;

      this.#appendRunLog({
        missionId: m.id,
        name: m.name,
        trigger: m.trigger,
        at: nowIso,
        durationMs,
        ok: true,
        summary: fullSummary,
        payload: payload ?? undefined,
      });

      this.save();
      this.onEvent?.({ type: 'mission.completed', mission: m });

      if (m.webhookUrl && /^https?:\/\//i.test(m.webhookUrl)) {
        let allowed = true;
        if (this.policy) {
          try {
            this.policy.checkUrl(m.webhookUrl);
          } catch {
            allowed = false;
          }
        }
        if (allowed) {
          fetch(m.webhookUrl, {
            method: 'POST',
            redirect: 'manual',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              source: 'majoris-2',
              missionId: m.id,
              name: m.name,
              runCount: m.runCount,
              summary: m.lastSummary,
              at: m.lastRunAt,
            }),
            signal: AbortSignal.timeout(5000),
          }).catch(() => {});
        }
      }

      return m;
    } catch (err) {
      const durationMs = Date.now() - t0;
      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      const errMsg = err?.message || String(err);

      m.errorCount = (m.errorCount || 0) + 1;
      m.consecutiveErrors = (m.consecutiveErrors || 0) + 1;
      m.lastRunAt = nowIso;
      m.updatedAt = nowIso;
      m.lastSummary = `Error: ${errMsg}`.slice(0, 260);

      const backoffMs = Math.min(this.maxBackoffMs, this.baseBackoffMs * (2 ** (m.consecutiveErrors - 1)));
      m.backoffUntil = now + backoffMs;

      if (m.consecutiveErrors >= this.maxConsecutiveErrors) {
        m.circuitOpen = true;
        m.enabled = false;
        m.nextRunAt = null;
        this.#detachWatcher(m.id);

        const alertPayload = {
          type: 'mission.circuit_open',
          missionId: m.id,
          name: m.name,
          consecutiveErrors: m.consecutiveErrors,
          error: errMsg,
          at: nowIso,
        };
        this.onAlert?.(alertPayload);
        this.onEvent?.(alertPayload);
      } else {
        const baseNext = this.#computeBaseNextRun(m, now);
        m.nextRunAt = baseNext ? Math.max(baseNext, m.backoffUntil) : m.backoffUntil;
      }

      m.history.unshift({ at: nowIso, durationMs, ok: false, summary: m.lastSummary });
      if (m.history.length > 12) m.history.length = 12;

      this.#appendRunLog({
        missionId: m.id,
        name: m.name,
        trigger: m.trigger,
        at: nowIso,
        durationMs,
        ok: false,
        error: errMsg,
        summary: m.lastSummary,
        consecutiveErrors: m.consecutiveErrors,
        circuitOpen: m.circuitOpen,
      });

      this.save();
      this.onEvent?.({ type: 'mission.completed', mission: m });
      return m;
    } finally {
      this.inFlight.delete(m.id);
    }
  }

  getRunHistory(id = null, limit = 25) {
    const cap = Math.max(1, Number(limit) || 25);
    let records = [];

    if (this.runsLogPath && fs.existsSync(this.runsLogPath)) {
      try {
        const raw = fs.readFileSync(this.runsLogPath, 'utf8');
        for (const line of raw.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            records.push(JSON.parse(trimmed));
          } catch {
            // Skip partial or corrupt tail line safely
          }
        }
      } catch {
        records = [...this._memoryRunLog];
      }
    } else {
      records = [...this._memoryRunLog];
    }

    if (id) {
      records = records.filter((r) => r.missionId === id);
    }
    return records.reverse().slice(0, cap);
  }

  #coalesceStale(now) {
    let changed = false;
    for (const m of this.missions) {
      if (!m.enabled || m.circuitOpen) continue;

      if (m.trigger === 'interval') {
        const staleThreshold = now - m.intervalSec * 1000;
        if (!m.nextRunAt || m.nextRunAt < staleThreshold) {
          const rescheduled = now + m.intervalSec * 1000;
          m.nextRunAt = m.backoffUntil ? Math.max(rescheduled, m.backoffUntil) : rescheduled;
          changed = true;
          this.onEvent?.({ type: 'mission.coalesced', id: m.id, name: m.name, nextRunAt: m.nextRunAt });
        }
      } else if (m.trigger === 'cron' && m.cronExpr) {
        if (m.nextRunAt && m.nextRunAt < now - 60_000) {
          try {
            const nextTs = nextCronTime(parseCron(m.cronExpr), now);
            m.nextRunAt = m.backoffUntil && nextTs ? Math.max(nextTs, m.backoffUntil) : nextTs;
            changed = true;
            this.onEvent?.({ type: 'mission.coalesced', id: m.id, name: m.name, nextRunAt: m.nextRunAt });
          } catch { /* ignore invalid cron */ }
        }
      }
    }
    if (changed) this.save();
  }

  #attachWatcher(m) {
    this.#detachWatcher(m.id);
    if (!this._started || !m.enabled || m.circuitOpen || m.trigger !== 'fs_watch' || !m.watchPath) return;

    let resolvedPath;
    try {
      resolvedPath = this.#resolveWatchPath(m.watchPath);
    } catch (err) {
      const payload = { type: 'mission.watch_error', id: m.id, error: err.message };
      this.onAlert?.(payload);
      this.onEvent?.(payload);
      return;
    }

    try {
      const entry = {
        watcher: null,
        watchPath: resolvedPath,
        debounceTimer: null,
        pendingFiles: new Set(),
      };

      const watcher = fs.watch(resolvedPath, { persistent: false }, (eventType, filename) => {
        if (!this._started || !m.enabled || m.circuitOpen) return;
        const name = filename ? String(filename) : String(eventType || 'change');
        if (/\.tmp\.\d+\./.test(name) || name === '.git') return;

        entry.pendingFiles.add(name);
        if (entry.debounceTimer) {
          clearTimeout(entry.debounceTimer);
          entry.debounceTimer = null;
        }

        entry.debounceTimer = setTimeout(() => {
          entry.debounceTimer = null;
          if (!this._started || !m.enabled || m.circuitOpen) return;
          const files = [...entry.pendingFiles];
          entry.pendingFiles.clear();
          this.triggerNow(m.id, { trigger: 'fs_watch', watchPath: resolvedPath, files });
        }, m.debounceMs);
        entry.debounceTimer.unref?.();
      });

      watcher.on('error', (err) => {
        this.#detachWatcher(m.id);
        const payload = { type: 'mission.watch_error', id: m.id, error: err?.message || String(err) };
        this.onAlert?.(payload);
        this.onEvent?.(payload);
      });

      entry.watcher = watcher;
      this.watchers.set(m.id, entry);
    } catch (err) {
      const payload = { type: 'mission.watch_error', id: m.id, error: err?.message || String(err) };
      this.onAlert?.(payload);
      this.onEvent?.(payload);
    }
  }

  #detachWatcher(id) {
    const entry = this.watchers.get(id);
    if (!entry) return;
    if (entry.debounceTimer) {
      clearTimeout(entry.debounceTimer);
      entry.debounceTimer = null;
    }
    try {
      entry.watcher?.close();
    } catch { /* ignore */ }
    this.watchers.delete(id);
  }

  #tick() {
    if (!this._started) return;
    const now = Date.now();
    if (this._lastTickAt > 0 && now - this._lastTickAt > Math.max(this._pollMs * 5, 30_000)) {
      this.#coalesceStale(now);
    }
    this._lastTickAt = now;

    const thresholdCandidates = [];

    for (const m of this.missions) {
      if (!m.enabled || m.circuitOpen) continue;
      if (m.backoffUntil && now < m.backoffUntil) continue;
      if (this.inFlight.has(m.id)) continue;

      if (m.trigger === 'interval') {
        if (m.nextRunAt && now >= m.nextRunAt) {
          m.nextRunAt = now + m.intervalSec * 1000;
          this.triggerNow(m.id, { trigger: 'interval' });
        }
      } else if (m.trigger === 'cron' && m.cronExpr) {
        const minKey = localMinuteKey(now);
        if (m.lastCronMinuteKey !== minKey && matchesCron(m.cronExpr, now)) {
          m.lastCronMinuteKey = minKey;
          try {
            m.nextRunAt = nextCronTime(parseCron(m.cronExpr), now);
          } catch {
            m.nextRunAt = null;
          }
          this.triggerNow(m.id, { trigger: 'cron', minuteKey: minKey });
        }
      } else if (m.trigger === 'threshold') {
        const cooldownMs = Math.max(1, Number(m.cooldownSec) || 60) * 1000;
        if (now - (m.lastThresholdFiredAt || 0) >= cooldownMs) {
          thresholdCandidates.push(m);
        }
      }
    }

    if (thresholdCandidates.length > 0 && this.getTelemetry && !this._thresholdBusy) {
      this._thresholdBusy = true;
      Promise.resolve()
        .then(() => this.getTelemetry())
        .then((tel) => {
          if (!this._started || !tel) return;
          const evalNow = Date.now();
          for (const m of thresholdCandidates) {
            if (!m.enabled || m.circuitOpen || this.inFlight.has(m.id)) continue;
            const cooldownMs = Math.max(1, Number(m.cooldownSec) || 60) * 1000;
            if (evalNow - (m.lastThresholdFiredAt || 0) < cooldownMs) continue;
            const value = extractMetricValue(tel, m.metric);
            if (compareThreshold(value, m.operator, m.threshold)) {
              m.lastThresholdFiredAt = evalNow;
              const alertPayload = {
                type: 'mission.threshold',
                mission: m,
                missionId: m.id,
                metric: m.metric,
                value,
                operator: m.operator,
                threshold: m.threshold,
                at: new Date(evalNow).toISOString(),
              };
              this.onAlert?.(alertPayload);
              this.onEvent?.(alertPayload);
              this.triggerNow(m.id, {
                trigger: 'threshold',
                metric: m.metric,
                value,
                operator: m.operator,
                threshold: m.threshold,
              });
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          this._thresholdBusy = false;
        });
    }
  }

  async checkThresholds() {
    if (!this.getTelemetry || this._thresholdBusy) return 0;
    const now = Date.now();
    const candidates = this.missions.filter((m) => {
      if (!m.enabled || m.circuitOpen || m.trigger !== 'threshold') return false;
      const cooldownMs = Math.max(1, Number(m.cooldownSec) || 60) * 1000;
      return now - (m.lastThresholdFiredAt || 0) >= cooldownMs;
    });
    if (!candidates.length) return 0;
    this._thresholdBusy = true;
    let fired = 0;
    try {
      const tel = await this.getTelemetry();
      if (!tel) return 0;
      const evalNow = Date.now();
      for (const m of candidates) {
        const cooldownMs = Math.max(1, Number(m.cooldownSec) || 60) * 1000;
        if (evalNow - (m.lastThresholdFiredAt || 0) < cooldownMs) continue;
        const value = extractMetricValue(tel, m.metric);
        if (compareThreshold(value, m.operator, m.threshold)) {
          m.lastThresholdFiredAt = evalNow;
          fired += 1;
          const alertPayload = {
            type: 'mission.threshold',
            mission: m,
            missionId: m.id,
            metric: m.metric,
            value,
            operator: m.operator,
            threshold: m.threshold,
            at: new Date(evalNow).toISOString(),
          };
          if (this.onAlert) {
            await this.onAlert(alertPayload);
            this.onEvent?.(alertPayload);
          } else {
            this.onEvent?.(alertPayload);
            await this.triggerNow(m.id, {
              trigger: 'threshold',
              metric: m.metric,
              value,
              operator: m.operator,
              threshold: m.threshold,
            });
          }
        }
      }
      if (fired > 0) this.save();
    } finally {
      this._thresholdBusy = false;
    }
    return fired;
  }

  start(pollMs = 2000) {
    if (this._started) return;
    this._started = true;
    this._pollMs = Math.max(50, Number(pollMs) || 2000);
    this._lastTickAt = Date.now();

    this.#coalesceStale(this._lastTickAt);

    for (const m of this.missions) {
      if (m.enabled && !m.circuitOpen && m.trigger === 'fs_watch') {
        this.#attachWatcher(m);
      }
    }

    this.timer = setInterval(() => this.#tick(), this._pollMs);
    this.timer.unref?.();
  }

  stop() {
    this._started = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const id of [...this.watchers.keys()]) {
      this.#detachWatcher(id);
    }
  }
}

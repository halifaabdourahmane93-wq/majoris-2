// MAJORIS 2.0 — 24/7 Autonomous Background Mission Scheduler (zero dependencies).
// Runs persistent recurring missions around the clock, logs full glass-box traces,
// and broadcasts real-time updates to all connected Desktop & Mobile HUDs via SSE.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export class MissionScheduler {
  constructor({ filePath = null, onRunMission = null, onEvent = null } = {}) {
    this.filePath = filePath ?? path.join(os.homedir(), '.majoris', 'missions.json');
    this.onRunMission = onRunMission;
    this.onEvent = onEvent;
    this.missions = [];
    this.timer = null;
    this.load();
  }

  load() {
    try {
      if (this.filePath && fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (Array.isArray(raw.missions)) this.missions = raw.missions;
      }
    } catch {
      this.missions = [];
    }
  }

  save() {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify({ version: 2, missions: this.missions }, null, 2));
    } catch { /* ignore */ }
  }

  create({ name, prompt, intervalSec = 300, enabled = true, webhookUrl = '' }) {
    const sec = Math.max(10, Number(intervalSec) || 300);
    const now = Date.now();
    const m = {
      id: `msn_${crypto.randomBytes(3).toString('hex')}`,
      name: name || prompt.slice(0, 42),
      prompt,
      intervalSec: sec,
      webhookUrl: String(webhookUrl || '').trim(),
      enabled: Boolean(enabled),
      runCount: 0,
      lastRunAt: null,
      nextRunAt: now + sec * 1000,
      lastSummary: 'Armed — awaiting next autonomous cycle',
      history: [],
      createdAt: new Date().toISOString(),
    };
    this.missions.unshift(m);
    this.save();
    this.onEvent?.({ type: 'mission.updated', mission: m });
    return m;
  }

  toggle(id, enabled) {
    const m = this.missions.find((x) => x.id === id);
    if (!m) return null;
    m.enabled = enabled ?? !m.enabled;
    if (m.enabled) m.nextRunAt = Date.now() + m.intervalSec * 1000;
    this.save();
    this.onEvent?.({ type: 'mission.updated', mission: m });
    return m;
  }

  remove(id) {
    const before = this.missions.length;
    this.missions = this.missions.filter((x) => x.id !== id);
    if (this.missions.length !== before) {
      this.save();
      this.onEvent?.({ type: 'mission.deleted', id });
    }
    return this.missions.length !== before;
  }

  list() {
    return this.missions;
  }

  async triggerNow(id) {
    const m = this.missions.find((x) => x.id === id);
    if (!m || !this.onRunMission) return null;
    const t0 = Date.now();
    this.onEvent?.({ type: 'mission.running', id: m.id, name: m.name });
    try {
      const result = await this.onRunMission(m);
      m.runCount++;
      m.lastRunAt = new Date().toISOString();
      m.nextRunAt = Date.now() + m.intervalSec * 1000;
      m.lastSummary = String(result?.reply || 'Cycle completed').slice(0, 260);
      m.history.unshift({ at: m.lastRunAt, durationMs: Date.now() - t0, ok: true, summary: m.lastSummary });
      if (m.history.length > 12) m.history.length = 12;
      this.save();
      this.onEvent?.({ type: 'mission.completed', mission: m });
      if (m.webhookUrl && /^https?:\/\//i.test(m.webhookUrl)) {
        fetch(m.webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ source: 'majoris-2', missionId: m.id, name: m.name, runCount: m.runCount, summary: m.lastSummary, at: m.lastRunAt }),
          signal: AbortSignal.timeout(5000),
        }).catch(() => {});
      }
      return m;
    } catch (err) {
      m.lastRunAt = new Date().toISOString();
      m.nextRunAt = Date.now() + m.intervalSec * 1000;
      m.lastSummary = `Error: ${err.message}`;
      m.history.unshift({ at: m.lastRunAt, durationMs: Date.now() - t0, ok: false, summary: m.lastSummary });
      if (m.history.length > 12) m.history.length = 12;
      this.save();
      this.onEvent?.({ type: 'mission.completed', mission: m });
      return m;
    }
  }

  start(pollMs = 2000) {
    if (this.timer) return;
    this.timer = setInterval(() => {
      const now = Date.now();
      for (const m of this.missions) {
        if (m.enabled && m.nextRunAt && now >= m.nextRunAt) {
          m.nextRunAt = now + m.intervalSec * 1000; // prevent overlapping runs
          this.triggerNow(m.id);
        }
      }
    }, pollMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

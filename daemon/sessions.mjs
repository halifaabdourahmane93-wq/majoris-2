// MAJORIS 2.0 — Persistent Multi-Turn Conversation Session Store.
// Zero-dependency atomic JSON persistence with session CRUD, branching/forking,
// message history windowing, and Markdown export.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const DEFAULT_DIR = path.join(os.homedir(), '.majoris');

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export class SessionStore {
  constructor(dataDirOrOpts = DEFAULT_DIR) {
    if (dataDirOrOpts && typeof dataDirOrOpts === 'object' && dataDirOrOpts.filePath) {
      this.filePath = path.resolve(dataDirOrOpts.filePath);
      this.dataDir = path.dirname(this.filePath);
    } else {
      this.dataDir = path.resolve(String(dataDirOrOpts || DEFAULT_DIR));
      this.filePath = path.join(this.dataDir, 'sessions.json');
    }
    this.sessions = [];
    this.#load();
  }

  #load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (Array.isArray(parsed)) this.sessions = parsed;
        else if (Array.isArray(parsed?.sessions)) this.sessions = parsed.sessions;
      }
    } catch {
      this.sessions = [];
    }
  }

  #save() {
    atomicWriteJson(this.filePath, { version: 2, sessions: this.sessions });
  }

  list({ limit = 100 } = {}) {
    return [...this.sessions]
      .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)))
      .slice(0, Math.max(1, Number(limit) || 100))
      .map((s) => ({
        id: s.id,
        title: s.title,
        persona: s.persona || 'core',
        lang: s.lang || 'auto',
        messageCount: Array.isArray(s.messages) ? s.messages.length : 0,
        parentSessionId: s.parentSessionId || null,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      }));
  }

  get(id) {
    return this.sessions.find((s) => s.id === id) || null;
  }

  create({ id = null, title = 'New Session', persona = 'core', lang = 'auto', parentSessionId = null, messages = [] } = {}) {
    const now = new Date().toISOString();
    const session = {
      id: id || `sess_${crypto.randomBytes(5).toString('hex')}`,
      title: String(title || 'New Session').trim().slice(0, 120) || 'New Session',
      persona: String(persona || 'core'),
      lang: String(lang || 'auto'),
      parentSessionId: parentSessionId || null,
      createdAt: now,
      updatedAt: now,
      messages: Array.isArray(messages) ? messages.map((m) => ({ ...m })) : [],
    };
    this.sessions.unshift(session);
    this.#save();
    return session;
  }

  ensure(id, defaults = {}) {
    if (id) {
      const found = this.get(id);
      if (found) return found;
    }
    return this.create({ id: id || undefined, ...defaults });
  }

  appendMessage(sessionId, { role, content, meta = null, lang = null, provider = null, model = null, trace = null } = {}) {
    let session = this.get(sessionId);
    if (!session) {
      session = this.create({ id: sessionId, title: String(content || 'New Session').slice(0, 64) });
    }
    const now = new Date().toISOString();
    const msg = {
      id: `msg_${crypto.randomBytes(4).toString('hex')}`,
      role: role === 'assistant' || role === 'system' || role === 'tool' ? role : 'user',
      content: String(content ?? ''),
      ts: now,
      ...(lang ? { lang } : {}),
      ...(provider ? { provider } : {}),
      ...(model ? { model } : {}),
      ...(meta && typeof meta === 'object' ? { meta } : {}),
      ...(Array.isArray(trace) && trace.length ? { trace: trace.slice(0, 60) } : {}),
    };
    session.messages.push(msg);
    if (session.messages.length === 1 && msg.role === 'user' && (session.title === 'New Session' || !session.title)) {
      const firstLine = msg.content.replace(/\s+/g, ' ').trim();
      if (firstLine) session.title = firstLine.slice(0, 64);
    }
    session.updatedAt = now;
    // Cap per-session persisted history to 400 messages
    if (session.messages.length > 400) {
      session.messages = session.messages.slice(-400);
    }
    this.#save();
    return msg;
  }

  getHistoryWindow(sessionId, maxMessages = 16) {
    const session = this.get(sessionId);
    if (!session || !Array.isArray(session.messages)) return [];
    return session.messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-Math.max(1, maxMessages))
      .map((m) => ({ role: m.role, content: m.content }));
  }

  rename(sessionId, title) {
    const session = this.get(sessionId);
    if (!session) return null;
    session.title = String(title || '').trim().slice(0, 120) || session.title;
    session.updatedAt = new Date().toISOString();
    this.#save();
    return session;
  }

  fork(sessionId, { upToMessageId = null, title = '' } = {}) {
    const src = this.get(sessionId);
    if (!src) return null;
    let slice = src.messages;
    if (upToMessageId) {
      const idx = src.messages.findIndex((m) => m.id === upToMessageId);
      if (idx >= 0) slice = src.messages.slice(0, idx + 1);
    }
    return this.create({
      title: title || `${src.title} (fork)`,
      persona: src.persona,
      lang: src.lang,
      parentSessionId: src.id,
      messages: slice.map((m) => ({ ...m })),
    });
  }

  delete(sessionId) {
    const idx = this.sessions.findIndex((s) => s.id === sessionId);
    if (idx < 0) return false;
    this.sessions.splice(idx, 1);
    this.#save();
    return true;
  }

  exportMarkdown(sessionId) {
    const session = this.get(sessionId);
    if (!session) return null;
    const lines = [
      `# ${session.title}`,
      '',
      `- **Session ID:** \`${session.id}\``,
      `- **Persona:** ${session.persona}`,
      `- **Created:** ${session.createdAt}`,
      `- **Updated:** ${session.updatedAt}`,
      '',
      '---',
      '',
    ];
    for (const m of session.messages) {
      const heading = m.role === 'user' ? 'User' : m.role === 'assistant' ? 'MAJORIS 2.0' : m.role.toUpperCase();
      lines.push(`### ${heading} (${m.ts})`, '', m.content, '');
    }
    return lines.join('\n');
  }
}

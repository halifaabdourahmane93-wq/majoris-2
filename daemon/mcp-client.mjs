// MAJORIS 2.0 — External MCP Client Registry (HTTP Streamable + stdio Transports).
// Connects to external MCP servers and exposes their tools under mcp.<server>.<tool>.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const DEFAULT_DIR = path.join(os.homedir(), '.majoris');

function atomicWriteJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function sanitizeServerName(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);
}

class StdioMcpConnection {
  constructor({ command, args = [], env = null }) {
    this.command = command;
    this.args = Array.isArray(args) ? args : [];
    this.env = env;
    this.proc = null;
    this.seq = 0;
    this.pending = new Map();
    this.buf = '';
    this.initialized = false;
  }

  async ensureStarted() {
    if (this.proc && !this.proc.killed) return;
    this.proc = spawn(this.command, this.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: this.env ? { ...process.env, ...this.env } : process.env,
    });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => {
      this.buf += chunk;
      const lines = this.buf.split('\n');
      this.buf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed);
          const p = this.pending.get(msg.id);
          if (p) {
            this.pending.delete(msg.id);
            clearTimeout(p.timer);
            if (msg.error) p.reject(new Error(msg.error.message || 'MCP stdio error'));
            else p.resolve(msg.result);
          }
        } catch { /* ignore non-JSON line */ }
      }
    });
    this.proc.on('exit', () => {
      for (const [, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error('MCP stdio process exited'));
      }
      this.pending.clear();
      this.proc = null;
      this.initialized = false;
    });
    this.proc.on('error', (err) => {
      for (const [, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(err);
      }
      this.pending.clear();
    });
  }

  async request(method, params = {}, timeoutMs = 15000) {
    await this.ensureStarted();
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP stdio timeout: ${method}`));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  notify(method, params = {}) {
    if (!this.proc || this.proc.killed) return;
    try {
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
    } catch { /* ignore */ }
  }

  async ensureInitialized() {
    if (this.initialized) return;
    await this.request('initialize', {
      protocolVersion: '2025-03-26',
      clientInfo: { name: 'majoris-2', version: '2.2.0' },
      capabilities: {},
    });
    this.notify('notifications/initialized', {});
    this.initialized = true;
  }

  close() {
    if (this.proc) {
      try { this.proc.kill('SIGTERM'); } catch { /* ignore */ }
      this.proc = null;
      this.initialized = false;
    }
  }
}

export class McpClientRegistry {
  constructor(dataDir = DEFAULT_DIR) {
    this.filePath = path.join(path.resolve(String(dataDir || DEFAULT_DIR)), 'mcp-servers.json');
    this.servers = new Map(); // name -> config
    this.stdioConns = new Map(); // name -> StdioMcpConnection
    this.toolCache = new Map(); // name -> Array<toolDef>
    this.#load();
  }

  #load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        const list = Array.isArray(parsed) ? parsed : (parsed?.servers || []);
        for (const s of list) {
          const clean = sanitizeServerName(s?.name);
          if (clean) this.servers.set(clean, { ...s, name: clean });
        }
      }
    } catch {
      this.servers.clear();
    }
  }

  #save() {
    atomicWriteJson(this.filePath, { servers: [...this.servers.values()] });
  }

  listServers() {
    return [...this.servers.values()].map((s) => ({
      name: s.name,
      transport: s.transport,
      url: s.url || null,
      command: s.command || null,
      args: s.args || [],
      tools: (this.toolCache.get(s.name) || []).map((t) => ({
        name: `mcp.${s.name}.${t.name}`,
        remoteName: t.name,
        description: t.description || '',
      })),
    }));
  }

  async addServer(spec = {}) {
    const name = sanitizeServerName(spec.name);
    if (!name) throw new Error('Valid server name is required (a-z, 0-9, -, _).');
    const transport = spec.transport === 'stdio' || (!spec.url && spec.command) ? 'stdio' : 'http';
    if (transport === 'http') {
      if (!spec.url || !/^https?:\/\//i.test(spec.url)) {
        throw new Error('HTTP MCP server requires an http(s) URL.');
      }
    } else if (!spec.command) {
      throw new Error('stdio MCP server requires a command.');
    }

    const entry = {
      name,
      transport,
      ...(transport === 'http'
        ? { url: String(spec.url).trim(), headers: spec.headers && typeof spec.headers === 'object' ? spec.headers : {} }
        : { command: String(spec.command).trim(), args: Array.isArray(spec.args) ? spec.args.map(String) : [] }),
      addedAt: new Date().toISOString(),
    };
    this.servers.set(name, entry);
    this.#save();

    let tools = [];
    try {
      tools = await this.refreshServerTools(name);
    } catch (err) {
      return { server: entry, tools: [], warning: err.message };
    }
    return { server: entry, tools };
  }

  removeServer(name) {
    const clean = sanitizeServerName(name);
    if (!this.servers.has(clean)) return false;
    this.stdioConns.get(clean)?.close();
    this.stdioConns.delete(clean);
    this.toolCache.delete(clean);
    this.servers.delete(clean);
    this.#save();
    return true;
  }

  async #rpcHttp(server, method, params = {}, timeoutMs = 15000) {
    const res = await fetch(server.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(server.headers || {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: crypto.randomUUID(), method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`MCP HTTP ${res.status} from ${server.name}`);
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('text/event-stream')) {
      const txt = await res.text();
      for (const line of txt.split('\n')) {
        if (line.startsWith('data:')) {
          try {
            const j = JSON.parse(line.slice(5).trim());
            if (j.error) throw new Error(j.error.message || 'MCP error');
            return j.result;
          } catch { /* next line */ }
        }
      }
      throw new Error('Empty SSE response from MCP server');
    }
    const j = await res.json();
    if (j.error) throw new Error(j.error.message || 'MCP error');
    return j.result;
  }

  async refreshServerTools(name) {
    const clean = sanitizeServerName(name);
    const server = this.servers.get(clean);
    if (!server) throw new Error(`Unknown MCP server: ${name}`);

    let res;
    if (server.transport === 'stdio') {
      let conn = this.stdioConns.get(clean);
      if (!conn) {
        conn = new StdioMcpConnection(server);
        this.stdioConns.set(clean, conn);
      }
      await conn.ensureInitialized();
      res = await conn.request('tools/list', {});
    } else {
      await this.#rpcHttp(server, 'initialize', {
        protocolVersion: '2025-03-26',
        clientInfo: { name: 'majoris-2', version: '2.2.0' },
        capabilities: {},
      }).catch(() => null);
      res = await this.#rpcHttp(server, 'tools/list', {});
    }

    const list = Array.isArray(res?.tools) ? res.tools : [];
    this.toolCache.set(clean, list);
    return list.map((t) => ({
      name: `mcp.${clean}.${t.name}`,
      remoteName: t.name,
      description: t.description || '',
      inputSchema: t.inputSchema || { type: 'object', additionalProperties: true },
    }));
  }

  async listAllTools() {
    const out = [];
    for (const [name, list] of this.toolCache.entries()) {
      for (const t of list) {
        out.push({
          name: `mcp.${name}.${t.name}`,
          server: name,
          remoteName: t.name,
          description: t.description || `External MCP tool (${name})`,
          inputSchema: t.inputSchema || { type: 'object', additionalProperties: true },
          risk: 'confirm',
          readOnly: false,
        });
      }
    }
    return out;
  }

  async callTool(fullOrServer, maybeToolOrArgs, maybeArgs) {
    let serverName;
    let remoteName;
    let args;
    if (typeof maybeToolOrArgs === 'string') {
      serverName = sanitizeServerName(fullOrServer);
      remoteName = maybeToolOrArgs;
      args = maybeArgs || {};
    } else {
      const m = String(fullOrServer || '').match(/^mcp\.([^.]+)\.(.+)$/);
      if (!m) throw new Error(`Invalid external MCP tool name: ${fullOrServer}`);
      serverName = sanitizeServerName(m[1]);
      remoteName = m[2];
      args = maybeToolOrArgs || {};
    }

    const server = this.servers.get(serverName);
    if (!server) throw new Error(`MCP server not registered: ${serverName}`);

    if (server.transport === 'stdio') {
      let conn = this.stdioConns.get(serverName);
      if (!conn) {
        conn = new StdioMcpConnection(server);
        this.stdioConns.set(serverName, conn);
      }
      await conn.ensureInitialized();
      return conn.request('tools/call', { name: remoteName, arguments: args });
    }
    return this.#rpcHttp(server, 'tools/call', { name: remoteName, arguments: args });
  }

  closeAll() {
    for (const conn of this.stdioConns.values()) conn.close();
    this.stdioConns.clear();
  }
}

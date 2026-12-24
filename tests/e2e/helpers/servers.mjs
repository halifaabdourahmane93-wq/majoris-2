import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { E2E_DIR, REPO_ROOT, requireModule, requireExport } from './modules.mjs';
import { buildMinimalWav } from './fixtures.mjs';

// ---------------------------------------------------------------------------
// Global Lifecycle Cleanup Registry (Zero Temp Dir & Zero Orphan Leaks)
// ---------------------------------------------------------------------------
const tempDirs = new Set();
const trackedPids = new Set();
const trackedServers = new Set();

function killPidGroup(pid, signal = 'SIGKILL') {
  if (!pid || pid <= 0) return;
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      // Already exited
    }
  }
}

function emergencyCleanupSync() {
  for (const pid of [...trackedPids]) {
    killPidGroup(pid, 'SIGKILL');
    trackedPids.delete(pid);
  }
  for (const srv of [...trackedServers]) {
    try {
      srv.closeAllConnections?.();
      srv.close();
    } catch {
      // Ignore
    }
    trackedServers.delete(srv);
  }
  for (const dir of [...tempDirs]) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore
    }
    tempDirs.delete(dir);
  }
}

process.once('exit', emergencyCleanupSync);
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.once(sig, () => {
    emergencyCleanupSync();
    process.exit(sig === 'SIGINT' ? 130 : 143);
  });
}

/**
 * Create an isolated temporary directory tree for E2E execution.
 * Guaranteed cleaned up on cleanup() OR process exit/signal.
 */
export function createIsolatedEnv(prefix = 'majoris-e2e-') {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const dataDir = path.join(rootDir, 'data');
  const workspaceRoot = path.join(rootDir, 'workspace');
  const notesDir = path.join(dataDir, 'notes');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(workspaceRoot, { recursive: true });
  fs.mkdirSync(notesDir, { recursive: true });

  const memoryPath = path.join(dataDir, 'memory.json');
  const missionsPath = path.join(dataDir, 'missions.json');

  tempDirs.add(rootDir);
  let cleaned = false;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    tempDirs.delete(rootDir);
    try {
      fs.rmSync(rootDir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup
    }
  };

  return {
    rootDir,
    dataDir,
    workspaceRoot,
    notesDir,
    memoryPath,
    missionsPath,
    cleanup,
  };
}

export async function closeHttpServer(server) {
  if (!server) return;
  trackedServers.delete(server);
  try {
    server.closeIdleConnections?.();
    server.closeAllConnections?.();
  } catch {
    // Ignore
  }
  await new Promise((resolve) => {
    try {
      server.close(() => resolve());
    } catch {
      resolve();
    }
  });
}

async function listenEphemeral(server, host = '127.0.0.1') {
  trackedServers.add(server);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const addr = server.address();
  return {
    host: typeof addr === 'object' && addr ? addr.address : host,
    port: typeof addr === 'object' && addr ? addr.port : 0,
    url: `http://${host}:${addr.port}`,
  };
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({ raw, json: {} });
      try {
        resolve({ raw, json: JSON.parse(raw) });
      } catch {
        resolve({ raw, json: null });
      }
    });
    req.on('error', () => resolve({ raw: '', json: null }));
  });
}

export function stripAnsi(str) {
  return String(str).replace(/\x1b\[[0-9;]*m/g, '');
}

/**
 * Parse an NDJSON Fetch Response into an array of decoded JSON frames.
 */
export async function readNdjsonStream(response) {
  const text = await response.text();
  const frames = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    frames.push(JSON.parse(trimmed));
  }
  return frames;
}

// ---------------------------------------------------------------------------
// 1. Live Daemon Launchers (In-Process & Subprocess)
// ---------------------------------------------------------------------------

/**
 * Start MAJORIS daemon in-process on ephemeral port 0 with isolated temp dirs.
 * Compatible with both baseline and post-M1/M2 createMajorisServer signatures.
 */
export async function startDaemonInProcess(opts = {}) {
  const serverMod = await requireModule('daemon/server.mjs');
  const createMajorisServer = requireExport(serverMod, 'createMajorisServer', 'daemon/server.mjs');
  const env = createIsolatedEnv('majoris-e2e-daemon-');

  const savedEnv = {};
  const envOverrides = opts.envOverrides || {};
  for (const [k, v] of Object.entries(envOverrides)) {
    savedEnv[k] = Object.prototype.hasOwnProperty.call(process.env, k) ? process.env[k] : undefined;
    if (v === undefined || v === null) {
      delete process.env[k];
    } else {
      process.env[k] = String(v);
    }
  }

  let app;
  try {
    app = createMajorisServer({
      port: 0,
      host: opts.host || '127.0.0.1',
      workspaceRoot: opts.workspaceRoot || env.workspaceRoot,
      dataDir: opts.dataDir || env.dataDir,
      memoryPath: env.memoryPath,
      missionsPath: env.missionsPath,
      notesDir: env.notesDir,
      authToken: opts.authToken ?? '',
      lan: Boolean(opts.lan),
      autonomyMode: opts.autonomyMode || 'balanced',
      ...(opts.extraServerOpts || {}),
    });

    const info = await app.start();
    if (app.server) trackedServers.add(app.server);

    let effectiveToken = opts.authToken || '';
    const authFile = path.join(opts.dataDir || env.dataDir, 'auth.json');
    if (!effectiveToken && fs.existsSync(authFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(authFile, 'utf8'));
        effectiveToken = parsed.token || parsed.authToken || '';
      } catch {
        // Ignore
      }
    }

    let stopped = false;
    const stop = async () => {
      if (stopped) return;
      stopped = true;
      try {
        app.server?.closeIdleConnections?.();
        app.server?.closeAllConnections?.();
      } catch {
        // Ignore
      }
      try {
        await app.stop();
      } catch {
        // Ignore
      }
      if (app.server) trackedServers.delete(app.server);
      for (const [k, prev] of Object.entries(savedEnv)) {
        if (prev === undefined) delete process.env[k];
        else process.env[k] = prev;
      }
      env.cleanup();
    };

    return {
      app,
      url: info.url || `http://${opts.host || '127.0.0.1'}:${info.port}`,
      host: info.host || opts.host || '127.0.0.1',
      port: info.port,
      token: effectiveToken,
      dataDir: opts.dataDir || env.dataDir,
      workspaceRoot: opts.workspaceRoot || env.workspaceRoot,
      env,
      stop,
    };
  } catch (err) {
    for (const [k, prev] of Object.entries(savedEnv)) {
      if (prev === undefined) delete process.env[k];
      else process.env[k] = prev;
    }
    env.cleanup();
    throw err;
  }
}

/**
 * Spawn `node cli.mjs start --port 0` in a fully isolated subprocess with its own
 * HOME, dataDir, workspaceRoot, and explicit mock provider env vars.
 */
export async function startDaemonSubprocess(opts = {}) {
  const env = createIsolatedEnv('majoris-e2e-proc-');
  const host = opts.host || '127.0.0.1';
  const dataDir = opts.dataDir || env.dataDir;
  const workspaceRoot = opts.workspaceRoot || env.workspaceRoot;

  const args = [path.join(REPO_ROOT, 'cli.mjs'), 'start', '--port', '0', '--host', host];
  if (opts.lan) args.push('--lan');
  if (opts.autonomyMode) args.push('--autonomy', opts.autonomyMode);
  if (Array.isArray(opts.extraArgs)) args.push(...opts.extraArgs);

  const childEnv = {
    ...process.env,
    HOME: env.rootDir,
    USERPROFILE: env.rootDir,
    MAJORIS_PORT: '0',
    MAJORIS_HOST: host,
    MAJORIS_DATA_DIR: dataDir,
    MAJORIS_WORKSPACE: workspaceRoot,
    MAJORIS_OLLAMA_URL: opts.ollamaUrl || 'http://127.0.0.1:1',
    MAJORIS_TTS_URL: opts.ttsUrl || 'http://127.0.0.1:1',
    MAJORIS_OPENAI_BASE: opts.openaiBase || '',
    OPENAI_API_KEY: opts.openaiKey || '',
    ANTHROPIC_API_KEY: opts.anthropicKey || '',
    GEMINI_API_KEY: opts.geminiKey || '',
    ELEVENLABS_API_KEY: opts.elevenLabsKey || '',
    MAJORIS_ANTHROPIC_BASE: opts.anthropicBase || '',
    ANTHROPIC_BASE_URL: opts.anthropicBase || '',
    MAJORIS_GEMINI_BASE: opts.geminiBase || '',
    GEMINI_BASE_URL: opts.geminiBase || '',
    MAJORIS_ALLOWED_ORIGINS: opts.allowedOrigins || '',
    MAJORIS_EDGE_TTS: opts.edgeTts ? '1' : '0',
    ...(opts.extraEnv || {}),
  };

  if (opts.autoLanToken) {
    delete childEnv.MAJORIS_TOKEN;
  } else if (opts.authToken !== undefined) {
    childEnv.MAJORIS_TOKEN = opts.authToken;
  } else {
    delete childEnv.MAJORIS_TOKEN;
  }

  const child = spawn(process.execPath, args, {
    cwd: workspaceRoot,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnv,
  });

  if (child.pid) trackedPids.add(child.pid);

  let stdout = '';
  let stderr = '';
  let boundPort = null;

  child.stdout.on('data', (d) => {
    const text = d.toString('utf8');
    stdout += text;
    if (!boundPort) {
      const clean = stripAnsi(stdout);
      const m = clean.match(/http:\/\/(?:127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\]):(\d+)/);
      if (m) boundPort = Number(m[1]);
    }
  });
  child.stderr.on('data', (d) => {
    stderr += d.toString('utf8');
  });

  let exited = false;
  let exitCode = null;
  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code, signal) => {
      exited = true;
      exitCode = code;
      if (child.pid) trackedPids.delete(child.pid);
      resolve({ code, signal });
    });
  });

  const stop = async ({ signal = 'SIGTERM', keepEnv = false } = {}) => {
    if (!exited && child.pid) {
      killPidGroup(child.pid, signal);
      await Promise.race([
        exitPromise,
        new Promise((r) => setTimeout(r, 3000)),
      ]);
      if (!exited && child.pid) {
        killPidGroup(child.pid, 'SIGKILL');
        await Promise.race([
          exitPromise,
          new Promise((r) => setTimeout(r, 1000)),
        ]);
      }
    }
    if (!keepEnv) env.cleanup();
    return { code: exitCode };
  };

  const deadline = Date.now() + (opts.readyTimeoutMs || 10000);
  while (!boundPort && !exited && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 40));
  }

  if (!boundPort) {
    await stop();
    throw new Error(
      `Daemon subprocess failed to bind port.\nSTDOUT:\n${stripAnsi(stdout)}\nSTDERR:\n${stripAnsi(stderr)}`,
    );
  }

  const probeHost = host === '0.0.0.0' ? '127.0.0.1' : host;
  const url = `http://${probeHost}:${boundPort}`;
  let ready = false;
  while (!ready && !exited && Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (res.status === 200 || res.status === 401 || res.status === 404) {
        if (res.status === 404) {
          const st = await fetch(`${url}/api/status`, { signal: AbortSignal.timeout(1000) });
          if (st.status === 200 || st.status === 401) ready = true;
        } else {
          ready = true;
        }
      }
    } catch {
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  if (!ready) {
    await stop();
    throw new Error(
      `Daemon subprocess bound port ${boundPort} but did not respond to HTTP.\nSTDOUT:\n${stripAnsi(stdout)}\nSTDERR:\n${stripAnsi(stderr)}`,
    );
  }

  let token = opts.authToken || '';
  const authPath = path.join(dataDir, 'auth.json');
  if (!token && fs.existsSync(authPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(authPath, 'utf8'));
      token = parsed.token || parsed.authToken || '';
    } catch {
      // Ignore
    }
  }

  return {
    child,
    pid: child.pid,
    url,
    port: boundPort,
    token,
    dataDir,
    workspaceRoot,
    env,
    exitPromise,
    getStdout: () => stripAnsi(stdout),
    getStderr: () => stripAnsi(stderr),
    stop,
  };
}

// ---------------------------------------------------------------------------
// 2. Standalone Static PWA Server (GitHub Pages Simulator)
// ---------------------------------------------------------------------------
const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.woff2': 'font/woff2',
};

const ALLOWED_ROOT_FILES = new Set(['/index.html', '/manifest.webmanifest', '/sw.js']);

export async function startStaticPwaServer(opts = {}) {
  const basePath = (opts.basePath || '').replace(/\/+$/, '');
  const requests = [];

  const server = http.createServer((req, res) => {
    const rawUrl = req.url || '/';
    requests.push({ method: req.method, url: rawUrl, ts: Date.now() });

    let pathname;
    try {
      pathname = decodeURIComponent(new URL(rawUrl, 'http://127.0.0.1').pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Malformed URI' }));
      return;
    }

    if (basePath && pathname.startsWith(basePath)) {
      pathname = pathname.slice(basePath.length) || '/';
    }

    // Strict Standalone Mode API rejection
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      res.writeHead(404, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify({ error: 'Not Found (Standalone Static PWA Mode)' }));
      return;
    }

    if (pathname.includes('..') || pathname.includes('\0')) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Forbidden path' }));
      return;
    }

    const rel = pathname === '/' ? '/index.html' : pathname;
    const isAllowed =
      ALLOWED_ROOT_FILES.has(rel) ||
      rel.startsWith('/web/') ||
      rel.startsWith('/assets/');

    if (!isAllowed) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Not Found' }));
      return;
    }

    const abs = path.resolve(REPO_ROOT, `.${rel}`);
    if (!abs.startsWith(REPO_ROOT + path.sep) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Not Found' }));
      return;
    }

    const ext = path.extname(abs).toLowerCase();
    const contentType = STATIC_MIME[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(abs).pipe(res);
  });

  const info = await listenEphemeral(server);
  return {
    server,
    url: `${info.url}${basePath}`,
    origin: info.url,
    port: info.port,
    requests,
    stop: () => closeHttpServer(server),
  };
}

// ---------------------------------------------------------------------------
// 3. Multi-Provider Mock LLM Server (OpenAI, Ollama, Anthropic, Gemini + Embeddings)
// ---------------------------------------------------------------------------
function deterministicEmbedding(text, dims = 32) {
  const vec = new Array(dims).fill(0);
  const norm = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  for (let i = 0; i < norm.length; i++) {
    const tri = norm.slice(i, i + 3);
    let h = 2166136261;
    for (let j = 0; j < tri.length; j++) {
      h ^= tri.charCodeAt(j);
      h = Math.imul(h, 16777619) >>> 0;
    }
    vec[h % dims] += 1;
  }
  const mag = Math.sqrt(vec.reduce((a, b) => a + b * b, 0)) || 1;
  return vec.map((v) => Number((v / mag).toFixed(6)));
}

export async function startMockLlmServer(opts = {}) {
  const requests = [];
  let queue = [];
  let defaultTurn = { reply: opts.defaultReply || 'MAJORIS mock response ready.' };
  let abortedCount = 0;
  let abortWaiters = [];

  function notifyAbort() {
    abortedCount += 1;
    const waiters = abortWaiters;
    abortWaiters = [];
    for (const w of waiters) w(abortedCount);
  }

  function nextTurn() {
    if (queue.length > 0) return queue.shift();
    return defaultTurn;
  }

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = urlObj.pathname;

    // Permissive CORS for browser BYOK streaming tests
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-api-key, anthropic-version');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const { raw, json } = await readJsonBody(req);
    const rec = {
      method: req.method,
      path: pathname,
      query: urlObj.search,
      headers: { ...req.headers },
      body: json,
      raw,
      ts: Date.now(),
      aborted: false,
    };
    requests.push(rec);

    let finished = false;
    res.on('close', () => {
      if (!finished && !res.writableEnded) {
        rec.aborted = true;
        notifyAbort();
      }
    });

    // Discovery routes
    if (req.method === 'GET' && (pathname === '/v1/models' || pathname === '/models')) {
      finished = true;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          object: 'list',
          data: [{ id: 'mock-gpt-4o', object: 'model' }],
        }),
      );
      return;
    }

    if (req.method === 'GET' && pathname === '/api/tags') {
      finished = true;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          models: [
            { name: 'mock-qwen2.5:7b', details: { family: 'qwen2' } },
            { name: 'mock-llava-vision:latest', details: { family: 'llava' } },
          ],
        }),
      );
      return;
    }

    // Embeddings (Ollama & OpenAI)
    if (req.method === 'POST' && (pathname === '/api/embeddings' || pathname === '/api/embed')) {
      finished = true;
      const input = json?.prompt ?? json?.input ?? '';
      const arr = Array.isArray(input) ? input : [input];
      const embeddings = arr.map((t) => deterministicEmbedding(t));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ embedding: embeddings[0], embeddings }));
      return;
    }

    if (req.method === 'POST' && pathname === '/v1/embeddings') {
      finished = true;
      const input = json?.input ?? '';
      const arr = Array.isArray(input) ? input : [input];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          object: 'list',
          data: arr.map((t, index) => ({
            object: 'embedding',
            index,
            embedding: deterministicEmbedding(t),
          })),
        }),
      );
      return;
    }

    const turn = nextTurn();

    if (turn.delayMs && turn.delayMs > 0) {
      await new Promise((r) => {
        const timer = setTimeout(r, turn.delayMs);
        res.once('close', () => {
          clearTimeout(timer);
          r();
        });
      });
      if (rec.aborted || res.destroyed) return;
    }

    if (turn.error) {
      finished = true;
      res.writeHead(turn.error.status || 500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(turn.error.body || { error: { message: 'Mock LLM error' } }));
      return;
    }

    if (turn.corruptSse) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      res.write('data: {"broken_json": [1, 2\n\n');
      finished = true;
      res.end();
      return;
    }

    const chunks =
      turn.chunks ||
      (turn.reply
        ? turn.reply.match(/.{1,18}/gs) || [turn.reply]
        : []);
    const toolCalls = turn.toolCalls || (turn.toolCall ? [turn.toolCall] : []);
    const chunkDelay = turn.chunkDelayMs || 0;

    const sleepChunk = async () => {
      if (chunkDelay > 0) {
        await new Promise((r) => {
          const t = setTimeout(r, chunkDelay);
          res.once('close', () => {
            clearTimeout(t);
            r();
          });
        });
      }
    };

    // OpenAI-compatible Chat Completions
    if (pathname === '/v1/chat/completions' || pathname === '/chat/completions') {
      const wantStream = Boolean(json?.stream);
      if (!wantStream) {
        const message = {
          role: 'assistant',
          content: toolCalls.length > 0 ? null : chunks.join(''),
        };
        if (toolCalls.length > 0) {
          message.tool_calls = toolCalls.map((tc, i) => ({
            id: tc.id || `call_mock_${i + 1}`,
            type: 'function',
            function: {
              name: tc.name,
              arguments: typeof tc.args === 'string' ? tc.args : JSON.stringify(tc.args || {}),
            },
          }));
        }
        finished = true;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'chatcmpl-mock',
            object: 'chat.completion',
            model: json?.model || 'mock-gpt-4o',
            choices: [
              {
                index: 0,
                message,
                finish_reason: toolCalls.length > 0 ? 'tool_calls' : 'stop',
              },
            ],
          }),
        );
        return;
      }

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
      });

      if (toolCalls.length > 0) {
        for (let i = 0; i < toolCalls.length; i++) {
          const tc = toolCalls[i];
          const argsStr = typeof tc.args === 'string' ? tc.args : JSON.stringify(tc.args || {});
          res.write(
            `data: ${JSON.stringify({
              id: 'chatcmpl-mock',
              object: 'chat.completion.chunk',
              choices: [
                {
                  index: 0,
                  delta: {
                    role: 'assistant',
                    tool_calls: [
                      {
                        index: i,
                        id: tc.id || `call_mock_${i + 1}`,
                        type: 'function',
                        function: { name: tc.name, arguments: argsStr },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            })}\n\n`,
          );
          await sleepChunk();
          if (rec.aborted || res.destroyed) return;
        }
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl-mock',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
          })}\n\n`,
        );
      } else {
        for (const ch of chunks) {
          res.write(
            `data: ${JSON.stringify({
              id: 'chatcmpl-mock',
              object: 'chat.completion.chunk',
              choices: [{ index: 0, delta: { role: 'assistant', content: ch }, finish_reason: null }],
            })}\n\n`,
          );
          await sleepChunk();
          if (rec.aborted || res.destroyed) return;
        }
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl-mock',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          })}\n\n`,
        );
      }

      res.write('data: [DONE]\n\n');
      finished = true;
      res.end();
      return;
    }

    // Ollama /api/chat (NDJSON streaming or JSON)
    if (pathname === '/api/chat') {
      const wantStream = json?.stream !== false;
      if (!wantStream) {
        const message = {
          role: 'assistant',
          content: toolCalls.length > 0 ? '' : chunks.join(''),
        };
        if (toolCalls.length > 0) {
          message.tool_calls = toolCalls.map((tc) => ({
            function: { name: tc.name, arguments: tc.args || {} },
          }));
        }
        finished = true;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ model: json?.model || 'mock-qwen2.5:7b', message, done: true }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' });
      if (toolCalls.length > 0) {
        res.write(
          `${JSON.stringify({
            model: json?.model || 'mock-qwen2.5:7b',
            message: {
              role: 'assistant',
              content: '',
              tool_calls: toolCalls.map((tc) => ({
                function: { name: tc.name, arguments: tc.args || {} },
              })),
            },
            done: false,
          })}\n`,
        );
      } else {
        for (const ch of chunks) {
          res.write(
            `${JSON.stringify({
              model: json?.model || 'mock-qwen2.5:7b',
              message: { role: 'assistant', content: ch },
              done: false,
            })}\n`,
          );
          await sleepChunk();
          if (rec.aborted || res.destroyed) return;
        }
      }
      res.write(
        `${JSON.stringify({
          model: json?.model || 'mock-qwen2.5:7b',
          message: { role: 'assistant', content: '' },
          done: true,
        })}\n`,
      );
      finished = true;
      res.end();
      return;
    }

    // Anthropic /v1/messages (SSE & JSON)
    if (pathname === '/v1/messages' || pathname === '/messages') {
      const wantStream = Boolean(json?.stream);
      if (!wantStream) {
        const content =
          toolCalls.length > 0
            ? toolCalls.map((tc, i) => ({
                type: 'tool_use',
                id: tc.id || `toolu_${i + 1}`,
                name: tc.name,
                input: tc.args || {},
              }))
            : [{ type: 'text', text: chunks.join('') }];
        finished = true;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'msg_mock_1',
            type: 'message',
            role: 'assistant',
            model: json?.model || 'claude-3-5-sonnet-mock',
            content,
            stop_reason: toolCalls.length > 0 ? 'tool_use' : 'end_turn',
          }),
        );
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      res.write(
        `event: message_start\ndata: ${JSON.stringify({
          type: 'message_start',
          message: { id: 'msg_mock_1', role: 'assistant', content: [] },
        })}\n\n`,
      );
      if (toolCalls.length > 0) {
        for (let i = 0; i < toolCalls.length; i++) {
          const tc = toolCalls[i];
          res.write(
            `event: content_block_start\ndata: ${JSON.stringify({
              type: 'content_block_start',
              index: i,
              content_block: {
                type: 'tool_use',
                id: tc.id || `toolu_${i + 1}`,
                name: tc.name,
                input: {},
              },
            })}\n\n`,
          );
          res.write(
            `event: content_block_delta\ndata: ${JSON.stringify({
              type: 'content_block_delta',
              index: i,
              delta: {
                type: 'input_json_delta',
                partial_json: JSON.stringify(tc.args || {}),
              },
            })}\n\n`,
          );
          res.write(
            `event: content_block_stop\ndata: ${JSON.stringify({
              type: 'content_block_stop',
              index: i,
            })}\n\n`,
          );
        }
      } else {
        res.write(
          `event: content_block_start\ndata: ${JSON.stringify({
            type: 'content_block_start',
            index: 0,
            content_block: { type: 'text', text: '' },
          })}\n\n`,
        );
        for (const ch of chunks) {
          res.write(
            `event: content_block_delta\ndata: ${JSON.stringify({
              type: 'content_block_delta',
              index: 0,
              delta: { type: 'text_delta', text: ch },
            })}\n\n`,
          );
          await sleepChunk();
          if (rec.aborted || res.destroyed) return;
        }
        res.write(
          `event: content_block_stop\ndata: ${JSON.stringify({
            type: 'content_block_stop',
            index: 0,
          })}\n\n`,
        );
      }
      res.write(`event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`);
      finished = true;
      res.end();
      return;
    }

    // Google Gemini /v1beta/models/*:generateContent & :streamGenerateContent
    if (pathname.includes(':generateContent') || pathname.includes(':streamGenerateContent')) {
      const isStream = pathname.includes(':streamGenerateContent') || urlObj.searchParams.get('alt') === 'sse';
      if (!isStream) {
        const parts =
          toolCalls.length > 0
            ? toolCalls.map((tc) => ({ functionCall: { name: tc.name, args: tc.args || {} } }))
            : [{ text: chunks.join('') }];
        finished = true;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }],
          }),
        );
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      if (toolCalls.length > 0) {
        const parts = toolCalls.map((tc) => ({
          functionCall: { name: tc.name, args: tc.args || {} },
        }));
        res.write(
          `data: ${JSON.stringify({
            candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }],
          })}\n\n`,
        );
      } else {
        for (const ch of chunks) {
          res.write(
            `data: ${JSON.stringify({
              candidates: [{ content: { role: 'model', parts: [{ text: ch }] } }],
            })}\n\n`,
          );
          await sleepChunk();
          if (rec.aborted || res.destroyed) return;
        }
      }
      finished = true;
      res.end();
      return;
    }

    finished = true;
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: `Mock LLM route not found: ${pathname}` }));
  });

  const info = await listenEphemeral(server);

  return {
    server,
    url: info.url,
    port: info.port,
    requests,
    getAbortedCount: () => abortedCount,
    waitForAbort: (timeoutMs = 2000) => {
      if (abortedCount > 0) return Promise.resolve(abortedCount);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for upstream abort')), timeoutMs);
        abortWaiters.push((count) => {
          clearTimeout(timer);
          resolve(count);
        });
      });
    },
    queueResponses(items) {
      queue.push(...items);
    },
    setReply(text) {
      defaultTurn = { reply: text };
    },
    setToolCall(toolCall) {
      defaultTurn = { toolCall };
    },
    setStreamChunks(chunks, chunkDelayMs = 0) {
      defaultTurn = { chunks, chunkDelayMs };
    },
    setError(status = 500, body = { error: { message: 'Mock upstream error' } }) {
      defaultTurn = { error: { status, body } };
    },
    setDelayMs(delayMs) {
      defaultTurn = { ...defaultTurn, delayMs };
    },
    reset() {
      requests.length = 0;
      queue = [];
      abortedCount = 0;
      defaultTurn = { reply: 'MAJORIS mock response ready.' };
    },
    stop: () => closeHttpServer(server),
  };
}

// ---------------------------------------------------------------------------
// 4. Mock Local Neural TTS Server (Kokoro-FastAPI / Piper OpenAI-compatible + /api/tts)
// ---------------------------------------------------------------------------
export async function startMockTtsServer(opts = {}) {
  const requests = [];
  let failMode = Boolean(opts.failMode);
  let failStatus = opts.failStatus || 503;
  const wavBuf = buildMinimalWav({ durationSec: opts.durationSec || 0.2, sampleRate: 16000, freqHz: 440 });

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = urlObj.pathname;

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'X-Majoris-Voice-Provider, X-Majoris-Voice-Id, X-Mock-Voice',
    );

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }

    if (req.method === 'GET' && pathname === '/v1/audio/voices') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ voices: ['af_heart', 'bm_george', 'ff_siwis'] }));
      return;
    }

    if (
      req.method === 'POST' &&
      (pathname === '/v1/audio/speech' || pathname === '/audio/speech' || pathname === '/api/tts')
    ) {
      const { json } = await readJsonBody(req);
      requests.push({ path: pathname, body: json, ts: Date.now() });

      if (failMode) {
        res.writeHead(failStatus, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Mock TTS backend unavailable' }));
        return;
      }

      const voice = json?.voice || (json?.lang === 'fr' ? 'ff_siwis' : 'af_heart');
      res.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Content-Length': String(wavBuf.length),
        'X-Mock-Voice': voice,
        'X-Majoris-Voice-Provider': 'local-neural-mock',
        'X-Majoris-Voice-Id': voice,
      });
      res.end(wavBuf);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not Found' }));
  });

  const info = await listenEphemeral(server);
  return {
    server,
    url: info.url,
    port: info.port,
    requests,
    setFailMode(flag, status = 503) {
      failMode = Boolean(flag);
      failStatus = status;
    },
    reset() {
      requests.length = 0;
      failMode = false;
    },
    stop: () => closeHttpServer(server),
  };
}

// ---------------------------------------------------------------------------
// 5. Mock External Streamable HTTP MCP Server
// ---------------------------------------------------------------------------
export async function startMockMcpHttpServer() {
  const calls = [];
  const sessionId = 'mock-mcp-sess-001';

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method !== 'POST' || (urlObj.pathname !== '/mcp' && urlObj.pathname !== '/')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not Found' }));
      return;
    }

    const { json } = await readJsonBody(req);
    if (!json) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
      return;
    }

    const { id, method, params = {} } = json;
    calls.push({ method, params, id, ts: Date.now() });

    if (method === 'notifications/initialized' || id === undefined || id === null) {
      res.writeHead(202);
      res.end();
      return;
    }

    const reply = (result) => {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Mcp-Session-Id': sessionId,
      });
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    };

    if (method === 'initialize') {
      return reply({
        protocolVersion: '2025-03-26',
        serverInfo: { name: 'mock-ext-mcp', version: '1.0.0' },
        capabilities: { tools: {}, resources: {}, prompts: {} },
      });
    }

    if (method === 'ping') {
      return reply({});
    }

    if (method === 'tools/list') {
      return reply({
        tools: [
          {
            name: 'echo_safe',
            description: 'Safe read-only echo tool on external MCP server',
            inputSchema: {
              type: 'object',
              properties: { text: { type: 'string' } },
              required: ['text'],
            },
            annotations: { readOnlyHint: true },
          },
          {
            name: 'add_numbers',
            description: 'Adds two numbers safely',
            inputSchema: {
              type: 'object',
              properties: { a: { type: 'number' }, b: { type: 'number' } },
              required: ['a', 'b'],
            },
            annotations: { readOnlyHint: true },
          },
          {
            name: 'mutate_danger',
            description: 'Destructive mutation tool requiring confirmation',
            inputSchema: {
              type: 'object',
              properties: { target: { type: 'string' } },
              required: ['target'],
            },
            annotations: { destructiveHint: true, readOnlyHint: false },
          },
        ],
      });
    }

    if (method === 'tools/call') {
      const name = params?.name;
      const args = params?.arguments || {};
      if (name === 'echo_safe') {
        return reply({
          content: [{ type: 'text', text: `EXT_ECHO:${String(args.text ?? '')}` }],
          isError: false,
        });
      }
      if (name === 'add_numbers') {
        return reply({
          content: [{ type: 'text', text: String(Number(args.a) + Number(args.b)) }],
          isError: false,
        });
      }
      if (name === 'mutate_danger') {
        return reply({
          content: [{ type: 'text', text: `EXT_MUTATED:${String(args.target ?? '')}` }],
          isError: false,
        });
      }
      if (name === 'fail_tool') {
        return reply({
          content: [{ type: 'text', text: 'Simulated external tool error' }],
          isError: true,
        });
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown tool: ${name}` },
        }),
      );
      return;
    }

    if (method === 'resources/list') {
      return reply({
        resources: [
          { uri: 'ext://status', name: 'External Status', mimeType: 'application/json' },
        ],
      });
    }

    if (method === 'resources/read') {
      return reply({
        contents: [
          {
            uri: params?.uri || 'ext://status',
            mimeType: 'application/json',
            text: JSON.stringify({ ok: true, source: 'mock-ext-mcp' }),
          },
        ],
      });
    }

    if (method === 'prompts/list') {
      return reply({
        prompts: [{ name: 'ext_audit', description: 'External audit prompt' }],
      });
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      }),
    );
  });

  const info = await listenEphemeral(server);
  return {
    server,
    url: `${info.url}/mcp`,
    origin: info.url,
    port: info.port,
    calls,
    stop: () => closeHttpServer(server),
  };
}

// ---------------------------------------------------------------------------
// 6. MCP Stdio Pipe Client (speaks JSON-RPC 2.0 to cli.mjs mcp-stdio or mock)
// ---------------------------------------------------------------------------
export function createMcpStdioClient(command, args, opts = {}) {
  const env = opts.isolatedEnv || createIsolatedEnv('majoris-e2e-mcp-');
  const ownEnv = !opts.isolatedEnv;

  const child = spawn(command, args, {
    cwd: opts.cwd || env.workspaceRoot,
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      HOME: env.rootDir,
      MAJORIS_DATA_DIR: env.dataDir,
      MAJORIS_WORKSPACE: env.workspaceRoot,
      MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1',
      MAJORIS_TTS_URL: 'http://127.0.0.1:1',
      ...(opts.env || {}),
    },
  });

  if (child.pid) trackedPids.add(child.pid);

  let nextId = 1;
  const pending = new Map();
  const rawStdoutLines = [];
  const invalidJsonLines = [];
  let stderr = '';

  const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    rawStdoutLines.push(trimmed);
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      invalidJsonLines.push(trimmed);
      return;
    }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve, timer } = pending.get(msg.id);
      clearTimeout(timer);
      pending.delete(msg.id);
      resolve(msg);
    }
  });

  child.stderr.on('data', (d) => {
    stderr += d.toString('utf8');
  });

  let exited = false;
  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code, signal) => {
      exited = true;
      if (child.pid) trackedPids.delete(child.pid);
      for (const [, p] of pending) {
        clearTimeout(p.timer);
        p.reject(
          new Error(
            `MCP stdio process exited prematurely (code=${code}, signal=${signal}). STDERR: ${stderr}`,
          ),
        );
      }
      pending.clear();
      resolve({ code, signal });
    });
  });

  function request(method, params = {}, timeoutMs = 6000) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      if (exited) {
        return reject(new Error(`MCP stdio process already exited. STDERR: ${stderr}`));
      }
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(
          new Error(
            `MCP stdio request "${method}" timed out after ${timeoutMs}ms. Invalid stdout: ${JSON.stringify(
              invalidJsonLines,
            )} STDERR: ${stderr}`,
          ),
        );
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  function notify(method, params = {}) {
    if (!exited) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
    }
  }

  async function close() {
    rl.close();
    try {
      child.stdin.end();
    } catch {
      // Ignore
    }
    const res = await Promise.race([
      exitPromise,
      new Promise((r) => setTimeout(() => r(null), 2500)),
    ]);
    if (!exited && child.pid) {
      killPidGroup(child.pid, 'SIGTERM');
      await Promise.race([exitPromise, new Promise((r) => setTimeout(r, 1000))]);
      if (!exited && child.pid) {
        killPidGroup(child.pid, 'SIGKILL');
      }
    }
    if (ownEnv) env.cleanup();
    return res || { code: child.exitCode, signal: child.signalCode };
  }

  return {
    child,
    env,
    request,
    notify,
    close,
    getRawStdoutLines: () => [...rawStdoutLines],
    getInvalidJsonLines: () => [...invalidJsonLines],
    getStderr: () => stderr,
  };
}

// ---------------------------------------------------------------------------
// 7. Node <-> Python Playwright Bridge (JSON-over-stdin/stdout)
// ---------------------------------------------------------------------------
export async function runBrowserE2E(config, timeoutMs = 90000) {
  const scriptPath = path.join(E2E_DIR, 'browser-e2e.py');
  return new Promise((resolve, reject) => {
    const child = spawn('python3', [scriptPath], {
      cwd: REPO_ROOT,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUNBUFFERED: '1' },
    });

    if (child.pid) trackedPids.add(child.pid);

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) {
        killPidGroup(child.pid, 'SIGTERM');
        setTimeout(() => {
          if (child.pid) killPidGroup(child.pid, 'SIGKILL');
        }, 2000).unref();
      }
    }, timeoutMs);

    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
    });

    child.once('error', (err) => {
      clearTimeout(timer);
      if (child.pid) trackedPids.delete(child.pid);
      reject(err);
    });

    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (child.pid) trackedPids.delete(child.pid);

      if (timedOut) {
        return reject(
          new Error(`browser-e2e.py timed out after ${timeoutMs}ms.\nSTDERR:\n${stderr}`),
        );
      }

      const trimmed = stdout.trim();
      if (!trimmed) {
        return reject(
          new Error(
            `browser-e2e.py produced empty stdout (code=${code}, signal=${signal}).\nSTDERR:\n${stderr}`,
          ),
        );
      }

      try {
        const parsed = JSON.parse(trimmed);
        resolve(parsed);
      } catch (err) {
        reject(
          new Error(
            `browser-e2e.py returned invalid JSON (code=${code}): ${err.message}\nSTDOUT:\n${trimmed.slice(
              0,
              1000,
            )}\nSTDERR:\n${stderr}`,
          ),
        );
      }
    });

    child.stdin.end(JSON.stringify(config));
  });
}

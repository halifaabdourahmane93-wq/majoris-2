// MAJORIS 2.0 — Hardened Zero-Dependency Local OS HTTP/HTTPS + SSE + NDJSON + Neural TTS + MCP Server.
// Security: strict CORS allowlist + PNA, timingSafeEqual Bearer auth, explicit static allowlist,
// Buffer.concat body reader (400/413), req.close abort wiring, 204 empty TTS fallback, and QR LAN pairing.

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { PolicyEngine, PolicyError } from './policy.mjs';
import { MemoryGraph } from './memory.mjs';
import { MissionScheduler } from './scheduler.mjs';
import { createToolRegistry, WORKFLOW_CATALOG, WorkflowStore } from './tools.mjs';
import { IntelligenceRouter, PERSONAS } from './llm.mjs';
import { MajorisAgent } from './agent.mjs';
import { NeuralVoiceEngine } from './tts.mjs';
import { SessionStore } from './sessions.mjs';
import { McpServer } from './mcp.mjs';
import { McpClientRegistry } from './mcp-client.mjs';
import { PairingManager } from './qr.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_DATA_DIR = path.join(os.homedir(), '.majoris');
const PKG_VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')).version || '2.2.0';
  } catch {
    return '2.2.0';
  }
})();

const MIME = {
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

const STATIC_ROOT_FILES = new Set(['/index.html', '/manifest.webmanifest', '/sw.js']);
const STATIC_DIR_PREFIXES = ['/web/', '/assets/'];
const MAX_BODY_BYTES = 10 * 1024 * 1024;

function isOriginAllowed(origin, extraOrigins = []) {
  if (!origin) return false;
  if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) return true;
  if (origin === 'https://halifaabdourahmane93-wq.github.io') return true;
  return extraOrigins.includes(origin);
}

function constantTimeEquals(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function ensureLanToken(dataDir) {
  const authPath = path.join(dataDir, 'auth.json');
  try {
    if (fs.existsSync(authPath)) {
      const parsed = JSON.parse(fs.readFileSync(authPath, 'utf8'));
      if (parsed?.token && String(parsed.token).length >= 16) return String(parsed.token);
    }
  } catch { /* regenerate */ }
  const token = crypto.randomBytes(24).toString('base64url');
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = `${authPath}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify({ token, createdAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, authPath);
  } catch { /* keep in memory */ }
  return token;
}

class HttpBodyError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        failed = true;
        req.pause();
        reject(new HttpBodyError(413, 'Payload too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (failed) return;
      if (total === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpBodyError(400, 'Invalid JSON body'));
      }
    });
    req.on('error', (err) => {
      if (!failed) reject(err);
    });
  });
}

function listLanUrls(port, scheme = 'http') {
  const urls = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) {
        urls.push(`${scheme}://${a.address}:${port}`);
      }
    }
  }
  return urls;
}

export function createMajorisServer({
  port = Number(process.env.MAJORIS_PORT || 7777),
  host = process.env.MAJORIS_HOST || '127.0.0.1',
  lan = false,
  workspaceRoot = process.cwd(),
  dataDir = process.env.MAJORIS_DATA_DIR || DEFAULT_DATA_DIR,
  memoryPath = null,
  missionsPath = null,
  notesDir = undefined,
  authToken = process.env.MAJORIS_TOKEN || '',
  autonomyMode = process.env.MAJORIS_AUTONOMY_MODE || 'balanced',
  tlsCertPath = null,
  tlsKeyPath = null,
} = {}) {
  const resolvedDataDir = path.resolve(dataDir || DEFAULT_DATA_DIR);
  const resolvedHost = lan && host === '127.0.0.1' ? '0.0.0.0' : host;
  const effectiveToken = authToken || (lan || resolvedHost === '0.0.0.0' ? ensureLanToken(resolvedDataDir) : '');
  const extraOrigins = String(process.env.MAJORIS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const startedAt = Date.now();
  const scheme = tlsCertPath && tlsKeyPath ? 'https' : 'http';

  const sseClients = new Set();
  const streamApprovalSinks = new Set();
  const broadcast = (event) => {
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of sseClients) {
      try {
        if (!res.writableEnded) res.write(payload);
      } catch {
        sseClients.delete(res);
      }
    }
  };

  const keepaliveTimer = setInterval(() => {
    for (const res of sseClients) {
      try {
        if (!res.writableEnded) res.write(': keepalive\n\n');
      } catch {
        sseClients.delete(res);
      }
    }
  }, 20_000);
  keepaliveTimer.unref?.();

  const policy = new PolicyEngine({
    workspaceRoot,
    autonomyMode,
    onEvent: (evt) => {
      broadcast({ kind: 'policy', ...evt });
      if (evt?.type === 'approval.requested' && evt.approval) {
        for (const sink of streamApprovalSinks) {
          if (!sink.sessionId || sink.sessionId === evt.approval.sessionId) {
            sink.writeFrame({ type: 'approval', approval: evt.approval });
          }
        }
      }
    },
  });

  const router = new IntelligenceRouter();
  const tts = new NeuralVoiceEngine();
  const memory = new MemoryGraph(memoryPath ? { filePath: memoryPath } : resolvedDataDir, {
    embedFn: (text) => router.embed(text),
  });
  const sessions = new SessionStore(resolvedDataDir);
  const workflowStore = new WorkflowStore(resolvedDataDir);
  const mcpClient = new McpClientRegistry(resolvedDataDir);
  const pairing = new PairingManager();

  let agent = null;
  const scheduler = new MissionScheduler(missionsPath ? { filePath: missionsPath } : resolvedDataDir, {
    workspaceRoot,
    policy,
    getTelemetry: () => tools['sys.telemetry'].run(),
    onAlert: (evt) => broadcast({ kind: 'mission.alert', ...evt }),
    onEvent: broadcast,
    onRun: async (mission) => agent.run(mission.prompt, { persona: 'sentinel' }),
    onRunMission: async (mission) => agent.run(mission.prompt, { persona: 'sentinel' }),
  });

  const tools = createToolRegistry({
    workspaceRoot,
    dataDir: resolvedDataDir,
    memory,
    scheduler,
    policy,
    mcpClient,
    workflowStore,
    onProgress: (evt) => broadcast({ kind: 'tool.progress', ...evt }),
    ...(notesDir ? { notesDir } : {}),
  });

  agent = new MajorisAgent({ tools, memory, scheduler, router, policy, sessions, workflowStore, onTrace: broadcast });
  const mcpServer = new McpServer({ tools, mcpClient, memory, scheduler, sessions, policy, version: PKG_VERSION, onEvent: broadcast });

  const corsHeadersFor = (req) => {
    const origin = req.headers.origin || '';
    const allowed = isOriginAllowed(origin, extraOrigins);
    const headers = {
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, Mcp-Session-Id, Last-Event-ID',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Expose-Headers': 'X-Majoris-Voice-Provider, X-Majoris-Voice-Id, X-Majoris-Run-Id, Mcp-Session-Id',
      Vary: 'Origin',
    };
    if (allowed) {
      headers['Access-Control-Allow-Origin'] = origin;
    }
    return { headers, allowed };
  };

  const json = (req, res, status, obj, extraHeaders = {}) => {
    const { headers } = corsHeadersFor(req);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      ...headers,
      ...extraHeaders,
    });
    res.end(JSON.stringify(obj));
  };

  const empty = (req, res, status = 204, extraHeaders = {}) => {
    const { headers } = corsHeadersFor(req);
    res.writeHead(status, { ...headers, ...extraHeaders });
    res.end();
  };

  const handler = async (req, res) => {
    const url = new URL(req.url || '/', `${scheme}://${req.headers.host || '127.0.0.1'}`);
    const pathname = url.pathname;

    if (req.method === 'OPTIONS') {
      const { headers, allowed } = corsHeadersFor(req);
      if (allowed && req.headers['access-control-request-private-network'] === 'true') {
        headers['Access-Control-Allow-Private-Network'] = 'true';
      }
      res.writeHead(204, headers);
      res.end();
      return;
    }

    // Public health probe (no secret leakage)
    if (req.method === 'GET' && pathname === '/api/health') {
      return json(req, res, 200, {
        ok: true,
        name: 'MAJORIS 2.0',
        version: PKG_VERSION,
        uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      });
    }

    // Auth gate on /api/* when effectiveToken is set
    if (effectiveToken && pathname.startsWith('/api/')) {
      const authHeader = String(req.headers.authorization || '');
      const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
      const queryToken = pathname === '/api/events' ? (url.searchParams.get('token') || '') : '';
      const provided = bearer || queryToken;
      if (!constantTimeEquals(provided, effectiveToken)) {
        return json(req, res, 401, { error: 'Unauthorized: valid Bearer token required' });
      }
    }

    try {
      // --- SSE Events ---
      if (req.method === 'GET' && pathname === '/api/events') {
        const { headers } = corsHeadersFor(req);
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          ...headers,
        });
        res.write(`data: ${JSON.stringify({ type: 'connected', ts: new Date().toISOString(), version: PKG_VERSION })}\n\n`);
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      // --- Telemetry & Status ---
      if (req.method === 'GET' && pathname === '/api/telemetry') {
        const telemetry = await tools['sys.telemetry'].run();
        return json(req, res, 200, {
          online: true,
          telemetry,
          memoryCount: memory.items?.length ?? memory.list().length,
          missionsCount: scheduler.list().length,
          toolCount: Object.keys(tools).length,
          pendingApprovals: policy.listPendingApprovals().length,
          ts: Date.now(),
        });
      }

      if (req.method === 'GET' && pathname === '/api/status') {
        const [telemetry, llm, voiceStatus] = await Promise.all([
          tools['sys.telemetry'].run(),
          router.probeLocalModels(),
          tts.probe(),
        ]);
        const workflows = workflowStore.list();
        return json(req, res, 200, {
          name: 'MAJORIS 2.0',
          version: PKG_VERSION,
          online: true,
          daemon: true,
          llm,
          voice: voiceStatus,
          telemetry,
          personas: Object.keys(PERSONAS),
          workflowsCount: workflows.length,
          memoryCount: memory.items?.length ?? memory.list().length,
          missionsCount: scheduler.list().length,
          sessionsCount: sessions.list().length,
          pendingApprovals: policy.listPendingApprovals().length,
          autonomyMode: policy.autonomyMode,
          toolNames: Object.keys(tools),
          mcpEndpoint: '/api/mcp',
          tokenRequired: Boolean(effectiveToken),
        });
      }

      // --- Streaming NDJSON Agent ---
      if (req.method === 'POST' && pathname === '/api/agent/stream') {
        const body = await readBody(req);
        const { headers } = corsHeadersFor(req);
        const abortCtrl = new AbortController();
        res.on('close', () => {
          if (!res.writableEnded) abortCtrl.abort();
        });

        const runIdHint = `run_${crypto.randomBytes(4).toString('hex')}`;
        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Majoris-Run-Id': runIdHint,
          ...headers,
        });

        const writeFrame = (obj) => {
          if (!res.writableEnded) {
            try { res.write(`${JSON.stringify(obj)}\n`); } catch { /* ignore broken pipe */ }
          }
        };

        const approvalSink = { sessionId: body.sessionId || null, writeFrame };
        streamApprovalSinks.add(approvalSink);

        try {
          const result = await agent.run(body.prompt || '', {
            lang: body.lang || 'auto',
            persona: body.persona || 'core',
            sessionId: body.sessionId || null,
            history: Array.isArray(body.history) ? body.history : null,
            imageDataUrl: body.imageDataUrl || '',
            activeArtifact: body.activeArtifact || null,
            llmConfig: body.llmConfig || {},
            signal: abortCtrl.signal,
            onEvent: (event) => {
              writeFrame({ type: 'trace', event });
            },
            onToken: (delta, full, tokPerSec) => writeFrame({ type: 'token', delta, full, tokPerSec }),
          });
          writeFrame({ type: 'metrics', ...result.metrics });
          writeFrame({
            type: 'done',
            sessionId: result.sessionId,
            reply: result.reply,
            lang: result.lang,
            provider: result.provider,
            model: result.model,
            metrics: result.metrics,
            trace: result.trace,
            artifacts: result.artifacts,
            result,
          });
        } catch (err) {
          if (!abortCtrl.signal.aborted) {
            writeFrame({ type: 'error', message: err?.message || String(err), code: err?.code || 'AGENT_ERROR' });
          }
        } finally {
          streamApprovalSinks.delete(approvalSink);
          if (!res.writableEnded) res.end();
        }
        return;
      }

      if (req.method === 'POST' && pathname === '/api/agent') {
        const body = await readBody(req);
        const result = await agent.run(body.prompt || '', {
          lang: body.lang || 'auto',
          persona: body.persona || 'core',
          sessionId: body.sessionId || null,
          history: Array.isArray(body.history) ? body.history : null,
          imageDataUrl: body.imageDataUrl || '',
          activeArtifact: body.activeArtifact || null,
          llmConfig: body.llmConfig || {},
        });
        return json(req, res, 200, result);
      }

      if (req.method === 'POST' && pathname === '/api/vision') {
        const body = await readBody(req);
        const result = await agent.run(body.prompt || 'Analyze this live visual frame in detail.', {
          lang: body.lang || 'auto',
          persona: body.persona || 'core',
          sessionId: body.sessionId || null,
          imageDataUrl: body.imageDataUrl || '',
          activeArtifact: body.activeArtifact || null,
          llmConfig: body.llmConfig || {},
        });
        return json(req, res, 200, result);
      }

      // --- Glass-Box Approvals & Policy Mode ---
      if (req.method === 'GET' && pathname === '/api/approvals') {
        return json(req, res, 200, { approvals: policy.listPendingApprovals(), autonomyMode: policy.autonomyMode });
      }

      if (req.method === 'POST' && pathname === '/api/policy/mode') {
        const body = await readBody(req);
        try {
          const autonomyMode = policy.setAutonomyMode(body.autonomyMode);
          return json(req, res, 200, { autonomyMode });
        } catch (err) {
          if (err instanceof PolicyError) return json(req, res, 400, { error: err.message, code: err.code });
          throw err;
        }
      }

      const approvalMatch = pathname.match(/^\/api\/approvals\/([^/]+)\/decide$/);
      if (req.method === 'POST' && approvalMatch) {
        const body = await readBody(req);
        try {
          const out = policy.decideApproval(decodeURIComponent(approvalMatch[1]), body.decision || 'deny');
          return json(req, res, out.ok ? 200 : 404, out);
        } catch (err) {
          if (err instanceof PolicyError) return json(req, res, 400, { error: err.message, code: err.code });
          throw err;
        }
      }

      // --- Persistent Multi-Turn Sessions ---
      if (req.method === 'GET' && pathname === '/api/sessions') {
        return json(req, res, 200, { sessions: sessions.list() });
      }
      if (req.method === 'POST' && pathname === '/api/sessions') {
        const body = await readBody(req);
        return json(req, res, 200, { session: sessions.create(body) });
      }
      const forkMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/fork$/);
      if (req.method === 'POST' && forkMatch) {
        const body = await readBody(req);
        const forked = sessions.fork(decodeURIComponent(forkMatch[1]), body);
        return forked ? json(req, res, 200, { session: forked }) : json(req, res, 404, { error: 'Session not found' });
      }
      const sessMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
      if (sessMatch) {
        const id = decodeURIComponent(sessMatch[1]);
        if (req.method === 'GET') {
          const s = sessions.get(id);
          return s ? json(req, res, 200, { session: s }) : json(req, res, 404, { error: 'Session not found' });
        }
        if (req.method === 'DELETE') {
          const deleted = sessions.delete(id);
          return deleted ? json(req, res, 200, { deleted: true }) : json(req, res, 404, { error: 'Session not found' });
        }
      }

      // --- Neural TTS & Optional STT ---
      if (req.method === 'GET' && pathname === '/api/tts/status') {
        return json(req, res, 200, await tts.probe());
      }

      if (req.method === 'POST' && pathname === '/api/tts') {
        const body = await readBody(req);
        if (!String(body.text || '').trim()) {
          return json(req, res, 400, { error: 'Text is required for TTS synthesis.' });
        }
        let audio = null;
        try {
          audio = await tts.synthesize(body);
        } catch (err) {
          if (err?.code === 'EMPTY_TEXT') return json(req, res, 400, { error: err.message });
          audio = null;
        }
        if (!audio) {
          // Strict RFC-compliant HTTP 204 empty body on fallback
          return empty(req, res, 204);
        }
        const { headers } = corsHeadersFor(req);
        res.writeHead(200, {
          'Content-Type': audio.contentType,
          'X-Majoris-Voice-Provider': audio.provider,
          'X-Majoris-Voice-Id': audio.voiceId || '',
          ...headers,
        });
        res.end(audio.buffer);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/stt') {
        const body = await readBody(req);
        if (!body.audioBase64 && !body.url) {
          return json(req, res, 400, { error: 'Provide audioBase64 for transcription.' });
        }
        const sttKey = body.apiKey || process.env.OPENAI_API_KEY || '';
        const sttBase = String(body.sttBaseUrl || process.env.MAJORIS_STT_URL || (sttKey ? 'https://api.openai.com/v1' : '')).replace(/\/$/, '');
        if (!sttBase) {
          return json(req, res, 501, { error: 'No local Whisper/STT endpoint or API key configured.' });
        }
        try {
          const audioBytes = Buffer.from(body.audioBase64, 'base64');
          const form = new FormData();
          form.append('file', new Blob([audioBytes], { type: body.mimeType || 'audio/webm' }), 'audio.webm');
          form.append('model', body.model || 'whisper-1');
          if (body.lang && body.lang !== 'auto') form.append('language', body.lang);
          const up = await fetch(`${sttBase}/audio/transcriptions`, {
            method: 'POST',
            headers: sttKey ? { Authorization: `Bearer ${sttKey}` } : {},
            body: form,
            signal: AbortSignal.timeout(20000),
          });
          if (!up.ok) return json(req, res, up.status, { error: `STT upstream HTTP ${up.status}` });
          return json(req, res, 200, await up.json());
        } catch (err) {
          return json(req, res, 502, { error: err?.message || 'STT bridge error' });
        }
      }

      // --- Multimodal Transposer ---
      if (req.method === 'POST' && pathname === '/api/transpose') {
        const body = await readBody(req);
        const result = await tools['media.transpose'].run(body);
        broadcast({ kind: 'transposed', result });
        return json(req, res, 200, result);
      }

      // --- Workflows CRUD & Run ---
      if (req.method === 'GET' && pathname === '/api/workflows') {
        return json(req, res, 200, { workflows: workflowStore.list() });
      }
      if (req.method === 'POST' && pathname === '/api/workflows') {
        const body = await readBody(req);
        try {
          return json(req, res, 200, { workflow: workflowStore.create(body) });
        } catch (err) {
          return json(req, res, 400, { error: err?.message || 'Invalid workflow' });
        }
      }
      const wfRunMatch = pathname.match(/^\/api\/workflows\/([^/]+)\/run$/);
      if (req.method === 'POST' && wfRunMatch) {
        const workflowId = decodeURIComponent(wfRunMatch[1]);
        const body = await readBody(req);
        const wf = workflowStore.get(workflowId);
        if (!wf) return json(req, res, 404, { error: `Workflow not found: ${workflowId}` });
        const t0 = Date.now();
        const run = await tools['workflow.run'].run({
          workflowId,
          topic: body.topic,
          lang: body.lang || 'en',
          inputs: body.inputs || {},
        });
        const durationMs = Date.now() - t0;
        return json(req, res, 200, {
          ok: true,
          workflow: wf,
          ...run,
          toolResults: [{ tool: 'workflow.run', ok: true, durationMs, output: run }],
        });
      }
      const wfDelMatch = pathname.match(/^\/api\/workflows\/([^/]+)$/);
      if (req.method === 'DELETE' && wfDelMatch) {
        const workflowId = decodeURIComponent(wfDelMatch[1]);
        try {
          const deleted = workflowStore.delete(workflowId);
          return json(req, res, deleted ? 200 : 404, { deleted });
        } catch (err) {
          return json(req, res, 400, { error: err?.message || 'Cannot delete workflow' });
        }
      }

      // --- Semantic Memory & Graph ---
      if (req.method === 'GET' && pathname === '/api/memory/graph') {
        return json(req, res, 200, memory.graph({ limit: Number(url.searchParams.get('limit') || 32) }));
      }
      if (req.method === 'POST' && pathname === '/api/memory/index') {
        const body = await readBody(req);
        const safePath = policy.checkPath(body.path || workspaceRoot, { write: false });
        const result = await memory.indexFolder(safePath, body);
        return json(req, res, 200, result);
      }
      if (req.method === 'GET' && pathname === '/api/memory') {
        const q = url.searchParams.get('q');
        const limit = Number(url.searchParams.get('limit') || 40);
        return json(req, res, 200, { items: q ? memory.search(q, Math.min(limit, 50)) : memory.list({ limit }) });
      }
      if (req.method === 'POST' && pathname === '/api/memory') {
        const body = await readBody(req);
        return json(req, res, 200, { item: memory.add(body) });
      }
      if (req.method === 'DELETE' && pathname === '/api/memory') {
        const qId = url.searchParams.get('id');
        if (qId) return json(req, res, 200, { deleted: memory.delete(qId) });
        return json(req, res, 400, { error: 'Provide id to delete.' });
      }
      const memMatch = pathname.match(/^\/api\/memory\/([^/]+)$/);
      if (memMatch) {
        const id = decodeURIComponent(memMatch[1]);
        if (req.method === 'PATCH') {
          const body = await readBody(req);
          const item = memory.update(id, body);
          return item ? json(req, res, 200, { item }) : json(req, res, 404, { error: 'Memory item not found' });
        }
        if (req.method === 'DELETE') {
          return json(req, res, 200, { deleted: memory.delete(id) });
        }
      }

      // --- Markdown Notes Vault ---
      if (req.method === 'GET' && pathname === '/api/notes') {
        return json(req, res, 200, await tools['notes.list'].run());
      }
      if (req.method === 'POST' && pathname === '/api/notes') {
        const body = await readBody(req);
        return json(req, res, 200, await tools['notes.create'].run(body));
      }
      const noteMatch = pathname.match(/^\/api\/notes\/([^/]+)$/);
      if (noteMatch) {
        const name = decodeURIComponent(noteMatch[1]);
        if (req.method === 'GET' && tools['notes.read']) {
          return json(req, res, 200, await tools['notes.read'].run({ fileName: name }));
        }
        if (req.method === 'PUT') {
          const body = await readBody(req);
          return json(req, res, 200, await tools['notes.create'].run({ ...body, fileName: name, title: body.title || name }));
        }
        if (req.method === 'DELETE' && tools['notes.delete']) {
          return json(req, res, 200, await tools['notes.delete'].run({ fileName: name }));
        }
      }

      // --- 24/7 Autonomous Missions & Webhooks ---
      if (req.method === 'GET' && pathname === '/api/missions') {
        return json(req, res, 200, { missions: scheduler.list() });
      }
      if (req.method === 'POST' && pathname === '/api/missions') {
        const body = await readBody(req);
        return json(req, res, 200, { mission: scheduler.create(body) });
      }
      const mRunsMatch = pathname.match(/^\/api\/missions\/([^/]+)\/runs$/);
      if (req.method === 'GET' && mRunsMatch) {
        return json(req, res, 200, { runs: scheduler.getRunHistory(decodeURIComponent(mRunsMatch[1])) });
      }
      const mRunMatch = pathname.match(/^\/api\/missions\/([^/]+)\/run$/);
      if (req.method === 'POST' && mRunMatch) {
        const m = await scheduler.triggerNow(decodeURIComponent(mRunMatch[1]));
        return m ? json(req, res, 200, { mission: m }) : json(req, res, 404, { error: 'Mission not found' });
      }
      const mToggleMatch = pathname.match(/^\/api\/missions\/([^/]+)\/toggle$/);
      if (req.method === 'POST' && mToggleMatch) {
        const m = scheduler.toggle(decodeURIComponent(mToggleMatch[1]));
        return m ? json(req, res, 200, { mission: m }) : json(req, res, 404, { error: 'Mission not found' });
      }
      const mMatch = pathname.match(/^\/api\/missions\/([^/]+)$/);
      if (mMatch) {
        const id = decodeURIComponent(mMatch[1]);
        if (req.method === 'PATCH') {
          const body = await readBody(req);
          const m = scheduler.update(id, body);
          return m ? json(req, res, 200, { mission: m }) : json(req, res, 404, { error: 'Mission not found' });
        }
        if (req.method === 'DELETE') {
          return json(req, res, 200, { deleted: scheduler.delete(id) });
        }
      }
      const hookMatch = pathname.match(/^\/api\/hooks\/([^/]+)$/);
      if (req.method === 'POST' && hookMatch) {
        const hookId = decodeURIComponent(hookMatch[1]);
        const body = await readBody(req);
        const secret = req.headers['x-majoris-webhook-secret'] || '';
        const mission = scheduler.get(hookId);
        if (!mission) return json(req, res, 404, { error: 'Mission hook not found' });
        if (mission.webhookSecret && !scheduler.verifyWebhookSecret(hookId, secret)) {
          return json(req, res, 401, { error: 'Invalid webhook secret' });
        }
        const m = await scheduler.triggerNow(hookId, body);
        return json(req, res, 200, { ok: true, mission: m });
      }

      // --- External MCP Server Registry ---
      if (req.method === 'GET' && pathname === '/api/mcp/servers') {
        return json(req, res, 200, { servers: mcpClient.listServers() });
      }
      if (req.method === 'POST' && pathname === '/api/mcp/servers') {
        const body = await readBody(req);
        try {
          const added = await mcpClient.addServer(body);
          return json(req, res, 200, added);
        } catch (err) {
          return json(req, res, 400, { error: err?.message || 'Invalid MCP server config' });
        }
      }
      const mcpSrvDel = pathname.match(/^\/api\/mcp\/servers\/([^/]+)$/);
      if (req.method === 'DELETE' && mcpSrvDel) {
        return json(req, res, 200, { deleted: mcpClient.removeServer(decodeURIComponent(mcpSrvDel[1])) });
      }

      // --- Bidirectional MCP Streamable HTTP Endpoint ---
      if (pathname === '/api/mcp') {
        const sid = req.headers['mcp-session-id'] || null;
        if (req.method === 'DELETE') {
          return json(req, res, 200, { deleted: mcpServer.deleteSession(sid) });
        }
        if (req.method === 'GET') {
          return json(req, res, 200, { name: 'majoris-2', version: PKG_VERSION, protocols: ['2025-03-26', '2024-11-05'], tools: Object.keys(tools).length });
        }
        if (req.method === 'POST') {
          const rpc = await readBody(req);
          const out = await mcpServer.handleMessage(rpc, { sessionId: sid });
          const extra = out.sessionId ? { 'Mcp-Session-Id': out.sessionId } : {};
          if (out.status === 202 || out.body === null) {
            return empty(req, res, 202, extra);
          }
          return json(req, res, out.status, out.body, extra);
        }
      }

      // --- QR LAN Pairing Endpoint ---
      if (pathname === '/api/pair') {
        const addr = server.address();
        const activePort = typeof addr === 'object' && addr ? addr.port : port;
        const lanUrls = listLanUrls(activePort, scheme);
        const localUrl = `${scheme}://127.0.0.1:${activePort}`;
        if (req.method === 'POST') {
          const body = await readBody(req);
          if (body.pin) {
            const valid = pairing.verify(body.pin);
            return json(req, res, valid ? 200 : 401, valid ? { ok: true, token: effectiveToken || null, url: lanUrls[0] || localUrl } : { ok: false, error: 'Invalid or expired PIN' });
          }
          return json(req, res, 200, pairing.issue({ baseUrl: lanUrls[0] || localUrl, hostUrls: lanUrls, token: effectiveToken }));
        }
        if (req.method === 'GET') {
          return json(req, res, 200, pairing.getCurrent({ baseUrl: lanUrls[0] || localUrl, hostUrls: lanUrls, token: effectiveToken }));
        }
      }

      // --- Explicit Static Web Allowlist (blocks .git/, daemon/, .agents/, tests/) ---
      const reqRel = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
      const isAllowedStatic = STATIC_ROOT_FILES.has(reqRel) || STATIC_DIR_PREFIXES.some((p) => reqRel.startsWith(p));
      if (!isAllowedStatic || reqRel.includes('..') || reqRel.includes('\0')) {
        return json(req, res, 404, { error: 'Not found' });
      }
      const safePath = path.resolve(path.join(ROOT_DIR, `.${reqRel}`));
      if (!safePath.startsWith(ROOT_DIR + path.sep)) {
        return json(req, res, 403, { error: 'Forbidden' });
      }
      if (fs.existsSync(safePath) && fs.statSync(safePath).isFile()) {
        const ext = path.extname(safePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        fs.createReadStream(safePath).pipe(res);
        return;
      }

      return json(req, res, 404, { error: 'Not found' });
    } catch (err) {
      if (err instanceof URIError) {
        return json(req, res, 400, { error: 'Malformed URI' });
      }
      if (err instanceof HttpBodyError) {
        if (err.status === 413) {
          const { headers } = corsHeadersFor(req);
          res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close', ...headers });
          res.end(JSON.stringify({ error: err.message }));
          return;
        }
        return json(req, res, err.status, { error: err.message });
      }
      return json(req, res, 500, { error: err?.message || 'Internal error' });
    }
  };

  const server = tlsCertPath && tlsKeyPath
    ? https.createServer({ cert: fs.readFileSync(tlsCertPath), key: fs.readFileSync(tlsKeyPath) }, handler)
    : http.createServer(handler);

  return {
    server,
    agent,
    memory,
    scheduler,
    tools,
    router,
    tts,
    policy,
    sessions,
    mcpServer,
    mcpClient,
    pairing,
    authToken: effectiveToken,
    async start() {
      await Promise.all([router.probeLocalModels(), tts.probe()]);
      scheduler.start();
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, resolvedHost, () => {
          const addr = server.address();
          const activePort = typeof addr === 'object' && addr ? addr.port : port;
          const lanUrls = listLanUrls(activePort, scheme);
          resolve({
            host: resolvedHost,
            port: activePort,
            url: `${scheme}://127.0.0.1:${activePort}`,
            lanUrls,
            token: effectiveToken,
          });
        });
      });
    },
    async stop() {
      clearInterval(keepaliveTimer);
      scheduler.stop();
      mcpClient.closeAll();
      for (const res of sseClients) {
        try { res.end(); } catch { /* ignore */ }
      }
      sseClients.clear();
      return new Promise((resolve) => {
        const forceTimer = setTimeout(() => {
          try { server.closeAllConnections?.(); } catch { /* ignore */ }
        }, 350);
        forceTimer.unref?.();
        server.close(() => {
          clearTimeout(forceTimer);
          resolve();
        });
        try { server.closeIdleConnections?.(); } catch { /* ignore */ }
      });
    },
  };
}

// MAJORIS 2.0 — Zero-Dependency Local OS HTTP + SSE + Neural TTS + MCP JSON-RPC 2.0 Server.
// Serves the Spatial PWA, exposes 18 local OS tools, streams live Glass-Box telemetry via SSE,
// provides Neural TTS audio synthesis, bridges Android/iPhone over LAN, and speaks MCP JSON-RPC 2.0.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { MemoryGraph } from './memory.mjs';
import { MissionScheduler } from './scheduler.mjs';
import { createToolRegistry, WORKFLOW_CATALOG } from './tools.mjs';
import { IntelligenceRouter, PERSONAS } from './llm.mjs';
import { MajorisAgent } from './agent.mjs';
import { NeuralVoiceEngine } from './tts.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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
  '.ico': 'image/x-icon',
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 10 * 1024 * 1024) {
        req.destroy();
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

export function createMajorisServer({
  port = Number(process.env.MAJORIS_PORT || 7777),
  host = process.env.MAJORIS_HOST || '127.0.0.1',
  workspaceRoot = process.cwd(),
  memoryPath = null,
  missionsPath = null,
  notesDir = undefined,
  authToken = process.env.MAJORIS_TOKEN || '',
} = {}) {
  const sseClients = new Set();
  const broadcast = (event) => {
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of sseClients) {
      try { res.write(payload); } catch { sseClients.delete(res); }
    }
  };

  const memory = new MemoryGraph(memoryPath);
  const router = new IntelligenceRouter();
  const tts = new NeuralVoiceEngine();
  let agent = null;

  const scheduler = new MissionScheduler({
    filePath: missionsPath,
    onEvent: broadcast,
    onRunMission: async (mission) => agent.run(mission.prompt, { persona: 'sentinel' }),
  });

  const tools = createToolRegistry({ memory, scheduler, workspaceRoot, ...(notesDir ? { notesDir } : {}) });
  agent = new MajorisAgent({ tools, memory, scheduler, router, onTrace: broadcast });

  const json = (res, status, obj) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    });
    res.end(JSON.stringify(obj));
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      });
      res.end();
      return;
    }

    if (authToken && url.pathname.startsWith('/api/')) {
      const provided = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || url.searchParams.get('token');
      if (provided !== authToken) {
        return json(res, 401, { error: 'Unauthorized: provide MAJORIS_TOKEN' });
      }
    }

    try {
      // --- Real-time Glass-Box Server-Sent Events Stream ---
      if (req.method === 'GET' && url.pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
        });
        res.write(`data: ${JSON.stringify({ type: 'connected', ts: new Date().toISOString() })}\n\n`);
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/telemetry') {
        const telemetry = await tools['sys.telemetry'].run();
        return json(res, 200, {
          online: true,
          telemetry,
          memoryCount: memory.items.length,
          missionsCount: scheduler.list().length,
          toolCount: Object.keys(tools).length,
          ts: Date.now(),
        });
      }

      if (req.method === 'GET' && url.pathname === '/api/status') {
        const [telemetry, llm, voiceStatus] = await Promise.all([
          tools['sys.telemetry'].run(),
          router.probeLocalModels(),
          tts.probe(),
        ]);
        return json(res, 200, {
          name: 'MAJORIS 2.0',
          version: '2.2.0',
          online: true,
          daemon: true,
          llm,
          voice: voiceStatus,
          telemetry,
          personas: Object.keys(PERSONAS),
          workflowsCount: WORKFLOW_CATALOG.length,
          memoryCount: memory.items.length,
          missionsCount: scheduler.list().length,
          toolNames: Object.keys(tools),
          mcpEndpoint: '/api/mcp',
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/agent/stream') {
        const body = await readBody(req);
        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        });
        const writeFrame = (obj) => {
          if (!res.writableEnded) res.write(`${JSON.stringify(obj)}\n`);
        };
        try {
          const result = await agent.run(body.prompt || '', {
            lang: body.lang || 'auto',
            persona: body.persona || 'core',
            imageDataUrl: body.imageDataUrl || '',
            activeArtifact: body.activeArtifact || null,
            llmConfig: body.llmConfig || {},
            onEvent: (event) => writeFrame({ type: 'trace', event }),
            onToken: (delta) => writeFrame({ type: 'token', delta }),
          });
          writeFrame({ type: 'done', result });
        } catch (err) {
          writeFrame({ type: 'error', error: err.message });
        } finally {
          if (!res.writableEnded) res.end();
        }
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/agent') {
        const body = await readBody(req);
        const result = await agent.run(body.prompt || '', {
          lang: body.lang || 'auto',
          persona: body.persona || 'core',
          imageDataUrl: body.imageDataUrl || '',
          activeArtifact: body.activeArtifact || null,
          llmConfig: body.llmConfig || {},
        });
        return json(res, 200, result);
      }

      if (req.method === 'POST' && url.pathname === '/api/vision') {
        const body = await readBody(req);
        const result = await agent.run(body.prompt || 'Analyze this live visual frame in detail.', {
          lang: body.lang || 'auto',
          persona: body.persona || 'core',
          imageDataUrl: body.imageDataUrl || '',
          activeArtifact: body.activeArtifact || null,
          llmConfig: body.llmConfig || {},
        });
        return json(res, 200, result);
      }

      // --- Studio-Grade Natural Neural Voice Synthesis (Kokoro / OpenAI HD / ElevenLabs) ---
      if (req.method === 'GET' && url.pathname === '/api/tts/status') {
        return json(res, 200, await tts.probe());
      }

      if (req.method === 'POST' && url.pathname === '/api/tts') {
        const body = await readBody(req);
        const audio = await tts.synthesize(body);
        if (!audio) {
          return json(res, 204, { fallback: 'browser-neural' });
        }
        res.writeHead(200, {
          'Content-Type': audio.contentType,
          'X-Majoris-Voice-Provider': audio.provider,
          'Access-Control-Allow-Origin': '*',
        });
        res.end(audio.buffer);
        return;
      }

      // --- Multi-Step Autonomous Workflow Playbooks ---
      if (req.method === 'GET' && url.pathname === '/api/workflows') {
        return json(res, 200, { workflows: WORKFLOW_CATALOG });
      }

      if (req.method === 'POST' && url.pathname.match(/^\/api\/workflows\/[^/]+\/run$/)) {
        const workflowId = decodeURIComponent(url.pathname.split('/')[3]);
        const body = await readBody(req);
        const result = await agent.run(`workflow:${workflowId} ${body.topic || ''}`.trim(), {
          lang: body.lang || 'auto',
          persona: body.persona || 'core',
          llmConfig: body.llmConfig || {},
        });
        return json(res, 200, result);
      }

      // --- Multimodal Transposer ---
      if (req.method === 'POST' && url.pathname === '/api/transpose') {
        const body = await readBody(req);
        const result = await tools['media.transpose'].run(body);
        broadcast({ type: 'transposed', result });
        return json(res, 200, result);
      }

      // --- Persistent Semantic Memory & Interactive Knowledge Graph ---
      if (req.method === 'GET' && url.pathname === '/api/memory/graph') {
        return json(res, 200, await tools['memory.graph'].run());
      }

      if (req.method === 'GET' && url.pathname === '/api/memory') {
        const q = url.searchParams.get('q');
        return json(res, 200, { items: q ? memory.search(q, 10) : memory.list(40) });
      }

      if (req.method === 'POST' && url.pathname === '/api/memory') {
        const body = await readBody(req);
        const item = memory.add(body);
        return json(res, 201, { item });
      }

      if (req.method === 'DELETE' && url.pathname.startsWith('/api/memory/')) {
        const id = url.pathname.split('/').pop();
        return json(res, 200, { deleted: memory.remove(id) });
      }

      // --- Local Markdown Notes Vault ---
      if (req.method === 'GET' && url.pathname === '/api/notes') {
        return json(res, 200, await tools['notes.list'].run());
      }

      // --- 24/7 Autonomous Background Missions ---
      if (req.method === 'GET' && url.pathname === '/api/missions') {
        return json(res, 200, { missions: scheduler.list() });
      }

      if (req.method === 'POST' && url.pathname === '/api/missions') {
        const body = await readBody(req);
        const m = scheduler.create(body);
        return json(res, 201, { mission: m });
      }

      if (req.method === 'POST' && url.pathname.match(/^\/api\/missions\/[^/]+\/run$/)) {
        const id = url.pathname.split('/')[3];
        const m = await scheduler.triggerNow(id);
        return m ? json(res, 200, { mission: m }) : json(res, 404, { error: 'Mission not found' });
      }

      if (req.method === 'POST' && url.pathname.match(/^\/api\/missions\/[^/]+\/toggle$/)) {
        const id = url.pathname.split('/')[3];
        const m = scheduler.toggle(id);
        return m ? json(res, 200, { mission: m }) : json(res, 404, { error: 'Mission not found' });
      }

      if (req.method === 'DELETE' && url.pathname.startsWith('/api/missions/')) {
        const id = url.pathname.split('/').pop();
        return json(res, 200, { deleted: scheduler.remove(id) });
      }

      // --- Model Context Protocol (MCP) JSON-RPC 2.0 Bridge ---
      if (req.method === 'POST' && url.pathname === '/api/mcp') {
        const rpc = await readBody(req);
        const id = rpc.id ?? null;
        if (rpc.method === 'initialize') {
          return json(res, 200, {
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion: '2024-11-05',
              serverInfo: { name: 'majoris-2', version: '2.1.0' },
              capabilities: { tools: {} },
            },
          });
        }
        if (rpc.method === 'tools/list') {
          return json(res, 200, {
            jsonrpc: '2.0',
            id,
            result: {
              tools: Object.entries(tools).map(([name, def]) => ({
                name,
                description: def.description,
                inputSchema: { type: 'object', additionalProperties: true },
              })),
            },
          });
        }
        if (rpc.method === 'tools/call') {
          const toolName = rpc.params?.name;
          const toolArgs = rpc.params?.arguments || {};
          if (!tools[toolName]) {
            return json(res, 200, { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown tool: ${toolName}` } });
          }
          const output = await tools[toolName].run(toolArgs);
          broadcast({ phase: 'tool.result', tool: `mcp:${toolName}`, ok: true, durationMs: 1, thought: `External MCP client invoked ${toolName}` });
          return json(res, 200, {
            jsonrpc: '2.0',
            id,
            result: { content: [{ type: 'text', text: JSON.stringify(output, null, 2) }] },
          });
        }
        return json(res, 200, { jsonrpc: '2.0', id, error: { code: -32601, message: `Unsupported MCP method: ${rpc.method}` } });
      }

      // --- Static PWA & Spatial HUD Assets ---
      let rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
      const safePath = path.normalize(path.join(ROOT_DIR, rel));
      if (!safePath.startsWith(ROOT_DIR)) return json(res, 403, { error: 'Forbidden' });

      if (fs.existsSync(safePath) && fs.statSync(safePath).isFile()) {
        const ext = path.extname(safePath);
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        fs.createReadStream(safePath).pipe(res);
        return;
      }

      return json(res, 404, { error: 'Not found' });
    } catch (err) {
      return json(res, 500, { error: err.message });
    }
  });

  return {
    server,
    agent,
    memory,
    scheduler,
    tools,
    router,
    tts,
    async start() {
      await Promise.all([router.probeLocalModels(), tts.probe()]);
      scheduler.start();
      return new Promise((resolve) => {
        server.listen(port, host, () => {
          const addr = server.address();
          resolve({ host, port: addr.port, url: `http://${host}:${addr.port}` });
        });
      });
    },
    async stop() {
      scheduler.stop();
      for (const res of sseClients) res.end();
      sseClients.clear();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

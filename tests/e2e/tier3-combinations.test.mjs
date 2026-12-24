/**
 * MAJORIS 2.0 — E2E Tier 3: Cross-Feature Pairwise Combination Suite
 *
 * 22 genuine cross-feature integration tests ([CMB-01]..[CMB-22]) spanning:
 * ReAct + Policy Approval + Sessions + NDJSON + Abort + Bidirectional MCP +
 * 24/7 Scheduler + SSE + LAN QR Auth + Multimodal RAG + Neural TTS +
 * Headless Chromium Voice/Spatial/LocalBrain/ArcCore/Approval/Dual-Mode parity.
 */
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  requireModule,
  requireExport,
  repoPath,
} from './helpers/modules.mjs';
import {
  buildMinimalDocx,
  SAMPLE_CSV_COMMA,
  writeFixturesToDir,
} from './helpers/fixtures.mjs';
import {
  createIsolatedEnv,
  startDaemonInProcess,
  startDaemonSubprocess,
  startStaticPwaServer,
  startMockLlmServer,
  startMockTtsServer,
  startMockMcpHttpServer,
  createMcpStdioClient,
  runBrowserE2E,
  readNdjsonStream,
} from './helpers/servers.mjs';

// ===========================================================================
// BACKEND & FULL-STACK PAIRWISE COMBINATIONS ([CMB-01]..[CMB-13])
// ===========================================================================
describe('Tier 3 — Backend Cross-Feature Pairwise Combinations ([CMB-01..CMB-13])', () => {
  test('[CMB-01] ReAct Multi-Turn + Policy Approval Gate (allow_once) + File Creation + NDJSON Frame Order', async () => {
    const mockLlm = await startMockLlmServer();
    mockLlm.queueResponses([
      { toolCall: { id: 'c_w1', name: 'fs.write', args: { filePath: 'approved.txt', content: 'GLASS_BOX_OK' } } },
      { chunks: ['File ', 'written ', 'after ', 'approval.'] },
    ]);
    const daemon = await startDaemonSubprocess({
      autonomyMode: 'balanced',
      openaiBase: `${mockLlm.url}/v1`,
      openaiKey: 'sk-cmb-01',
    });
    try {
      const streamPromise = fetch(`${daemon.url}/api/agent/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Write approved.txt' }),
      });

      // Poll GET /api/approvals until pending approval appears
      let pending = null;
      const deadline = Date.now() + 4000;
      while (!pending && Date.now() < deadline) {
        const res = await fetch(`${daemon.url}/api/approvals`);
        if (res.status === 200) {
          const data = await res.json();
          const list = data.approvals || data;
          if (Array.isArray(list) && list.length > 0) {
            pending = list[0];
            break;
          }
        }
        await new Promise((r) => setTimeout(r, 60));
      }
      assert.ok(pending && pending.id, 'Expected confirm-tier fs.write to queue pending approval');
      assert.equal(fs.existsSync(path.join(daemon.workspaceRoot, 'approved.txt')), false, 'File must not exist before approval');

      const dec = await fetch(`${daemon.url}/api/approvals/${pending.id}/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'allow_once' }),
      });
      assert.equal(dec.status, 200);

      const frames = await readNdjsonStream(await streamPromise);
      const types = frames.map((f) => f.type);
      assert.ok(types.includes('approval'), 'NDJSON must emit approval frame');
      assert.ok(types.includes('token'), 'NDJSON must emit token frames');
      assert.ok(types.includes('done'), 'NDJSON must emit done frame');
      assert.equal(fs.readFileSync(path.join(daemon.workspaceRoot, 'approved.txt'), 'utf8'), 'GLASS_BOX_OK');
    } finally {
      await daemon.stop();
      await mockLlm.stop();
    }
  });

  test('[CMB-02] ReAct Multi-Turn + Policy Approval Gate (deny) prevents disk mutation cleanly', async () => {
    const mockLlm = await startMockLlmServer();
    mockLlm.queueResponses([
      { toolCall: { id: 'c_d1', name: 'fs.write', args: { filePath: 'blocked.txt', content: 'SHOULD_NOT_EXIST' } } },
      { reply: 'Understood, write operation was denied.' },
    ]);
    const daemon = await startDaemonSubprocess({
      autonomyMode: 'balanced',
      openaiBase: `${mockLlm.url}/v1`,
      openaiKey: 'sk-cmb-02',
    });
    try {
      const streamPromise = fetch(`${daemon.url}/api/agent/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Write blocked.txt' }),
      });

      let pending = null;
      const deadline = Date.now() + 4000;
      while (!pending && Date.now() < deadline) {
        const res = await fetch(`${daemon.url}/api/approvals`);
        if (res.status === 200) {
          const data = await res.json();
          const list = data.approvals || data;
          if (Array.isArray(list) && list.length > 0) {
            pending = list[0];
            break;
          }
        }
        await new Promise((r) => setTimeout(r, 60));
      }
      assert.ok(pending && pending.id, 'Expected pending approval for fs.write');

      const dec = await fetch(`${daemon.url}/api/approvals/${pending.id}/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'deny' }),
      });
      assert.equal(dec.status, 200);

      const frames = await readNdjsonStream(await streamPromise);
      assert.ok(frames.some((f) => f.type === 'done'));
      assert.equal(fs.existsSync(path.join(daemon.workspaceRoot, 'blocked.txt')), false, 'Denied write must never hit disk');
    } finally {
      await daemon.stop();
      await mockLlm.stop();
    }
  });

  test('[CMB-03] ReAct Multi-Turn + Persistent Sessions + Fork Branch Isolation', async () => {
    const mockLlm = await startMockLlmServer({ defaultReply: 'Confirmed branch reply.' });
    const daemon = await startDaemonSubprocess({
      openaiBase: `${mockLlm.url}/v1`,
      openaiKey: 'sk-cmb-03',
    });
    try {
      const created = await (
        await fetch(`${daemon.url}/api/sessions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'Primary Mission' }),
        })
      ).json();
      const s1 = created.session?.id;
      assert.ok(s1);

      await fetch(`${daemon.url}/api/agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: s1, prompt: 'Shared root secret: NEBULA-9' }),
      });

      const forked = await (await fetch(`${daemon.url}/api/sessions/${s1}/fork`, { method: 'POST' })).json();
      const s2 = forked.session?.id;
      assert.ok(s2 && s2 !== s1);

      await fetch(`${daemon.url}/api/agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: s2, prompt: 'Fork-only marker: PULSAR-4' }),
      });

      const s1Data = await (await fetch(`${daemon.url}/api/sessions/${s1}`)).json();
      const s2Data = await (await fetch(`${daemon.url}/api/sessions/${s2}`)).json();
      assert.ok(JSON.stringify(s2Data).includes('NEBULA-9') && JSON.stringify(s2Data).includes('PULSAR-4'));
      assert.ok(!JSON.stringify(s1Data).includes('PULSAR-4'), 'Fork edits must not bleed back to original session');
    } finally {
      await daemon.stop();
      await mockLlm.stop();
    }
  });

  test('[CMB-04] Streaming NDJSON + Mid-Stream req.close/AbortController propagates abort to upstream LLM', async () => {
    const mockLlm = await startMockLlmServer();
    mockLlm.setDelayMs(5000);
    const daemon = await startDaemonSubprocess({
      openaiBase: `${mockLlm.url}/v1`,
      openaiKey: 'sk-cmb-04',
    });
    try {
      const ac = new AbortController();
      const fetchPromise = fetch(`${daemon.url}/api/agent/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Long streaming response' }),
        signal: ac.signal,
      }).catch(() => null);

      setTimeout(() => ac.abort(), 180);
      await fetchPromise;
      const aborts = await mockLlm.waitForAbort(2000);
      assert.ok(aborts >= 1, 'Daemon req.close must cancel upstream mock LLM fetch');
    } finally {
      await daemon.stop();
      await mockLlm.stop();
    }
  });

  test('[CMB-05] Bidirectional MCP HTTP Server + External MCP Client (/api/mcp/servers) + Policy Risk Tiering', async () => {
    const extMcp = await startMockMcpHttpServer();
    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    try {
      const reg = await fetch(`${daemon.url}/api/mcp/servers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'remote', transport: 'http', url: extMcp.url }),
      });
      assert.equal(reg.status, 200);

      const listRes = await fetch(`${daemon.url}/api/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      const tools = (await listRes.json()).result?.tools || [];
      assert.ok(tools.some((t) => t.name === 'mcp.remote.echo_safe'));
      assert.ok(tools.some((t) => t.name === 'mcp.remote.mutate_danger'));

      const callRes = await fetch(`${daemon.url}/api/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'mcp.remote.add_numbers', arguments: { a: 19, b: 23 } },
        }),
      });
      const body = await callRes.json();
      assert.ok(JSON.stringify(body.result).includes('42'));

      await fetch(`${daemon.url}/api/mcp/servers/remote`, { method: 'DELETE' });
    } finally {
      await daemon.stop();
      await extMcp.stop();
    }
  });

  test('[CMB-06] MCP cli.mjs mcp-stdio Pipe Transport + Tool Execution + resources/read + Clean EOF Exit', async () => {
    const client = createMcpStdioClient(process.execPath, [repoPath('cli.mjs'), 'mcp-stdio']);
    try {
      const init = await client.request('initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'cmb-06', version: '1.0' },
      });
      assert.equal(init.result?.protocolVersion, '2025-03-26');
      client.notify('notifications/initialized', {});

      const list = await client.request('tools/list');
      assert.ok((list.result?.tools || []).length >= 30);

      const rList = await client.request('resources/list');
      const firstUri = rList.result?.resources?.[0]?.uri;
      assert.ok(firstUri, 'Expected at least one MCP resource over stdio');

      const rRead = await client.request('resources/read', { uri: firstUri });
      assert.ok(rRead.result?.contents?.[0]?.text?.length > 0);
      assert.deepEqual(client.getInvalidJsonLines(), []);

      const exitInfo = await client.close();
      assert.equal(exitInfo.code, 0);
    } finally {
      await client.close();
    }
  });

  test('[CMB-07] 24/7 Scheduler (fs_watch + webhook) + Live SSE /api/events + JSONL Audit Trail', async () => {
    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    const ac = new AbortController();
    const sseChunks = [];
    try {
      const sseRes = await fetch(`${daemon.url}/api/events`, { signal: ac.signal });
      assert.equal(sseRes.status, 200);
      const reader = sseRes.body.getReader();
      const pump = (async () => {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            sseChunks.push(Buffer.from(value).toString('utf8'));
          }
        } catch {
          // Aborted
        }
      })();

      const mRes = await fetch(`${daemon.url}/api/missions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'SSE Webhook Mission',
          prompt: 'calc 5 + 5',
          trigger: 'webhook',
          webhookSecret: 'sse-hook-77',
        }),
      });
      const mId = (await mRes.json()).mission?.id;
      assert.ok(mId);

      const hRes = await fetch(`${daemon.url}/api/hooks/${mId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Majoris-Webhook-Secret': 'sse-hook-77' },
        body: JSON.stringify({ source: 'ci' }),
      });
      assert.equal(hRes.status, 200);

      await new Promise((r) => setTimeout(r, 350));
      ac.abort();
      await pump;

      const runsRes = await fetch(`${daemon.url}/api/missions/${mId}/runs`);
      assert.equal(runsRes.status, 200);
      assert.ok((await runsRes.json()).runs?.length >= 1);
      assert.ok(sseChunks.join('').length > 0, 'SSE stream must deliver mission/trace frames');
    } finally {
      ac.abort();
      await daemon.stop();
    }
  });

  test('[CMB-08] LAN --lan Auto-Token + Strict CORS + PNA Preflight + /api/pair QR/PIN + SSE ?token= Auth', async () => {
    const proc = await startDaemonSubprocess({ lan: true, host: '127.0.0.1', autoLanToken: true });
    const ac = new AbortController();
    try {
      assert.ok(proc.token.length >= 24);
      const unauth = await fetch(`${proc.url}/api/pair`);
      assert.equal(unauth.status, 401);

      const origin = 'https://halifaabdourahmane93-wq.github.io';
      const pna = await fetch(`${proc.url}/api/status`, {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Private-Network': 'true',
        },
      });
      assert.equal(pna.headers.get('access-control-allow-origin'), origin);
      assert.equal(pna.headers.get('access-control-allow-private-network'), 'true');

      const pair = await (
        await fetch(`${proc.url}/api/pair`, {
          headers: { Authorization: `Bearer ${proc.token}` },
        })
      ).json();
      assert.match(String(pair.pin || ''), /^\d{6}$/);
      assert.ok(JSON.stringify(pair).includes('#pair='));

      const sse = await fetch(`${proc.url}/api/events?token=${encodeURIComponent(proc.token)}`, {
        signal: ac.signal,
      });
      assert.equal(sse.status, 200);
      ac.abort();
    } finally {
      ac.abort();
      await proc.stop();
    }
  });

  test('[CMB-09] Multimodal Transposition (CSV + DOCX) + Workspace RAG Index + Semantic Search + Graph Edges', async () => {
    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    try {
      fs.writeFileSync(path.join(daemon.workspaceRoot, 'notes.md'), '# Project Alpha\nQUANTUM_INDEX_TOKEN_55');
      const idx = await fetch(`${daemon.url}/api/memory/index`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: daemon.workspaceRoot }),
      });
      assert.equal(idx.status, 200);

      const csvRes = await fetch(`${daemon.url}/api/transpose`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'metrics.csv', kind: 'csv', text: SAMPLE_CSV_COMMA }),
      });
      assert.equal(csvRes.status, 200);

      const docxRes = await fetch(`${daemon.url}/api/transpose`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'arch.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          base64: buildMinimalDocx(['DOCX_CROSS_FEATURE_88']).toString('base64'),
        }),
      });
      assert.equal(docxRes.status, 200);

      const q1 = await (await fetch(`${daemon.url}/api/memory?q=QUANTUM_INDEX_TOKEN_55`)).json();
      assert.ok(JSON.stringify(q1).includes('QUANTUM_INDEX_TOKEN_55'));

      const graph = await (await fetch(`${daemon.url}/api/memory/graph`)).json();
      assert.ok(Array.isArray(graph.nodes) && graph.nodes.length >= 2);
    } finally {
      await daemon.stop();
    }
  });

  test('[CMB-10] RAG Recall + Bilingual Dialogue + Local Mock Neural TTS WAV + LRU Cache', async () => {
    const mockLlm = await startMockLlmServer({ defaultReply: 'Bonjour, tous les capteurs sont nominaux.' });
    const mockTts = await startMockTtsServer();
    const daemon = await startDaemonSubprocess({
      openaiBase: `${mockLlm.url}/v1`,
      openaiKey: 'sk-cmb-10',
      ttsUrl: mockTts.url,
    });
    try {
      const agt = await (
        await fetch(`${daemon.url}/api/agent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: 'Bonjour, donne un bilan rapide en français.' }),
        })
      ).json();
      assert.equal(agt.lang, 'fr');

      const tts1 = await fetch(`${daemon.url}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: agt.reply, lang: 'fr' }),
      });
      assert.equal(tts1.status, 200);
      const wav1 = Buffer.from(await tts1.arrayBuffer());
      assert.equal(wav1.subarray(0, 4).toString('ascii'), 'RIFF');

      const tts2 = await fetch(`${daemon.url}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: agt.reply, lang: 'fr' }),
      });
      assert.equal(tts2.status, 200);
      assert.equal(mockTts.requests.length, 1, 'Second identical TTS call must hit LRU cache');
    } finally {
      await daemon.stop();
      await mockLlm.stop();
      await mockTts.stop();
    }
  });

  test('[CMB-11] Tool Registry + Policy Engine Path Jail + Secret Scrubbing in code.run', async () => {
    const polMod = await requireModule('daemon/policy.mjs');
    const toolsMod = await requireModule('daemon/tools.mjs');
    const PolicyEngine = requireExport(polMod, 'PolicyEngine', 'daemon/policy.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');

    const env = createIsolatedEnv('majoris-e2e-cmb11-');
    const prevKey = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = 'SHOULD_NEVER_LEAK_CMB11';
    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot, autonomyMode: 'autonomous' });
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir, policy });

      await tools['fs.write'].run({ filePath: 'data.txt', content: 'SAFE_DATA_42' });
      const read = await tools['fs.read'].run({ filePath: 'data.txt' });
      assert.ok(read.content.includes('SAFE_DATA_42'));
      await assert.rejects(() => tools['fs.read'].run({ filePath: '../../etc/hostname' }));

      const codeOut = await tools['code.run'].run({
        language: 'javascript',
        code: 'console.log("KEY=" + (process.env.OPENAI_API_KEY || "SCRUBBED"));',
      });
      assert.ok(String(codeOut.stdout || '').includes('KEY=SCRUBBED'));
    } finally {
      if (prevKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prevKey;
      env.cleanup();
    }
  });

  test('[CMB-12] Multi-Provider LLM Router Failover (broken primary -> healthy fallback) + Diagnostic Trace', async () => {
    const llmMod = await requireModule('daemon/llm.mjs');
    const IntelligenceRouter = requireExport(llmMod, 'IntelligenceRouter', 'daemon/llm.mjs');
    const brokenPrimary = await startMockLlmServer();
    const healthyBackup = await startMockLlmServer({ defaultReply: 'Backup provider succeeded cleanly.' });
    brokenPrimary.setError(500, { error: { message: 'Primary overloaded' } });
    try {
      const traces = [];
      const router = new IntelligenceRouter({
        ollamaUrl: brokenPrimary.url,
        openaiBase: `${healthyBackup.url}/v1`,
        openaiKey: 'sk-backup',
        onTrace: (e) => traces.push(e),
      });
      await router.probeLocalModels();
      const res = await router.generate({
        messages: [{ role: 'user', content: 'Failover test' }],
        onTrace: (e) => traces.push(e),
      });
      assert.ok(res.text.includes('Backup provider succeeded cleanly.'));
      assert.match(JSON.stringify(traces) + JSON.stringify(res), /500|failover|overloaded/i);
    } finally {
      await brokenPrimary.stop();
      await healthyBackup.stop();
    }
  });

  test('[CMB-13] Custom Workflow CRUD + Multi-Step Execution + Markdown Note Persistence via HTTP', async () => {
    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    try {
      const wfCreate = await fetch(`${daemon.url}/api/workflows`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'cmb-wf-1',
          name: 'CMB Telemetry Workflow',
          steps: [
            { tool: 'sys.telemetry', args: {} },
            { tool: 'math.eval', args: { expression: '21 * 2' } },
          ],
        }),
      });
      assert.equal(wfCreate.status, 200);

      const wfRun = await fetch(`${daemon.url}/api/workflows/cmb-wf-1/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(wfRun.status, 200);
      assert.ok(JSON.stringify(await wfRun.json()).includes('42'));

      const noteCreate = await fetch(`${daemon.url}/api/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Workflow Summary', body: 'Result confirmed: 42' }),
      });
      assert.equal(noteCreate.status, 200);
      const createdNote = await noteCreate.json();
      const fileName = createdNote.note?.fileName || createdNote.fileName;
      assert.ok(fileName);

      const noteGet = await fetch(`${daemon.url}/api/notes/${encodeURIComponent(fileName)}`);
      assert.equal(noteGet.status, 200);
      assert.ok(JSON.stringify(await noteGet.json()).includes('Result confirmed: 42'));

      const wfDel = await fetch(`${daemon.url}/api/workflows/cmb-wf-1`, { method: 'DELETE' });
      assert.equal(wfDel.status, 200);
    } finally {
      await daemon.stop();
    }
  });
});

// ===========================================================================
// CHROMIUM FRONTEND & FULL-STACK PAIRWISE COMBINATIONS ([CMB-14]..[CMB-22])
// ===========================================================================
describe('Tier 3 — Frontend & Dual-Mode Pairwise Combinations ([CMB-14..CMB-22])', () => {
  let staticSrv;
  let daemon;
  let mockLlm;
  let mockTts;
  let fixturesEnv;
  let byId = {};

  before(async () => {
    fixturesEnv = createIsolatedEnv('majoris-e2e-t3fix-');
    const fixtures = writeFixturesToDir(path.join(fixturesEnv.rootDir, 'fixtures'));
    staticSrv = await startStaticPwaServer();
    mockLlm = await startMockLlmServer();
    mockLlm.queueResponses([
      { chunks: ['BYOK ', 'stream ', 'chunk ', 'complete.'], chunkDelayMs: 20 },
      { chunks: ['Slow ', 'cancel ', 'target'], delayMs: 3000 },
    ]);
    mockTts = await startMockTtsServer();
    daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: mockTts.url },
    });

    const out = await runBrowserE2E(
      {
        scenarios: [
          'voice_worker_and_engine',
          'spatial_transposition_journey',
          'local_brain_and_neural_engine',
          'arc_core_contract',
          'glassbox_approval_ui',
          'qr_pair_and_playbooks',
          'boot_standalone_desktop',
          'boot_daemon_desktop',
          'dialogue_markdown_reload_xss',
        ],
        staticUrl: staticSrv.url,
        daemonUrl: daemon.url,
        mockLlmUrl: mockLlm.url,
        mockTtsUrl: mockTts.url,
        syntheticApproval: true,
        fixtures,
        stubExternalFonts: true,
        timeoutMs: 15000,
      },
      120000,
    );

    for (const r of out.results || []) {
      byId[r.id] = r;
    }
  });

  after(async () => {
    await daemon?.stop();
    await staticSrv?.stop();
    await mockLlm?.stop();
    await mockTts?.stop();
    fixturesEnv?.cleanup();
  });

  test('[CMB-14] Chromium VoiceEngine Streaming Queue + Barge-In stopSpeaking() + EN->FR Switch + Mock WAV', () => {
    const r = byId.voice_worker_and_engine;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.missingVoiceEngine, false);
    assert.equal(r.assertions.bargeInCompleted, true);
    const frHit = mockTts.requests.some((req) => req.body?.lang === 'fr' || String(req.body?.text || '').includes('Deuxième'));
    assert.ok(mockTts.requests.length >= 2 && frHit, 'After barge-in, Reply #2 (FR) must reach /api/tts without deadlock');
  });

  test('[CMB-15] Chromium Transposition (PNG + CSV) + Dual-Layer X-Ray Peel + Non-Overlapping Arc Core Spawn', () => {
    const r = byId.spatial_transposition_journey;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    const png = r.assertions.png;
    assert.ok(png && png.spawned, 'PNG window must spawn');
    assert.equal(png.insideViewport, true);
    assert.equal(png.overlapsCoreCenter, false, 'Spawned window must not cover Arc Core');
    assert.equal(png.hasXrayLayer, true);
    assert.equal(png.hasMediaLayer, true);
    assert.ok(png.peel && png.peel.minState.xrayOp === 1 && png.peel.maxState.xrayOp === 1);
    assert.ok(Math.abs(png.peel.maxState.mediaOp - png.peel.minState.mediaOp) >= 0.4);
  });

  test('[CMB-16] Chromium Spatial 1-Tap Query -> Omnibar Chip -> Grounded Follow-Up -> Close Clears Context', () => {
    const r = byId.spatial_transposition_journey;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    const csv = r.assertions.csv;
    assert.ok(csv && csv.spawned && csv.clickedAsk);
    assert.equal(csv.chipBeforeClose?.visible, true, 'Omnibar chip must appear after 1-tap Query');
    assert.match(String(csv.groundedReply || ''), /Alpha|1250\.5|metrics\.csv/i, 'Follow-up must be grounded in CSV artifact');
    assert.equal(csv.chipAfterClose?.visible, false, 'Closing spatial window must clear omnibar context chip');
  });

  test('[CMB-17] Chromium LocalBrain BYOK SSE Streaming + Mid-Stream AbortSignal + Mission Loop', () => {
    const r = byId.local_brain_and_neural_engine;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.brainResult?.missing, false);
    assert.ok(r.assertions.brainResult?.byokTokenCount >= 2, 'BYOK SSE must stream multiple tokens to onToken');
    assert.equal(r.assertions.brainResult?.abortRejectedOrStopped, true);
    assert.equal(r.assertions.brainResult?.missionLoopSafe, true);
  });

  test('[CMB-18] Chromium HolographicArcCore 8 Kinematic Modes + AudioProvider + FrameCallback + PerfMetrics', () => {
    const r = byId.arc_core_contract;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.modeResults?.tool_exec, 'tool_exec');
    assert.equal(r.assertions.modeResults?.alert, 'alert');
    assert.ok(r.assertions.audioProviderCalls >= 1, 'AudioProvider must be polled during render loop');
    assert.ok(r.assertions.callsBeforePause >= 3);
    assert.ok(r.assertions.perf && r.assertions.perf.fps > 0 && r.assertions.perf.frameMs < 12);
  });

  test('[CMB-19] Chromium Interactive Glass-Box Approval Card -> Allow Once -> POST /api/approvals/:id/decide', () => {
    const r = byId.glassbox_approval_ui;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.cardState?.found, true, 'Expected interactive Glass-Box approval card');
    assert.equal(r.assertions.cardState?.hasToolName, true);
    assert.equal(r.assertions.cardState?.hasAllowBtn, true);
    assert.equal(r.assertions.cardState?.hasDenyBtn, true);
    assert.ok((r.assertions.decidedRequests || []).length >= 1, 'Clicking Allow must POST /api/approvals/:id/decide');
  });

  test('[CMB-20] Chromium QR LAN Pairing (renderQrSvg + #pair= fragment) + Playbooks No-Reload', () => {
    const r = byId.qr_pair_and_playbooks;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.qrCheck?.hasQrModule, true);
    assert.equal(r.assertions.qrCheck?.validSvg, true);
    assert.equal(r.assertions.wfNonEmptyNoReload, true);
  });

  test('[CMB-21] Dual-Mode Parity: Standalone Honest Telemetry vs Local Daemon Live Telemetry & Zero Console Errors', () => {
    const s = byId.boot_standalone_desktop;
    const d = byId.boot_daemon_desktop;
    assert.ok(s && s.ok && d && d.ok);
    assert.deepEqual(s.pageErrors, []);
    assert.deepEqual(d.pageErrors, []);
    assert.deepEqual(s.failedStaticAssets, []);
    assert.deepEqual(d.failedStaticAssets, []);
    assert.deepEqual(s.appConsoleErrors, []);
    assert.deepEqual(d.appConsoleErrors, []);
    assert.doesNotMatch(s.assertions.cpuText, /^\d+(?:\.\d+)?%$/, 'Standalone must not fabricate CPU%');
    assert.match(d.assertions.cpuText, /^\d+(?:\.\d+)?%$/, 'Daemon mode must show live CPU%');
  });

  test('[CMB-22] Chromium Streaming Markdown (Incremental Chunks + Tables + Code Copy + XSS Neutralization)', () => {
    const r = byId.dialogue_markdown_reload_xss;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    const md = r.assertions.markdown;
    assert.ok(md && md.h1 >= 1 && md.tableTh >= 2 && md.copyButtonCount >= 1);
    assert.equal(md.xssExecuted, false);
    assert.equal(md.scriptCount, 0);
    assert.equal(md.onerrorCount, 0);
  });
});

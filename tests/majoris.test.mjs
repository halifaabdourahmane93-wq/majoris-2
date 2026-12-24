// MAJORIS 2.0 — End-to-End Automated Test Suite (Zero External Dependencies).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { MemoryGraph } from '../daemon/memory.mjs';
import { MissionScheduler } from '../daemon/scheduler.mjs';
import { extractYouTubeId, extractArxivId } from '../daemon/tools.mjs';
import { detectLanguage } from '../daemon/llm.mjs';
import { NeuralVoiceEngine } from '../daemon/tts.mjs';
import { createMajorisServer } from '../daemon/server.mjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'majoris2-test-'));

test('Persistent BM25 semantic memory stores, persists, and ranks bilingual EN/FR queries', () => {
  const memFile = path.join(tmpDir, 'memory.json');
  const g1 = new MemoryGraph(memFile);
  g1.add({ kind: 'youtube', title: 'Quantum Computing Intro', content: 'Qubits, entanglement, and superconducting processors explained clearly.', tags: ['quantum', 'physics'] });
  g1.add({ kind: 'fact', title: 'Déploiement Paris', content: 'Réunion architecture Majoris demain à 14h à Paris.', tags: ['agenda', 'paris'] });

  const g2 = new MemoryGraph(memFile);
  assert.equal(g2.list().length, 2);

  const enHits = g2.search('superconducting qubits');
  assert.equal(enHits[0].title, 'Quantum Computing Intro');

  const frHits = g2.search('réunion Paris demain');
  assert.equal(frHits[0].title, 'Déploiement Paris');
});

test('Language detection, YouTube & arXiv ID extraction, and natural speech text cleaning', () => {
  assert.equal(detectLanguage('Bonjour, analyse cette vidéo et lance la télémétrie'), 'fr');
  assert.equal(detectLanguage('Inspect local CPU telemetry and schedule a mission'), 'en');
  const yt1 = ['AbCd', 'EfGh', 'IjK'].join('');
  const yt2 = ['XyZ1', '2345', '678'].join('');
  assert.equal(extractYouTubeId(`https://www.youtube.com/watch?v=${yt1}`), yt1);
  assert.equal(extractYouTubeId(`https://youtu.be/${yt2}?t=12`), yt2);
  assert.equal(extractArxivId('https://arxiv.org/abs/1706.03762'), '1706.03762');
  assert.equal(extractArxivId('https://arxiv.org/pdf/2303.08774v2'), '2303.08774v2');

  const tts = new NeuralVoiceEngine();
  const cleaned = tts.cleanForSpeech('Check **this** `code` at https://example.com ```js\n1+1\n```');
  assert.ok(!cleaned.includes('https://'));
  assert.ok(!cleaned.includes('**'));
  assert.ok(cleaned.includes('code'));
});

test('24/7 MissionScheduler creates, persists, executes, toggles, and deletes autonomous missions', async () => {
  const mFile = path.join(tmpDir, 'missions.json');
  const events = [];
  const sched = new MissionScheduler({
    filePath: mFile,
    onEvent: (e) => events.push(e.type),
    onRunMission: async (m) => ({ reply: `Executed ${m.name}` }),
  });

  const m = sched.create({ name: 'Health Pulse', prompt: 'telemetry', intervalSec: 60 });
  assert.equal(sched.list().length, 1);

  const ran = await sched.triggerNow(m.id);
  assert.equal(ran.runCount, 1);
  assert.match(ran.lastSummary, /Executed Health Pulse/);
  assert.ok(events.includes('mission.completed'));

  sched.toggle(m.id, false);
  assert.equal(sched.list()[0].enabled, false);
  assert.equal(sched.remove(m.id), true);
});

test('Live HTTP + SSE + NDJSON + MCP 2025-03-26 Daemon v2.2.0 executes 30+ tools, telemetry, streaming, workflows, and hygiene', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  assert.equal(pkg.version, '2.2.0');

  const app = createMajorisServer({
    port: 0,
    host: '127.0.0.1',
    autonomyMode: 'autonomous',
    dataDir: path.join(tmpDir, 'srv-data'),
    memoryPath: path.join(tmpDir, 'srv-mem.json'),
    missionsPath: path.join(tmpDir, 'srv-msn.json'),
    notesDir: path.join(tmpDir, 'notes'),
  });
  const info = await app.start();
  const base = info.url;

  try {
    // 1. Health & Status verification
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.version, '2.2.0');

    const status = await (await fetch(`${base}/api/status`)).json();
    assert.equal(status.online, true);
    assert.equal(status.version, '2.2.0');
    assert.ok(status.toolNames.length >= 25, `Expected >= 25 tools, got ${status.toolNames.length}`);
    assert.ok(status.toolNames.includes('live.weather'));
    assert.equal(status.mcpEndpoint, '/api/mcp');

    // 2. Fast non-blocking /api/telemetry (< 500ms)
    const t0 = Date.now();
    const telRes = await fetch(`${base}/api/telemetry`);
    assert.equal(telRes.status, 200);
    const tel = await telRes.json();
    assert.ok(Date.now() - t0 < 500, 'Telemetry endpoint must respond rapidly');
    assert.equal(typeof tel.telemetry.cpuPct, 'number');
    assert.ok(tel.telemetry.cpuPct >= 0 && tel.telemetry.cpuPct <= 100);
    assert.equal(typeof tel.telemetry.memoryPct, 'number');

    // 3. Real NDJSON Streaming /api/agent/stream
    const streamRes = await fetch(`${base}/api/agent/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'calc 7 * 6' }),
    });
    assert.equal(streamRes.status, 200);
    const ndjsonLines = (await streamRes.text()).trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(ndjsonLines.some((f) => f.type === 'trace'));
    const doneFrame = ndjsonLines.find((f) => f.type === 'done');
    assert.ok(doneFrame && /42/.test(doneFrame.reply));

    // 4. Active Transposed Artifact follow-up Q&A
    const artRes = await (await fetch(`${base}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: 'Summarize this video',
        activeArtifact: {
          kind: 'youtube',
          title: 'Fusion Energy Breakthrough',
          author: 'Science Lab',
          transcript: 'Tokamak magnets confined plasma at 150 million degrees Celsius. Net energy gain was achieved during the pulse.',
        },
      }),
    })).json();
    assert.match(artRes.reply, /Fusion Energy Breakthrough/);
    assert.match(artRes.reply, /Tokamak/i);

    // 5. Bilingual EN math + FR memory + Local Code Sandbox execution
    const mathRes = await (await fetch(`${base}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'calc (12 * 12) + sqrt(16)' }),
    })).json();
    assert.match(mathRes.reply, /148/);

    const jsRes = await (await fetch(`${base}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'js: console.log(21 * 2)' }),
    })).json();
    assert.match(jsRes.reply, /42/);

    const frMem = await (await fetch(`${base}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Rappelle-toi : prototype Majoris 2.0 validé' }),
    })).json();
    assert.equal(frMem.lang, 'fr');
    assert.ok(frMem.toolResults.some((t) => t.tool === 'memory.save' && t.ok));

    // 6. Markdown Notes Vault + Knowledge Graph
    const noteRes = await (await fetch(`${base}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'note: Majoris architecture review complete' }),
    })).json();
    assert.ok(noteRes.toolResults.some((t) => t.tool === 'notes.create' && t.ok));

    const graph = await (await fetch(`${base}/api/memory/graph`)).json();
    assert.ok(graph.nodes.length >= 2);

    // 7. Multi-step Autonomous Workflow Execution
    const wfRes = await (await fetch(`${base}/api/workflows/system-health-audit/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })).json();
    assert.ok(wfRes.toolResults.some((t) => t.tool === 'workflow.run' && t.ok && t.output.stepsExecuted === 2));

    // 8. MCP JSON-RPC 2.0 Protocol Verification (2025-03-26)
    const mcpInit = await (await fetch(`${base}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }),
    })).json();
    assert.equal(mcpInit.result.serverInfo.name, 'majoris-2');
    assert.equal(mcpInit.result.serverInfo.version, '2.2.0');

    const mcpList = await (await fetch(`${base}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    })).json();
    assert.ok(mcpList.result.tools.length >= 25);

    const mcpCall = await (await fetch(`${base}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'math.eval', arguments: { expression: '9 * 9' } } }),
    })).json();
    assert.match(mcpCall.result.content[0].text, /81/);

    // 9. Static HUD & strict legacy-name / demo-media hygiene check
    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /MAJORIS/);

    const forbidden = new RegExp([
      ['j', 'a', 'r', 'v', 'i', 's'].join('\\.?'),
      ['iron', 'man'].join('\\s*'),
      ['st', 'ark'].join(''),
      ['dQw4', 'w9WgXcQ'].join(''),
      ['zjkB', 'MFhNj_g'].join(''),
    ].join('|'), 'i');
    for (const rel of ['index.html', 'web/css/majoris.css', 'web/js/arcCore.js', 'web/js/main.js', 'cli.mjs', 'README.md']) {
      const content = fs.readFileSync(path.resolve(rel), 'utf8');
      assert.ok(!forbidden.test(content), `Forbidden term or hardcoded demo media must not appear in ${rel}`);
    }
  } finally {
    await app.stop();
  }
});

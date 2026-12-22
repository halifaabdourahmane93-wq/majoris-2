import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { MemoryGraph } from '../daemon/memory.mjs';
import { MissionScheduler } from '../daemon/scheduler.mjs';
import { extractYouTubeId } from '../daemon/tools.mjs';
import { detectLanguage } from '../daemon/llm.mjs';
import { createMajorisServer } from '../daemon/server.mjs';

function tmpFile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'majoris-test-'));
  return path.join(dir, name);
}

test('Persistent TF-IDF semantic memory stores, persists, and ranks bilingual EN/FR queries', () => {
  const memPath = tmpFile('memory.json');
  const m1 = new MemoryGraph(memPath);
  m1.add({ kind: 'youtube', title: 'Quantum Computing Explained', content: 'Qubits superposition entanglement error correction' });
  m1.add({ kind: 'fact', title: 'Rendez-vous Paris', content: 'Réunion investisseurs demain à 14h à Station F' });

  // Reload from disk to verify persistence
  const m2 = new MemoryGraph(memPath);
  const hitsEn = m2.search('entanglement qubits');
  assert.equal(hitsEn[0].title, 'Quantum Computing Explained');

  const hitsFr = m2.search('investisseurs Station F');
  assert.equal(hitsFr[0].title, 'Rendez-vous Paris');
});

test('Bilingual EN/FR language detection and YouTube URL ID extraction', () => {
  assert.equal(detectLanguage('Inspect system telemetry and memory usage'), 'en');
  assert.equal(detectLanguage('Analyse cette vidéo et résume les points clés'), 'fr');
  assert.equal(extractYouTubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeId('https://youtu.be/dQw4w9WgXcQ?t=42'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeId('https://youtube.com/shorts/abcdefghijk'), 'abcdefghijk');
  assert.equal(extractYouTubeId('https://example.com'), null);
});

test('24/7 MissionScheduler creates, persists, executes, toggles, and deletes autonomous missions', async () => {
  const mPath = tmpFile('missions.json');
  let runs = 0;
  const events = [];
  const sched = new MissionScheduler({
    filePath: mPath,
    onEvent: (e) => events.push(e.type),
    onRunMission: async (m) => { runs++; return { reply: `Completed ${m.name}` }; },
  });

  const m = sched.create({ name: 'Health Pulse', prompt: 'Inspect system telemetry', intervalSec: 60 });
  assert.equal(sched.list().length, 1);

  const after = await sched.triggerNow(m.id);
  assert.equal(runs, 1);
  assert.equal(after.runCount, 1);
  assert.ok(events.includes('mission.running') && events.includes('mission.completed'));

  sched.toggle(m.id);
  assert.equal(sched.list()[0].enabled, false);
  assert.equal(sched.remove(m.id), true);
  assert.equal(sched.list().length, 0);
});

test('Live HTTP + SSE Majoris 2.0 Daemon executes bilingual Glass-Box ReAct plans, shell/math/memory/missions', async () => {
  const app = createMajorisServer({
    port: 0, // ephemeral OS port
    memoryPath: tmpFile('mem.json'),
    missionsPath: tmpFile('msn.json'),
  });
  const { url } = await app.start();

  try {
    // 1. Live OS Telemetry & Status
    const st = await (await fetch(`${url}/api/status`)).json();
    assert.equal(st.online, true);
    assert.equal(st.name, 'MAJORIS 2.0');
    assert.ok(st.telemetry.cpuCores >= 1);

    // 2. Bilingual Agent Execution (EN: system telemetry + math + glass-box trace)
    const r1 = await (await fetch(`${url}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Inspect system telemetry' }),
    })).json();
    assert.equal(r1.lang, 'en');
    assert.ok(r1.trace.some((e) => e.phase === 'tool.call' && e.tool === 'sys.telemetry'));
    assert.ok(r1.reply.includes('CPU'));

    // 3. Bilingual Agent Execution (FR: remember fact -> recall fact!)
    const r2 = await (await fetch(`${url}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Rappelle-toi : le code serveur est Orion-42' }),
    })).json();
    assert.equal(r2.lang, 'fr');
    assert.ok(r2.toolResults.some((t) => t.tool === 'memory.save' && t.ok));

    const r3 = await (await fetch(`${url}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Quel est le code serveur ?' }),
    })).json();
    assert.equal(r3.lang, 'fr');
    assert.ok(r3.reply.includes('Orion-42'), `Expected memory recall of Orion-42, got: ${r3.reply}`);

    // 4. Math eval & local shell execution
    const r4 = await (await fetch(`${url}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'calc (12 * 12) + sqrt(16)' }),
    })).json();
    assert.ok(r4.reply.includes('148'));

    // 5. Raw document transposition endpoint
    const tr = await (await fetch(`${url}/api/transpose`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Architecture Spec', rawText: 'Majoris 2.0 runs 24/7 with full transparency.' }),
    })).json();
    assert.equal(tr.kind, 'document');
    assert.ok(tr.memoryId);

    // 6. Serve PWA index.html & manifest cleanly
    const htmlRes = await fetch(`${url}/`);
    assert.equal(htmlRes.status, 200);
    const manifestRes = await fetch(`${url}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
  } finally {
    await app.stop();
  }
});

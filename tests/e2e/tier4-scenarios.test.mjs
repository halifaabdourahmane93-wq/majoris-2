/**
 * MAJORIS 2.0 — E2E Tier 4: Full Real-World End-to-End User Scenarios
 *
 * 12 complete end-to-end journeys ([SCN-01]..[SCN-12]) spanning:
 * CLI + Daemon + Workspace Git/RAG + Multi-Step ReAct + Interactive Approval +
 * Bidirectional MCP (HTTP + stdio + external client) + Custom Workflows + Notes +
 * Neural TTS + 24/7 Webhooks/SSE + Real Headless Chromium Desktop (1440x900) &
 * Mobile (390x844) across BOTH Local Daemon Mode and Standalone Static PWA Mode.
 */
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { repoPath } from './helpers/modules.mjs';
import {
  buildMinimalPdf,
  buildMinimalDocx,
  SAMPLE_CSV_COMMA,
  writeFixturesToDir,
} from './helpers/fixtures.mjs';
import {
  createIsolatedEnv,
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
// BACKEND / CLI / ECOSYSTEM END-TO-END SCENARIOS ([SCN-01], [SCN-02], [SCN-03], [SCN-12])
// ===========================================================================
describe('Tier 4 — Autonomous Local OS, LAN, Bilingual RAG & MCP Journeys', () => {
  test('[SCN-01] Full Autonomous Local OS Coding Lifecycle (CLI -> RAG -> Multi-Step ReAct w/ Approval -> MCP -> Workflow -> Notes -> TTS -> Webhook -> SIGTERM)', async () => {
    const mockLlm = await startMockLlmServer();
    const mockTts = await startMockTtsServer();
    const daemon = await startDaemonSubprocess({
      autonomyMode: 'balanced',
      openaiBase: `${mockLlm.url}/v1`,
      openaiKey: 'sk-scn-01',
      ttsUrl: mockTts.url,
    });

    const sseAc = new AbortController();
    const sseChunks = [];
    try {
      // 1. Initialize real git workspace inside daemon.workspaceRoot
      fs.mkdirSync(path.join(daemon.workspaceRoot, 'src'), { recursive: true });
      fs.mkdirSync(path.join(daemon.workspaceRoot, 'docs'), { recursive: true });
      fs.writeFileSync(
        path.join(daemon.workspaceRoot, 'src', 'calc.js'),
        'export function multiply(a, b) {\n  return a + b; // BUG\n}\n',
      );
      fs.writeFileSync(
        path.join(daemon.workspaceRoot, 'docs', 'architecture.md'),
        '# MAJORIS Core Spec\nUNIQUE_ARCH_SPEC_2026\n',
      );
      execFileSync('git', ['init'], { cwd: daemon.workspaceRoot });
      execFileSync('git', ['config', 'user.email', 'scn01@majoris.invalid'], { cwd: daemon.workspaceRoot });
      execFileSync('git', ['config', 'user.name', 'Majoris SCN01'], { cwd: daemon.workspaceRoot });
      execFileSync('git', ['add', '.'], { cwd: daemon.workspaceRoot });
      execFileSync('git', ['commit', '-m', 'Initial buggy calc'], { cwd: daemon.workspaceRoot });

      // 2. Verify /api/health
      const health = await (await fetch(`${daemon.url}/api/health`)).json();
      assert.equal(health.ok, true);
      assert.equal(health.version, '2.2.0');

      // 3. Index workspace RAG
      const idx = await fetch(`${daemon.url}/api/memory/index`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: daemon.workspaceRoot }),
      });
      assert.equal(idx.status, 200);
      const recall = await (await fetch(`${daemon.url}/api/memory?q=UNIQUE_ARCH_SPEC_2026`)).json();
      assert.ok(JSON.stringify(recall).includes('UNIQUE_ARCH_SPEC_2026'));

      // 4. Open SSE observer & queue 4-turn ReAct coding session
      const sseRes = await fetch(`${daemon.url}/api/events`, { signal: sseAc.signal });
      assert.equal(sseRes.status, 200);
      const sseReader = sseRes.body.getReader();
      const ssePump = (async () => {
        try {
          while (true) {
            const { done, value } = await sseReader.read();
            if (done) break;
            sseChunks.push(Buffer.from(value).toString('utf8'));
          }
        } catch {
          // Closed
        }
      })();

      mockLlm.queueResponses([
        {
          toolCalls: [
            { id: 'c1', name: 'fs.search', args: { query: 'BUG' } },
            { id: 'c2', name: 'fs.read', args: { filePath: 'src/calc.js' } },
          ],
        },
        {
          toolCall: {
            id: 'c3',
            name: 'fs.patch',
            args: {
              filePath: 'src/calc.js',
              search: 'return a + b; // BUG',
              replace: 'return a * b; // FIXED',
            },
          },
        },
        {
          toolCall: {
            id: 'c4',
            name: 'code.run',
            args: {
              language: 'javascript',
              code: 'const m = await import("./src/calc.js"); console.log("CHECK=" + m.multiply(6, 7));',
            },
          },
        },
        {
          chunks: ['## Engineering Report\n', 'Fixed `src/calc.js`: `multiply(6, 7) === 42`.'],
        },
      ]);

      const streamPromise = fetch(`${daemon.url}/api/agent/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Find and fix the bug in src/calc.js and verify it.' }),
      });

      // Approve confirm-tier fs.patch & code.run as they arrive
      const approvedIds = new Set();
      const approvalLoop = (async () => {
        const until = Date.now() + 8000;
        while (Date.now() < until && approvedIds.size < 2) {
          const r = await fetch(`${daemon.url}/api/approvals`);
          if (r.status === 200) {
            const body = await r.json();
            for (const item of body.approvals || []) {
              if (approvedIds.has(item.id)) continue;
              approvedIds.add(item.id);
              await fetch(`${daemon.url}/api/approvals/${item.id}/decide`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ decision: approvedIds.size === 1 ? 'allow_once' : 'allow_session' }),
              });
            }
          }
          await new Promise((res) => setTimeout(res, 60));
        }
      })();

      const frames = await readNdjsonStream(await streamPromise);
      await approvalLoop;
      const done = frames.find((f) => f.type === 'done');
      assert.ok(done && done.reply.includes('42'));

      // 5. Verify patched file & inspect git.diff via MCP
      assert.ok(fs.readFileSync(path.join(daemon.workspaceRoot, 'src', 'calc.js'), 'utf8').includes('return a * b'));
      const mcpDiff = await (
        await fetch(`${daemon.url}/api/mcp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'git.diff', arguments: {} } }),
        })
      ).json();
      assert.ok(JSON.stringify(mcpDiff.result).includes('return a * b'));

      // 6. Custom workflow + Note + TTS + Webhook
      await fetch(`${daemon.url}/api/workflows`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'scn1-wf', name: 'Post-Fix Audit', steps: [{ tool: 'sys.telemetry', args: {} }] }),
      });
      const wfRun = await fetch(`${daemon.url}/api/workflows/scn1-wf/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(wfRun.status, 200);

      const tts = await fetch(`${daemon.url}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: done.reply, lang: 'en' }),
      });
      assert.equal(tts.status, 200);
      assert.equal(Buffer.from(await tts.arrayBuffer()).subarray(0, 4).toString('ascii'), 'RIFF');

      const mCreated = await (
        await fetch(`${daemon.url}/api/missions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'SCN1 Hook', prompt: 'calc 2+2', trigger: 'webhook', webhookSecret: 's1' }),
        })
      ).json();
      const hookRes = await fetch(`${daemon.url}/api/hooks/${mCreated.mission.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Majoris-Webhook-Secret': 's1' },
        body: JSON.stringify({ ok: true }),
      });
      assert.equal(hookRes.status, 200);

      sseAc.abort();
      await ssePump;
      assert.ok(sseChunks.join('').length > 0);

      // 7. Graceful SIGTERM shutdown
      const { code } = await daemon.stop({ signal: 'SIGTERM' });
      assert.equal(code, 0, `Expected graceful SIGTERM exit 0, got ${code}`);
    } finally {
      sseAc.abort();
      await daemon.stop();
      await mockLlm.stop();
      await mockTts.stop();
    }
  });

  test('[SCN-02] Secure LAN Remote Pairing & Operations Journey (--lan auto-token, CORS/PNA, /api/pair, Auth SSE)', async () => {
    const proc = await startDaemonSubprocess({ lan: true, host: '127.0.0.1', autoLanToken: true });
    const sseAc = new AbortController();
    try {
      assert.ok(proc.token && proc.token.length >= 24);
      assert.equal((await fetch(`${proc.url}/api/status`)).status, 401);

      const evilCors = await fetch(`${proc.url}/api/status`, {
        headers: { Origin: 'https://attacker.invalid', Authorization: `Bearer ${proc.token}` },
      });
      assert.equal(evilCors.headers.get('access-control-allow-origin'), null);

      const pagesOrigin = 'https://halifaabdourahmane93-wq.github.io';
      const pre = await fetch(`${proc.url}/api/status`, {
        method: 'OPTIONS',
        headers: {
          Origin: pagesOrigin,
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Private-Network': 'true',
        },
      });
      assert.equal(pre.headers.get('access-control-allow-origin'), pagesOrigin);
      assert.equal(pre.headers.get('access-control-allow-private-network'), 'true');

      const pair = await (
        await fetch(`${proc.url}/api/pair`, { headers: { Authorization: `Bearer ${proc.token}` } })
      ).json();
      assert.match(String(pair.pin || ''), /^\d{6}$/);
      assert.ok(JSON.stringify(pair).includes('#pair='));

      const confirm = await fetch(`${proc.url}/api/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${proc.token}` },
        body: JSON.stringify({ pin: pair.pin }),
      });
      assert.equal(confirm.status, 200);

      const sse = await fetch(`${proc.url}/api/events?token=${encodeURIComponent(proc.token)}`, {
        signal: sseAc.signal,
      });
      assert.equal(sse.status, 200);
      sseAc.abort();

      const { code } = await proc.stop({ signal: 'SIGTERM' });
      assert.equal(code, 0);
    } finally {
      sseAc.abort();
      await proc.stop();
    }
  });

  test('[SCN-03] Bilingual EN/FR Multimodal Research Pipeline (CSV+DOCX+PDF -> RAG -> ReAct -> Fork -> Bilingual TTS)', async () => {
    const mockLlm = await startMockLlmServer();
    mockLlm.queueResponses([
      { reply: 'English synthesis: Alpha Core revenue is 1250.5 and DOCX sentinel 2026 confirmed.' },
      { reply: 'Synthèse française : le rapport PDF 2026 et la télémétrie sont opérationnels.' },
    ]);
    const mockTts = await startMockTtsServer();
    const daemon = await startDaemonSubprocess({
      openaiBase: `${mockLlm.url}/v1`,
      openaiKey: 'sk-scn-03',
      ttsUrl: mockTts.url,
    });
    try {
      for (const payload of [
        { title: 'metrics.csv', kind: 'csv', text: SAMPLE_CSV_COMMA },
        {
          title: 'arch.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          base64: buildMinimalDocx(['MAJORIS DOCX SENTINEL 2026']).toString('base64'),
        },
        {
          title: 'brief.pdf',
          mimeType: 'application/pdf',
          base64: buildMinimalPdf(['MAJORIS PDF SENTINEL 2026']).toString('base64'),
        },
      ]) {
        const res = await fetch(`${daemon.url}/api/transpose`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        assert.equal(res.status, 200);
      }

      const sess = await (
        await fetch(`${daemon.url}/api/sessions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'Bilingual Research' }),
        })
      ).json();
      const sid = sess.session?.id;
      assert.ok(sid);

      const enTurn = await (
        await fetch(`${daemon.url}/api/agent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sid, prompt: 'Summarize the transposed documents in English.' }),
        })
      ).json();
      assert.equal(enTurn.lang, 'en');

      const fork = await (await fetch(`${daemon.url}/api/sessions/${sid}/fork`, { method: 'POST' })).json();
      const frTurn = await (
        await fetch(`${daemon.url}/api/agent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: fork.session.id, prompt: 'Résume maintenant le bilan en français.' }),
        })
      ).json();
      assert.equal(frTurn.lang, 'fr');

      for (const [text, lang] of [
        [enTurn.reply, 'en'],
        [frTurn.reply, 'fr'],
      ]) {
        const ttsRes = await fetch(`${daemon.url}/api/tts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, lang }),
        });
        assert.equal(ttsRes.status, 200);
        assert.equal(Buffer.from(await ttsRes.arrayBuffer()).subarray(0, 4).toString('ascii'), 'RIFF');
      }
    } finally {
      await daemon.stop();
      await mockLlm.stop();
      await mockTts.stop();
    }
  });

  test('[SCN-12] Bidirectional MCP Developer Ecosystem Journey (HTTP + stdio + External MCP Server)', async () => {
    const extMcp = await startMockMcpHttpServer();
    const daemon = await startDaemonSubprocess();
    const stdioClient = createMcpStdioClient(process.execPath, [repoPath('cli.mjs'), 'mcp-stdio']);
    try {
      // 1. Register external MCP server on live daemon
      const reg = await fetch(`${daemon.url}/api/mcp/servers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'devext', transport: 'http', url: extMcp.url }),
      });
      assert.equal(reg.status, 200);

      // 2. Call mounted external tool over Streamable HTTP /api/mcp
      const httpCall = await (
        await fetch(`${daemon.url}/api/mcp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'mcp.devext.echo_safe', arguments: { text: 'ECOSYSTEM_OK' } },
          }),
        })
      ).json();
      assert.ok(JSON.stringify(httpCall.result).includes('EXT_ECHO:ECOSYSTEM_OK'));

      // 3. Speak MCP 2025-03-26 over cli.mjs mcp-stdio
      const init = await stdioClient.request('initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'scn-12', version: '1.0' },
      });
      assert.equal(init.result?.protocolVersion, '2025-03-26');
      stdioClient.notify('notifications/initialized', {});
      const calc = await stdioClient.request('tools/call', {
        name: 'math.eval',
        arguments: { expression: '2^10' },
      });
      assert.ok(JSON.stringify(calc.result).includes('1024'));
      assert.deepEqual(stdioClient.getInvalidJsonLines(), []);

      // 4. Clean unmount & exit
      assert.equal((await fetch(`${daemon.url}/api/mcp/servers/devext`, { method: 'DELETE' })).status, 200);
      const exitInfo = await stdioClient.close();
      assert.equal(exitInfo.code, 0);
    } finally {
      await stdioClient.close();
      await daemon.stop();
      await extMcp.stop();
    }
  });
});

// ===========================================================================
// REAL HEADLESS CHROMIUM END-TO-END USER JOURNEYS ([SCN-04]..[SCN-11])
// Batched into ONE Chromium browser launch with isolated fresh context per journey!
// ===========================================================================
describe('Tier 4 — Real Headless Chromium Desktop & Mobile E2E Journeys ([SCN-04..SCN-11])', () => {
  let staticSrv;
  let daemon;
  let mockLlm;
  let mockTts;
  let fixturesEnv;
  let byId = {};

  before(async () => {
    fixturesEnv = createIsolatedEnv('majoris-e2e-t4fix-');
    const fixtures = writeFixturesToDir(path.join(fixturesEnv.rootDir, 'fixtures'));
    staticSrv = await startStaticPwaServer();
    mockTts = await startMockTtsServer();
    mockLlm = await startMockLlmServer();
    // Script live daemon confirm-tier tool call for SCN-09
    mockLlm.queueResponses([
      { toolCall: { id: 'scn9_sh', name: 'shell.exec', args: { command: 'echo MAJORIS_APPROVED_77' } } },
      { reply: 'Executed cleanly: MAJORIS_APPROVED_77' },
    ]);
    daemon = await startDaemonSubprocess({
      autonomyMode: 'balanced',
      openaiBase: `${mockLlm.url}/v1`,
      openaiKey: 'sk-t4-browser',
      ttsUrl: mockTts.url,
    });

    const out = await runBrowserE2E(
      {
        scenarios: [
          'glassbox_approval_ui',
          'boot_standalone_desktop',
          'boot_standalone_mobile',
          'boot_daemon_desktop',
          'boot_daemon_mobile',
          'dialogue_markdown_reload_xss',
          'spatial_transposition_journey',
          'voice_worker_and_engine',
          'qr_pair_and_playbooks',
        ],
        staticUrl: staticSrv.url,
        daemonUrl: daemon.url,
        mockLlmUrl: mockLlm.url,
        mockTtsUrl: mockTts.url,
        syntheticApproval: false, // SCN-09 tests REAL live daemon approval gate!
        fixtures,
        stubExternalFonts: true,
        timeoutMs: 20000,
      },
      150000,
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

  test('[SCN-04] Desktop 1440x900 Standalone Static PWA Boot, Honest Telemetry, Bilingual Dialogue & Reload Persistence', () => {
    const r = byId.boot_standalone_desktop;
    assert.ok(r && r.ok, `SCN-04 error: ${r?.error}`);
    assert.deepEqual(r.pageErrors, []);
    assert.deepEqual(r.failedStaticAssets, []);
    assert.deepEqual(r.appConsoleErrors, []);
    assert.equal(r.assertions.hasOverflow, false);
    assert.equal(r.assertions.spatialWindowsOnBoot, 0);
    assert.equal(r.assertions.spatialIframesOnBoot, 0);
    assert.deepEqual(r.assertions.chromeEmojis, []);
    assert.deepEqual(r.assertions.clippedNavControls, []);
    assert.doesNotMatch(r.assertions.cpuText, /^\d+(?:\.\d+)?%$/);
    assert.ok(String(r.assertions.standaloneCalcReply || '').includes('148'));
    assert.ok(String(r.assertions.chatAfterReload || '').includes('148'), 'Standalone chat must persist across reload');
  });

  test('[SCN-05] Mobile 390x844 Standalone Static PWA Ergonomics, Visible Telemetry Strip, >=44px Touch & Glass-Box', () => {
    const r = byId.boot_standalone_mobile;
    assert.ok(r && r.ok, `SCN-05 error: ${r?.error}`);
    assert.deepEqual(r.pageErrors, []);
    assert.deepEqual(r.failedStaticAssets, []);
    assert.deepEqual(r.appConsoleErrors, []);
    assert.equal(r.assertions.hasOverflow, false);
    assert.equal(r.assertions.mobileTelemetryVisible, true);
    assert.equal(r.assertions.cameraVisible, true);
    assert.equal(r.assertions.glassboxDrawerOpens, true);
    assert.equal(r.assertions.glassboxDrawerFits, true);
    assert.ok((r.assertions.touchTargets?.['#btn-mic']?.height ?? 0) >= 44);
  });

  test('[SCN-06] Desktop 1440x900 Local Daemon Mode Live Telemetry, Streaming Markdown, Copy Button, XSS & Expandable Glass-Box', () => {
    const d = byId.boot_daemon_desktop;
    const m = byId.dialogue_markdown_reload_xss;
    assert.ok(d && d.ok && m && m.ok);
    assert.deepEqual(d.pageErrors, []);
    assert.deepEqual(d.failedStaticAssets, []);
    assert.deepEqual(d.appConsoleErrors, []);
    assert.match(d.assertions.daemonPillText, /live|daemon|online/i);
    assert.equal(d.assertions.daemonPillClipped, false);
    assert.match(d.assertions.cpuText, /^\d+(?:\.\d+)?%$/);
    assert.equal(d.assertions.traceInfo?.expandedHasDetail, true);

    assert.equal(m.assertions.cmdTagName, 'TEXTAREA');
    assert.equal(m.assertions.markdown?.h1 >= 1 && m.assertions.markdown?.tableTh >= 2, true);
    assert.ok((m.assertions.markdown?.copyButtonCount ?? 0) >= 1);
    assert.equal(m.assertions.markdown?.xssExecuted, false);
    assert.equal(m.assertions.persistedAfterReload, true);
  });

  test('[SCN-07] Mobile 390x844 Local Daemon Mode Parity, Live Telemetry Strip, Non-Clipped Pill & Glass-Box Drawer', () => {
    const r = byId.boot_daemon_mobile;
    assert.ok(r && r.ok, `SCN-07 error: ${r?.error}`);
    assert.deepEqual(r.pageErrors, []);
    assert.deepEqual(r.failedStaticAssets, []);
    assert.deepEqual(r.appConsoleErrors, []);
    assert.equal(r.assertions.hasOverflow, false);
    assert.equal(r.assertions.mobileTelemetryVisible, true);
    assert.equal(r.assertions.daemonPillClipped, false);
    assert.equal(r.assertions.glassboxOpens, true);
  });

  test('[SCN-08] Full Multimodal Spatial X-Ray Journey in Desktop Chromium (CSV+JSON+JS+PDF+PNG+Corrupt + Peel + Grounded Q&A)', () => {
    const r = byId.spatial_transposition_journey;
    assert.ok(r && r.ok, `SCN-08 error: ${r?.error}`);
    assert.deepEqual(r.pageErrors, []);
    assert.deepEqual(r.appConsoleErrors, []);
    assert.equal(r.assertions.png?.spawned, true);
    assert.equal(r.assertions.png?.overlapsCoreCenter, false);
    assert.equal(r.assertions.png?.hasMediaLayer, true);
    assert.equal(r.assertions.png?.peel?.minState?.xrayOp, 1);
    assert.equal(r.assertions.png?.peel?.maxState?.xrayOp, 1);
    assert.equal(r.assertions.pdf?.spawned, true);
    assert.equal(r.assertions.pdf?.hasRawPdfSyntax, false);
    assert.equal(r.assertions.json?.spawned, true);
    assert.equal(r.assertions.js?.spawned, true);
    assert.equal(r.assertions.csv?.chipBeforeClose?.visible, true);
    assert.match(String(r.assertions.csv?.groundedReply || ''), /Alpha|1250\.5|metrics\.csv/i);
    assert.equal(r.assertions.csv?.chipAfterClose?.visible, false);
  });

  test('[SCN-09] Live End-to-End Interactive Glass-Box Approval Gate in Desktop Chromium against Real Daemon', () => {
    const r = byId.glassbox_approval_ui;
    assert.ok(r && r.ok, `SCN-09 error: ${r?.error}`);
    assert.deepEqual(r.pageErrors, []);
    assert.equal(r.assertions.cardState?.found, true, 'Real daemon confirm-tier tool must surface UI approval card');
    assert.equal(r.assertions.cardState?.hasAllowBtn, true);
    assert.ok((r.assertions.decidedRequests || []).length >= 1, 'UI Allow button must call POST /api/approvals/:id/decide');
    assert.ok(
      String(r.assertions.chatText || '').includes('MAJORIS_APPROVED_77'),
      'Approved shell command output must complete in #chat-stream',
    );
  });

  test('[SCN-10] Off-Main-Thread Neural Voice Worker (ttsWorker.js) + AudioContext Unlock + Barge-In Stream Speech E2E', () => {
    const r = byId.voice_worker_and_engine;
    assert.ok(r && r.ok, `SCN-10 error: ${r?.error}`);
    assert.deepEqual(r.pageErrors, []);
    assert.equal(r.assertions.crossOriginIsolated, false);
    assert.equal(r.assertions.workerCheck?.spawned, true);
    assert.equal(r.assertions.workerCheck?.replied, true);
    assert.equal(r.assertions.missingVoiceEngine, false);
    assert.equal(r.assertions.resumedState, 'running');
    assert.equal(r.assertions.bargeInCompleted, true);
    assert.ok(mockTts.requests.length >= 2, 'VoiceEngine streaming + barge-in must deliver both turns to mock /api/tts');
  });

  test('[SCN-11] Playbooks #wf-topic-form No-Reload + QR SVG Module + #pair= LAN Fragment Flow in Chromium', () => {
    const r = byId.qr_pair_and_playbooks;
    assert.ok(r && r.ok, `SCN-11 error: ${r?.error}`);
    assert.deepEqual(r.pageErrors, []);
    assert.equal(r.assertions.qrCheck?.hasQrModule, true);
    assert.equal(r.assertions.qrCheck?.validSvg, true);
    assert.equal(r.assertions.wfEmptyNoReload, true);
    assert.equal(r.assertions.wfNonEmptyNoReload, true);
  });
});

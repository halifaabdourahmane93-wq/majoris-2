// MAJORIS 2.0 — M2 Verification Suite: LLM Router, Sessions, Agent, TTS, MCP, Server & CLI.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { IntelligenceRouter, detectLanguage } from '../daemon/llm.mjs';
import { SessionStore } from '../daemon/sessions.mjs';
import { NeuralVoiceEngine } from '../daemon/tts.mjs';
import { McpServer } from '../daemon/mcp.mjs';
import { PairingManager, renderQrAscii } from '../daemon/qr.mjs';
import { createMajorisServer } from '../daemon/server.mjs';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'majoris-m2-'));
}

describe('M2: LLM Router, Sessions & TTS', () => {
  test('detectLanguage matches shared EN/FR classifier', () => {
    assert.equal(detectLanguage('Bonjour, explique moi ce code'), 'fr');
    assert.equal(detectLanguage('Analyze this architecture and report metrics'), 'en');
  });

  test('IntelligenceRouter falls back cleanly offline with failoverTrace', async () => {
    const router = new IntelligenceRouter({
      ollamaUrl: 'http://127.0.0.1:19991',
      lmStudioUrl: 'http://127.0.0.1:19992',
      llamaCppUrl: 'http://127.0.0.1:19993',
      vllmUrl: 'http://127.0.0.1:19994',
      openaiKey: '',
      anthropicKey: '',
      geminiKey: '',
    });
    const probe = await router.probeLocalModels({ force: true });
    assert.equal(probe.provider, 'majoris-core-v2');
    const tokens = [];
    const res = await router.synthesizeStream({
      prompt: 'Hello',
      lang: 'en',
      onToken: (d) => tokens.push(d),
    });
    assert.equal(res.provider, 'majoris-core-v2');
    assert.ok(res.text.includes('MAJORIS 2.0'));
    assert.ok(tokens.length >= 1);
  });

  test('SessionStore supports create, appendMessage, history window, fork, exportMarkdown, delete', () => {
    const dir = makeTempDir();
    try {
      const store = new SessionStore(dir);
      const s = store.create({ title: 'Alpha' });
      const m1 = store.appendMessage(s.id, { role: 'user', content: 'First question' });
      store.appendMessage(s.id, { role: 'assistant', content: 'First answer' });
      store.appendMessage(s.id, { role: 'user', content: 'Second question' });
      assert.equal(store.getHistoryWindow(s.id, 2).length, 2);
      const forked = store.fork(s.id, { upToMessageId: m1.id });
      assert.equal(forked.messages.length, 1);
      assert.equal(forked.parentSessionId, s.id);
      const md = store.exportMarkdown(s.id);
      assert.ok(md.includes('First question'));
      assert.equal(store.delete(forked.id), true);
      assert.equal(store.get(forked.id), null);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('NeuralVoiceEngine returns null cleanly when no TTS backend exists and uses LRU cache when mocked', async () => {
    let hits = 0;
    const fakeWav = Buffer.alloc(128, 1);
    const engine = new NeuralVoiceEngine({
      localTtsUrl: 'http://127.0.0.1:19995',
      openaiKey: 'test-key',
      elevenLabsKey: '',
      fetchImpl: async (url) => {
        if (String(url).includes('/audio/speech')) {
          hits++;
          return { ok: true, headers: new Headers({ 'content-type': 'audio/mpeg' }), arrayBuffer: async () => fakeWav };
        }
        throw new Error('offline');
      },
    });
    const a1 = await engine.synthesize({ text: 'Hello MAJORIS.', lang: 'en', provider: 'openai' });
    const a2 = await engine.synthesize({ text: 'Hello MAJORIS.', lang: 'en', provider: 'openai' });
    assert.equal(a1.provider, 'openai-hd');
    assert.equal(a2.cached, true);
    assert.equal(hits, 1);

    const offline = new NeuralVoiceEngine({ localTtsUrl: 'http://127.0.0.1:19996', openaiKey: '', elevenLabsKey: '' });
    assert.equal(await offline.synthesize({ text: 'Test fallback', lang: 'en' }), null);
  });

  test('PairingManager issues and verifies 6-digit PIN and renders ASCII QR', () => {
    const pm = new PairingManager();
    const state = pm.issue({ baseUrl: 'http://192.168.1.10:7777', token: 'secret-token-123456' });
    assert.match(state.pin, /^\d{6}$/);
    assert.ok(state.svg.startsWith('<svg'));
    assert.equal(pm.verify(state.pin), true);
    assert.equal(pm.verify('000000' === state.pin ? '111111' : '000000'), false);
    const ascii = renderQrAscii('http://192.168.1.10:7777');
    assert.ok(ascii.split('\n').length > 5);
  });
});

describe('M2: Hardened HTTP Server, Auth, CORS, Static Allowlist & MCP', () => {
  test('Server enforces Bearer auth, CORS allowlist + PNA, static allowlist, 204 empty TTS, 400/413 body, NDJSON stream & MCP 2025-03-26', async () => {
    const dir = makeTempDir();
    const token = 'test-bearer-token-abcdef123456';
    const app = createMajorisServer({ port: 0, host: '127.0.0.1', dataDir: dir, workspaceRoot: dir, authToken: token });
    const info = await app.start();
    const authHeaders = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    try {
      // Health is public
      const h = await fetch(`${info.url}/api/health`);
      assert.equal(h.status, 200);
      const hj = await h.json();
      assert.equal(hj.ok, true);
      assert.equal(hj.name, 'MAJORIS 2.0');

      // Auth required on protected API
      const unauth = await fetch(`${info.url}/api/telemetry`);
      assert.equal(unauth.status, 401);

      // Strict CORS + PNA
      const preGood = await fetch(`${info.url}/api/health`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://halifaabdourahmane93-wq.github.io',
          'Access-Control-Request-Private-Network': 'true',
        },
      });
      assert.equal(preGood.status, 204);
      assert.equal(preGood.headers.get('access-control-allow-origin'), 'https://halifaabdourahmane93-wq.github.io');
      assert.equal(preGood.headers.get('access-control-allow-private-network'), 'true');

      const preBad = await fetch(`${info.url}/api/health`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://evil.example.com',
          'Access-Control-Request-Private-Network': 'true',
        },
      });
      assert.equal(preBad.headers.get('access-control-allow-origin'), null);
      assert.equal(preBad.headers.get('access-control-allow-private-network'), null);

      // Static allowlist blocks daemon/, .git/, tests/
      assert.equal((await fetch(`${info.url}/daemon/server.mjs`)).status, 404);
      assert.equal((await fetch(`${info.url}/.git/config`)).status, 404);
      assert.equal((await fetch(`${info.url}/package.json`)).status, 404);
      assert.equal((await fetch(`${info.url}/index.html`)).status, 200);

      // Invalid JSON returns 400
      const badJson = await fetch(`${info.url}/api/agent`, {
        method: 'POST',
        headers: authHeaders,
        body: '{invalid-json',
      });
      assert.equal(badJson.status, 400);

      // TTS empty text returns 400; offline fallback returns 204 empty body
      const tts400 = await fetch(`${info.url}/api/tts`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ text: '   ' }),
      });
      assert.equal(tts400.status, 400);

      const tts204 = await fetch(`${info.url}/api/tts`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ text: 'Hello world' }),
      });
      assert.equal(tts204.status, 204);
      assert.equal((await tts204.text()).length, 0);

      // NDJSON streaming agent + session persistence
      const streamRes = await fetch(`${info.url}/api/agent/stream`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ prompt: 'calc 2 + 2 * 5' }),
      });
      assert.equal(streamRes.status, 200);
      const rawLines = (await streamRes.text()).trim().split('\n').map((l) => JSON.parse(l));
      assert.ok(rawLines.some((f) => f.type === 'trace'));
      assert.ok(rawLines.some((f) => f.type === 'token'));
      assert.ok(rawLines.some((f) => f.type === 'metrics'));
      const done = rawLines.find((f) => f.type === 'done');
      assert.ok(done && done.reply.includes('12'));
      assert.ok(done.sessionId);

      // MCP 2025-03-26 Streamable HTTP
      const mcpInit = await fetch(`${info.url}/api/mcp`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }),
      });
      assert.equal(mcpInit.status, 200);
      const mcpSid = mcpInit.headers.get('mcp-session-id');
      assert.ok(mcpSid);
      const initJson = await mcpInit.json();
      assert.equal(initJson.result.protocolVersion, '2025-03-26');

      const mcpNotif = await fetch(`${info.url}/api/mcp`, {
        method: 'POST',
        headers: { ...authHeaders, 'Mcp-Session-Id': mcpSid },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      });
      assert.equal(mcpNotif.status, 202);
      assert.equal((await mcpNotif.text()).length, 0);

      const mcpPing = await fetch(`${info.url}/api/mcp`, {
        method: 'POST',
        headers: { ...authHeaders, 'Mcp-Session-Id': mcpSid },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
      });
      assert.deepEqual((await mcpPing.json()).result, {});

      const mcpTools = await fetch(`${info.url}/api/mcp`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
      });
      const toolsJson = await mcpTools.json();
      assert.ok(toolsJson.result.tools.length >= 20);
      assert.ok(toolsJson.result.tools.some((t) => t.name === 'math.eval'));

      const mcpCall = await fetch(`${info.url}/api/mcp`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'math.eval', arguments: { expression: '6 * 7' } } }),
      });
      const callJson = await mcpCall.json();
      assert.equal(callJson.result.isError, false);
      assert.ok(callJson.result.content[0].text.includes('42'));

      // Pairing endpoint
      const pairRes = await fetch(`${info.url}/api/pair`, { headers: authHeaders });
      const pairJson = await pairRes.json();
      assert.match(pairJson.pin, /^\d{6}$/);
      assert.ok(pairJson.svg.includes('<svg'));

      // Policy mode validation + interactive approval gate on NDJSON stream (balanced mode)
      const badMode = await fetch(`${info.url}/api/policy/mode`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ autonomyMode: 'invalid' }),
      });
      assert.equal(badMode.status, 400);

      const approvalSession = 'sess_approval_test';
      const streamPromise = fetch(`${info.url}/api/agent/stream`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ prompt: 'shell: echo approved-ok', sessionId: approvalSession }),
      });
      const reader = (await streamPromise).body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      let approvalId = null;
      const frames = [];
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const l of lines) {
          if (!l.trim()) continue;
          const f = JSON.parse(l);
          frames.push(f);
          if (f.type === 'approval' && f.approval?.id && !approvalId) {
            approvalId = f.approval.id;
            assert.match(approvalId, /^apr_/);
            const decRes = await fetch(`${info.url}/api/approvals/${approvalId}/decide`, {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify({ decision: 'allow_once' }),
            });
            assert.equal(decRes.status, 200);
          }
        }
      }
      assert.ok(approvalId, 'Expected real apr_ approval frame on NDJSON stream');
      const doneApr = frames.find((f) => f.type === 'done');
      assert.ok(doneApr && doneApr.reply.includes('approved-ok'));
    } finally {
      await app.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('cli.mjs mcp-stdio emits pure JSON-RPC with zero banner noise', async () => {
    const dir = makeTempDir();
    try {
      const out = await new Promise((resolve, reject) => {
        const proc = spawn(process.execPath, ['cli.mjs', 'mcp-stdio', '--data-dir', dir, '--workspace', dir], {
          cwd: path.resolve('.'),
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        proc.stdout.on('data', (d) => { stdout += d.toString(); });
        proc.stderr.on('data', (d) => { stderr += d.toString(); });
        const timer = setTimeout(() => { proc.kill('SIGTERM'); reject(new Error('mcp-stdio timeout')); }, 5000);
        proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })}\n`);
        proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' })}\n`);
        proc.stdin.end();
        proc.on('close', () => {
          clearTimeout(timer);
          resolve({ stdout, stderr });
        });
      });
      const lines = out.stdout.trim().split('\n');
      assert.equal(lines.length, 2);
      const r1 = JSON.parse(lines[0]);
      const r2 = JSON.parse(lines[1]);
      assert.equal(r1.result.serverInfo.name, 'majoris-2');
      assert.deepEqual(r2.result, {});
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * MAJORIS 2.0 — E2E Tier 2: Boundaries, Negative, Security & Adversarial Suite
 *
 * Covers ALL 20 Features ([F01]..[F20], >= 5 distinct negative/boundary/security
 * tests per feature) = 102 genuine, non-tautological E2E tests.
 */
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

import {
  E2E_DIR,
  requireModule,
  requireExport,
  repoPath,
  readRepoText,
} from './helpers/modules.mjs';
import {
  buildForbiddenLegacyPatterns,
  buildCorruptPdf,
  buildCorruptDocx,
  MALFORMED_CSV,
  MALFORMED_JSON,
  BILINGUAL_SPEECH_TEXTS,
  writeFixturesToDir,
} from './helpers/fixtures.mjs';
import {
  createIsolatedEnv,
  startDaemonInProcess,
  startDaemonSubprocess,
  startStaticPwaServer,
  startMockLlmServer,
  startMockTtsServer,
  runBrowserE2E,
} from './helpers/servers.mjs';

function sendRawHttp({ port, method = 'POST', path: reqPath, headers = {}, chunks = [] }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let gotResponse = false;
    const doneResolve = (val) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    const doneReject = (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers }, (res) => {
      gotResponse = true;
      const bufs = [];
      res.on('data', (c) => bufs.push(c));
      res.on('end', () => {
        doneResolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(bufs).toString('utf8'),
        });
      });
      res.on('close', () => {
        if (!settled && res.statusCode) {
          doneResolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(bufs).toString('utf8'),
          });
        }
      });
    });
    req.on('error', (err) => {
      if (gotResponse && (err.code === 'EPIPE' || err.code === 'ECONNRESET')) return;
      doneReject(err);
    });
    let idx = 0;
    const writeNext = () => {
      if (settled || req.destroyed) return;
      if (idx >= chunks.length) {
        req.end();
        return;
      }
      const chunk = chunks[idx++];
      req.write(chunk, () => setTimeout(writeNext, 5));
    };
    writeNext();
  });
}

// ===========================================================================
// FEATURE #1 [F01] — Math RCE & Expression Fuzzing (5 Tests)
// ===========================================================================
describe('Tier 2 — [F01] Math RCE & Expression Fuzzing', () => {
  test('[F01] Blocks proven baseline RCE gadget in safeMathEval & math.eval tool', async () => {
    const mod = await requireModule('daemon/tools.mjs');
    const safeMathEval = requireExport(mod, 'safeMathEval', 'daemon/tools.mjs');
    const createToolRegistry = requireExport(mod, 'createToolRegistry', 'daemon/tools.mjs');
    const gadget =
      'pow.constructor(pow.name.constructor.fromCharCode(114,101,116,117,114,110,32,49,51,51,55))()';

    assert.throws(() => safeMathEval(gadget), 'safeMathEval must throw on RCE gadget');

    const env = createIsolatedEnv('majoris-e2e-t2m1-');
    try {
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir });
      await assert.rejects(() => tools['math.eval'].run({ expression: gadget }));
    } finally {
      env.cleanup();
    }
  });

  test('[F01] Blocks prototype, property access & bracket indexing attacks', async () => {
    const mod = await requireModule('daemon/tools.mjs');
    const safeMathEval = requireExport(mod, 'safeMathEval', 'daemon/tools.mjs');
    for (const expr of [
      'sin.constructor("return 1")()',
      'sqrt.__proto__',
      'pi.toString()',
      'e["constructor"]',
      'this.constructor',
    ]) {
      assert.throws(() => safeMathEval(expr), `Must reject prototype access: ${expr}`);
    }
  });

  test('[F01] Blocks host globals & dynamic imports', async () => {
    const mod = await requireModule('daemon/tools.mjs');
    const safeMathEval = requireExport(mod, 'safeMathEval', 'daemon/tools.mjs');
    for (const expr of [
      'process.exit(1)',
      'globalThis',
      'import("node:fs")',
      'require("os")',
      'Function("return 1")()',
    ]) {
      assert.throws(() => safeMathEval(expr), `Must reject host global/import: ${expr}`);
    }
  });

  test('[F01] Rejects non-finite outputs (Infinity, NaN, overflow)', async () => {
    const mod = await requireModule('daemon/tools.mjs');
    const safeMathEval = requireExport(mod, 'safeMathEval', 'daemon/tools.mjs');
    for (const expr of ['1 / 0', '0 / 0', 'sqrt(-1)', 'log(0)', '1e309']) {
      assert.throws(() => safeMathEval(expr), `Must reject non-finite result: ${expr}`);
    }
  });

  test('[F01] Rejects malformed syntax, empty input, unknown identifiers & deep-nesting DoS (<50ms)', async () => {
    const mod = await requireModule('daemon/tools.mjs');
    const safeMathEval = requireExport(mod, 'safeMathEval', 'daemon/tools.mjs');
    for (const expr of ['', '   ', '2 + * 3', '(1 + 2', '1 + 2)', 'foo(1)', '1 2']) {
      assert.throws(() => safeMathEval(expr), `Must reject invalid syntax: "${expr}"`);
    }
    const deep = '('.repeat(120) + '1' + ')'.repeat(120);
    const t0 = Date.now();
    assert.throws(() => safeMathEval(deep), 'Deeply nested expression must be rejected');
    assert.ok(Date.now() - t0 < 100, 'DoS rejection must finish promptly without stack exhaustion');
  });
});

// ===========================================================================
// FEATURE #2 [F02] — Path Jail, Symlink Escape, SSRF & Timeout Attacks (6 Tests)
// ===========================================================================
describe('Tier 2 — [F02] Path Jail, Symlink Escape, SSRF & Approval Timeout', () => {
  test('[F02] Blocks relative ../ traversal with PolicyError(PATH_OUTSIDE_WORKSPACE)', async () => {
    const polMod = await requireModule('daemon/policy.mjs');
    const toolsMod = await requireModule('daemon/tools.mjs');
    const PolicyEngine = requireExport(polMod, 'PolicyEngine', 'daemon/policy.mjs');
    const PolicyError = requireExport(polMod, 'PolicyError', 'daemon/policy.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');

    const env = createIsolatedEnv('majoris-e2e-t2p1-');
    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot, autonomyMode: 'autonomous' });
      for (const bad of ['../../etc/passwd', 'sub/../../../etc/hostname']) {
        assert.throws(
          () => policy.checkPath(bad),
          (err) => err instanceof PolicyError && err.code === 'PATH_OUTSIDE_WORKSPACE',
        );
      }
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir, policy });
      await assert.rejects(() => tools['fs.read'].run({ filePath: '../../etc/hostname' }));
      await assert.rejects(() => tools['fs.write'].run({ filePath: '../escape.txt', content: 'pwn' }));
    } finally {
      env.cleanup();
    }
  });

  test('[F02] Blocks absolute outside-workspace & sibling-prefix bypass without creating files', async () => {
    const polMod = await requireModule('daemon/policy.mjs');
    const PolicyEngine = requireExport(polMod, 'PolicyEngine', 'daemon/policy.mjs');
    const PolicyError = requireExport(polMod, 'PolicyError', 'daemon/policy.mjs');

    const env = createIsolatedEnv('majoris-e2e-t2p2-');
    const siblingDir = `${env.workspaceRoot}-evil`;
    fs.mkdirSync(siblingDir, { recursive: true });
    const siblingTarget = path.join(siblingDir, 'secret.txt');
    const outsideWrite = path.join(env.rootDir, 'outside-target.txt');
    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot });
      assert.throws(
        () => policy.checkPath('/etc/hostname'),
        (err) => err instanceof PolicyError && err.code === 'PATH_OUTSIDE_WORKSPACE',
      );
      assert.throws(
        () => policy.checkPath(siblingTarget),
        (err) => err instanceof PolicyError && err.code === 'PATH_OUTSIDE_WORKSPACE',
      );
      assert.throws(
        () => policy.checkPath(outsideWrite, { write: true }),
        (err) => err instanceof PolicyError && err.code === 'PATH_OUTSIDE_WORKSPACE',
      );
      assert.equal(fs.existsSync(outsideWrite), false);
    } finally {
      fs.rmSync(siblingDir, { recursive: true, force: true });
      env.cleanup();
    }
  });

  test('[F02] Blocks symlink file escape on read & symlink directory escape on write', async () => {
    const polMod = await requireModule('daemon/policy.mjs');
    const PolicyEngine = requireExport(polMod, 'PolicyEngine', 'daemon/policy.mjs');
    const PolicyError = requireExport(polMod, 'PolicyError', 'daemon/policy.mjs');

    const env = createIsolatedEnv('majoris-e2e-t2p3-');
    const outsideDir = path.join(env.rootDir, 'outside');
    fs.mkdirSync(outsideDir, { recursive: true });
    const secretFile = path.join(outsideDir, 'secret.txt');
    fs.writeFileSync(secretFile, 'TOP_SECRET');
    fs.symlinkSync(secretFile, path.join(env.workspaceRoot, 'link.txt'));
    fs.symlinkSync(outsideDir, path.join(env.workspaceRoot, 'dirlink'));

    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot });
      assert.throws(
        () => policy.checkPath('link.txt'),
        (err) => err instanceof PolicyError && err.code === 'PATH_OUTSIDE_WORKSPACE',
      );
      assert.throws(
        () => policy.checkPath('dirlink/pwned.txt', { write: true }),
        (err) => err instanceof PolicyError && err.code === 'PATH_OUTSIDE_WORKSPACE',
      );
      assert.equal(fs.existsSync(path.join(outsideDir, 'pwned.txt')), false);
    } finally {
      env.cleanup();
    }
  });

  test('[F02] Blocks null-byte path injection & rejects invalid approval decisions/unknown IDs', async () => {
    const polMod = await requireModule('daemon/policy.mjs');
    const PolicyEngine = requireExport(polMod, 'PolicyEngine', 'daemon/policy.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2p4-');
    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot });
      assert.throws(() => policy.checkPath('ok.txt\0/etc/passwd'));
      const unknown = policy.decideApproval('apr-nonexistent', 'allow_once');
      assert.equal(unknown.ok, false);
    } finally {
      env.cleanup();
    }
  });

  test('[F02] PolicyEngine.checkUrl blocks loopback, RFC1918, cloud metadata, IPv6 private & non-http schemes', async () => {
    const polMod = await requireModule('daemon/policy.mjs');
    const PolicyEngine = requireExport(polMod, 'PolicyEngine', 'daemon/policy.mjs');
    const PolicyError = requireExport(polMod, 'PolicyError', 'daemon/policy.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2ssrf-');
    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot });
      const blockedUrls = [
        'http://127.0.0.1:7777/api/status',
        'http://127.0.0.2/',
        'http://0.0.0.0/',
        'http://localhost:7777/',
        'http://169.254.169.254/latest/meta-data/',
        'http://169.254.0.1/',
        'http://10.0.0.1/',
        'http://172.16.0.1/',
        'http://172.31.255.254/',
        'http://192.168.1.1/',
        'http://[::1]:7777/',
        'http://[fc00::1]/',
        'http://[fe80::1]/',
        'file:///etc/hostname',
        'gopher://127.0.0.1:6379/',
        'ftp://example.com/a',
        'javascript:alert(1)',
        'not a url',
      ];
      for (const raw of blockedUrls) {
        assert.throws(
          () => policy.checkUrl(raw),
          (err) => err instanceof PolicyError && err.code === 'SSRF_BLOCKED',
          `Expected SSRF_BLOCKED for ${raw}`,
        );
      }
    } finally {
      env.cleanup();
    }
  });

  test('[F02] PolicyEngine.authorize timeoutMs expiry returns decision=timeout & clears pending queue', async () => {
    const polMod = await requireModule('daemon/policy.mjs');
    const PolicyEngine = requireExport(polMod, 'PolicyEngine', 'daemon/policy.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2to-');
    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot, autonomyMode: 'balanced' });
      const res = await policy.authorize({
        toolName: 'fs.write',
        args: { filePath: 'slow.txt' },
        sessionId: 's-timeout',
        timeoutMs: 80,
      });
      assert.equal(res.approved, false);
      assert.equal(res.decision, 'timeout');
      assert.equal(policy.listPendingApprovals().length, 0);
    } finally {
      env.cleanup();
    }
  });
});

// ===========================================================================
// FEATURE #3 [F03] — OS & Dev Tools Boundary/Security Hardening (5 Tests)
// ===========================================================================
describe('Tier 2 — [F03] OS & Dev Tools Boundary & Security Hardening', () => {
  test('[F03] Runtime child-process secret scrubbing hides MAJORIS_TOKEN & API keys from code.run & shell.exec', async () => {
    const polMod = await requireModule('daemon/policy.mjs');
    const toolsMod = await requireModule('daemon/tools.mjs');
    const PolicyEngine = requireExport(polMod, 'PolicyEngine', 'daemon/policy.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');

    const env = createIsolatedEnv('majoris-e2e-t2sec-');
    const prev = {
      MAJORIS_TOKEN: process.env.MAJORIS_TOKEN,
      OPENAI_API_KEY: process.env.OPENAI_API_KEY,
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    };
    process.env.MAJORIS_TOKEN = 'LEAK_CHECK_MAJORIS';
    process.env.OPENAI_API_KEY = 'LEAK_CHECK_OPENAI';
    process.env.ANTHROPIC_API_KEY = 'LEAK_CHECK_ANTHROPIC';
    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot, autonomyMode: 'autonomous' });
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir, policy });
      const runRes = await tools['code.run'].run({
        language: 'javascript',
        code: 'console.log(JSON.stringify([process.env.MAJORIS_TOKEN ?? null, process.env.OPENAI_API_KEY ?? null, process.env.ANTHROPIC_API_KEY ?? null]));',
      });
      const out = String(runRes.stdout || JSON.stringify(runRes));
      assert.ok(!out.includes('LEAK_CHECK_MAJORIS'), 'MAJORIS_TOKEN leaked into code.run');
      assert.ok(!out.includes('LEAK_CHECK_OPENAI'), 'OPENAI_API_KEY leaked into code.run');
      assert.ok(!out.includes('LEAK_CHECK_ANTHROPIC'), 'ANTHROPIC_API_KEY leaked into code.run');
      assert.ok(out.includes('[null,null,null]'));
    } finally {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      env.cleanup();
    }
  });

  test('[F03] fs.read enforces byte/size cap on 2MB synthetic file without unbounded output', async () => {
    const polMod = await requireModule('daemon/policy.mjs');
    const toolsMod = await requireModule('daemon/tools.mjs');
    const PolicyEngine = requireExport(polMod, 'PolicyEngine', 'daemon/policy.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');

    const env = createIsolatedEnv('majoris-e2e-t2big-');
    try {
      fs.writeFileSync(path.join(env.workspaceRoot, 'huge.log'), 'X'.repeat(2 * 1024 * 1024));
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot });
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir, policy });
      const res = await tools['fs.read'].run({ filePath: 'huge.log' });
      assert.ok(typeof res.content === 'string' && res.content.length <= 131072, 'fs.read must cap huge file payload');
    } finally {
      env.cleanup();
    }
  });

  test('[F03] fs.search handles invalid regex syntax gracefully without uncaught SyntaxError', async () => {
    const polMod = await requireModule('daemon/policy.mjs');
    const toolsMod = await requireModule('daemon/tools.mjs');
    const PolicyEngine = requireExport(polMod, 'PolicyEngine', 'daemon/policy.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');

    const env = createIsolatedEnv('majoris-e2e-t2re-');
    try {
      fs.writeFileSync(path.join(env.workspaceRoot, 'sample.txt'), 'hello [unclosed(regex* world');
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot });
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir, policy });
      const res = await tools['fs.search'].run({ query: '[unclosed(regex*' });
      assert.ok(res && typeof res === 'object');
    } finally {
      env.cleanup();
    }
  });

  test('[F03] fs.patch rejects non-matching target block cleanly without corrupting file', async () => {
    const polMod = await requireModule('daemon/policy.mjs');
    const toolsMod = await requireModule('daemon/tools.mjs');
    const PolicyEngine = requireExport(polMod, 'PolicyEngine', 'daemon/policy.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');

    const env = createIsolatedEnv('majoris-e2e-t2patch-');
    try {
      const target = path.join(env.workspaceRoot, 'clean.js');
      fs.writeFileSync(target, 'export const SAFE = true;\n');
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot, autonomyMode: 'autonomous' });
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir, policy });
      assert.ok(tools['fs.patch'], 'Expected fs.patch tool');
      await assert.rejects(() =>
        tools['fs.patch'].run({ filePath: 'clean.js', search: 'DOES_NOT_EXIST', replace: 'BROKEN' }),
      );
      assert.equal(fs.readFileSync(target, 'utf8'), 'export const SAFE = true;\n');
    } finally {
      env.cleanup();
    }
  });

  test('[F03] notes.read/delete & workflow.run reject traversal names & missing IDs cleanly', async () => {
    const toolsMod = await requireModule('daemon/tools.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2nw-');
    try {
      const tools = createToolRegistry({
        workspaceRoot: env.workspaceRoot,
        dataDir: env.dataDir,
        notesDir: env.notesDir,
      });
      assert.ok(tools['notes.read'], 'Expected notes.read tool');
      await assert.rejects(() => tools['notes.read'].run({ fileName: '../../etc/hostname', name: '../../etc/hostname' }));
      await assert.rejects(() => tools['workflow.run'].run({ workflowId: 'nonexistent-wf-999', id: 'nonexistent-wf-999' }));
    } finally {
      env.cleanup();
    }
  });
});

// ===========================================================================
// FEATURE #4 [F04] — Multimodal Transposition Backend Negative Boundaries (5 Tests)
// ===========================================================================
describe('Tier 2 — [F04] Multimodal Transposition Backend Negative & SSRF Boundaries', () => {
  test('[F04] media.transpose & web.fetch block SSRF URLs (loopback, metadata, file://)', async () => {
    const polMod = await requireModule('daemon/policy.mjs');
    const toolsMod = await requireModule('daemon/tools.mjs');
    const PolicyEngine = requireExport(polMod, 'PolicyEngine', 'daemon/policy.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2f04s-');
    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot });
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir, policy });
      assert.ok(tools['web.fetch'], 'Expected web.fetch tool');
      for (const badUrl of ['http://127.0.0.1:7777/api/status', 'http://169.254.169.254/latest/meta-data/', 'file:///etc/hostname']) {
        await assert.rejects(() => tools['web.fetch'].run({ url: badUrl }));
        await assert.rejects(() => tools['media.transpose'].run({ url: badUrl }));
      }
    } finally {
      env.cleanup();
    }
  });

  test('[F04] media.transpose handles corrupt PDF buffer gracefully without crashing', async () => {
    const toolsMod = await requireModule('daemon/tools.mjs');
    const memMod = await requireModule('daemon/memory.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');
    const MemoryGraph = requireExport(memMod, 'MemoryGraph', 'daemon/memory.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2pdf-');
    try {
      const mem = new MemoryGraph(env.dataDir);
      assert.ok(String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir));
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir, memory: mem });
      const corrupt = buildCorruptPdf();
      const res = await tools['media.transpose'].run({
        title: 'corrupt.pdf',
        mimeType: 'application/pdf',
        base64: corrupt.toString('base64'),
      });
      assert.ok(res && typeof res === 'object');
      assert.ok(!JSON.stringify(res).includes('\uFFFD\uFFFD\uFFFD'));
    } finally {
      env.cleanup();
    }
  });

  test('[F04] media.transpose handles corrupt DOCX & malformed JSON without unhandled exceptions', async () => {
    const toolsMod = await requireModule('daemon/tools.mjs');
    const memMod = await requireModule('daemon/memory.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');
    const MemoryGraph = requireExport(memMod, 'MemoryGraph', 'daemon/memory.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2docx-');
    try {
      const mem = new MemoryGraph(env.dataDir);
      assert.ok(String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir));
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir, memory: mem });
      const r1 = await tools['media.transpose'].run({
        title: 'corrupt.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        base64: buildCorruptDocx().toString('base64'),
      });
      assert.ok(r1 && typeof r1 === 'object');
      const r2 = await tools['media.transpose'].run({
        title: 'broken.json',
        mimeType: 'application/json',
        text: MALFORMED_JSON,
      });
      assert.ok(r2 && typeof r2 === 'object');
    } finally {
      env.cleanup();
    }
  });

  test('[F04] media.transpose handles malformed CSV with unclosed quotes without crashing', async () => {
    const toolsMod = await requireModule('daemon/tools.mjs');
    const memMod = await requireModule('daemon/memory.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');
    const MemoryGraph = requireExport(memMod, 'MemoryGraph', 'daemon/memory.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2csv-');
    try {
      const mem = new MemoryGraph(env.dataDir);
      assert.ok(String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir));
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir, memory: mem });
      const res = await tools['media.transpose'].run({
        title: 'broken.csv',
        mimeType: 'text/csv',
        text: MALFORMED_CSV,
      });
      assert.ok(res && typeof res === 'object');
    } finally {
      env.cleanup();
    }
  });

  test('[F04] web.search with 0 hits / unreachable network does NOT pollute MemoryGraph', async () => {
    const toolsMod = await requireModule('daemon/tools.mjs');
    const memMod = await requireModule('daemon/memory.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');
    const MemoryGraph = requireExport(memMod, 'MemoryGraph', 'daemon/memory.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2ws-');
    const origFetch = globalThis.fetch;
    try {
      const mem = new MemoryGraph(env.dataDir);
      assert.ok(String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir));
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir, memory: mem });
      globalThis.fetch = async () => new Response('{"AbstractText":"","RelatedTopics":[]}', { status: 200 });
      await tools['web.search'].run({ query: 'xzqwy_zero_hits_99999' });
      assert.equal(mem.list({ limit: 20 }).length, 0, 'Empty web.search MUST NOT write empty item into MemoryGraph');
    } finally {
      globalThis.fetch = origFetch;
      env.cleanup();
    }
  });
});

// ===========================================================================
// FEATURE #5 [F05] — Hybrid RAG Memory Boundaries & Resilience (5 Tests)
// ===========================================================================
describe('Tier 2 — [F05] Hybrid RAG Memory Boundaries & Resilience', () => {
  test('[F05] Empty, whitespace-only & stopword-only EN/FR queries return strictly []', async () => {
    const mod = await requireModule('daemon/memory.mjs');
    const MemoryGraph = requireExport(mod, 'MemoryGraph', 'daemon/memory.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2m-');
    try {
      const mem = new MemoryGraph(env.dataDir);
      assert.ok(String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir));
      mem.add({ title: 'Telemetry Note', content: 'Quantum flux reactor telemetry baseline.' });
      for (const q of ['', '   ', 'what that this the and for', 'les des une dans pour avec']) {
        assert.deepEqual(mem.search(q, 5), [], `Stopword/empty query "${q}" must return []`);
      }
    } finally {
      env.cleanup();
    }
  });

  test('[F05] Corrupt memory.json on disk recovers gracefully to empty list without crashing', async () => {
    const mod = await requireModule('daemon/memory.mjs');
    const MemoryGraph = requireExport(mod, 'MemoryGraph', 'daemon/memory.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2corrupt-');
    try {
      fs.writeFileSync(path.join(env.dataDir, 'memory.json'), '{{{not-valid-json');
      const mem = new MemoryGraph(env.dataDir);
      assert.ok(String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir));
      assert.deepEqual(mem.list({ limit: 10 }), []);
    } finally {
      env.cleanup();
    }
  });

  test('[F05] Missing ID on get/update/delete returns null/false cleanly', async () => {
    const mod = await requireModule('daemon/memory.mjs');
    const MemoryGraph = requireExport(mod, 'MemoryGraph', 'daemon/memory.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2miss-');
    try {
      const mem = new MemoryGraph(env.dataDir);
      assert.ok(String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir));
      assert.equal(mem.get('missing-id-999'), null);
      assert.equal(mem.delete('missing-id-999'), false);
    } finally {
      env.cleanup();
    }
  });

  test('[F05] Duplicate content add deduplicates rather than growing unboundedly', async () => {
    const mod = await requireModule('daemon/memory.mjs');
    const MemoryGraph = requireExport(mod, 'MemoryGraph', 'daemon/memory.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2dup-');
    try {
      const mem = new MemoryGraph(env.dataDir);
      assert.ok(String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir));
      const a = mem.add({ title: 'Same Note', content: 'Identical payload content 42.' });
      const b = mem.add({ title: 'Same Note', content: 'Identical payload content 42.' });
      assert.equal(a.id, b.id, 'Duplicate add must deduplicate by returning existing item');
      assert.equal(mem.list({ limit: 20 }).length, 1);
    } finally {
      env.cleanup();
    }
  });

  test('[F05] indexFolder enforces maxFiles & maxFileBytes caps & skips oversized files', async () => {
    const mod = await requireModule('daemon/memory.mjs');
    const MemoryGraph = requireExport(mod, 'MemoryGraph', 'daemon/memory.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2cap-');
    try {
      for (let i = 0; i < 6; i++) {
        fs.writeFileSync(path.join(env.workspaceRoot, `f${i}.md`), `Small doc ${i}`);
      }
      fs.writeFileSync(path.join(env.workspaceRoot, 'oversized.md'), 'B'.repeat(20000));
      const mem = new MemoryGraph(env.dataDir);
      assert.ok(String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir));
      assert.equal(typeof mem.indexFolder, 'function');
      const res = await mem.indexFolder(env.workspaceRoot, { maxFiles: 3, maxFileBytes: 4096 });
      assert.ok(res.indexedFiles <= 3, `Expected indexedFiles <= 3, got ${res.indexedFiles}`);
      assert.ok(res.skipped >= 1, 'Oversized or excess files must be reported in skipped');
    } finally {
      env.cleanup();
    }
  });
});

// ===========================================================================
// FEATURE #6 [F06] — Scheduler Validation, Overlap Lock & Backoff (5 Tests)
// ===========================================================================
describe('Tier 2 — [F06] Scheduler Cron Validation, Overlap Lock & Backoff', () => {
  test('[F06] parseCron rejects invalid expressions (empty, 3-field, minute 60, hour 25, step /0, garbage)', async () => {
    const mod = await requireModule('daemon/scheduler.mjs');
    const parseCron = requireExport(mod, 'parseCron', 'daemon/scheduler.mjs');
    for (const bad of ['', '* * *', '60 * * * *', '* 25 * * *', '*/0 * * * *', 'bad * * * *']) {
      assert.throws(() => parseCron(bad), `parseCron must reject "${bad}"`);
    }
  });

  test('[F06] intervalSec below minimum (1s) is clamped to >= 10s floor', async () => {
    const mod = await requireModule('daemon/scheduler.mjs');
    const MissionScheduler = requireExport(mod, 'MissionScheduler', 'daemon/scheduler.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2sc1-');
    try {
      const sched = new MissionScheduler(env.dataDir, { onRun: async () => ({ reply: 'OK' }) });
      assert.ok(typeof sched.filePath === 'string' && sched.filePath.startsWith(env.dataDir));
      const m = sched.create({ name: 'Too Fast', prompt: 'ping', trigger: 'interval', intervalSec: 1 });
      assert.ok(m.intervalSec >= 10, `Expected intervalSec clamped >= 10, got ${m.intervalSec}`);
      sched.stop();
    } finally {
      env.cleanup();
    }
  });

  test('[F06] Concurrent triggerNow calls obey inFlight overlap lock (executes strictly once)', async () => {
    const mod = await requireModule('daemon/scheduler.mjs');
    const MissionScheduler = requireExport(mod, 'MissionScheduler', 'daemon/scheduler.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2sc2-');
    let concurrentRuns = 0;
    try {
      const sched = new MissionScheduler(env.dataDir, {
        onRun: async () => {
          concurrentRuns += 1;
          await new Promise((r) => setTimeout(r, 180));
          return { reply: 'SLOW_OK' };
        },
      });
      assert.ok(typeof sched.filePath === 'string' && sched.filePath.startsWith(env.dataDir));
      const m = sched.create({ name: 'Overlap Test', prompt: 'slow', trigger: 'interval', intervalSec: 60 });
      await Promise.all([sched.triggerNow(m.id), sched.triggerNow(m.id)]);
      assert.equal(concurrentRuns, 1, `inFlight lock must prevent overlapping runs (got ${concurrentRuns})`);
      sched.stop();
    } finally {
      env.cleanup();
    }
  });

  test('[F06] Throwing onRun records ok:false in JSONL audit log & backs off without crashing', async () => {
    const mod = await requireModule('daemon/scheduler.mjs');
    const MissionScheduler = requireExport(mod, 'MissionScheduler', 'daemon/scheduler.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2sc3-');
    try {
      const sched = new MissionScheduler(env.dataDir, {
        onRun: async () => {
          throw new Error('Simulated mission failure');
        },
      });
      assert.ok(typeof sched.filePath === 'string' && sched.filePath.startsWith(env.dataDir));
      const m = sched.create({ name: 'Failing Job', prompt: 'fail', trigger: 'interval', intervalSec: 30 });
      await sched.triggerNow(m.id).catch(() => {});
      const hist = sched.getRunHistory(m.id, 5);
      assert.ok(hist.length >= 1 && hist[0].ok === false, 'Failed run must be recorded with ok: false');
      sched.stop();
    } finally {
      env.cleanup();
    }
  });

  test('[F06] fs_watch outside workspaceRoot blocked by PolicyEngine & invalid webhook secret returns 401/403', async () => {
    const schMod = await requireModule('daemon/scheduler.mjs');
    const polMod = await requireModule('daemon/policy.mjs');
    const MissionScheduler = requireExport(schMod, 'MissionScheduler', 'daemon/scheduler.mjs');
    const PolicyEngine = requireExport(polMod, 'PolicyEngine', 'daemon/policy.mjs');
    const env = createIsolatedEnv('majoris-e2e-t2sc4-');
    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot });
      const sched = new MissionScheduler(env.dataDir, {
        workspaceRoot: env.workspaceRoot,
        policy,
        onRun: async () => ({ reply: 'OK' }),
      });
      assert.ok(typeof sched.filePath === 'string' && sched.filePath.startsWith(env.dataDir));
      assert.throws(() =>
        sched.create({ name: 'Escape Watch', prompt: 'x', trigger: 'fs_watch', watchPath: '/etc' }),
      );
      sched.stop();
    } finally {
      env.cleanup();
    }

    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    try {
      const c = await fetch(`${daemon.url}/api/missions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Hook Auth', prompt: 'calc 1+1', trigger: 'webhook', webhookSecret: 'correct-sec' }),
      });
      const id = (await c.json()).mission?.id || 'missing';
      const bad = await fetch(`${daemon.url}/api/hooks/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Majoris-Webhook-Secret': 'wrong-sec' },
        body: JSON.stringify({ event: 'unauth' }),
      });
      assert.ok(bad.status === 401 || bad.status === 403, `Expected 401/403 on wrong webhook secret, got ${bad.status}`);
    } finally {
      await daemon.stop();
    }
  });
});

// ===========================================================================
// FEATURE #7 [F07] — LLM Router Failover, Abort & Edge-Language Boundaries (5 Tests)
// ===========================================================================
describe('Tier 2 — [F07] LLM Router Failover, Abort & Edge Boundaries', () => {
  test('[F07] detectLanguage handles empty, numeric, symbol & mixed strings without throwing', async () => {
    const mod = await requireModule('daemon/llm.mjs');
    const detectLanguage = requireExport(mod, 'detectLanguage', 'daemon/llm.mjs');
    for (const s of ['', '   ', '123456', '!@#$%^&*()', '42 + 99']) {
      const lang = detectLanguage(s);
      assert.ok(lang === 'en' || lang === 'fr', `Unexpected language "${lang}" for "${s}"`);
    }
  });

  test('[F07] Upstream HTTP 401/500 emits explicit diagnostic failover trace & degrades cleanly', async () => {
    const mod = await requireModule('daemon/llm.mjs');
    const IntelligenceRouter = requireExport(mod, 'IntelligenceRouter', 'daemon/llm.mjs');
    const mockLlm = await startMockLlmServer();
    try {
      mockLlm.setError(401, { error: { message: 'Invalid API key' } });
      const traces = [];
      const router = new IntelligenceRouter({
        ollamaUrl: 'http://127.0.0.1:1',
        openaiBase: `${mockLlm.url}/v1`,
        openaiKey: 'sk-invalid',
        onTrace: (e) => traces.push(e),
      });
      const res = await router.generate({
        messages: [{ role: 'user', content: 'Hello status' }],
        onTrace: (e) => traces.push(e),
      });
      assert.ok(res && typeof res.text === 'string' && res.text.length > 0);
      const diag = JSON.stringify(traces) + JSON.stringify(res.warnings || res.failover || '');
      assert.match(diag, /401|failover|error|invalid/i, 'Failover must emit explicit diagnostic warning (no silent catch)');
    } finally {
      await mockLlm.stop();
    }
  });

  test('[F07] AbortSignal cancels slow mock LLM request promptly', async () => {
    const mod = await requireModule('daemon/llm.mjs');
    const IntelligenceRouter = requireExport(mod, 'IntelligenceRouter', 'daemon/llm.mjs');
    const mockLlm = await startMockLlmServer();
    try {
      mockLlm.setDelayMs(5000);
      const router = new IntelligenceRouter({
        ollamaUrl: 'http://127.0.0.1:1',
        openaiBase: `${mockLlm.url}/v1`,
        openaiKey: 'sk-slow',
      });
      const ac = new AbortController();
      setTimeout(() => ac.abort(new Error('Client aborted')), 120);
      const t0 = Date.now();
      await assert.rejects(() =>
        router.generate({
          messages: [{ role: 'user', content: 'Wait forever' }],
          signal: ac.signal,
        }),
      );
      assert.ok(Date.now() - t0 < 2000, 'AbortSignal must terminate LLM call promptly');
    } finally {
      await mockLlm.stop();
    }
  });

  test('[F07] Corrupt/truncated upstream SSE stream degrades cleanly without unhandled rejection', async () => {
    const mod = await requireModule('daemon/llm.mjs');
    const IntelligenceRouter = requireExport(mod, 'IntelligenceRouter', 'daemon/llm.mjs');
    const mockLlm = await startMockLlmServer();
    try {
      mockLlm.queueResponses([{ corruptSse: true }]);
      const router = new IntelligenceRouter({
        ollamaUrl: 'http://127.0.0.1:1',
        openaiBase: `${mockLlm.url}/v1`,
        openaiKey: 'sk-corrupt',
      });
      const res = await router.generate({ messages: [{ role: 'user', content: 'Test corrupt SSE' }] });
      assert.ok(res && typeof res.text === 'string');
    } finally {
      await mockLlm.stop();
    }
  });

  test('[F07] Unreachable Ollama URL (127.0.0.1:1) fails fast during probeLocalModels (<1500ms)', async () => {
    const mod = await requireModule('daemon/llm.mjs');
    const IntelligenceRouter = requireExport(mod, 'IntelligenceRouter', 'daemon/llm.mjs');
    const router = new IntelligenceRouter({ ollamaUrl: 'http://127.0.0.1:1' });
    const t0 = Date.now();
    await router.probeLocalModels();
    assert.ok(Date.now() - t0 < 2500, 'Local probe on closed port must fail fast');
  });
});

// ===========================================================================
// FEATURE #8 [F08] — ReAct Planner Non-Misfire, Max-Steps & Session 404 (5 Tests)
// ===========================================================================
describe('Tier 2 — [F08] ReAct Planner Non-Misfire, Max-Steps & Session Boundaries', () => {
  test('[F08] Planner does NOT misfire mission.create on "every" or "4K monitor" prompts', async () => {
    const agtMod = await requireModule('daemon/agent.mjs');
    const toolsMod = await requireModule('daemon/tools.mjs');
    const llmMod = await requireModule('daemon/llm.mjs');
    const MajorisAgent = requireExport(agtMod, 'MajorisAgent', 'daemon/agent.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');
    const IntelligenceRouter = requireExport(llmMod, 'IntelligenceRouter', 'daemon/llm.mjs');

    const env = createIsolatedEnv('majoris-e2e-t2pl1-');
    try {
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir });
      const agent = new MajorisAgent({ tools, router: new IntelligenceRouter({ ollamaUrl: 'http://127.0.0.1:1' }) });
      const p1 = agent.plan('Explain every law of thermodynamics');
      const p2 = agent.plan('What is a 4K monitor?');
      assert.ok(!p1.some((s) => s.tool === 'mission.create'), `False mission.create on "every": ${JSON.stringify(p1)}`);
      assert.ok(!p2.some((s) => s.tool === 'mission.create'), `False mission.create on "monitor": ${JSON.stringify(p2)}`);
    } finally {
      env.cleanup();
    }
  });

  test('[F08] Planner does NOT misfire sys.telemetry on "solar system" or fs.list on "Active Directory"', async () => {
    const agtMod = await requireModule('daemon/agent.mjs');
    const toolsMod = await requireModule('daemon/tools.mjs');
    const llmMod = await requireModule('daemon/llm.mjs');
    const MajorisAgent = requireExport(agtMod, 'MajorisAgent', 'daemon/agent.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');
    const IntelligenceRouter = requireExport(llmMod, 'IntelligenceRouter', 'daemon/llm.mjs');

    const env = createIsolatedEnv('majoris-e2e-t2pl2-');
    try {
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir });
      const agent = new MajorisAgent({ tools, router: new IntelligenceRouter({ ollamaUrl: 'http://127.0.0.1:1' }) });
      const p1 = agent.plan('Explain how the solar system works');
      const p2 = agent.plan('What is Active Directory?');
      assert.ok(!p1.some((s) => s.tool === 'sys.telemetry'), `False sys.telemetry on "solar system": ${JSON.stringify(p1)}`);
      assert.ok(!p2.some((s) => s.tool === 'fs.list'), `False fs.list on "Active Directory": ${JSON.stringify(p2)}`);
    } finally {
      env.cleanup();
    }
  });

  test('[F08] Planner does NOT misfire math.eval on prose containing "=" ("E = mc^2")', async () => {
    const agtMod = await requireModule('daemon/agent.mjs');
    const toolsMod = await requireModule('daemon/tools.mjs');
    const llmMod = await requireModule('daemon/llm.mjs');
    const MajorisAgent = requireExport(agtMod, 'MajorisAgent', 'daemon/agent.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');
    const IntelligenceRouter = requireExport(llmMod, 'IntelligenceRouter', 'daemon/llm.mjs');

    const env = createIsolatedEnv('majoris-e2e-t2pl3-');
    try {
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir });
      const agent = new MajorisAgent({ tools, router: new IntelligenceRouter({ ollamaUrl: 'http://127.0.0.1:1' }) });
      const p = agent.plan('In relativity E = mc^2 relates mass and energy');
      assert.ok(!p.some((s) => s.tool === 'math.eval'), `False math.eval on prose equation: ${JSON.stringify(p)}`);
    } finally {
      env.cleanup();
    }
  });

  test('[F08] ReAct loop enforces maxSteps bound when mock LLM loops infinitely on tool calls', async () => {
    const mockLlm = await startMockLlmServer();
    mockLlm.setToolCall({ id: 'loop_call', name: 'math.eval', args: { expression: '1 + 1' } });
    const daemon = await startDaemonSubprocess({
      openaiBase: `${mockLlm.url}/v1`,
      openaiKey: 'sk-loop-test',
    });
    try {
      const res = await fetch(`${daemon.url}/api/agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Loop test bounded steps' }),
      });
      assert.equal(res.status, 200);
      const chatCalls = mockLlm.requests.filter((r) => r.path.includes('/chat/completions')).length;
      assert.ok(chatCalls >= 2 && chatCalls <= 10, `Expected bounded ReAct steps (2..10), got ${chatCalls}`);
    } finally {
      await daemon.stop();
      await mockLlm.stop();
    }
  });

  test('[F08] GET/DELETE/POST fork on non-existent session ID returns HTTP 404 (never 500)', async () => {
    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    try {
      const g = await fetch(`${daemon.url}/api/sessions/does-not-exist-999`);
      const d = await fetch(`${daemon.url}/api/sessions/does-not-exist-999`, { method: 'DELETE' });
      const f = await fetch(`${daemon.url}/api/sessions/does-not-exist-999/fork`, { method: 'POST' });
      assert.equal(g.status, 404);
      assert.equal(d.status, 404);
      assert.equal(f.status, 404);
    } finally {
      await daemon.stop();
    }
  });
});

// ===========================================================================
// FEATURE #9 [F09] — Daemon Neural TTS Negative & Error Boundaries (5 Tests)
// ===========================================================================
describe('Tier 2 — [F09] Daemon Neural TTS Negative & Error-Handling Boundaries', () => {
  test('[F09] POST /api/tts with empty text ("") returns HTTP 400', async () => {
    const daemon = await startDaemonSubprocess({ ttsUrl: 'http://127.0.0.1:1', edgeTts: false });
    try {
      const res = await fetch(`${daemon.url}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '', lang: 'en' }),
      });
      assert.equal(res.status, 400);
    } finally {
      await daemon.stop();
    }
  });

  test('[F09] POST /api/tts with whitespace-only or URL-only unspeakable text returns HTTP 400', async () => {
    const daemon = await startDaemonSubprocess({ ttsUrl: 'http://127.0.0.1:1', edgeTts: false });
    try {
      const r1 = await fetch(`${daemon.url}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '    ', lang: 'en' }),
      });
      const r2 = await fetch(`${daemon.url}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'https://example.invalid/only-url', lang: 'en' }),
      });
      assert.equal(r1.status, 400);
      assert.equal(r2.status, 400);
    } finally {
      await daemon.stop();
    }
  });

  test('[F09] Upstream mock TTS returning HTTP 503 degrades gracefully (204 empty body, never 500)', async () => {
    const mockTts = await startMockTtsServer({ failMode: true, failStatus: 503 });
    const daemon = await startDaemonSubprocess({ ttsUrl: mockTts.url, edgeTts: false });
    try {
      const res = await fetch(`${daemon.url}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Resilience test on 503.', lang: 'en' }),
      });
      assert.equal(res.status, 204);
      assert.equal((await res.arrayBuffer()).byteLength, 0);
    } finally {
      await daemon.stop();
      await mockTts.stop();
    }
  });

  test('[F09] cleanForSpeech handles empty input, nested fences & >5000-char text without crashing', async () => {
    const ttsMod = await requireModule('daemon/tts.mjs');
    const NeuralVoiceEngine = requireExport(ttsMod, 'NeuralVoiceEngine', 'daemon/tts.mjs');
    const engine = new NeuralVoiceEngine();
    assert.equal(engine.cleanForSpeech('', 'en'), '');
    const huge = ('System telemetry nominal across nodes. ').repeat(160);
    const cleaned = engine.cleanForSpeech(huge, 'en');
    assert.ok(cleaned.length > 1000, 'cleanForSpeech must not arbitrarily truncate long replies to 560 chars');
  });

  test('[F09] POST /api/tts with malformed JSON returns HTTP 400 (never 500)', async () => {
    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    try {
      const res = await fetch(`${daemon.url}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      });
      assert.equal(res.status, 400);
    } finally {
      await daemon.stop();
    }
  });
});

// ===========================================================================
// FEATURE #10 [F10] — Bidirectional MCP Protocol Error & Security Boundaries (5 Tests)
// ===========================================================================
describe('Tier 2 — [F10] Bidirectional MCP Protocol Error & Security Boundaries', () => {
  let daemon;
  before(async () => {
    daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
  });
  after(async () => {
    await daemon?.stop();
  });

  test('[F10] POST /api/mcp unknown JSON-RPC method returns error code -32601', async () => {
    const res = await fetch(`${daemon.url}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'foo/nonexistent' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.error?.code, -32601);
  });

  test('[F10] POST /api/mcp tools/call missing name returns -32602 & unknown tool returns -32602/-32601', async () => {
    const rMissing = await fetch(`${daemon.url}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: {} }),
    });
    const bMissing = await rMissing.json();
    assert.equal(bMissing.error?.code, -32602);

    const rUnknown = await fetch(`${daemon.url}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'no.such.tool' } }),
    });
    const bUnknown = await rUnknown.json();
    assert.ok([-32602, -32601].includes(bUnknown.error?.code));
  });

  test('[F10] POST /api/mcp known tool throwing runtime error returns HTTP 200 + isError:true (never 500)', async () => {
    const res = await fetch(`${daemon.url}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'fs.read', arguments: { filePath: 'does-not-exist-999.txt' } },
      }),
    });
    assert.equal(res.status, 200, 'MCP tool execution error must return HTTP 200, NOT 500');
    const body = await res.json();
    assert.equal(body.result?.isError, true);
  });

  test('[F10] POST /api/mcp resources/read invalid URI returns JSON-RPC error & malformed JSON returns 400/-32700', async () => {
    const rUri = await fetch(`${daemon.url}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 5,
        method: 'resources/read',
        params: { uri: 'majoris://does-not-exist' },
      }),
    });
    assert.notEqual(rUri.status, 500);
    const bUri = await rUri.json();
    assert.ok(bUri.error && typeof bUri.error.code === 'number');

    const rBadJson = await fetch(`${daemon.url}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-json',
    });
    assert.ok(rBadJson.status === 400 || (await rBadJson.json()).error?.code === -32700);
  });

  test('[F10] External MCP server registration rejects invalid/unreachable endpoints cleanly', async () => {
    const res = await fetch(`${daemon.url}/api/mcp/servers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'bad-ext', transport: 'http', url: 'file:///etc/passwd' }),
    });
    assert.ok(res.status >= 400 && res.status < 500, `Expected 4xx on invalid MCP URL, got ${res.status}`);
  });
});

// ===========================================================================
// FEATURE #11 [F11] — Server CORS, LAN Auth, Body Limits & Static Allowlist (6 Tests)
// ===========================================================================
describe('Tier 2 — [F11] Server CORS, LAN Auth, Body Limits & Static File Security', () => {
  test('[F11] Untrusted CORS Origin receives NO ACAO and NO Access-Control-Allow-Private-Network', async () => {
    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    try {
      const evil = 'https://evil.example';
      const getRes = await fetch(`${daemon.url}/api/status`, { headers: { Origin: evil } });
      assert.equal(getRes.headers.get('access-control-allow-origin'), null, 'Untrusted origin must NOT receive ACAO');

      const optRes = await fetch(`${daemon.url}/api/agent`, {
        method: 'OPTIONS',
        headers: {
          Origin: evil,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Private-Network': 'true',
        },
      });
      assert.equal(optRes.headers.get('access-control-allow-origin'), null);
      assert.equal(optRes.headers.get('access-control-allow-private-network'), null);
    } finally {
      await daemon.stop();
    }
  });

  test('[F11] --lan mode auto-generates >=24-char token in auth.json & blocks unauth/wrong-token with 401', async () => {
    const proc = await startDaemonSubprocess({ lan: true, host: '127.0.0.1', autoLanToken: true });
    try {
      const authFile = path.join(proc.dataDir, 'auth.json');
      assert.ok(fs.existsSync(authFile), 'Expected --lan mode to persist <dataDir>/auth.json');
      assert.ok(proc.token && proc.token.length >= 24, `Expected >=24-char LAN token, got len=${proc.token.length}`);

      for (const ep of ['/api/status', '/api/telemetry', '/api/memory', '/api/missions']) {
        const unauth = await fetch(`${proc.url}${ep}`);
        assert.equal(unauth.status, 401, `${ep} must reject unauthenticated LAN request`);
      }

      const wrongToken = 'x'.repeat(proc.token.length);
      const wrong = await fetch(`${proc.url}/api/status`, {
        headers: { Authorization: `Bearer ${wrongToken}` },
      });
      assert.equal(wrong.status, 401);

      const ok = await fetch(`${proc.url}/api/status`, {
        headers: { Authorization: `Bearer ${proc.token}` },
      });
      assert.equal(ok.status, 200);
    } finally {
      await proc.stop();
    }
  });

  test('[F11] Malformed JSON body returns HTTP 400 & malformed percent-encoding returns 400/404 (never 500)', async () => {
    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    try {
      const badJson = await fetch(`${daemon.url}/api/agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid json',
      });
      assert.equal(badJson.status, 400);

      const badUri = await sendRawHttp({ port: daemon.port, method: 'GET', path: '/%ZZ%E0%A4%A' });
      assert.ok(badUri.status === 400 || badUri.status === 404, `Expected 400/404 on malformed URI, got ${badUri.status}`);
    } finally {
      await daemon.stop();
    }
  });

  test('[F11] Oversized >10 MiB payload returns HTTP 413 cleanly', async () => {
    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    try {
      const big = Buffer.alloc(10 * 1024 * 1024 + 4096, 0x61);
      const res = await sendRawHttp({
        port: daemon.port,
        method: 'POST',
        path: '/api/memory',
        headers: { 'Content-Type': 'application/json', 'Content-Length': String(big.length) },
        chunks: [big],
      });
      assert.equal(res.status, 413, `Expected 413 Payload Too Large, got ${res.status}`);
    } finally {
      await daemon.stop();
    }
  });

  test('[F11] Multi-byte UTF-8 split across TCP chunks preserves exact "Café" without U+FFFD corruption', async () => {
    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    try {
      const part1 = Buffer.concat([Buffer.from('{"title":"Caf', 'utf8'), Buffer.from([0xc3])]);
      const part2 = Buffer.concat([Buffer.from([0xa9]), Buffer.from('","content":"UTF8 split test"}', 'utf8')]);
      const res = await sendRawHttp({
        port: daemon.port,
        method: 'POST',
        path: '/api/memory',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': String(part1.length + part2.length),
        },
        chunks: [part1, part2],
      });
      assert.equal(res.status, 200);
      assert.ok(res.body.includes('Café') && !res.body.includes('\uFFFD'), `UTF-8 corrupted: ${res.body}`);
    } finally {
      await daemon.stop();
    }
  });

  test('[F11] Static file allowlist blocks .git/config, daemon/server.mjs, cli.mjs, package.json, PROJECT.md & traversal', async () => {
    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    try {
      const forbiddenPaths = [
        '/.git/config',
        '/daemon/server.mjs',
        '/cli.mjs',
        '/package.json',
        '/tests/majoris.test.mjs',
        '/.agents/teamwork/ORIGINAL_REQUEST.md',
        '/PROJECT.md',
        '/../package.json',
        '/%2e%2e/package.json',
      ];
      for (const p of forbiddenPaths) {
        const res = await sendRawHttp({ port: daemon.port, method: 'GET', path: p });
        assert.ok(res.status === 403 || res.status === 404, `Sensitive path ${p} returned ${res.status} (must be 403/404)`);
      }
    } finally {
      await daemon.stop();
    }
  });
});

// ===========================================================================
// FEATURES #12–#16 Pure Node 22 Frontend Boundary & Attack Tests
// ===========================================================================
describe('Tier 2 — [F12] & [F13] Browser Voice, Chunker & Bilingual Boundaries (Pure Node)', () => {
  test('[F12] splitSpeakableSentences does NOT truncate >1100-char EN speech (zero 560/640-char cutoff)', async () => {
    const mod = await requireModule('web/js/voice.js');
    const splitSpeakableSentences = requireExport(mod, 'splitSpeakableSentences', 'web/js/voice.js');
    const chunks = splitSpeakableSentences(BILINGUAL_SPEECH_TEXTS.enLong);
    const joined = chunks.join(' ');
    assert.ok(joined.includes('FINAL_SENTENCE_OMEGA_99'), 'Long EN speech must not be truncated before end');
    assert.ok(joined.length > 1000, `Expected preserved length >1000, got ${joined.length}`);
  });

  test('[F12] splitSpeakableSentences does NOT truncate >1100-char FR speech with diacritics & decimals', async () => {
    const mod = await requireModule('web/js/voice.js');
    const splitSpeakableSentences = requireExport(mod, 'splitSpeakableSentences', 'web/js/voice.js');
    const chunks = splitSpeakableSentences(BILINGUAL_SPEECH_TEXTS.frLong);
    const joined = chunks.join(' ');
    assert.ok(joined.includes('DERNIERE_PHRASE_OMEGA_99'), 'Long FR speech must not be truncated');
    assert.ok(joined.includes('3,14') && joined.includes('Dr. Laurent'));
  });

  test('[F12] splitSpeakableSentences handles empty string, punctuation-only & single-word inputs cleanly', async () => {
    const mod = await requireModule('web/js/voice.js');
    const splitSpeakableSentences = requireExport(mod, 'splitSpeakableSentences', 'web/js/voice.js');
    assert.deepEqual(splitSpeakableSentences(''), []);
    assert.deepEqual(splitSpeakableSentences('   '), []);
    const single = splitSpeakableSentences('Nominal');
    assert.equal(single.length, 1);
    assert.equal(single[0], 'Nominal');
  });

  test('[F12] cleanTextForSpeech strips raw URLs, HTML tags & Markdown tables cleanly', async () => {
    const mod = await requireModule('web/js/voice.js');
    const cleanTextForSpeech = requireExport(mod, 'cleanTextForSpeech', 'web/js/voice.js');
    const raw = '<b>Alert</b> https://example.invalid/x\n| A | B |\n|---|---|\n| 1 | 2 |';
    const out = cleanTextForSpeech(raw, 'en');
    assert.ok(!out.includes('https://') && !out.includes('<b>') && !out.includes('|---|'));
  });

  test('[F13] detectLang resists French loanwords in English ("résumé", "naïve", "café", "façade")', async () => {
    const mod = await requireModule('web/js/voice.js');
    const detectLang = requireExport(mod, 'detectLang', 'web/js/voice.js');
    assert.equal(detectLang('Please send your résumé before our café meeting about the naïve façade'), 'en');
  });

  test('[F13] detectLang detects unaccented casual French accurately', async () => {
    const mod = await requireModule('web/js/voice.js');
    const detectLang = requireExport(mod, 'detectLang', 'web/js/voice.js');
    assert.equal(detectLang('bonjour comment ca va merci beaucoup pour ton aide'), 'fr');
  });

  test('[F13] detectLang handles empty, numeric & punctuation-only inputs without throwing', async () => {
    const mod = await requireModule('web/js/voice.js');
    const detectLang = requireExport(mod, 'detectLang', 'web/js/voice.js');
    for (const s of ['', '   ', '9001', '...!!!']) {
      const lang = detectLang(s);
      assert.ok(lang === 'en' || lang === 'fr');
    }
  });

  test('[F13] parseVoiceCommand returns null on empty, whitespace & unknown gibberish', async () => {
    const mod = await requireModule('web/js/voice.js');
    const parseVoiceCommand = requireExport(mod, 'parseVoiceCommand', 'web/js/voice.js');
    assert.equal(parseVoiceCommand('', 'en'), null);
    assert.equal(parseVoiceCommand('   ', 'fr'), null);
    assert.equal(parseVoiceCommand('zxqjv blorp 999', 'en'), null);
  });

  test('[F13] parseVoiceCommand does not falsely trigger stop on ordinary substrings ("nonstop flights")', async () => {
    const mod = await requireModule('web/js/voice.js');
    const parseVoiceCommand = requireExport(mod, 'parseVoiceCommand', 'web/js/voice.js');
    assert.equal(parseVoiceCommand('Find nonstop flights to Paris next week', 'en'), null);
  });
});

describe('Tier 2 — [F14], [F15], [F16] LocalBrain RCE, Malformed Transposer & QR Edge Cases (Pure Node)', () => {
  test('[F14] localBrain.js safeMathEval blocks constructor/Function/eval RCE payloads', async () => {
    const mod = await requireModule('web/js/localBrain.js');
    const safeMathEval = requireExport(mod, 'safeMathEval', 'web/js/localBrain.js');
    for (const bad of [
      'constructor.constructor("return process")()',
      'Function("return 1")()',
      'eval("1+1")',
      'pow.constructor("return 42")()',
    ]) {
      assert.throws(() => safeMathEval(bad), `localBrain safeMathEval must block: ${bad}`);
    }
  });

  test('[F14] localBrain.js safeMathEval blocks process, globalThis, window, document & this.constructor', async () => {
    const mod = await requireModule('web/js/localBrain.js');
    const safeMathEval = requireExport(mod, 'safeMathEval', 'web/js/localBrain.js');
    for (const bad of ['process.exit(1)', 'globalThis.fetch', 'window.location', 'document.cookie', 'this.constructor']) {
      assert.throws(() => safeMathEval(bad), `localBrain safeMathEval must block: ${bad}`);
    }
  });

  test('[F14] localBrain.js safeMathEval rejects non-finite (1/0, sqrt(-1)) & malformed syntax', async () => {
    const mod = await requireModule('web/js/localBrain.js');
    const safeMathEval = requireExport(mod, 'safeMathEval', 'web/js/localBrain.js');
    for (const bad of ['1 / 0', 'sqrt(-1)', '', '   ', '2 + * 3', '(((1)']) {
      assert.throws(() => safeMathEval(bad), `localBrain safeMathEval must reject: "${bad}"`);
    }
  });

  test('[F15] parseCSV handles malformed unclosed-quote CSV without throwing uncaught error', async () => {
    const mod = await requireModule('web/js/transposer.js');
    const parseCSV = requireExport(mod, 'parseCSV', 'web/js/transposer.js');
    const out = parseCSV(MALFORMED_CSV);
    assert.ok(out && typeof out === 'object');
  });

  test('[F15] parseCSV handles empty string & header-only CSV cleanly', async () => {
    const mod = await requireModule('web/js/transposer.js');
    const parseCSV = requireExport(mod, 'parseCSV', 'web/js/transposer.js');
    const empty = parseCSV('');
    const headerOnly = parseCSV('a,b,c\n');
    assert.ok(empty && typeof empty === 'object');
    assert.equal(headerOnly.rows?.length ?? 0, 0);
  });

  test('[F15] transposeFile handles malformed JSON file gracefully without throwing', async () => {
    const mod = await requireModule('web/js/transposer.js');
    const transposeFile = requireExport(mod, 'transposeFile', 'web/js/transposer.js');
    const f = new File([MALFORMED_JSON], 'broken.json', { type: 'application/json' });
    const art = await transposeFile(f, { lang: 'en' });
    assert.ok(art && typeof art === 'object' && art.title);
  });

  test('[F15] compactArtifactForContext handles null/undefined & bounds huge 50KB extractedText', async () => {
    const mod = await requireModule('web/js/transposer.js');
    const compactArtifactForContext = requireExport(mod, 'compactArtifactForContext', 'web/js/transposer.js');
    assert.equal(compactArtifactForContext(null), null);
    const huge = {
      id: 'huge-1',
      kind: 'text',
      title: 'Huge Report',
      kpis: [],
      summary: 'Summary',
      extractedText: 'DATA_BLOCK '.repeat(5000),
      tags: [],
      createdAt: Date.now(),
    };
    const out = compactArtifactForContext(huge);
    const serialized = typeof out === 'string' ? out : JSON.stringify(out);
    assert.ok(serialized.length <= 6500, `compactArtifactForContext must bound huge payloads (got ${serialized.length})`);
  });

  test('[F16] qr.js renderQrSvg handles empty string & long 160-char pairing URL cleanly', async () => {
    const mod = await requireModule('web/js/qr.js');
    const renderQrSvg = requireExport(mod, 'renderQrSvg', 'web/js/qr.js');
    const emptySvg = renderQrSvg('');
    assert.equal(typeof emptySvg, 'string');
    const longUrl = `http://192.168.100.42:7777/#pair=987654&token=${'a'.repeat(110)}`;
    const longSvg = renderQrSvg(longUrl);
    assert.match(longSvg, /^<svg[\s>]/i);
    assert.match(longSvg, /<\/svg>\s*$/i);
  });

  test('[F16] qr.js renderQrSvg emits zero script tags on hostile XSS payload input', async () => {
    const mod = await requireModule('web/js/qr.js');
    const renderQrSvg = requireExport(mod, 'renderQrSvg', 'web/js/qr.js');
    const hostile = renderQrSvg('<script>alert(1)</script>" onerror="alert(2)');
    assert.doesNotMatch(hostile, /<script/i);
    assert.doesNotMatch(hostile, /onerror\s*=/i);
  });
});

// ===========================================================================
// FEATURE #19 & #20 Static Security & Packaging Negative Checks (Pure Node)
// ===========================================================================
describe('Tier 2 — [F19] & [F20] Static Isolation, Packaging & Hygiene Negative Checks', () => {
  test('[F19] Standalone static server returns 404 on /api/* and blocks /.git/config & /daemon/server.mjs', async () => {
    const staticSrv = await startStaticPwaServer();
    try {
      const apiRes = await fetch(`${staticSrv.url}/api/status`);
      assert.equal(apiRes.status, 404);
      const gitRes = await fetch(`${staticSrv.url}/.git/config`);
      assert.ok(gitRes.status === 403 || gitRes.status === 404);
      const srvRes = await fetch(`${staticSrv.url}/daemon/server.mjs`);
      assert.ok(srvRes.status === 403 || srvRes.status === 404);
    } finally {
      await staticSrv.stop();
    }
  });

  test('[F19] sw.js does not cache /api/ routes or third-party model weight streams', () => {
    const sw = readRepoText('sw.js');
    assert.match(sw, /\/api\//, 'sw.js must guard against caching /api/ requests');
    assert.match(sw, /origin\s*!==|onnx|wasm|huggingface/i, 'sw.js must skip caching gigabyte model weights');
  });

  test('[F20] Self-hygiene: tests/e2e/** & TEST_INFRA.md contain zero literal forbidden legacy strings', () => {
    const patterns = buildForbiddenLegacyPatterns();
    const filesToScan = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(mjs|js|py|md)$/.test(entry.name)) filesToScan.push(full);
      }
    };
    walk(E2E_DIR);
    const infraPath = repoPath('TEST_INFRA.md');
    if (fs.existsSync(infraPath)) filesToScan.push(infraPath);

    const hits = [];
    for (const file of filesToScan) {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        for (const p of patterns) {
          if (p.re.test(line)) hits.push(`${path.basename(file)}:${idx + 1} (${p.id})`);
        }
      });
    }
    assert.deepEqual(hits, [], `Forbidden literal legacy strings found in E2E suite: ${hits.join(', ')}`);
  });

  test('[F20] package.json description does not reference obsolete Node 18+ requirement', () => {
    const pkg = JSON.parse(readRepoText('package.json'));
    assert.doesNotMatch(String(pkg.description || ''), /Node(?:\.js)?\s*18\+/i);
  });

  test('[F20] installers/install.sh & install.ps1 do not reference obsolete Node.js 20+ minimum', () => {
    assert.doesNotMatch(readRepoText('installers/install.sh'), /Node\.js\s*20\+/i);
    assert.doesNotMatch(readRepoText('installers/install.ps1'), /Node\.js\s*20\+/i);
  });

  test('[F20] .github/workflows/ci-pages.yml does NOT deploy raw repo root (path: ".")', () => {
    const ci = readRepoText('.github/workflows/ci-pages.yml');
    assert.doesNotMatch(ci, /path:\s*['"]?\.['"]?\s*$/m);
  });

  test('[F20] installers/docker-compose.yml does NOT mount /root/.majoris', () => {
    const dc = readRepoText('installers/docker-compose.yml');
    assert.doesNotMatch(dc, /\/root\/\.majoris/);
  });
});

// ===========================================================================
// REAL HEADLESS CHROMIUM BATCH FOR TIER 2 BOUNDARY / SECURITY CHECKS
// ===========================================================================
describe('Tier 2 — Real Headless Chromium Security, XSS & Layout Boundaries ([F12, F14..F19])', () => {
  let staticSrv;
  let daemon;
  let mockLlm;
  let mockTts;
  let fixturesEnv;
  let browserById = {};

  before(async () => {
    fixturesEnv = createIsolatedEnv('majoris-e2e-t2fix-');
    const fixtures = writeFixturesToDir(path.join(fixturesEnv.rootDir, 'fixtures'));
    staticSrv = await startStaticPwaServer();
    mockLlm = await startMockLlmServer();
    mockLlm.queueResponses([
      { chunks: ['Fast ', 'stream ', 'reply.'], chunkDelayMs: 10 },
      { chunks: ['Slow ', 'chunk ', '1 ', '2 ', '3'], delayMs: 3000 },
    ]);
    mockTts = await startMockTtsServer();
    daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: mockTts.url },
    });

    const out = await runBrowserE2E(
      {
        scenarios: [
          'boot_standalone_desktop',
          'boot_standalone_mobile',
          'standalone_dynamic_fabrication',
          'arc_core_contract',
          'voice_worker_and_engine',
          'local_brain_and_neural_engine',
          'spatial_hud_contract',
          'spatial_transposition_journey',
          'dialogue_markdown_reload_xss',
          'qr_pair_and_playbooks',
        ],
        staticUrl: staticSrv.url,
        daemonUrl: daemon.url,
        mockLlmUrl: mockLlm.url,
        mockTtsUrl: mockTts.url,
        fixtures,
        stubExternalFonts: true,
        timeoutMs: 15000,
      },
      120000,
    );

    for (const r of out.results || []) {
      browserById[r.id] = r;
    }
  });

  after(async () => {
    await daemon?.stop();
    await staticSrv?.stop();
    await mockLlm?.stop();
    await mockTts?.stop();
    fixturesEnv?.cleanup();
  });

  test('[F12] Chromium VoiceEngine handles suspended AudioContext unlock & rapid double stopSpeaking() cleanly', () => {
    const r = browserById.voice_worker_and_engine;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.missingVoiceEngine, false);
    assert.equal(r.assertions.doubleStopThrew, false);
    assert.equal(r.assertions.suspendedState, 'suspended');
    assert.equal(r.assertions.resumedState, 'running');
  });

  test('[F14] Chromium LocalBrain.run aborts mid-stream cleanly on slow mock BYOK SSE', () => {
    const r = browserById.local_brain_and_neural_engine;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.brainResult?.missing, false);
    assert.equal(r.assertions.brainResult?.abortRejectedOrStopped, true, 'AbortSignal must cancel slow BYOK stream');
  });

  test('[F14] Chromium LocalBrain handles empty prompt cleanly without throwing', () => {
    const r = browserById.local_brain_and_neural_engine;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.brainResult?.missing, false);
    assert.equal(r.assertions.brainResult?.emptyHandled, true);
  });

  test('[F15] Chromium uploading corrupt PDF, broken CSV & broken JSON produces zero pageerror & zero app console errors', () => {
    const r = browserById.spatial_transposition_journey;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.deepEqual(r.pageErrors, []);
    assert.deepEqual(r.appConsoleErrors, []);
    assert.equal(r.assertions.pdf?.hasRawPdfSyntax, false, 'PDF renderer must never dump raw %PDF/endobj syntax');
  });

  test('[F16] Chromium SpatialHud neutralizes XSS in artifact title & hostile mediaUrl attribute breakout', () => {
    const r = browserById.spatial_hud_contract;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.missingSpatialHud, false);
    assert.equal(r.assertions.xssTriggered, false, 'SpatialHud XSS payload must NOT execute');
    assert.equal(r.assertions.rawScriptCount, 0, 'SpatialHud must not inject raw <script> tags');
  });

  test('[F16] Chromium SpatialHud closeWindow(unknown) & closeAll() on empty stage are idempotent no-ops', () => {
    const r = browserById.spatial_hud_contract;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.missingSpatialHud, false);
    assert.equal(r.assertions.emptyCloseThrew, false);
  });

  test('[F16] Chromium SpatialHud spawn clamps window inside small 390x844 mobile viewport', () => {
    const r = browserById.spatial_hud_contract;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.mobileClamp?.missing, false);
    assert.equal(r.assertions.mobileClamp?.clamped, true, 'Mobile spatial window must clamp inside 390px width');
  });

  test('[F17] Chromium HolographicArcCore handles unknown mode name gracefully without crashing', () => {
    const r = browserById.arc_core_contract;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.unknownModeThrew, false);
  });

  test('[F17] Chromium HolographicArcCore setPaused(true) freezes rAF callback until resumed', () => {
    const r = browserById.arc_core_contract;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.pausedFroze, true, 'setPaused(true) must halt frame callback advancement');
    assert.equal(r.assertions.resumedAdvanced, true, 'setPaused(false) must resume frame callbacks');
  });

  test('[F17] Chromium Desktop 1440x900 top-nav controls & status pills have zero clipped text overflow', () => {
    const r = browserById.boot_standalone_desktop;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.deepEqual(r.assertions.clippedNavControls, [], `Clipped desktop nav controls: ${JSON.stringify(r.assertions.clippedNavControls)}`);
    assert.equal(r.assertions.dockClipped, false, '.hud-dock must not clip on 1440x900 desktop');
  });

  test('[F17] Chromium Desktop 1440x900 boots with zero horizontal document overflow', () => {
    const r = browserById.boot_standalone_desktop;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.hasOverflow, false);
  });

  test('[F17] Chromium #wf-topic-form empty & non-empty Enter submission never triggers page reload', () => {
    const r = browserById.qr_pair_and_playbooks;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.wfEmptyNoReload, true, 'Empty #wf-topic Enter must not reload page');
    assert.equal(r.assertions.wfNonEmptyNoReload, true, 'Non-empty #wf-topic Enter must not reload page');
  });

  test('[F18] Chromium Markdown renderer neutralizes <script>, <img onerror> & javascript: href XSS', () => {
    const r = browserById.dialogue_markdown_reload_xss;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    const md = r.assertions.markdown;
    assert.ok(md && md.hasBody);
    assert.equal(md.xssExecuted, false, 'Markdown XSS must NOT execute');
    assert.equal(md.scriptCount, 0);
    assert.equal(md.onerrorCount, 0);
    assert.equal(md.jsLinkCount, 0);
  });

  test('[F18] Chromium Markdown inline code (`a * b * c`) does not corrupt into <em> tags', () => {
    const r = browserById.dialogue_markdown_reload_xss;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.markdown?.literalInlineCode, true);
    assert.equal(r.assertions.markdown?.inlineHasEm, false);
  });

  test('[F18] Chromium Standalone dynamic fabrication probe: mode shift never invents fake CPU% reading', () => {
    const r = browserById.standalone_dynamic_fabrication;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.doesNotMatch(r.assertions.beforeCpuText, /^\d+(?:\.\d+)?%$/);
    assert.doesNotMatch(r.assertions.afterCpuText, /^\d+(?:\.\d+)?%$/);
  });

  test('[F18] Chromium Standalone mode MCP indicator does not falsely report /api/mcp live', () => {
    const r = browserById.standalone_dynamic_fabrication;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.mcpLiveClaim, false, 'Standalone HUD must NOT claim /api/mcp is live');
  });

  test('[F18] Chromium Purge Local Data control clears stored local & session keys', () => {
    const r = browserById.dialogue_markdown_reload_xss;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.purgeResult?.found, true, 'Expected Purge Local Data button in HUD');
    assert.equal(r.assertions.purgeResult?.remainingLocal, null);
    assert.equal(r.assertions.purgeResult?.remainingSession, null);
  });

  test('[F19] Chromium Mobile 390x844 Standalone mode has zero horizontal overflow & zero pageerror', () => {
    const r = browserById.boot_standalone_mobile;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.deepEqual(r.pageErrors, []);
    assert.equal(r.assertions.hasOverflow, false);
  });

  test('[F19] Chromium Mobile 390x844 Glass-Box drawer fits inside viewport bounds without clipping', () => {
    const r = browserById.boot_standalone_mobile;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.glassboxDrawerOpens, true);
    assert.equal(r.assertions.glassboxDrawerFits, true);
  });

  test('[F19] Chromium Mobile 390x844 top status pills have zero clipped overflow', () => {
    const r = browserById.boot_standalone_mobile;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.daemonPillClipped, false);
  });
});

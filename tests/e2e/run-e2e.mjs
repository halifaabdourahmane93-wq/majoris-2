#!/usr/bin/env node
/**
 * MAJORIS 2.0 — Unified 4-Tier Opaque-Box E2E Test Runner
 *
 * Supports both space and '=' flag forms:
 *   --tier 1 | --tier=1 | --tier 1,2 | --tier all | --tiers=1,3
 *   --dry-run
 *   --filter <regex> | --filter=<regex>
 *   --fail-fast
 *   --json
 *   --timeout <ms> | --timeout=<ms>
 *   --tier-timeout <ms> | --tier-timeout=<ms>
 *   --help | -h
 *
 * Exit codes:
 *   0 = All selected tiers passed with totalTests > 0 (or --help / --dry-run)
 *   1 = One or more tests failed, timed out, or crashed
 *   2 = Invalid CLI arguments or missing tier file
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const E2E_DIR = import.meta.dirname;
const REPO_ROOT = path.resolve(E2E_DIR, '../..');

const TIER_SPECS = {
  1: {
    tier: 1,
    name: 'Tier 1: Feature Happy Paths & Hard Constraints',
    file: path.join(E2E_DIR, 'tier1-features.test.mjs'),
    relFile: 'tests/e2e/tier1-features.test.mjs',
    defaultTestTimeoutMs: 150_000,
    defaultTierTimeoutMs: 180_000,
  },
  2: {
    tier: 2,
    name: 'Tier 2: Boundaries, Negative & Adversarial Security',
    file: path.join(E2E_DIR, 'tier2-boundaries.test.mjs'),
    relFile: 'tests/e2e/tier2-boundaries.test.mjs',
    defaultTestTimeoutMs: 150_000,
    defaultTierTimeoutMs: 180_000,
  },
  3: {
    tier: 3,
    name: 'Tier 3: Cross-Feature Pairwise Combinations',
    file: path.join(E2E_DIR, 'tier3-combinations.test.mjs'),
    relFile: 'tests/e2e/tier3-combinations.test.mjs',
    defaultTestTimeoutMs: 180_000,
    defaultTierTimeoutMs: 210_000,
  },
  4: {
    tier: 4,
    name: 'Tier 4: End-to-End Real-World User Scenarios',
    file: path.join(E2E_DIR, 'tier4-scenarios.test.mjs'),
    relFile: 'tests/e2e/tier4-scenarios.test.mjs',
    defaultTestTimeoutMs: 240_000,
    defaultTierTimeoutMs: 270_000,
  },
};

function printHelp() {
  process.stdout.write(`MAJORIS 2.0 — 4-Tier Opaque-Box E2E Test Runner

Usage:
  node tests/e2e/run-e2e.mjs [options]

Options:
  --tier <list>          Tier selection: 1, 2, 3, 4, comma-separated (1,2), or "all" (repeatable)
  --tier=<list>          Same as --tier <list>
  --tiers <list>         Alias for --tier
  --tiers=<list>         Alias for --tier
  --dry-run              List selected tier files & test counts without executing tests
  --filter <regex>       Run only tests matching regex (--test-name-pattern)
  --filter=<regex>       Same as --filter <regex>
  --fail-fast            Stop running remaining tiers after the first failing tier
  --json                 Emit machine-readable JSON report to stdout (live spec sent to stderr)
  --timeout <ms>         Override per-test timeout (ms)
  --timeout=<ms>         Same as --timeout <ms>
  --tier-timeout <ms>    Override per-tier wall-clock watchdog timeout (ms)
  --tier-timeout=<ms>    Same as --tier-timeout <ms>
  --help, -h             Show this help message and exit 0

Tiers:
  1  tests/e2e/tier1-features.test.mjs      Isolated happy-path feature & HC-01..HC-08 checks
  2  tests/e2e/tier2-boundaries.test.mjs    Security, negative, boundary & attack checks
  3  tests/e2e/tier3-combinations.test.mjs  Cross-feature pairwise integration checks
  4  tests/e2e/tier4-scenarios.test.mjs     Full CLI + Daemon + Playwright Chromium journeys

Exit Codes:
  0  All selected tests passed (totalTests > 0), or --help / --dry-run
  1  One or more tests failed, cancelled, timed out, or crashed
  2  Invalid CLI arguments or missing test file
`);
}

function parseTierList(raw) {
  const value = String(raw || '').trim().toLowerCase();
  if (!value) throw new Error('Empty value for --tier');
  if (value === 'all') return [1, 2, 3, 4];
  const out = [];
  for (const part of value.split(',')) {
    const p = part.trim();
    if (!p) continue;
    if (p === 'all') return [1, 2, 3, 4];
    const num = Number(p);
    if (!Number.isInteger(num) || !(num in TIER_SPECS)) {
      throw new Error(`Invalid tier "${p}". Allowed values: 1, 2, 3, 4, or all.`);
    }
    out.push(num);
  }
  if (out.length === 0) throw new Error(`Invalid tier list "${raw}".`);
  return out;
}

function parsePositiveInt(raw, flagName) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0 || !Number.isInteger(num)) {
    throw new Error(`Invalid value "${raw}" for ${flagName}; expected a positive integer (ms).`);
  }
  return num;
}

function parseArgs(argv) {
  const selectedTiers = [];
  let dryRun = false;
  let filter = null;
  let failFast = false;
  let jsonMode = false;
  let help = false;
  let testTimeoutMs = null;
  let tierTimeoutMs = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--dry-run') {
      dryRun = true;
      continue;
    }
    if (arg === '--fail-fast') {
      failFast = true;
      continue;
    }
    if (arg === '--json') {
      jsonMode = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const flag = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
    const inlineVal = eqIdx >= 0 ? arg.slice(eqIdx + 1) : null;

    const readValue = () => {
      if (inlineVal !== null) return inlineVal;
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for flag ${flag}`);
      }
      return argv[++i];
    };

    if (flag === '--tier' || flag === '--tiers') {
      selectedTiers.push(...parseTierList(readValue()));
      continue;
    }
    if (flag === '--filter') {
      const val = readValue();
      if (!val) throw new Error('Empty value for --filter');
      try {
        new RegExp(val);
      } catch (e) {
        throw new Error(`Invalid regex for --filter: ${e.message}`);
      }
      filter = val;
      continue;
    }
    if (flag === '--timeout') {
      testTimeoutMs = parsePositiveInt(readValue(), flag);
      continue;
    }
    if (flag === '--tier-timeout') {
      tierTimeoutMs = parsePositiveInt(readValue(), flag);
      continue;
    }

    throw new Error(`Unknown CLI option: ${arg}`);
  }

  const tiers =
    selectedTiers.length > 0
      ? [...new Set(selectedTiers)].sort((a, b) => a - b)
      : [1, 2, 3, 4];

  return { tiers, dryRun, filter, failFast, jsonMode, help, testTimeoutMs, tierTimeoutMs };
}

function countDeclaredTests(filePath) {
  const src = fs.readFileSync(filePath, 'utf8');
  const matches = src.match(/(?:^|\n)\s*(?:await\s+)?(?:it|test)\s*\(/g);
  return matches ? matches.length : 0;
}

function parseTapSummary(tapText) {
  const metrics = {
    tests: 0,
    pass: 0,
    fail: 0,
    cancelled: 0,
    skipped: 0,
    todo: 0,
    durationMs: 0,
  };
  const re = /^#\s+(tests|pass|fail|cancelled|skipped|todo|duration_ms)\s+([\d.]+)/gm;
  let m;
  while ((m = re.exec(tapText)) !== null) {
    const key = m[1];
    const val = Number(m[2]);
    if (key === 'duration_ms') metrics.durationMs = val;
    else metrics[key] = val;
  }
  return metrics;
}

let activeChild = null;
let activeTmpDir = null;

function killActiveChild(signal = 'SIGTERM') {
  if (!activeChild || !activeChild.pid) return;
  try {
    process.kill(-activeChild.pid, signal);
  } catch {
    try {
      process.kill(activeChild.pid, signal);
    } catch {
      // Ignore
    }
  }
}

function cleanupTmpDir() {
  if (!activeTmpDir) return;
  try {
    fs.rmSync(activeTmpDir, { recursive: true, force: true });
  } catch {
    // Ignore
  }
  activeTmpDir = null;
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    killActiveChild(sig);
    setTimeout(() => {
      killActiveChild('SIGKILL');
      cleanupTmpDir();
      process.exit(sig === 'SIGINT' ? 130 : 143);
    }, 1500).unref();
  });
}

async function runTier(spec, opts, runTmpDir, runId) {
  const tapFile = path.join(runTmpDir, `tier${spec.tier}.tap`);
  const perTestTimeout = opts.testTimeoutMs ?? spec.defaultTestTimeoutMs;
  const tierWatchdogMs = opts.tierTimeoutMs ?? spec.defaultTierTimeoutMs;

  const nodeArgs = [
    '--test',
    '--test-reporter=spec',
    `--test-reporter-destination=${opts.jsonMode ? 'stderr' : 'stdout'}`,
    '--test-reporter=tap',
    `--test-reporter-destination=${tapFile}`,
    `--test-timeout=${perTestTimeout}`,
    ...(opts.filter ? [`--test-name-pattern=${opts.filter}`] : []),
    spec.file,
  ];

  const startMs = Date.now();
  let timedOut = false;

  const { code, signal } = await new Promise((resolve) => {
    const child = spawn(process.execPath, nodeArgs, {
      cwd: REPO_ROOT,
      detached: true,
      stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...process.env, MAJORIS_E2E_RUN_ID: runId },
    });
    activeChild = child;

    const watchdog = setTimeout(() => {
      timedOut = true;
      killActiveChild('SIGTERM');
      setTimeout(() => killActiveChild('SIGKILL'), 2000).unref();
    }, tierWatchdogMs);

    child.once('exit', (exitCode, exitSignal) => {
      clearTimeout(watchdog);
      activeChild = null;
      resolve({ code: exitCode, signal: exitSignal });
    });

    child.once('error', () => {
      clearTimeout(watchdog);
      activeChild = null;
      resolve({ code: 1, signal: null });
    });
  });

  const wallMs = Date.now() - startMs;
  const tapText = fs.existsSync(tapFile) ? fs.readFileSync(tapFile, 'utf8') : '';
  const tap = parseTapSummary(tapText);

  const status = timedOut
    ? 'TIMEOUT'
    : code === 0 && tap.fail === 0 && tap.cancelled === 0 && tap.tests > 0
      ? 'PASS'
      : 'FAIL';

  return {
    tier: spec.tier,
    name: spec.name,
    file: spec.relFile,
    tests: tap.tests,
    pass: tap.pass,
    fail: tap.fail,
    cancelled: tap.cancelled,
    skipped: tap.skipped,
    todo: tap.todo,
    durationMs: Math.round(tap.durationMs || wallMs),
    wallMs,
    exitCode: code,
    signal,
    timedOut,
    status,
  };
}

function formatTable(rows, totals) {
  const header = [
    'Tier',
    'File',
    'Tests',
    'Pass',
    'Fail',
    'Skip',
    'Duration',
    'Status',
  ];
  const data = rows.map((r) => [
    `T${r.tier}`,
    r.file,
    String(r.tests),
    String(r.pass),
    String(r.fail + r.cancelled),
    String(r.skipped),
    `${(r.wallMs / 1000).toFixed(2)}s`,
    r.status,
  ]);
  data.push([
    'ALL',
    'TOTAL',
    String(totals.tests),
    String(totals.pass),
    String(totals.fail + totals.cancelled),
    String(totals.skipped),
    `${(totals.wallMs / 1000).toFixed(2)}s`,
    totals.status,
  ]);

  const widths = header.map((h, i) =>
    Math.max(h.length, ...data.map((row) => row[i].length)),
  );
  const sep = '+' + widths.map((w) => '-'.repeat(w + 2)).join('+') + '+';
  const renderRow = (cols) =>
    '| ' + cols.map((c, i) => c.padEnd(widths[i])).join(' | ') + ' |';

  const lines = [
    '',
    'MAJORIS 2.0 E2E SUMMARY',
    sep,
    renderRow(header),
    sep,
    ...data.slice(0, -1).map(renderRow),
    sep,
    renderRow(data[data.length - 1]),
    sep,
    '',
  ];
  return lines.join('\n');
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\nRun with --help for usage.\n`);
    process.exit(2);
  }

  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  const specs = opts.tiers.map((t) => TIER_SPECS[t]);
  for (const spec of specs) {
    if (!fs.existsSync(spec.file)) {
      process.stderr.write(`Error: Missing tier test file: ${spec.relFile}\n`);
      process.exit(2);
    }
  }

  if (opts.dryRun) {
    const plan = specs.map((s) => ({
      tier: s.tier,
      name: s.name,
      file: s.relFile,
      declaredTests: countDeclaredTests(s.file),
      testTimeoutMs: opts.testTimeoutMs ?? s.defaultTestTimeoutMs,
      tierTimeoutMs: opts.tierTimeoutMs ?? s.defaultTierTimeoutMs,
    }));
    const totalDeclared = plan.reduce((acc, p) => acc + p.declaredTests, 0);
    if (opts.jsonMode) {
      process.stdout.write(
        `${JSON.stringify({ dryRun: true, filter: opts.filter, tiers: plan, totalDeclared }, null, 2)}\n`,
      );
    } else {
      process.stdout.write('MAJORIS 2.0 E2E DRY RUN\n');
      for (const p of plan) {
        process.stdout.write(
          `  Tier ${p.tier}: ${p.file} (${p.declaredTests} declared tests, timeout=${p.testTimeoutMs}ms, watchdog=${p.tierTimeoutMs}ms)\n`,
        );
      }
      process.stdout.write(`  Total declared tests selected: ${totalDeclared}\n`);
      if (opts.filter) process.stdout.write(`  Filter pattern: /${opts.filter}/\n`);
    }
    process.exit(0);
  }

  const runId = `e2e-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const runTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'majoris-e2e-runner-'));
  activeTmpDir = runTmpDir;

  const results = [];
  const overallStart = Date.now();
  try {
    for (const spec of specs) {
      if (!opts.jsonMode) {
        process.stdout.write(`\n=== Running ${spec.name} (${spec.relFile}) ===\n`);
      }
      const res = await runTier(spec, opts, runTmpDir, runId);
      results.push(res);
      if (opts.failFast && res.status !== 'PASS') {
        break;
      }
    }
  } finally {
    cleanupTmpDir();
  }

  const totals = {
    tests: results.reduce((a, r) => a + r.tests, 0),
    pass: results.reduce((a, r) => a + r.pass, 0),
    fail: results.reduce((a, r) => a + r.fail, 0),
    cancelled: results.reduce((a, r) => a + r.cancelled, 0),
    skipped: results.reduce((a, r) => a + r.skipped, 0),
    wallMs: Date.now() - overallStart,
    status: 'PASS',
  };

  const allOk =
    results.length > 0 &&
    totals.tests > 0 &&
    totals.fail === 0 &&
    totals.cancelled === 0 &&
    results.every((r) => r.status === 'PASS');

  totals.status = allOk ? 'PASS' : 'FAIL';

  if (opts.jsonMode) {
    process.stdout.write(
      `${JSON.stringify({ runId, ok: allOk, totals, tiers: results }, null, 2)}\n`,
    );
  } else {
    process.stdout.write(formatTable(results, totals));
  }

  process.exit(allOk ? 0 : 1);
}

main().catch((err) => {
  cleanupTmpDir();
  process.stderr.write(`Fatal runner error: ${err?.stack || err}\n`);
  process.exit(1);
});

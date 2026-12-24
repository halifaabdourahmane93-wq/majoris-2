#!/usr/bin/env node
// MAJORIS 2.0 CLI — Launch the 24/7 Local Intelligence OS Daemon, Run MCP stdio,
// Ask Questions, Run Autonomous Workflows, Transpose URLs, or Diagnose Host Setup.
//
// Usage:
//   node cli.mjs start [--port 7777] [--host 127.0.0.1] [--lan] [--data-dir ~/.majoris] [--workspace .] [--tls-cert cert.pem --tls-key key.pem]
//   node cli.mjs mcp-stdio [--data-dir ~/.majoris] [--workspace .]
//   node cli.mjs ask "Inspect system telemetry"
//   node cli.mjs research "Sparse Autoencoders"
//   node cli.mjs workflow system-health-audit
//   node cli.mjs transpose "<YOUTUBE_URL>"
//   node cli.mjs doctor

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMajorisServer } from './daemon/server.mjs';
import { PolicyEngine } from './daemon/policy.mjs';
import { MemoryGraph } from './daemon/memory.mjs';
import { MissionScheduler } from './daemon/scheduler.mjs';
import { createToolRegistry, WORKFLOW_CATALOG, WorkflowStore } from './daemon/tools.mjs';
import { IntelligenceRouter } from './daemon/llm.mjs';
import { MajorisAgent } from './daemon/agent.mjs';
import { NeuralVoiceEngine } from './daemon/tts.mjs';
import { SessionStore } from './daemon/sessions.mjs';
import { McpServer } from './daemon/mcp.mjs';
import { McpClientRegistry } from './daemon/mcp-client.mjs';
import { renderQrAscii } from './daemon/qr.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')).version || '2.2.0';
  } catch {
    return '2.2.0';
  }
})();

const C = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m',
  ice: '\x1b[36m', amber: '\x1b[33m',
};

const cmd = process.argv[2] || 'start';
const args = process.argv.slice(3);
const flag = (name, def = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

const dataDir = path.resolve(flag('--data-dir', process.env.MAJORIS_DATA_DIR || path.join(os.homedir(), '.majoris')));
const workspaceRoot = path.resolve(flag('--workspace', process.env.MAJORIS_WORKSPACE || process.cwd()));

if (cmd === 'mcp-stdio') {
  // Strictly silent stdout except JSON-RPC 2.0 protocol lines
  const policy = new PolicyEngine({ workspaceRoot, autonomyMode: process.env.MAJORIS_AUTONOMY_MODE || 'balanced' });
  const memory = new MemoryGraph(dataDir);
  const scheduler = new MissionScheduler(dataDir, { workspaceRoot, policy });
  const workflowStore = new WorkflowStore(dataDir);
  const mcpClient = new McpClientRegistry(dataDir);
  const sessions = new SessionStore(dataDir);
  const tools = createToolRegistry({ workspaceRoot, dataDir, memory, scheduler, policy, mcpClient, workflowStore });
  const mcp = new McpServer({ tools, memory, scheduler, sessions, policy, version: VERSION });
  mcp.runStdio();
  const cleanup = () => {
    mcpClient.closeAll();
    scheduler.stop();
    process.exit(0);
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
} else if (cmd === 'start') {
  const lan = args.includes('--lan');
  const host = flag('--host', lan ? '0.0.0.0' : '127.0.0.1');
  const port = Number(flag('--port', process.env.MAJORIS_PORT || '7777'));
  const autonomyMode = flag('--autonomy', process.env.MAJORIS_AUTONOMY_MODE || 'balanced');
  const tlsCertPath = flag('--tls-cert', null);
  const tlsKeyPath = flag('--tls-key', null);
  const app = createMajorisServer({ host, port, lan, dataDir, workspaceRoot, autonomyMode, tlsCertPath, tlsKeyPath });
  const info = await app.start();
  const [llm, voice] = await Promise.all([app.router.probeLocalModels(), app.tts.probe()]);

  console.log(`\n${C.bold}MAJORIS 2.0${C.reset} v${VERSION} ${C.dim}AUTONOMOUS LOCAL INTELLIGENCE OS${C.reset}`);
  console.log(`  ${C.ice}*${C.reset} Spatial HUD    : ${C.bold}${info.url}${C.reset}`);
  console.log(`  ${C.ice}*${C.reset} MCP HTTP       : ${info.url}/api/mcp (${Object.keys(app.tools).length} local tools)`);
  console.log(`  ${C.ice}*${C.reset} AI Backend     : ${llm.provider} (${llm.models.join(', ')})`);
  console.log(`  ${C.ice}*${C.reset} Neural Voice   : ${voice.recommendedEngine}`);
  console.log(`  ${C.ice}*${C.reset} 24/7 Scheduler : active (${app.scheduler.list().length} missions · ${WORKFLOW_CATALOG.length} workflows)`);

  if (lan && info.lanUrls.length) {
    const pair = app.pairing.issue({ baseUrl: info.lanUrls[0], hostUrls: info.lanUrls, token: info.token });
    console.log(`  ${C.amber}*${C.reset} Mobile LAN HUD : ${C.bold}${info.lanUrls[0]}${C.reset}`);
    console.log(`  ${C.amber}*${C.reset} Pairing PIN    : ${C.bold}${pair.pin}${C.reset} (expires in ${pair.expiresInSec}s)`);
    console.log(`  ${C.amber}*${C.reset} Auth Token     : stored in ${path.join(dataDir, 'auth.json')}`);
    if (pair.localPairUrl) {
      try {
        console.log(`\n${renderQrAscii(pair.localPairUrl)}\n`);
      } catch { /* ignore terminal QR error */ }
    }
  } else {
    console.log('');
  }

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    await app.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
} else if (cmd === 'ask') {
  const prompt = args.filter((a) => !a.startsWith('--')).join(' ').trim();
  if (!prompt) { console.error('Usage: node cli.mjs ask "<prompt>"'); process.exit(1); }
  const policy = new PolicyEngine({ workspaceRoot, autonomyMode: process.env.MAJORIS_AUTONOMY_MODE || 'autonomous' });
  const memory = new MemoryGraph(dataDir);
  const router = new IntelligenceRouter();
  await router.probeLocalModels();
  const scheduler = new MissionScheduler(dataDir, { workspaceRoot, policy });
  const workflowStore = new WorkflowStore(dataDir);
  const tools = createToolRegistry({ workspaceRoot, dataDir, memory, scheduler, policy, workflowStore });
  const agent = new MajorisAgent({ tools, memory, scheduler, router, policy });
  const res = await agent.run(prompt);
  console.log(`${C.bold}MAJORIS 2.0 [${res.lang.toUpperCase()} · ${res.provider} · ${res.durationMs}ms]${C.reset}`);
  console.log(res.reply);
} else if (cmd === 'research') {
  const query = args.join(' ').trim();
  if (!query) { console.error('Usage: node cli.mjs research "<topic>"'); process.exit(1); }
  const policy = new PolicyEngine({ workspaceRoot, autonomyMode: process.env.MAJORIS_AUTONOMY_MODE || 'autonomous' });
  const memory = new MemoryGraph(dataDir);
  const scheduler = new MissionScheduler(dataDir, { workspaceRoot, policy });
  const tools = createToolRegistry({ workspaceRoot, dataDir, memory, scheduler, policy });
  const out = await tools['web.search'].run({ query });
  console.log(JSON.stringify(out, null, 2));
} else if (cmd === 'workflow') {
  const id = args[0] || 'system-health-audit';
  const topic = args.slice(1).join(' ');
  const policy = new PolicyEngine({ workspaceRoot, autonomyMode: process.env.MAJORIS_AUTONOMY_MODE || 'autonomous' });
  const memory = new MemoryGraph(dataDir);
  const scheduler = new MissionScheduler(dataDir, { workspaceRoot, policy });
  const workflowStore = new WorkflowStore(dataDir);
  const tools = createToolRegistry({ workspaceRoot, dataDir, memory, scheduler, policy, workflowStore });
  const out = await tools['workflow.run'].run({ workflowId: id, topic: topic || 'Autonomous AI' });
  console.log(JSON.stringify(out, null, 2));
} else if (cmd === 'transpose') {
  const url = args[0];
  if (!url) { console.error('Usage: node cli.mjs transpose <URL>'); process.exit(1); }
  const policy = new PolicyEngine({ workspaceRoot, autonomyMode: process.env.MAJORIS_AUTONOMY_MODE || 'autonomous' });
  const memory = new MemoryGraph(dataDir);
  const scheduler = new MissionScheduler(dataDir, { workspaceRoot, policy });
  const tools = createToolRegistry({ workspaceRoot, dataDir, memory, scheduler, policy });
  const out = await tools['media.transpose'].run({ url });
  console.log(JSON.stringify(out, null, 2));
} else if (cmd === 'doctor') {
  const router = new IntelligenceRouter();
  const tts = new NeuralVoiceEngine();
  const [llm, voice] = await Promise.all([router.probeLocalModels(), tts.probe()]);
  console.log(JSON.stringify({
    name: 'MAJORIS 2.0',
    version: VERSION,
    node: process.version,
    platform: `${os.platform()} ${os.arch()}`,
    cpus: os.cpus().length,
    dataDir,
    workspaceRoot,
    llm,
    voice,
    workflows: WORKFLOW_CATALOG.map((w) => w.id),
  }, null, 2));
} else if (cmd === '--version' || cmd === '-v') {
  console.log(VERSION);
} else {
  console.log(`${C.bold}MAJORIS 2.0${C.reset} v${VERSION} CLI
  node cli.mjs start [--port 7777] [--host 127.0.0.1] [--lan] [--data-dir ~/.majoris] [--workspace .]
  node cli.mjs mcp-stdio [--data-dir ~/.majoris] [--workspace .]
  node cli.mjs ask "Inspect system telemetry"
  node cli.mjs research "Transformer interpretability"
  node cli.mjs workflow system-health-audit
  node cli.mjs transpose "<YOUTUBE_URL>"
  node cli.mjs doctor`);
}

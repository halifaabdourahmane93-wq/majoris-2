#!/usr/bin/env node
// MAJORIS 2.0 CLI — Launch the 24/7 Local Intelligence OS Daemon, Ask Questions,
// Run Autonomous Workflows, Research Topics, Transpose URLs, or Diagnose Host Setup.
//
// Usage:
//   node cli.mjs start [--port 7777] [--host 127.0.0.1] [--lan]
//   node cli.mjs ask "Inspect system telemetry"
//   node cli.mjs research "Sparse Autoencoders"
//   node cli.mjs workflow system-health-audit
//   node cli.mjs transpose "https://www.youtube.com/watch?v=zjkBMFhNj_g"
//   node cli.mjs doctor

import os from 'node:os';
import { createMajorisServer } from './daemon/server.mjs';
import { MemoryGraph } from './daemon/memory.mjs';
import { MissionScheduler } from './daemon/scheduler.mjs';
import { createToolRegistry, WORKFLOW_CATALOG } from './daemon/tools.mjs';
import { IntelligenceRouter } from './daemon/llm.mjs';
import { MajorisAgent } from './daemon/agent.mjs';
import { NeuralVoiceEngine } from './daemon/tts.mjs';

const C = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m',
  ice: '\x1b[36m', amber: '\x1b[33m', green: '\x1b[32m',
};

const cmd = process.argv[2] || 'start';
const args = process.argv.slice(3);
const flag = (name, def = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

if (cmd === 'start') {
  const lan = args.includes('--lan');
  const host = flag('--host', lan ? '0.0.0.0' : '127.0.0.1');
  const port = Number(flag('--port', process.env.MAJORIS_PORT || '7777'));
  const app = createMajorisServer({ host, port });
  const info = await app.start();
  const [llm, voice] = await Promise.all([app.router.probeLocalModels(), app.tts.probe()]);

  console.log(`\n${C.bold}MAJORIS 2.0${C.reset} ${C.dim}AUTONOMOUS LOCAL INTELLIGENCE OS${C.reset}`);
  console.log(`  ${C.green}●${C.reset} Spatial HUD    : ${C.bold}http://127.0.0.1:${info.port}${C.reset}`);
  console.log(`  ${C.ice}●${C.reset} MCP JSON-RPC   : http://127.0.0.1:${info.port}/api/mcp (${Object.keys(app.tools).length} local tools)`);
  if (lan) {
    for (const [iface, list] of Object.entries(os.networkInterfaces())) {
      for (const a of list || []) {
        if (a.family === 'IPv4' && !a.internal) {
          console.log(`  ${C.amber}●${C.reset} Mobile LAN HUD : ${C.bold}http://${a.address}:${info.port}${C.reset} (${iface})`);
        }
      }
    }
  }
  console.log(`  ${C.ice}●${C.reset} AI Backend     : ${llm.provider} (${llm.models.join(', ')})`);
  console.log(`  ${C.ice}●${C.reset} Neural Voice   : ${voice.recommendedEngine}`);
  console.log(`  ${C.ice}●${C.reset} 24/7 Scheduler : active (${app.scheduler.list().length} missions · ${WORKFLOW_CATALOG.length} workflows)\n`);
} else if (cmd === 'ask') {
  const prompt = args.join(' ').trim();
  if (!prompt) { console.error('Usage: node cli.mjs ask "<prompt>"'); process.exit(1); }
  const memory = new MemoryGraph();
  const router = new IntelligenceRouter();
  await router.probeLocalModels();
  const scheduler = new MissionScheduler();
  const tools = createToolRegistry({ memory, scheduler });
  const agent = new MajorisAgent({ tools, memory, scheduler, router });
  const res = await agent.run(prompt);
  console.log(`${C.bold}MAJORIS 2.0 [${res.lang.toUpperCase()} · ${res.backend} · ${res.durationMs}ms]${C.reset}`);
  console.log(res.reply);
} else if (cmd === 'research') {
  const query = args.join(' ').trim();
  if (!query) { console.error('Usage: node cli.mjs research "<topic>"'); process.exit(1); }
  const memory = new MemoryGraph();
  const scheduler = new MissionScheduler();
  const tools = createToolRegistry({ memory, scheduler });
  const out = await tools['web.search'].run({ query });
  console.log(JSON.stringify(out, null, 2));
} else if (cmd === 'workflow') {
  const id = args[0] || 'system-health-audit';
  const topic = args.slice(1).join(' ');
  const memory = new MemoryGraph();
  const scheduler = new MissionScheduler();
  const tools = createToolRegistry({ memory, scheduler });
  const out = await tools['workflow.run'].run({ workflowId: id, topic: topic || 'Autonomous AI' });
  console.log(JSON.stringify(out, null, 2));
} else if (cmd === 'transpose') {
  const url = args[0];
  if (!url) { console.error('Usage: node cli.mjs transpose <url>'); process.exit(1); }
  const memory = new MemoryGraph();
  const scheduler = new MissionScheduler();
  const tools = createToolRegistry({ memory, scheduler });
  const out = await tools['media.transpose'].run({ url });
  console.log(JSON.stringify(out, null, 2));
} else if (cmd === 'doctor') {
  const router = new IntelligenceRouter();
  const tts = new NeuralVoiceEngine();
  const [llm, voice] = await Promise.all([router.probeLocalModels(), tts.probe()]);
  console.log(JSON.stringify({
    node: process.version,
    platform: `${os.platform()} ${os.arch()}`,
    cpus: os.cpus().length,
    llm,
    voice,
    workflows: WORKFLOW_CATALOG.map((w) => w.id),
  }, null, 2));
} else {
  console.log(`${C.bold}MAJORIS 2.0 CLI${C.reset}
  node cli.mjs start [--port 7777] [--lan]
  node cli.mjs ask "Inspect system telemetry"
  node cli.mjs research "Transformer interpretability"
  node cli.mjs workflow system-health-audit
  node cli.mjs transpose "https://www.youtube.com/watch?v=zjkBMFhNj_g"
  node cli.mjs doctor`);
}

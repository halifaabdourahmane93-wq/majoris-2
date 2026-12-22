// MAJORIS 2.0 — Glass-Box Autonomous ReAct Agent Engine.
// Plans, executes tools, queries local semantic memory, and streams every single
// thought, tool call, argument, and timing event in full transparency.

import crypto from 'node:crypto';
import { detectLanguage } from './llm.mjs';
import { extractYouTubeId } from './tools.mjs';

export class MajorisAgent {
  constructor({ tools, memory, scheduler, router, onTrace = null }) {
    this.tools = tools;
    this.memory = memory;
    this.scheduler = scheduler;
    this.router = router;
    this.onTrace = onTrace;
  }

  #emit(runId, phase, payload) {
    const evt = {
      id: `evt_${crypto.randomBytes(3).toString('hex')}`,
      runId,
      phase,
      timestamp: new Date().toISOString(),
      ...payload,
    };
    this.onTrace?.(evt);
    return evt;
  }

  plan(prompt) {
    const p = String(prompt || '').trim();
    const low = p.toLowerCase();
    const steps = [];

    // 1. URL / YouTube Transposition
    const urlMatch = p.match(/https?:\/\/[^\s<>"]+/i);
    if (urlMatch) {
      steps.push({
        tool: 'media.transpose',
        args: { url: urlMatch[0] },
        rationale: extractYouTubeId(urlMatch[0])
          ? 'Detected YouTube URL — transposing video metadata, chapters & transcript into Glass-Box X-Ray'
          : 'Detected Web URL — transposing page text & indexing into local semantic memory',
      });
    }

    // 2. 24/7 Autonomous Mission Creation
    if (/(every|toutes les|24\/7|schedule|cron|monitor|surveille|arm mission|creer mission|crée.*mission)/i.test(low) && !/(list|liste|show|affiche).*mission/i.test(low)) {
      const secMatch = low.match(/(\d+)\s*(s|sec|second|m|min|minute|h|hour|heure)/i);
      let intervalSec = 120;
      if (secMatch) {
        const n = parseInt(secMatch[1], 10);
        if (/^h/i.test(secMatch[2])) intervalSec = n * 3600;
        else if (/^m/i.test(secMatch[2])) intervalSec = n * 60;
        else intervalSec = n;
      }
      steps.push({
        tool: 'mission.create',
        args: { name: p.slice(0, 44), prompt: p, intervalSec },
        rationale: `Creating persistent 24/7 autonomous background mission (${intervalSec}s cycle)`,
      });
    } else if (/(list|liste|show|status).*mission/i.test(low)) {
      steps.push({ tool: 'mission.list', args: {}, rationale: 'Reading active 24/7 daemon missions' });
    }

    // 3. System Telemetry
    if (/(cpu|ram|memory usage|system|telemetry|télémétrie|système|uptime|status|santé|health|ordinateur)/i.test(low)) {
      steps.push({ tool: 'sys.telemetry', args: {}, rationale: 'Querying live host OS CPU, RAM, and network interfaces' });
    }

    // 4. Local Shell Execution (explicit prefix: "run: ...", "exec: ...", "$ ...")
    const cmdMatch = p.match(/^(?:run|exec|shell|\$)\s*:?\s+(.+)$/i);
    if (cmdMatch) {
      steps.push({
        tool: 'shell.exec',
        args: { command: cmdMatch[1].trim() },
        rationale: 'Executing explicit local shell command with transparent output stream',
      });
    }

    // 5. Filesystem Read / List
    const readMatch = p.match(/(?:read|open|lire|ouvre|inspect)\s+(?:file\s+|fichier\s+)?([\w./-]+\.[a-z0-9]+)/i);
    if (readMatch) {
      steps.push({ tool: 'fs.read', args: { filePath: readMatch[1] }, rationale: `Reading local file ${readMatch[1]}` });
    } else if (/(list files|ls|fichiers|directory|dossier|workspace)/i.test(low)) {
      steps.push({ tool: 'fs.list', args: { dir: '.' }, rationale: 'Scanning local workspace files' });
    }

    // 6. Explicit Memory Save
    const remMatch = p.match(/^(?:remember|memorize|save note|rappelle[- ]toi|mémorise|retiens)\s*:?\s*(.+)$/i);
    if (remMatch) {
      steps.push({
        tool: 'memory.save',
        args: { title: remMatch[1].slice(0, 56), content: remMatch[1], tags: ['user-fact'] },
        rationale: 'Committing explicit user fact into persistent local TF-IDF memory',
      });
    }

    // 7. Pure Math Evaluation
    const mathMatch = p.match(/(?:calc|calculate|calcule|compute|=)\s*([0-9+\-*/().^,a-zA-Z\s]+)$/i)
      || (/^[0-9+\-*/().^\s]{3,}$/.test(p) ? [p, p] : null);
    if (mathMatch && /[+\-*/^]/.test(mathMatch[1])) {
      steps.push({ tool: 'math.eval', args: { expression: mathMatch[1].trim() }, rationale: 'Evaluating exact math expression' });
    }

    return steps;
  }

  async run(prompt, { lang = 'auto', llmConfig = {} } = {}) {
    const runId = `run_${crypto.randomBytes(4).toString('hex')}`;
    const tStart = Date.now();
    const resolvedLang = lang === 'auto' ? detectLanguage(prompt) : lang;
    const trace = [];

    trace.push(this.#emit(runId, 'intent', {
      prompt,
      lang: resolvedLang,
      thought: `Parsed bilingual intent [${resolvedLang.toUpperCase()}] and scanning local semantic memory + tool registry.`,
    }));

    const memoryHits = this.memory.search(prompt, 4);
    if (memoryHits.length > 0) {
      trace.push(this.#emit(runId, 'memory', {
        count: memoryHits.length,
        hits: memoryHits.map((h) => ({ id: h.id, kind: h.kind, title: h.title, score: h.score })),
      }));
    }

    const planSteps = this.plan(prompt);
    trace.push(this.#emit(runId, 'plan', {
      steps: planSteps.map((s) => ({ tool: s.tool, rationale: s.rationale })),
    }));

    const toolResults = [];
    for (const step of planSteps) {
      const toolDef = this.tools[step.tool];
      if (!toolDef) continue;
      const t0 = Date.now();
      trace.push(this.#emit(runId, 'tool.call', { tool: step.tool, args: step.args, rationale: step.rationale }));
      try {
        const output = await toolDef.run(step.args);
        const durationMs = Date.now() - t0;
        toolResults.push({ tool: step.tool, ok: true, durationMs, output });
        trace.push(this.#emit(runId, 'tool.result', { tool: step.tool, ok: true, durationMs, output }));
      } catch (err) {
        const durationMs = Date.now() - t0;
        toolResults.push({ tool: step.tool, ok: false, durationMs, error: err.message });
        trace.push(this.#emit(runId, 'tool.result', { tool: step.tool, ok: false, durationMs, error: err.message }));
      }
    }

    const synth = await this.router.synthesize({
      prompt,
      lang: resolvedLang,
      toolResults,
      memoryHits,
      overrideConfig: llmConfig,
    });

    const totalMs = Date.now() - tStart;
    trace.push(this.#emit(runId, 'response', {
      backend: synth.backend,
      lang: resolvedLang,
      durationMs: totalMs,
      reply: synth.text,
    }));

    return {
      runId,
      lang: resolvedLang,
      backend: synth.backend,
      durationMs: totalMs,
      reply: synth.text,
      toolResults,
      memoryHits: memoryHits.map(({ tf, ...rest }) => rest),
      trace,
    };
  }
}

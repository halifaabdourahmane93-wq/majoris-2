// MAJORIS 2.0 — Glass-Box Multi-Step Autonomous ReAct Agent Engine.
// Supports specialist personas, compound multi-tool chaining, code execution,
// multi-source research, workflows, Git & process inspection, vision frames,
// and real-time transparent execution tracing.

import crypto from 'node:crypto';
import { detectLanguage } from './llm.mjs';
import { extractYouTubeId, extractArxivId, WORKFLOW_CATALOG } from './tools.mjs';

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

  plan(prompt, { lang = 'en', persona = 'core' } = {}) {
    const p = String(prompt || '').trim();
    const low = p.toLowerCase();
    const steps = [];

    // 1. Named Workflow Playbooks
    const wfMatch = p.match(/(?:workflow|playbook)\s*:?\s*([a-z0-9-]+)/i);
    if (wfMatch) {
      const found = WORKFLOW_CATALOG.find((w) => w.id === wfMatch[1].toLowerCase());
      if (found) {
        const topic = p.replace(wfMatch[0], '').replace(/^(?:on|about|sur)\s+/i, '').trim() || 'Autonomous AI';
        steps.push({
          tool: 'workflow.run',
          args: { workflowId: found.id, topic, lang },
          rationale: `Executing multi-step autonomous playbook "${found.name}"`,
        });
        return steps;
      }
    }

    // 2. URL Transposition (YouTube / arXiv / GitHub / Web)
    const urlMatch = p.match(/https?:\/\/[^\s<>"]+/i);
    if (urlMatch) {
      const targetUrl = urlMatch[0];
      const rationale = extractYouTubeId(targetUrl)
        ? 'Transposing YouTube video metadata, chapters & transcript into transparent X-Ray'
        : extractArxivId(targetUrl)
          ? 'Transposing arXiv research paper authors, abstract & metadata'
          : /github\.com\//i.test(targetUrl)
            ? 'Transposing GitHub repository structure, stats & topics'
            : 'Transposing web page content & indexing into semantic memory';
      steps.push({ tool: 'media.transpose', args: { url: targetUrl }, rationale });
    }

    // 3. Local Code Execution Sandbox (JS / Python)
    const pyMatch = p.match(/^(?:py|python|python3)\s*:?\s+([\s\S]+)$/i);
    const jsMatch = p.match(/^(?:js|node|javascript)\s*:?\s+([\s\S]+)$/i);
    if (pyMatch) {
      steps.push({ tool: 'code.run', args: { language: 'python', code: pyMatch[1].trim() }, rationale: 'Executing Python 3 snippet in local sandbox' });
    } else if (jsMatch) {
      steps.push({ tool: 'code.run', args: { language: 'js', code: jsMatch[1].trim() }, rationale: 'Executing Node.js snippet in local sandbox' });
    }

    // 4. Live Weather (Open-Meteo zero-key)
    const wxMatch = p.match(/(?:weather|forecast|temperature|m[eé]t[eé]o|temp[eé]rature)\s+(?:in|at|for|à|a|de|d')?\s*([a-zA-Z\u00C0-\u024F\s'-]{2,40})/i);
    if (wxMatch && !urlMatch) {
      const city = wxMatch[1].replace(/[?!.]+$/g, '').replace(/^(?:aujourd'hui|today|now|maintenant|en|au)\s+/i, '').trim();
      if (city && city.length >= 2) {
        steps.push({
          tool: 'live.weather',
          args: { city, lang },
          rationale: `Fetching live weather & 3-day forecast for "${city}"`,
        });
      }
    }

    // 5. Multi-Source Web / Wikipedia / arXiv Research
    const searchMatch = p.match(/^(?:research|search(?:\s+web)?|lookup|recherche|cherche)\s+(?:about\s+|for\s+|sur\s+)?(.+)$/i);
    if (searchMatch && !urlMatch && !/(workspace|codebase|files?|fichier)/i.test(low)) {
      steps.push({
        tool: 'web.search',
        args: { query: searchMatch[1].trim(), lang },
        rationale: `Querying Wikipedia, DuckDuckGo & arXiv for "${searchMatch[1].trim()}"`,
      });
    }

    // 6. 24/7 Autonomous Mission Creation / Listing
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
        rationale: `Arming persistent 24/7 autonomous daemon mission (${intervalSec}s cycle)`,
      });
    } else if (/(list|liste|show|status).*mission/i.test(low)) {
      steps.push({ tool: 'mission.list', args: {}, rationale: 'Inspecting active 24/7 daemon missions' });
    }

    // 7. System Telemetry & Processes
    if (/(cpu|ram|memory usage|disk|system|telemetry|télémétrie|système|uptime|status|santé|health|ordinateur)/i.test(low) && !/git\s+status/i.test(low)) {
      steps.push({ tool: 'sys.telemetry', args: {}, rationale: 'Querying live host CPU, RAM, disk, and network telemetry' });
    }
    if (/(process|processes|processus|top apps|running tasks|ps\b)/i.test(low)) {
      steps.push({ tool: 'sys.processes', args: { limit: 10 }, rationale: 'Sampling top host OS processes by CPU load' });
    }

    // 8. Git Inspection
    if (/\bgit\s+status\b|git changes|modified files/i.test(low)) {
      steps.push({ tool: 'git.status', args: {}, rationale: 'Inspecting local Git branch and working tree status' });
    }
    if (/\bgit\s+log\b|recent commits|derniers commits/i.test(low)) {
      steps.push({ tool: 'git.log', args: { count: 8 }, rationale: 'Reading recent Git commit history' });
    }

    // 9. Local Shell Execution
    const cmdMatch = p.match(/^(?:run|exec|shell|\$)\s*:?\s+(.+)$/i);
    if (cmdMatch && !wfMatch) {
      steps.push({
        tool: 'shell.exec',
        args: { command: cmdMatch[1].trim() },
        rationale: 'Executing explicit local shell command with full audit output',
      });
    }

    // 10. Workspace Code Search / File Read / List
    const grepMatch = p.match(/(?:grep|find in code|search\s+(?:workspace|code|files?)\s+(?:for\s+)?)(.+)$/i);
    if (grepMatch) {
      steps.push({ tool: 'fs.search', args: { query: grepMatch[1].trim() }, rationale: `Searching workspace files for "${grepMatch[1].trim()}"` });
    } else {
      const readMatch = p.match(/(?:read|open|lire|ouvre|inspect)\s+(?:file\s+|fichier\s+)?([\w./-]+\.[a-z0-9]+)/i);
      if (readMatch) {
        steps.push({ tool: 'fs.read', args: { filePath: readMatch[1] }, rationale: `Reading local file ${readMatch[1]}` });
      } else if (/(list files|ls\b|fichiers|directory|dossier|workspace)/i.test(low)) {
        steps.push({ tool: 'fs.list', args: { dir: '.' }, rationale: 'Listing workspace directory structure' });
      }
    }

    // 11. Markdown Notes Vault & Explicit Memory Save
    const noteMatch = p.match(/^(?:note|save note|create note|prends? note|crée.*note)\s*:?\s*(.+)$/i);
    if (noteMatch) {
      const content = noteMatch[1].trim();
      steps.push({ tool: 'notes.create', args: { title: content.slice(0, 52), content }, rationale: 'Writing Markdown note to local vault & indexing in memory' });
    } else if (/(list notes|show notes|mes notes|vault)/i.test(low)) {
      steps.push({ tool: 'notes.list', args: {}, rationale: 'Listing Markdown notes in local vault' });
    } else {
      const remMatch = p.match(/^(?:remember|memorize|rappelle[- ]toi|mémorise|retiens)\s*:?\s*(.+)$/i);
      if (remMatch) {
        steps.push({
          tool: 'memory.save',
          args: { title: remMatch[1].slice(0, 56), content: remMatch[1], tags: ['user-fact', persona] },
          rationale: 'Committing explicit fact into persistent local semantic memory',
        });
      }
    }

    // 12. Exact Mathematical Evaluation
    const mathMatch = p.match(/(?:calc|calculate|calcule|compute|=)\s*([0-9+\-*/().^,a-zA-Z\s]+)$/i)
      || (/^[0-9+\-*/().^\s]{3,}$/.test(p) ? [p, p] : null);
    if (mathMatch && /[+\-*/^]/.test(mathMatch[1]) && !pyMatch && !jsMatch) {
      steps.push({ tool: 'math.eval', args: { expression: mathMatch[1].trim() }, rationale: 'Evaluating exact mathematical expression' });
    }

    return steps;
  }

  async run(prompt, { lang = 'auto', persona = 'core', imageDataUrl = '', activeArtifact = null, llmConfig = {}, onToken = null, onEvent = null } = {}) {
    const runId = `run_${crypto.randomBytes(4).toString('hex')}`;
    const tStart = Date.now();
    const resolvedLang = lang === 'auto' ? detectLanguage(prompt) : lang;
    const trace = [];
    const emit = (phase, payload) => {
      const evt = this.#emit(runId, phase, payload);
      trace.push(evt);
      onEvent?.(evt);
      return evt;
    };

    emit('intent', {
      prompt,
      lang: resolvedLang,
      persona,
      thought: `Parsed [${resolvedLang.toUpperCase()} · ${persona}] intent — querying semantic memory and ${Object.keys(this.tools).length}-tool local registry.`,
    });

    const memoryHits = this.memory.search(prompt, 4);
    if (memoryHits.length > 0) {
      emit('memory', {
        count: memoryHits.length,
        hits: memoryHits.map((h) => ({ id: h.id, kind: h.kind, title: h.title, score: h.score })),
      });
    }

    const planSteps = this.plan(prompt, { lang: resolvedLang, persona });
    const hasExternalLLM = Boolean(
      (llmConfig.openaiBase || this.router.openaiBase) ||
      this.router.detectedOllama?.length > 0
    );
    const isGreeting = /^(bonjour|salut|bonsoir|hello|hi|hey|qui es[- ]tu|who are you|what can you do|que peux[- ]tu faire)/i.test(prompt.trim());
    const referencesArtifact = Boolean(
      activeArtifact?.title &&
      /(this|that|it|above|video|file|image|code|csv|json|page|repo|paper|cet|cette|ce|vid[eé]o|fichier|image|r[eé]sume|summarize|explain|explique|analy[sz]e|key points|points cl[eé]s|chapters|chapitres)/i.test(prompt)
    );
    if (!planSteps.length && !hasExternalLLM && !isGreeting && !imageDataUrl && !referencesArtifact && (!memoryHits.length || memoryHits[0].score < 1.2) && prompt.trim().length >= 3) {
      planSteps.push({
        tool: 'web.search',
        args: { query: prompt.trim(), lang: resolvedLang },
        rationale: 'Grounding open question via live Wikipedia, DuckDuckGo & arXiv',
      });
    }

    emit('plan', {
      steps: planSteps.map((s) => ({ tool: s.tool, rationale: s.rationale })),
    });

    const hasSequentialOp = planSteps.some((s) => /^(workflow\.run|shell\.exec|fs\.write|notes\.create|memory\.save|mission\.create|code\.run)$/.test(s.tool));
    let toolResults = [];
    if (planSteps.length > 1 && !hasSequentialOp) {
      // Execute independent read-only tools in parallel for minimum latency
      toolResults = await Promise.all(planSteps.map(async (step) => {
        const toolDef = this.tools[step.tool];
        if (!toolDef) return null;
        const t0 = Date.now();
        emit('tool.call', { tool: step.tool, args: step.args, rationale: step.rationale });
        try {
          const output = await toolDef.run(step.args);
          const durationMs = Date.now() - t0;
          emit('tool.result', { tool: step.tool, ok: true, durationMs, output });
          return { tool: step.tool, ok: true, durationMs, output };
        } catch (err) {
          const durationMs = Date.now() - t0;
          emit('tool.result', { tool: step.tool, ok: false, durationMs, error: err.message });
          return { tool: step.tool, ok: false, durationMs, error: err.message };
        }
      }));
      toolResults = toolResults.filter(Boolean);
    } else {
      for (const step of planSteps) {
        const toolDef = this.tools[step.tool];
        if (!toolDef) continue;
        const t0 = Date.now();
        emit('tool.call', { tool: step.tool, args: step.args, rationale: step.rationale });
        try {
          const output = await toolDef.run(step.args);
          const durationMs = Date.now() - t0;
          toolResults.push({ tool: step.tool, ok: true, durationMs, output });
          emit('tool.result', { tool: step.tool, ok: true, durationMs, output });
        } catch (err) {
          const durationMs = Date.now() - t0;
          toolResults.push({ tool: step.tool, ok: false, durationMs, error: err.message });
          emit('tool.result', { tool: step.tool, ok: false, durationMs, error: err.message });
        }
      }
    }

    const synth = await this.router.synthesizeStream({
      prompt,
      lang: resolvedLang,
      persona,
      toolResults,
      memoryHits,
      imageDataUrl,
      activeArtifact,
      overrideConfig: llmConfig,
      onToken,
    });

    const totalMs = Date.now() - tStart;
    emit('response', {
      backend: synth.backend,
      lang: resolvedLang,
      persona,
      durationMs: totalMs,
      reply: synth.text,
    });

    return {
      runId,
      lang: resolvedLang,
      persona,
      backend: synth.backend,
      durationMs: totalMs,
      reply: synth.text,
      toolResults,
      memoryHits: memoryHits.map(({ tf, ...rest }) => rest),
      trace,
    };
  }
}

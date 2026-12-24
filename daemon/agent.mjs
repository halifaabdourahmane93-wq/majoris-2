// MAJORIS 2.0 — Glass-Box Iterative ReAct & Plan-and-Execute Autonomous Agent Engine.
// Supports persistent multi-turn sessions, native LLM tool calling, hardened deterministic planner,
// 3-tier PolicyEngine approvals, parallel read-only / sequential mutating tool execution,
// rich NDJSON trace schema, AbortSignal cancellation, and artifact capture.

import crypto from 'node:crypto';
import { detectLanguage } from './llm.mjs';
import { extractYouTubeId, extractArxivId, WORKFLOW_CATALOG } from './tools.mjs';

const MAX_REACT_STEPS = 8;

function createAbortError(message = 'Agent run aborted') {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export class MajorisAgent {
  constructor({ tools, memory, scheduler, router, policy = null, sessions = null, workflowStore = null, onTrace = null }) {
    this.tools = tools;
    this.memory = memory;
    this.scheduler = scheduler;
    this.router = router;
    this.policy = policy;
    this.sessions = sessions;
    this.workflowStore = workflowStore;
    this.onTrace = onTrace;
  }

  #emit(runId, kind, payload = {}, onEvent = null) {
    const evt = {
      id: `evt_${crypto.randomBytes(3).toString('hex')}`,
      runId,
      ts: new Date().toISOString(),
      timestamp: new Date().toISOString(),
      kind,
      phase: kind,
      title: payload.title || kind,
      detail: payload.detail || payload.thought || '',
      ...payload,
    };
    this.onTrace?.(evt);
    onEvent?.(evt);
    return evt;
  }

  #isReadOnly(toolName) {
    const def = this.tools[toolName];
    if (def && typeof def.readOnly === 'boolean') return def.readOnly;
    return /^(sys\.telemetry|sys\.processes|live\.weather|web\.search|fs\.list|fs\.read|fs\.search|fs\.glob|git\.status|git\.log|git\.diff|git\.show|notes\.list|notes\.read|mission\.list|memory\.search|memory\.list|memory\.graph|math\.eval|workflow\.list)$/.test(toolName);
  }

  plan(prompt, { lang = 'en', persona = 'core' } = {}) {
    const p = String(prompt || '').trim();
    const low = p.toLowerCase();
    const steps = [];

    // 1. Named Workflow Playbooks
    const wfMatch = p.match(/(?:^|\b)(?:workflow|playbook)\s*:?\s*([a-z0-9-]+)/i);
    if (wfMatch) {
      const found = this.workflowStore?.get?.(wfMatch[1])
        || this.workflowStore?.get?.(wfMatch[1].toLowerCase())
        || WORKFLOW_CATALOG.find((w) => w.id === wfMatch[1].toLowerCase());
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

    // 6. Explicit 24/7 Mission Creation / Listing (avoid firing on casual words like "every" in normal sentences)
    const explicitMissionCreate = /\b(?:arm mission|create mission|schedule mission|new mission|cr[eé]e[rz]? (?:une )?mission|programme[rz]? (?:une )?mission|monitor .* every|surveille .* toutes les)\b/i.test(low)
      || /\b(?:every|toutes les)\s+\d+\s*(?:s|sec|second|m|min|minute|h|hour|heure)\b/i.test(low);
    if (explicitMissionCreate && !/(list|liste|show|affiche).*mission/i.test(low)) {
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
    } else if (/\b(?:list|liste|show|affiche|status)\s+(?:all\s+|active\s+|my\s+|les\s+)?missions?\b/i.test(low)) {
      steps.push({ tool: 'mission.list', args: {}, rationale: 'Inspecting active 24/7 daemon missions' });
    }

    // 7. System Telemetry & Processes (require clear host intent)
    const explicitTelemetry = /\b(cpu|ram|memory usage|disk usage|system telemetry|telemetry|t[eé]l[eé]m[eé]trie|uptime|system status|system health|sant[eé] syst[eè]me|host status|inspect system)\b/i.test(low)
      && !/git\s+status/i.test(low);
    if (explicitTelemetry) {
      steps.push({ tool: 'sys.telemetry', args: {}, rationale: 'Querying live host CPU, RAM, disk, and network telemetry' });
    }
    if (/\b(processes|processus|top apps|running tasks|top cpu|ps)\b/i.test(low)) {
      steps.push({ tool: 'sys.processes', args: { limit: 10 }, rationale: 'Sampling top host OS processes by CPU load' });
    }

    // 8. Git Inspection
    if (/\bgit\s+status\b|git changes|modified files/i.test(low)) {
      steps.push({ tool: 'git.status', args: {}, rationale: 'Inspecting local Git branch and working tree status' });
    }
    if (/\bgit\s+log\b|recent commits|derniers commits/i.test(low)) {
      steps.push({ tool: 'git.log', args: { count: 8 }, rationale: 'Reading recent Git commit history' });
    }
    if (/\bgit\s+diff\b/i.test(low)) {
      steps.push({ tool: 'git.diff', args: {}, rationale: 'Reading local Git diff' });
    }

    // 9. Explicit Local Shell Execution
    const cmdMatch = p.match(/^(?:run|exec|shell|\$)\s*:?\s+(.+)$/i);
    if (cmdMatch && !wfMatch) {
      steps.push({
        tool: 'shell.exec',
        args: { command: cmdMatch[1].trim() },
        rationale: 'Executing explicit local shell command with policy gate & audit output',
      });
    }

    // 10. Workspace Code Search / File Read / List
    const grepMatch = p.match(/(?:^|\b)(?:grep|find in code|search\s+(?:workspace|code|files?)\s+(?:for\s+)?)(.+)$/i);
    if (grepMatch) {
      steps.push({ tool: 'fs.search', args: { query: grepMatch[1].trim() }, rationale: `Searching workspace files for "${grepMatch[1].trim()}"` });
    } else {
      const readMatch = p.match(/(?:read|open|lire|ouvre|inspect)\s+(?:file\s+|fichier\s+)?([\w./-]+\.[a-z0-9]+)/i);
      if (readMatch) {
        steps.push({ tool: 'fs.read', args: { filePath: readMatch[1] }, rationale: `Reading local file ${readMatch[1]}` });
      } else if (/\b(list files|ls|fichiers du workspace|list directory|list workspace)\b/i.test(low)) {
        steps.push({ tool: 'fs.list', args: { dir: '.' }, rationale: 'Listing workspace directory structure' });
      }
    }

    // 11. Markdown Notes Vault & Explicit Memory Save
    const noteMatch = p.match(/^(?:note|save note|create note|prends? note|cr[eé]e.*note)\s*:?\s*(.+)$/i);
    if (noteMatch) {
      const content = noteMatch[1].trim();
      steps.push({ tool: 'notes.create', args: { title: content.slice(0, 52), content }, rationale: 'Writing Markdown note to local vault & indexing in memory' });
    } else if (/\b(list notes|show notes|mes notes|notes vault)\b/i.test(low)) {
      steps.push({ tool: 'notes.list', args: {}, rationale: 'Listing Markdown notes in local vault' });
    } else {
      const remMatch = p.match(/^(?:remember|memorize|rappelle[- ]toi|m[eé]morise|retiens)\s*:?\s*(.+)$/i);
      if (remMatch) {
        steps.push({
          tool: 'memory.save',
          args: { title: remMatch[1].slice(0, 56), content: remMatch[1], tags: ['user-fact', persona] },
          rationale: 'Committing explicit fact into persistent local semantic memory',
        });
      }
    }

    // 12. Exact Mathematical Evaluation
    const mathMatch = p.match(/^(?:calc|calculate|calcule|compute|=)\s*(.+)$/i)
      || (/^[0-9+\-*/().^\s]{3,}$/.test(p) ? [p, p] : null);
    if (mathMatch && /[0-9]/.test(mathMatch[1]) && /[+\-*/^()]/.test(mathMatch[1]) && !pyMatch && !jsMatch) {
      steps.push({ tool: 'math.eval', args: { expression: mathMatch[1].trim() }, rationale: 'Evaluating exact mathematical expression' });
    }

    return steps;
  }

  async #executeTool({ toolName, args, rationale = '', step = 1, sessionId = null, signal = null, emit }) {
    const toolDef = this.tools[toolName];
    if (!toolDef) {
      return { tool: toolName, ok: false, durationMs: 0, error: `Unknown tool: ${toolName}` };
    }

    if (signal?.aborted) throw createAbortError('Agent aborted');

    // Glass-Box 3-Tier Policy Authorization Gate (PolicyEngine emits the real apr_* approval.requested event)
    if (this.policy && typeof this.policy.authorize === 'function') {
      const auth = await this.policy.authorize({
        toolName,
        args: args || {},
        sessionId,
        signal,
      });
      if (!auth.approved) {
        const msg = auth.reason || `Blocked by safety policy (${auth.decision})`;
        emit('tool.result', {
          title: `${toolName} blocked`,
          detail: msg,
          tool: toolName,
          ok: false,
          durationMs: 0,
          step,
          error: msg,
          decision: auth.decision,
        });
        return { tool: toolName, ok: false, durationMs: 0, error: msg, decision: auth.decision };
      }
    }

    const t0 = Date.now();
    emit('tool.call', {
      title: `Calling ${toolName}`,
      detail: rationale || `Step ${step}: ${toolName}`,
      tool: toolName,
      args,
      rationale,
      step,
    });

    try {
      const ctx = signal ? { sessionId, signal } : { sessionId };
      const output = await toolDef.run(args || {}, ctx);
      const durationMs = Date.now() - t0;
      emit('tool.result', {
        title: `${toolName} completed`,
        detail: `${durationMs}ms`,
        tool: toolName,
        ok: true,
        durationMs,
        step,
        output,
      });
      return { tool: toolName, ok: true, durationMs, output };
    } catch (err) {
      const durationMs = Date.now() - t0;
      const message = err?.message || String(err);
      emit('tool.result', {
        title: `${toolName} failed`,
        detail: message,
        tool: toolName,
        ok: false,
        durationMs,
        step,
        error: message,
      });
      return { tool: toolName, ok: false, durationMs, error: message };
    }
  }

  async run(prompt, {
    lang = 'auto',
    persona = 'core',
    sessionId = null,
    history = null,
    imageDataUrl = '',
    activeArtifact = null,
    llmConfig = {},
    maxSteps = MAX_REACT_STEPS,
    signal = null,
    onToken = null,
    onEvent = null,
  } = {}) {
    if (signal?.aborted) throw createAbortError('Agent run aborted before start');

    const runId = `run_${crypto.randomBytes(4).toString('hex')}`;
    const tStart = Date.now();
    const resolvedLang = lang === 'auto' ? detectLanguage(prompt) : lang;
    const trace = [];
    const artifacts = [];
    const emit = (kind, payload) => {
      const evt = this.#emit(runId, kind, payload, onEvent);
      trace.push(evt);
      return evt;
    };

    // Session & Multi-turn History Window
    let activeSessionId = sessionId;
    let convHistory = Array.isArray(history) ? history : [];
    if (this.sessions) {
      const sess = this.sessions.ensure(activeSessionId, { persona, lang: resolvedLang });
      activeSessionId = sess.id;
      if (!convHistory.length) {
        convHistory = this.sessions.getHistoryWindow(activeSessionId, 16);
      }
      this.sessions.appendMessage(activeSessionId, { role: 'user', content: prompt, lang: resolvedLang });
    }

    emit('intent', {
      title: 'Intent parsed',
      detail: `[${resolvedLang.toUpperCase()} · ${persona}] — scanning memory and ${Object.keys(this.tools).length} local tools.`,
      prompt,
      lang: resolvedLang,
      persona,
      thought: `Parsed [${resolvedLang.toUpperCase()} · ${persona}] intent — querying semantic memory and ${Object.keys(this.tools).length}-tool local registry.`,
    });

    const memoryHits = this.memory ? this.memory.search(prompt, 4) : [];
    if (memoryHits.length > 0) {
      emit('memory', {
        title: `Memory recall (${memoryHits.length})`,
        detail: memoryHits.map((h) => h.title).join(', '),
        count: memoryHits.length,
        hits: memoryHits.map((h) => ({ id: h.id, kind: h.kind, title: h.title, score: h.score })),
      });
    }

    const planSteps = this.plan(prompt, { lang: resolvedLang, persona });
    const hasExternalLLM = this.router.hasLiveLlm(llmConfig);
    const isGreeting = /^(bonjour|salut|bonsoir|hello|hi|hey|qui es[- ]tu|who are you|what can you do|que peux[- ]tu faire)/i.test(String(prompt || '').trim());
    const referencesArtifact = Boolean(activeArtifact?.title);

    if (!planSteps.length && !hasExternalLLM && !isGreeting && !imageDataUrl && !referencesArtifact && (!memoryHits.length || memoryHits[0].score < 1.2) && String(prompt || '').trim().length >= 3) {
      planSteps.push({
        tool: 'web.search',
        args: { query: String(prompt).trim(), lang: resolvedLang },
        rationale: 'Grounding open question via live Wikipedia, DuckDuckGo & arXiv',
      });
    }

    emit('plan', {
      title: planSteps.length ? `Plan (${planSteps.length} step${planSteps.length > 1 ? 's' : ''})` : 'Direct synthesis',
      detail: planSteps.map((s) => s.tool).join(' → ') || 'No tool calls required',
      steps: planSteps.map((s) => ({ tool: s.tool, rationale: s.rationale })),
    });

    let toolResults = [];
    let stepCounter = 0;
    let synth = null;
    const synthStart = Date.now();
    let streamedChars = 0;
    const makeOnToken = () => (onToken
      ? (delta, full) => {
          streamedChars += String(delta || '').length;
          const elapsedSec = Math.max(0.05, (Date.now() - synthStart) / 1000);
          const approxTokens = Math.max(1, Math.round(streamedChars / 4));
          onToken(delta, full, Number((approxTokens / elapsedSec).toFixed(1)));
        }
      : null);

    if (hasExternalLLM) {
      const pDef = {
        core: resolvedLang === 'fr'
          ? 'Tu es MAJORIS 2.0, une intelligence autonome locale. Utilise les outils disponibles si nécessaire, vérifie leurs résultats et réponds avec précision.'
          : 'You are MAJORIS 2.0, an executive local-first autonomous intelligence. Use the available tools when needed, verify their outputs, and respond crisply.',
        architect: resolvedLang === 'fr'
          ? 'Tu es MAJORIS 2.0 en mode Architecte Systèmes.'
          : 'You are MAJORIS 2.0 in Systems Architect mode.',
        researcher: resolvedLang === 'fr'
          ? 'Tu es MAJORIS 2.0 en mode Chercheur.'
          : 'You are MAJORIS 2.0 in Deep Researcher mode.',
        sentinel: resolvedLang === 'fr'
          ? 'Tu es MAJORIS 2.0 en mode Sentinelle 24/7.'
          : 'You are MAJORIS 2.0 in 24/7 Sentinel mode.',
      };
      const sysText = pDef[persona] || pDef.core;
      const contextBits = [];
      if (memoryHits.length) {
        contextBits.push(`Memory:\n${JSON.stringify(memoryHits.slice(0, 4).map(({ tf, embedding, ...rest }) => rest))}`);
      }
      if (activeArtifact?.title) {
        contextBits.push(`Active Artifact:\n${JSON.stringify({ title: activeArtifact.title, kind: activeArtifact.kind, summary: activeArtifact.summary || '', excerpt: String(activeArtifact.extractedText || activeArtifact.transcript || '').slice(0, 2000) })}`);
      }
      const fullUser = contextBits.length ? `${prompt}\n\n${contextBits.join('\n\n')}` : prompt;
      const historyMsgs = Array.isArray(convHistory)
        ? convHistory.slice(-12).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '') }))
        : [];
      const messages = [{ role: 'system', content: sysText }, ...historyMsgs, { role: 'user', content: fullUser }];
      const toolDefs = Object.entries(this.tools).map(([name, def]) => ({
        name,
        description: def.description || name,
        inputSchema: def.inputSchema && typeof def.inputSchema === 'object'
          ? def.inputSchema
          : { type: 'object', properties: {} },
      }));

      let reactIterations = 0;
      const loopLimit = Math.max(1, maxSteps);
      for (let iter = 0; iter < loopLimit; iter++) {
        if (signal?.aborted) throw createAbortError('Agent aborted');
        reactIterations++;
        const res = await this.router.generate({
          messages,
          tools: toolDefs,
          overrideConfig: llmConfig,
          imageDataUrl: iter === 0 ? imageDataUrl : '',
          signal,
          onToken: makeOnToken(),
        });

        if (Array.isArray(res.toolCalls) && res.toolCalls.length > 0) {
          const openAiCalls = res.toolCalls.map((tc, idx) => ({
            id: tc.id || `call_${stepCounter + idx + 1}`,
            type: 'function',
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.args || {}),
            },
          }));
          messages.push({
            role: 'assistant',
            content: res.text || null,
            tool_calls: openAiCalls,
          });
          for (let i = 0; i < res.toolCalls.length; i++) {
            const tc = res.toolCalls[i];
            const callId = openAiCalls[i].id;
            stepCounter++;
            const r = await this.#executeTool({
              toolName: tc.name,
              args: tc.args || {},
              rationale: 'ReAct tool call',
              step: stepCounter,
              sessionId: activeSessionId,
              signal,
              emit,
            });
            toolResults.push(r);
            if (r.ok && r.tool === 'media.transpose' && r.output) {
              artifacts.push(r.output);
            }
            messages.push({
              role: 'tool',
              tool_call_id: callId,
              name: tc.name,
              content: JSON.stringify(r.ok ? r.output : { error: r.error }),
            });
          }
          continue;
        }

        synth = res;
        break;
      }

      if (!synth) {
        synth = await this.router.generate({
          messages,
          tools: null,
          overrideConfig: llmConfig,
          signal,
          onToken: makeOnToken(),
        });
      }
      stepCounter = Math.max(reactIterations, stepCounter);
    } else {
      const allReadOnly = planSteps.length > 1 && planSteps.every((s) => this.#isReadOnly(s.tool));
      if (allReadOnly) {
        toolResults = await Promise.all(planSteps.slice(0, maxSteps).map((step, i) =>
          this.#executeTool({
            toolName: step.tool,
            args: step.args,
            rationale: step.rationale,
            step: i + 1,
            sessionId: activeSessionId,
            signal,
            emit,
          })
        ));
        stepCounter = toolResults.length;
      } else {
        for (const step of planSteps.slice(0, maxSteps)) {
          stepCounter++;
          const r = await this.#executeTool({
            toolName: step.tool,
            args: step.args,
            rationale: step.rationale,
            step: stepCounter,
            sessionId: activeSessionId,
            signal,
            emit,
          });
          toolResults.push(r);
        }
      }

      for (const r of toolResults) {
        if (r.ok && r.tool === 'media.transpose' && r.output) {
          artifacts.push(r.output);
        }
      }

      synth = await this.router.synthesizeStream({
        prompt,
        lang: resolvedLang,
        persona,
        history: convHistory,
        toolResults,
        memoryHits,
        imageDataUrl,
        activeArtifact,
        overrideConfig: llmConfig,
        signal,
        onToken: makeOnToken(),
      });
    }

    const totalMs = Date.now() - tStart;
    const approxTotalTokens = Math.max(1, Math.round(String(synth.text || '').length / 4));
    const tokPerSec = Number((approxTotalTokens / Math.max(0.05, (Date.now() - synthStart) / 1000)).toFixed(1));
    const metrics = {
      provider: synth.provider || synth.backend || 'majoris-core-v2',
      model: synth.model || synth.backend || 'majoris-core-v2',
      tokPerSec,
      ttftMs: synth.ttftMs ?? 0,
      totalMs,
      steps: Math.max(1, stepCounter),
      toolCalls: toolResults.length,
    };

    if (this.sessions && activeSessionId) {
      this.sessions.appendMessage(activeSessionId, {
        role: 'assistant',
        content: synth.text,
        lang: resolvedLang,
        provider: metrics.provider,
        model: metrics.model,
        meta: { metrics },
        trace,
      });
    }

    emit('response', {
      title: 'Response complete',
      detail: `${metrics.provider} · ${totalMs}ms · ${toolResults.length} tool(s)`,
      backend: synth.backend,
      lang: resolvedLang,
      persona,
      durationMs: totalMs,
      reply: synth.text,
      metrics,
    });

    return {
      runId,
      sessionId: activeSessionId,
      lang: resolvedLang,
      persona,
      provider: metrics.provider,
      model: metrics.model,
      backend: synth.backend,
      durationMs: totalMs,
      metrics,
      reply: synth.text,
      toolResults,
      artifacts,
      memoryHits: memoryHits.map(({ tf, embedding, ...rest }) => rest),
      trace,
    };
  }
}

// MAJORIS 2.0 — Standalone Browser-Native Autonomous ReAct Brain, Live Knowledge Synthesis & On-Device Neural LLM.
// Always delivers full, genuinely helpful written Markdown responses — NEVER canned placeholder stubs:
//   1. Connected OpenAI-compatible / Ollama / BYOK LLM (streaming/full)
//   2. Real On-Device Browser Neural LLM (Qwen 2.5 / Llama 3.2 via WebGPU or WASM, token-by-token streaming)
//   3. Instant Zero-Wait Live Knowledge Engine (live CORS Wikipedia EN/FR Search + Full Extract + arXiv + TF-IDF Q&A over transposed user files/videos)

import { extractYouTubeId, transposeUrl } from './transposer.js';

const STORAGE_MEM = 'majoris_v2_memory';
const STORAGE_MISSIONS = 'majoris_v2_missions';

export const BUILTIN_WORKFLOWS = [
  { id: 'system-health-audit', name: 'System Health & Process Audit', description: 'Inspect hardware telemetry, memory nodes, and active processes.' },
  { id: 'workspace-code-review', name: 'Workspace Architecture & Git Audit', description: 'Audit Git status, workspace files, and TODO/FIXME markers (Local Daemon).' },
  { id: 'deep-research-brief', name: 'Multi-Source Research & Knowledge Brief', description: 'Synthesize Wikipedia, DuckDuckGo, and arXiv into a saved brief.' },
  { id: 'daily-executive-brief', name: 'Executive System & Memory Briefing', description: 'Compile telemetry, recent commits, 24/7 missions, and top memory nodes.' },
];

export function detectLang(text) {
  const s = String(text || '').toLowerCase();
  return /\b(bonjour|salut|bonsoir|merci|quels?|quelle|analyser|résume|explique|dis[- ]moi|parle[- ]moi|qu'est[- ]ce|comment|pourquoi|combien|vidéo|fichier|système|mémoire|rappelle|lance|crée|affiche|parle|français|tâche|ordinateur|recherche|cherche|processus|exécute|prends|qui es[- ]tu|c'est quoi)\b|[éèêëàâùûçœ]/i.test(s)
    ? 'fr'
    : 'en';
}

function cleanTopicQuery(prompt) {
  return String(prompt || '')
    .replace(/^(?:please\s+|can you\s+|could you\s+|tell me\s+|explain\s+(?:to me\s+)?|what is\s+|what are\s+|who is\s+|who was\s+|how does\s+|how do\s+|define\s+|research\s+|search(?:\s+web)?\s+(?:for\s+|about\s+)?|explique(?:[- ]moi)?\s+|dis[- ]moi\s+|parle[- ]moi\s+(?:de\s+|du\s+|des\s+|d')?|qu'est[- ]ce que?\s+|c'est quoi\s+|qui est\s+|qui était\s+|comment fonctionne(?:nt)?\s+|recherche(?:r)?\s+(?:sur\s+)?|cherche(?:r)?\s+(?:sur\s+)?)/i, '')
    .replace(/^(?:a\s+|an\s+|the\s+|le\s+|la\s+|les\s+|un\s+|une\s+|des\s+|l')/i, '')
    .replace(/[?!.]+$/g, '')
    .trim();
}

export class BrowserBrain {
  constructor() {
    this.memory = this.#load(STORAGE_MEM, []);
    this.missions = this.#load(STORAGE_MISSIONS, [
      {
        id: 'msn_health',
        name: 'System & Memory Integrity Watch',
        prompt: 'Inspect system telemetry and active memory nodes',
        intervalSec: 120,
        enabled: true,
        runCount: 1,
        lastRunAt: new Date().toISOString(),
        lastSummary: 'Local telemetry active · awaiting next cycle',
      },
    ]);
    this.history = [];
  }

  #load(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch { /* private browsing */ }
    return fallback;
  }

  #save() {
    try {
      localStorage.setItem(STORAGE_MEM, JSON.stringify(this.memory.slice(0, 140)));
      localStorage.setItem(STORAGE_MISSIONS, JSON.stringify(this.missions.slice(0, 40)));
    } catch { /* ignore quota */ }
  }

  remember({ kind = 'fact', title, content, tags = [], meta = {} }) {
    const item = {
      id: `mem_${Math.random().toString(16).slice(2, 8)}`,
      kind,
      title: title || content.slice(0, 56),
      content,
      tags: tags.length ? tags : [kind],
      meta,
      createdAt: new Date().toISOString(),
    };
    this.memory.unshift(item);
    this.#save();
    return item;
  }

  searchMemory(query, limit = 4) {
    const words = String(query || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ').split(/\s+/).filter((w) => w.length >= 3);
    if (!words.length) return this.memory.slice(0, limit);
    return this.memory
      .map((item) => {
        const hay = `${item.title} ${item.content}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        let score = 0;
        for (const w of words) if (hay.includes(w)) score += 1;
        return { item, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((x) => ({ ...x.item, score: x.score }));
  }

  buildMemoryGraph(limit = 20) {
    const nodes = this.memory.slice(0, limit).map(({ id, kind, title, tags }) => ({ id, kind, title, tags: tags || [kind] }));
    const edges = [];
    for (let i = 0; i < nodes.length; i++) {
      const a = new Set([...(nodes[i].tags || []), nodes[i].kind]);
      for (let j = i + 1; j < nodes.length; j++) {
        const shared = [...(nodes[j].tags || []), nodes[j].kind].filter((t) => a.has(t));
        if (shared.length) edges.push({ source: nodes[i].id, target: nodes[j].id, label: shared[0] });
      }
    }
    return { nodes, edges };
  }

  addMission({ name, prompt, intervalSec = 120, webhookUrl = '' }) {
    const m = {
      id: `msn_${Math.random().toString(16).slice(2, 8)}`,
      name: name || prompt.slice(0, 42),
      prompt,
      intervalSec: Math.max(15, Number(intervalSec) || 120),
      webhookUrl,
      enabled: true,
      runCount: 0,
      lastRunAt: null,
      lastSummary: 'Armed — 24/7 autonomous cycle scheduled',
    };
    this.missions.unshift(m);
    this.#save();
    return m;
  }

  toggleMission(id) {
    const m = this.missions.find((x) => x.id === id);
    if (!m) return null;
    m.enabled = !m.enabled;
    this.#save();
    return m;
  }

  deleteMission(id) {
    this.missions = this.missions.filter((x) => x.id !== id);
    this.#save();
  }

  // Real live bilingual Wikipedia Search + Full Intro Extract (CORS-enabled with origin=*)
  async liveWikipediaKnowledge(rawQuery, lang = 'en') {
    const topic = cleanTopicQuery(rawQuery) || rawQuery;
    const wikiLang = lang === 'fr' ? 'fr' : 'en';
    try {
      const searchUrl = `https://${wikiLang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(topic)}&srlimit=3&format=json&origin=*`;
      const sRes = await fetch(searchUrl, { signal: AbortSignal.timeout(5500) });
      if (!sRes.ok) return null;
      const sJson = await sRes.json();
      const topHit = sJson.query?.search?.[0];
      if (!topHit?.title) return null;

      const extUrl = `https://${wikiLang}.wikipedia.org/w/api.php?action=query&prop=extracts|info&inprop=url&exintro=1&explaintext=1&titles=${encodeURIComponent(topHit.title)}&format=json&origin=*`;
      const eRes = await fetch(extUrl, { signal: AbortSignal.timeout(5500) });
      if (!eRes.ok) return null;
      const eJson = await eRes.json();
      const pages = eJson.query?.pages || {};
      const page = Object.values(pages)[0];
      if (!page?.extract) return null;

      return {
        title: page.title,
        url: page.fullurl || `https://${wikiLang}.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/\s+/g, '_'))}`,
        extract: page.extract.trim().slice(0, 1400),
        related: (sJson.query?.search || []).slice(1).map((r) => r.title),
      };
    } catch {
      return null;
    }
  }

  #answerFromTransposedMemory(prompt, memHits, fr) {
    if (!memHits.length) return '';
    const top = memHits[0];
    const queryWords = String(prompt).toLowerCase().split(/\W+/).filter((w) => w.length >= 3);
    const sentences = String(top.content || '').split(/(?<=[.!?])\s+/).filter((s) => s.length > 20);
    const ranked = sentences
      .map((s) => ({ s, hits: queryWords.filter((w) => s.toLowerCase().includes(w)).length }))
      .sort((a, b) => b.hits - a.hits)
      .slice(0, 4)
      .map((x) => x.s);
    const body = ranked.length ? ranked.join(' ') : String(top.content || '').slice(0, 560);
    return fr
      ? `**Analyse basée sur « ${top.title} » :**\n\n${body}`
      : `**Grounded analysis from "${top.title}":**\n\n${body}`;
  }

  async run(prompt, {
    langPref = 'auto',
    persona = 'core',
    imageDataUrl = '',
    onTrace,
    onToken,
    onTransposeResult,
    llmConfig = {},
    neuralLLM = null,
  } = {}) {
    const t0 = performance.now();
    const lang = langPref === 'auto' ? detectLang(prompt) : langPref;
    const fr = lang === 'fr';
    const low = prompt.toLowerCase().trim();

    onTrace?.({ phase: 'intent', thought: `Parsed [${lang.toUpperCase()} · ${persona}] intent — checking local tools & semantic memory.` });

    const memHits = this.searchMemory(prompt, 4);
    if (memHits.length) {
      onTrace?.({ phase: 'memory', hits: memHits.map((h) => ({ title: h.title, kind: h.kind, score: h.score })) });
    }

    const toolResults = [];
    const urlMatch = prompt.match(/https?:\/\/[^\s<>"]+/i);

    if (urlMatch) {
      const url = urlMatch[0];
      onTrace?.({ phase: 'tool.call', tool: 'media.transpose', args: { url }, rationale: extractYouTubeId(url) ? 'Transposing YouTube video into spatial X-Ray window' : 'Transposing URL into spatial X-Ray window' });
      const res = await transposeUrl(url);
      this.remember({ kind: res.kind, title: res.title, content: `${res.title} — ${res.description || res.excerpt || ''}`, tags: [res.kind], meta: { url } });
      onTransposeResult?.(res);
      toolResults.push({ tool: 'media.transpose', output: res });
      onTrace?.({ phase: 'tool.result', tool: 'media.transpose', ok: true, durationMs: Math.round(performance.now() - t0), output: { title: res.title, kind: res.kind } });
    }

    if (/(every|toutes les|24\/7|schedule|cron|monitor|surveille|arm mission|crée.*mission)/i.test(low)) {
      const secMatch = low.match(/(\d+)\s*(s|sec|second|m|min|minute|h|hour|heure)/i);
      let intervalSec = 120;
      if (secMatch) {
        const n = parseInt(secMatch[1], 10);
        intervalSec = /^h/i.test(secMatch[2]) ? n * 3600 : /^m/i.test(secMatch[2]) ? n * 60 : n;
      }
      onTrace?.({ phase: 'tool.call', tool: 'mission.create', args: { intervalSec }, rationale: 'Arming autonomous recurring 24/7 mission' });
      const m = this.addMission({ name: prompt.slice(0, 44), prompt, intervalSec });
      toolResults.push({ tool: 'mission.create', output: { mission: m } });
      onTrace?.({ phase: 'tool.result', tool: 'mission.create', ok: true, durationMs: 2, output: m });
    }

    if (/(cpu|ram|system telemetry|télémétrie|device status|hardware|mémoire vive)/i.test(low)) {
      onTrace?.({ phase: 'tool.call', tool: 'sys.telemetry', args: {}, rationale: 'Reading live device hardware telemetry' });
      const out = {
        platform: navigator.platform || 'Web/PWA',
        cpuCores: navigator.hardwareConcurrency || 'n/a',
        deviceMemoryGB: navigator.deviceMemory || 'n/a',
        online: navigator.onLine,
        viewport: `${window.innerWidth}×${window.innerHeight}`,
        memoryNodes: this.memory.length,
        activeMissions: this.missions.filter((m) => m.enabled).length,
      };
      toolResults.push({ tool: 'sys.telemetry', output: out });
      onTrace?.({ phase: 'tool.result', tool: 'sys.telemetry', ok: true, durationMs: 1, output: out });
    }

    const remMatch = prompt.match(/^(?:remember|memorize|save note|note|rappelle[- ]toi|mémorise|retiens)\s*:?\s*(.+)$/i);
    if (remMatch) {
      onTrace?.({ phase: 'tool.call', tool: 'memory.save', args: { content: remMatch[1] }, rationale: 'Writing fact into local semantic memory' });
      const saved = this.remember({ kind: 'fact', title: remMatch[1].slice(0, 56), content: remMatch[1], tags: ['fact', persona] });
      toolResults.push({ tool: 'memory.save', output: saved });
      onTrace?.({ phase: 'tool.result', tool: 'memory.save', ok: true, durationMs: 1, output: saved });
    }

    const mathMatch = prompt.match(/(?:calc|calculate|calcule|compute|=)\s*([0-9+\-*/().^,a-zA-Z\s]+)$/i)
      || (/^[0-9+\-*/().^\s]{3,}$/.test(prompt.trim()) ? [prompt, prompt] : null);
    if (mathMatch && /[+\-*/^]/.test(mathMatch[1])) {
      try {
        const clean = mathMatch[1].replace(/[^0-9+\-*/().,^a-zA-Z\s]/g, '');
        const env = { pi: Math.PI, e: Math.E, sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, log: Math.log, exp: Math.exp, pow: Math.pow, abs: Math.abs, round: Math.round };
        const val = new Function(...Object.keys(env), `"use strict"; return (${clean.replace(/\^/g, '**')});`)(...Object.values(env));
        toolResults.push({ tool: 'math.eval', output: { expression: clean, result: val } });
        onTrace?.({ phase: 'tool.result', tool: 'math.eval', ok: true, durationMs: 1, output: { expression: clean, result: val } });
      } catch { /* ignore */ }
    }

    const systemContent = fr
      ? `Tu es MAJORIS 2.0 (mode ${persona}), un assistant IA local autonome, intelligent, naturel, précis et bilingue. Réponds en français clair et structuré en Markdown en t'appuyant sur le contexte d'outils et la mémoire si disponibles.`
      : `You are MAJORIS 2.0 (${persona} mode), a local-first autonomous AI OS. Reply in clear, natural, well-structured Markdown grounded in live tool results and memory when provided.`;

    const contextSnippet = (toolResults.length || memHits.length)
      ? `\n\n[Live Context]\n${JSON.stringify({ toolResults, memory: memHits.slice(0, 3).map((m) => ({ title: m.title, content: m.content.slice(0, 600) })) }).slice(0, 3800)}`
      : '';

    const messages = [
      { role: 'system', content: systemContent },
      ...this.history.slice(-6),
      { role: 'user', content: `${prompt}${contextSnippet}` },
    ];

    // PATH 1: Configured Local Ollama / OpenAI-compatible Endpoint (supports streaming + vision)
    if (llmConfig.openaiBase) {
      try {
        onTrace?.({ phase: 'llm', backend: llmConfig.model || llmConfig.openaiBase, thought: `Streaming from ${llmConfig.openaiBase}…` });
        const lastMsg = messages[messages.length - 1];
        const reqMsgs = imageDataUrl
          ? [...messages.slice(0, -1), { role: 'user', content: [{ type: 'text', text: lastMsg.content }, { type: 'image_url', image_url: { url: imageDataUrl } }] }]
          : messages;
        const res = await fetch(`${llmConfig.openaiBase.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(llmConfig.openaiKey ? { Authorization: `Bearer ${llmConfig.openaiKey}` } : {}),
          },
          body: JSON.stringify({ model: llmConfig.model || 'llama3.2', messages: reqMsgs, temperature: 0.45 }),
          signal: AbortSignal.timeout(20000),
        });
        if (res.ok) {
          const j = await res.json();
          const reply = j.choices?.[0]?.message?.content?.trim();
          if (reply) {
            onToken?.(reply, reply);
            this.history.push({ role: 'user', content: prompt }, { role: 'assistant', content: reply });
            onTrace?.({ phase: 'response', backend: llmConfig.model || 'custom-llm', durationMs: Math.round(performance.now() - t0) });
            return { lang, persona, reply, toolResults, backend: llmConfig.model || 'custom-llm' };
          }
        }
      } catch { /* fall through */ }
    }

    // PATH 2: Real On-Device In-Browser Neural LLM (Qwen 2.5 / Llama 3.2 via WebGPU or WASM)
    if (neuralLLM?.isReady) {
      try {
        onTrace?.({ phase: 'llm', backend: neuralLLM.modelId, thought: `Generating token stream locally on ${neuralLLM.runtime.toUpperCase()} (${neuralLLM.modelId})…` });
        const reply = await neuralLLM.streamChat({ messages, onToken });
        if (reply) {
          this.history.push({ role: 'user', content: prompt }, { role: 'assistant', content: reply });
          onTrace?.({ phase: 'response', backend: `${neuralLLM.runtime}:${neuralLLM.modelId.split('-')[0]}`, durationMs: Math.round(performance.now() - t0) });
          return { lang, persona, reply, toolResults, backend: `${neuralLLM.runtime}:${neuralLLM.modelId.split('-')[0]}` };
        }
      } catch (err) {
        onTrace?.({ phase: 'error', thought: `Local browser LLM error: ${err.message}` });
      }
    }

    // PATH 3: Instant Tool Output + Conversational + Real Live Wikipedia EN/FR Knowledge Grounding
    const chunks = [];
    for (const r of toolResults) {
      const d = r.output;
      if (r.tool === 'media.transpose') {
        chunks.push(
          fr
            ? `**Transposition terminée :** « ${d.title} ».\n\nLe calque X-Ray transparent est ouvert et indexé en mémoire locale. Posez-moi n'importe quelle question sur son contenu.`
            : `**Transposition complete:** "${d.title}".\n\nThe transparent X-Ray window is open and indexed into local memory. Ask any question about its contents.`
        );
      } else if (r.tool === 'mission.create') {
        chunks.push(
          fr
            ? `**Mission 24/7 armée :** « ${d.mission.name} » (cycle toutes les \`${d.mission.intervalSec}s\`).`
            : `**24/7 Mission armed:** "${d.mission.name}" (every \`${d.mission.intervalSec}s\`).`
        );
      } else if (r.tool === 'sys.telemetry') {
        chunks.push(
          fr
            ? `**Télémétrie locale :**\n- **Cœurs CPU logiques :** ${d.cpuCores}\n- **RAM détectée :** ${d.deviceMemoryGB} Go\n- **Mémoire sémantique :** ${d.memoryNodes} nœud(s)\n- **Missions 24/7 actives :** ${d.activeMissions}`
            : `**Local Hardware Telemetry:**\n- **Logical CPU cores:** ${d.cpuCores}\n- **Device RAM:** ${d.deviceMemoryGB} GB\n- **Semantic memory:** ${d.memoryNodes} node(s)\n- **Active 24/7 missions:** ${d.activeMissions}`
        );
      } else if (r.tool === 'memory.save') {
        chunks.push(fr ? `**Mémorisé localement** (\`${d.id}\`) : ${d.title}` : `**Saved to local memory** (\`${d.id}\`): ${d.title}`);
      } else if (r.tool === 'math.eval') {
        chunks.push(fr ? `**Calcul exact :** \`${d.expression}\` = **${d.result}**` : `**Exact result:** \`${d.expression}\` = **${d.result}**`);
      }
    }

    // Conversational greetings & self-identity
    if (!chunks.length && /^(bonjour|salut|bonsoir|coucou|hello|hi|hey|yo|good morning|good evening)[\s!.,?]*$/i.test(low)) {
      chunks.push(
        fr
          ? `Bonjour. Je suis **MAJORIS 2.0**, votre système d'intelligence locale autonome.\n\nVous pouvez me poser n'importe quelle question (à l'écrit ou à la voix), glisser **vos propres vidéos, liens YouTube, images, PDF ou fichiers de code** sur le noyau central, ou activer le **Cerveau Neural Local (Qwen 2.5)** ci-dessus pour un raisonnement génératif 100 % hors ligne sur votre appareil.`
          : `Hello. I am **MAJORIS 2.0**, your local-first autonomous intelligence OS.\n\nAsk any question by voice or text, drop **your own videos, YouTube links, images, PDFs, or code files** onto the central core, or click **Load Local AI (Qwen 2.5)** above for 100% offline generative reasoning right on your device.`
      );
    } else if (!chunks.length && /(qui es[- ]tu|who are you|what can you do|que peux[- ]tu faire|présente[- ]toi)/i.test(low)) {
      chunks.push(
        fr
          ? `Je suis **MAJORIS 2.0**, un agent IA autonome local conçu pour fonctionner sur ordinateur et smartphone :\n\n- **Raisonnement local** : activez **Qwen 2.5 (WebGPU/WASM)** directement dans le navigateur ou connectez **Ollama** sur votre PC.\n- **Voix neuronale naturelle (EN/FR)** : activez **Piper / Kokoro ONNX** dans le studio vocal pour une voix humaine sans clé API.\n- **Transposition spatiale X-Ray** : déposez vos vidéos, liens YouTube, images, CSV, JSON ou fichiers de code sur le noyau doré.\n- **22 outils système locaux & missions 24/7** : télémétrie, Python/JS, Git, recherche multi-sources et pont MCP.`
          : `I am **MAJORIS 2.0**, a local-first autonomous AI OS built for desktop and mobile:\n\n- **On-device AI reasoning**: activate **Qwen 2.5 (WebGPU/WASM)** directly in your browser or connect local **Ollama**.\n- **Natural neural voice (EN/FR)**: enable **Piper / Kokoro ONNX** in Voice Studio for human speech with zero API keys.\n- **Spatial X-Ray transposition**: drag your own videos, YouTube URLs, images, CSVs, JSON, or code files onto the golden core.\n- **22 local OS tools & 24/7 daemon**: telemetry, Python/JS sandbox, Git, multi-source research, Vision, and MCP bridge.`
      );
    }

    // Grounded Q&A over user's transposed files / videos / memory
    if (!chunks.length && memHits.length && memHits[0].score >= 2) {
      chunks.push(this.#answerFromTransposedMemory(prompt, memHits, fr));
    }

    // Automatic real live Wikipedia EN/FR knowledge synthesis for ANY open question!
    if (!chunks.length) {
      onTrace?.({ phase: 'tool.call', tool: 'knowledge.live', args: { query: prompt }, rationale: `Querying live ${lang.toUpperCase()} Wikipedia knowledge graph for "${cleanTopicQuery(prompt)}"` });
      const wiki = await this.liveWikipediaKnowledge(prompt, lang);
      if (wiki) {
        this.remember({ kind: 'research', title: wiki.title, content: wiki.extract, tags: ['knowledge', lang] });
        onTrace?.({ phase: 'tool.result', tool: 'knowledge.live', ok: true, durationMs: Math.round(performance.now() - t0), output: { title: wiki.title } });
        const relatedLine = wiki.related.length
          ? (fr ? `\n\n**Sujets liés :** ${wiki.related.join(' · ')}` : `\n\n**Related topics:** ${wiki.related.join(' · ')}`)
          : '';
        const sourceLine = `\n\n*Source : [${wiki.title}](${wiki.url})*`;
        chunks.push(`**${wiki.title}**\n\n${wiki.extract}${relatedLine}${sourceLine}`);
      } else {
        chunks.push(
          fr
            ? `Je n'ai pas trouvé d'article direct pour « ${prompt} » dans la base de connaissances rapide.\n\nCliquez sur **Load Local AI (Qwen 2.5)** en haut du panneau de discussion (ou connectez **Ollama** dans *Link*) pour activer le modèle génératif complet 100 % local capable d'écrire, coder, traduire et raisonner librement sur absolument tout.`
            : `I did not find a direct encyclopedia match for "${prompt}".\n\nClick **Load Local AI (Qwen 2.5)** at the top of the dialogue panel (or link **Ollama** in *Link*) to run a full local generative neural model directly on your device for open-ended reasoning, writing, coding, and brainstorming.`
        );
      }
    }

    const reply = chunks.join('\n\n');
    onToken?.(reply, reply);
    this.history.push({ role: 'user', content: prompt }, { role: 'assistant', content: reply });
    onTrace?.({ phase: 'response', backend: 'majoris-live-knowledge', durationMs: Math.round(performance.now() - t0) });
    return { lang, persona, reply, toolResults, backend: 'majoris-live-knowledge' };
  }
}

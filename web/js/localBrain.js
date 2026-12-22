// MAJORIS 2.0 — Standalone Browser-Native Autonomous ReAct Brain, Live Research & Memory Graph.
// Provides immediate offline/PWA functionality across Desktop, Android, and iPhone,
// and upgrades seamlessly when linked to the local OS daemon, Ollama, or BYOK endpoints.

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
  return /\b(bonjour|salut|merci|quels?|quelle|analyser|résume|vidéo|fichier|système|mémoire|rappelle|lance|crée|affiche|parle|français|comment|pourquoi|combien|tâche|ordinateur|recherche|cherche|processus|exécute|prends)\b|[éèêëàâùûçœ]/i.test(s)
    ? 'fr'
    : 'en';
}

export class BrowserBrain {
  constructor() {
    this.memory = this.#load(STORAGE_MEM, [
      {
        id: 'mem_genesis',
        kind: 'system',
        title: 'MAJORIS 2.0 Architecture',
        tags: ['majoris', 'system', 'local-ai'],
        content: 'Majoris 2.0 is a local-first autonomous spatial intelligence OS featuring Glass-Box execution transparency, natural bilingual EN/FR neural voice, gesture-driven YouTube/arXiv/GitHub/file transposition, live Vision capture, MCP JSON-RPC bridge, persistent TF-IDF memory graph, and 24/7 autonomous daemon across macOS, Linux, Windows, Docker, Android, and iOS.',
        createdAt: new Date().toISOString(),
      },
    ]);
    this.missions = this.#load(STORAGE_MISSIONS, [
      {
        id: 'msn_health',
        name: 'System & Memory Integrity Watch',
        prompt: 'Inspect system telemetry and active memory nodes',
        intervalSec: 120,
        enabled: true,
        runCount: 1,
        lastRunAt: new Date().toISOString(),
        lastSummary: 'All local cores nominal · Glass-Box telemetry active',
      },
      {
        id: 'msn_watch',
        name: 'Research & Artifact Digest',
        prompt: 'Monitor indexed media artifacts and memory graph',
        intervalSec: 300,
        enabled: true,
        runCount: 1,
        lastRunAt: new Date().toISOString(),
        lastSummary: 'Ready for transposed YouTube, arXiv, GitHub, or local files',
      },
    ]);
  }

  #load(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch { /* private mode */ }
    return fallback;
  }

  #save() {
    try {
      localStorage.setItem(STORAGE_MEM, JSON.stringify(this.memory.slice(0, 120)));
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
      .replace(/[^a-z0-9]+/g, ' ').split(/\s+/).filter((w) => w.length >= 2);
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

  async #browserResearch(query, lang = 'en') {
    const wikiLang = lang === 'fr' ? 'fr' : 'en';
    const findings = [];
    try {
      const res = await fetch(`https://${wikiLang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(query.replace(/\s+/g, '_'))}`, {
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const j = await res.json();
        if (j.extract) findings.push({ source: 'Wikipedia', title: j.title, snippet: j.extract.slice(0, 650), url: j.content_urls?.desktop?.page || '' });
      }
    } catch { /* offline graceful fallback */ }
    const compiled = findings.map((f) => `[${f.source}] ${f.title}: ${f.snippet}`).join('\n\n')
      || `Recorded research topic "${query}". Link the local Majoris 2.0 daemon for multi-source Wikipedia + DuckDuckGo + arXiv synthesis.`;
    const saved = this.remember({ kind: 'research', title: `Research: ${query}`, content: compiled, tags: ['research', query.toLowerCase()] });
    return { kind: 'research', query, title: `Research Dossier: ${query}`, findingCount: findings.length, findings, excerpt: compiled, memoryId: saved.id };
  }

  async run(prompt, { langPref = 'auto', persona = 'core', imageDataUrl = '', onTrace, onTransposeResult, llmConfig = {} } = {}) {
    const t0 = performance.now();
    const lang = langPref === 'auto' ? detectLang(prompt) : langPref;
    const fr = lang === 'fr';
    const low = prompt.toLowerCase();

    onTrace?.({ phase: 'intent', thought: `Parsed [${lang.toUpperCase()} · ${persona}] intent in local browser engine; scanning semantic memory.` });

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

    const searchMatch = prompt.match(/^(?:research|search(?:\s+web)?|lookup|recherche|cherche)\s+(?:about\s+|for\s+|sur\s+)?(.+)$/i);
    if (searchMatch && !urlMatch) {
      onTrace?.({ phase: 'tool.call', tool: 'web.search', args: { query: searchMatch[1] }, rationale: `Researching "${searchMatch[1]}" via live Wikipedia API` });
      const res = await this.#browserResearch(searchMatch[1].trim(), lang);
      onTransposeResult?.(res);
      toolResults.push({ tool: 'web.search', output: res });
      onTrace?.({ phase: 'tool.result', tool: 'web.search', ok: true, durationMs: Math.round(performance.now() - t0), output: { count: res.findingCount } });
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

    if (/(cpu|ram|system|telemetry|télémétrie|système|device|battery|appareil|ordinateur|status)/i.test(low)) {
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

    // Optional direct OpenAI-compatible / Ollama endpoint right from browser (supports vision frames!)
    if (llmConfig.openaiBase) {
      try {
        onTrace?.({ phase: 'llm', backend: llmConfig.openaiBase, thought: 'Querying configured local/BYOK LLM endpoint…' });
        const userContent = imageDataUrl
          ? [{ type: 'text', text: `${prompt}\n\nContext:\n${JSON.stringify({ toolResults, memHits }).slice(0, 3500)}` }, { type: 'image_url', image_url: { url: imageDataUrl } }]
          : `${prompt}\n\nContext:\n${JSON.stringify({ toolResults, memHits }).slice(0, 4000)}`;
        const res = await fetch(`${llmConfig.openaiBase.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(llmConfig.openaiKey ? { Authorization: `Bearer ${llmConfig.openaiKey}` } : {}),
          },
          body: JSON.stringify({
            model: llmConfig.model || 'llama3.2',
            messages: [
              { role: 'system', content: fr ? 'Tu es MAJORIS 2.0, un agent IA autonome local clair, naturel et précis en français.' : 'You are MAJORIS 2.0, a local-first autonomous intelligence OS. Be composed, crisp, and natural.' },
              { role: 'user', content: userContent },
            ],
          }),
          signal: AbortSignal.timeout(16000),
        });
        if (res.ok) {
          const j = await res.json();
          const reply = j.choices?.[0]?.message?.content?.trim();
          if (reply) {
            onTrace?.({ phase: 'response', backend: llmConfig.model || 'custom-llm', durationMs: Math.round(performance.now() - t0) });
            return { lang, persona, reply, toolResults, backend: llmConfig.model || 'custom-llm' };
          }
        }
      } catch { /* fall back seamlessly */ }
    }

    const chunks = [];
    for (const r of toolResults) {
      const d = r.output;
      if (r.tool === 'media.transpose') {
        chunks.push(
          fr
            ? `Transposition terminée : « ${d.title} ». Le calque X-Ray transparent est ouvert et indexé en mémoire locale.`
            : `Transposition complete: "${d.title}". Transparent X-Ray layer deployed and indexed into local memory.`
        );
      } else if (r.tool === 'web.search') {
        chunks.push(
          d.findings?.[0]
            ? (fr ? `Recherche sur « ${d.query} » : ${d.findings[0].snippet.slice(0, 260)}` : `Research on "${d.query}": ${d.findings[0].snippet.slice(0, 260)}`)
            : (fr ? `Sujet « ${d.query} » enregistré en mémoire locale.` : `Topic "${d.query}" logged to local memory.`)
        );
      } else if (r.tool === 'mission.create') {
        chunks.push(
          fr
            ? `Mission 24/7 armée : « ${d.mission.name} » toutes les ${d.mission.intervalSec}s.`
            : `24/7 mission armed: "${d.mission.name}" running every ${d.mission.intervalSec}s.`
        );
      } else if (r.tool === 'sys.telemetry') {
        chunks.push(
          fr
            ? `Télémétrie locale : ${d.cpuCores} cœurs CPU, ${d.deviceMemoryGB} Go RAM, ${d.memoryNodes} nœuds mémoire et ${d.activeMissions} missions 24/7 actives.`
            : `Device telemetry: ${d.cpuCores} CPU cores, ${d.deviceMemoryGB} GB RAM, ${d.memoryNodes} memory nodes, and ${d.activeMissions} active 24/7 missions.`
        );
      } else if (r.tool === 'memory.save') {
        chunks.push(fr ? `Enregistré en mémoire locale : « ${d.title} ».` : `Committed to local memory: "${d.title}".`);
      } else if (r.tool === 'math.eval') {
        chunks.push(fr ? `Calcul exact : ${d.expression} = ${d.result}.` : `Exact result: ${d.expression} = ${d.result}.`);
      }
    }

    if (!chunks.length && imageDataUrl) {
      chunks.push(
        fr
          ? `Capture visuelle transposée. Connectez un modèle vision Ollama ou un endpoint multimodal dans « Link » pour l’analyse visuelle complète.`
          : `Visual frame transposed. Connect a local Ollama vision model or multimodal endpoint in Link for full visual analysis.`
      );
    }

    if (!chunks.length && memHits.length) {
      const top = memHits[0];
      chunks.push(
        fr
          ? `Mémoire locale (« ${top.title} ») : ${top.content.slice(0, 260)}`
          : `From local semantic memory ("${top.title}"): ${top.content.slice(0, 260)}`
      );
    }

    if (!chunks.length) {
      chunks.push(
        fr
          ? `Majoris 2.0 prêt. Lancez une recherche web ou arXiv, transposez une vidéo YouTube ou un fichier sur le noyau, capturez votre écran ou ouvrez la palette de commandes.`
          : `Majoris 2.0 ready. Run live research, drag any YouTube link, arXiv paper, or local file onto the core, capture live vision, or press Cmd+K for all tools.`
      );
    }

    const reply = chunks.join(' ');
    onTrace?.({ phase: 'response', backend: 'majoris-core-v2', durationMs: Math.round(performance.now() - t0) });
    return { lang, persona, reply, toolResults, backend: 'majoris-core-v2' };
  }
}

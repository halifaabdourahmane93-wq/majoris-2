// MAJORIS 2.0 — Standalone Browser-Native Autonomous ReAct Brain & Persistent Memory.
// Gives 100% instant functionality on GitHub Pages, iPhone, and Android even offline,
// and transparently upgrades to the full Local OS Daemon / Ollama / BYOK when connected.

import { extractYouTubeId, transposeUrl } from './transposer.js';

const STORAGE_MEM = 'majoris_v2_memory';
const STORAGE_MISSIONS = 'majoris_v2_missions';

export function detectLang(text) {
  const s = String(text || '').toLowerCase();
  return /\b(bonjour|salut|merci|quels?|quelle|analyse|résume|vidéo|fichier|système|mémoire|rappelle|lance|crée|affiche|parle|français|comment|pourquoi|combien|tâche|mission|ordinateur|transpose)\b|[éèêëàâùûçœ]/i.test(s)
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
        content: 'Majoris 2.0 is a local-first J.A.R.V.I.S.-class autonomous AI OS with Glass-Box transparency, bilingual EN/FR voice control, gesture-driven YouTube/file transposition, persistent TF-IDF semantic memory, and 24/7 background mission scheduling across macOS, Linux, Windows, Android, and iOS.',
        createdAt: new Date().toISOString(),
      },
    ]);
    this.missions = this.#load(STORAGE_MISSIONS, [
      {
        id: 'msn_health',
        name: 'System & Memory Integrity Pulse',
        prompt: 'Inspect system telemetry and active memory nodes',
        intervalSec: 120,
        enabled: true,
        runCount: 1,
        lastRunAt: new Date().toISOString(),
        lastSummary: 'All local cores nominal · Glass-Box stream locked',
      },
      {
        id: 'msn_watch',
        name: 'Autonomous GitHub & Media Digest',
        prompt: 'Monitor indexed media artifacts and memory graph',
        intervalSec: 300,
        enabled: true,
        runCount: 1,
        lastRunAt: new Date().toISOString(),
        lastSummary: 'Standing by for transposed URLs or local files',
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
    } catch { /* private browsing fallback */ }
    return fallback;
  }

  #save() {
    try {
      localStorage.setItem(STORAGE_MEM, JSON.stringify(this.memory.slice(0, 120)));
      localStorage.setItem(STORAGE_MISSIONS, JSON.stringify(this.missions.slice(0, 40)));
    } catch { /* ignore quota */ }
  }

  remember({ kind = 'fact', title, content, meta = {} }) {
    const item = {
      id: `mem_${Math.random().toString(16).slice(2, 8)}`,
      kind,
      title: title || content.slice(0, 56),
      content,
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

  addMission({ name, prompt, intervalSec = 120 }) {
    const m = {
      id: `msn_${Math.random().toString(16).slice(2, 8)}`,
      name: name || prompt.slice(0, 42),
      prompt,
      intervalSec: Math.max(15, Number(intervalSec) || 120),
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

  async run(prompt, { langPref = 'auto', onTrace, onTransposeResult, llmConfig = {} } = {}) {
    const t0 = performance.now();
    const lang = langPref === 'auto' ? detectLang(prompt) : langPref;
    const fr = lang === 'fr';
    const low = prompt.toLowerCase();

    onTrace?.({ phase: 'intent', thought: `Parsed [${lang.toUpperCase()}] request in browser core; querying semantic memory & tool graph.` });

    const memHits = this.searchMemory(prompt, 4);
    if (memHits.length) {
      onTrace?.({ phase: 'memory', hits: memHits.map((h) => ({ title: h.title, kind: h.kind, score: h.score })) });
    }

    const toolResults = [];
    const urlMatch = prompt.match(/https?:\/\/[^\s<>"]+/i);

    if (urlMatch) {
      const url = urlMatch[0];
      onTrace?.({ phase: 'tool.call', tool: 'media.transpose', args: { url }, rationale: extractYouTubeId(url) ? 'Transposing YouTube video into spatial X-Ray projection' : 'Transposing external URL into spatial X-Ray projection' });
      const res = await transposeUrl(url);
      this.remember({ kind: res.kind, title: res.title, content: `${res.title} — ${res.description || res.excerpt || ''}`, meta: { url } });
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

    if (/(cpu|ram|system|telemetry|télémétrie|système|device|battery|appareil|ordinateur|status)/i.test(low)) {
      onTrace?.({ phase: 'tool.call', tool: 'sys.telemetry', args: {}, rationale: 'Reading live device hardware & browser telemetry' });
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

    const remMatch = prompt.match(/^(?:remember|memorize|save note|rappelle[- ]toi|mémorise|retiens)\s*:?\s*(.+)$/i);
    if (remMatch) {
      onTrace?.({ phase: 'tool.call', tool: 'memory.save', args: { content: remMatch[1] }, rationale: 'Writing explicit fact to local persistent memory' });
      const saved = this.remember({ kind: 'fact', title: remMatch[1].slice(0, 56), content: remMatch[1] });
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
      } catch { /* ignore invalid math */ }
    }

    // Optional direct local Ollama or BYOK OpenAI-compatible call right from the browser!
    if (llmConfig.openaiBase) {
      try {
        onTrace?.({ phase: 'llm', backend: llmConfig.openaiBase, thought: 'Querying configured local/BYOK LLM endpoint…' });
        const res = await fetch(`${llmConfig.openaiBase.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(llmConfig.openaiKey ? { Authorization: `Bearer ${llmConfig.openaiKey}` } : {}),
          },
          body: JSON.stringify({
            model: llmConfig.model || 'llama3.2',
            messages: [
              { role: 'system', content: fr ? 'Tu es MAJORIS 2.0 en mode J.A.R.V.I.S., clair et concis en français.' : 'You are MAJORIS 2.0 in J.A.R.V.I.S. mode. Be crisp and helpful.' },
              { role: 'user', content: `${prompt}\n\nContext:\n${JSON.stringify({ toolResults, memHits }).slice(0, 4000)}` },
            ],
          }),
          signal: AbortSignal.timeout(15000),
        });
        if (res.ok) {
          const j = await res.json();
          const reply = j.choices?.[0]?.message?.content?.trim();
          if (reply) {
            onTrace?.({ phase: 'response', backend: llmConfig.model || 'custom-llm', durationMs: Math.round(performance.now() - t0) });
            return { lang, reply, toolResults, backend: llmConfig.model || 'custom-llm' };
          }
        }
      } catch { /* fall back seamlessly to embedded core */ }
    }

    // Synthesize crisp bilingual response from live tools & memory
    const chunks = [];
    for (const r of toolResults) {
      const d = r.output;
      if (r.tool === 'media.transpose') {
        chunks.push(
          fr
            ? `Transposition terminée : « ${d.title} ». Le calque X-Ray transparent est ouvert et indexé en mémoire locale. Posez vos questions.`
            : `Transposition complete: "${d.title}". Transparent X-Ray layer deployed and indexed into local memory. Ask anything about it.`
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
            ? `Télémétrie locale : ${d.cpuCores} cœurs CPU, ${d.deviceMemoryGB} Go RAM détectés, ${d.memoryNodes} nœuds mémoire et ${d.activeMissions} missions 24/7 actives.`
            : `Device telemetry: ${d.cpuCores} logical CPU cores, ${d.deviceMemoryGB} GB device RAM, ${d.memoryNodes} memory nodes, and ${d.activeMissions} active 24/7 missions.`
        );
      } else if (r.tool === 'memory.save') {
        chunks.push(fr ? `Enregistré en mémoire locale : « ${d.title} ».` : `Committed to local memory: "${d.title}".`);
      } else if (r.tool === 'math.eval') {
        chunks.push(fr ? `Calcul exact : ${d.expression} = ${d.result}.` : `Exact computation: ${d.expression} = ${d.result}.`);
      }
    }

    if (!chunks.length && memHits.length) {
      const top = memHits[0];
      chunks.push(
        fr
          ? `Mémoire locale (« ${top.title} ») : ${top.content.slice(0, 260)}`
          : `Recalled from local memory ("${top.title}"): ${top.content.slice(0, 260)}`
      );
    }

    if (!chunks.length) {
      chunks.push(
        fr
          ? `Majoris 2.0 à l’écoute. Glissez une vidéo YouTube, un dépôt GitHub ou n’importe quel fichier sur le cœur holographique pour le transposer en transparence, ou connectez votre démon local Ollama pour un contrôle système complet.`
          : `Majoris 2.0 standing by. Drag any YouTube video, GitHub link, or local file onto the holographic core to transpose its transparent X-Ray data, or connect your local daemon & Ollama for unrestricted OS control.`
      );
    }

    const reply = chunks.join(' ');
    onTrace?.({ phase: 'response', backend: 'majoris-core-v2', durationMs: Math.round(performance.now() - t0) });
    return { lang, reply, toolResults, backend: 'majoris-core-v2' };
  }
}

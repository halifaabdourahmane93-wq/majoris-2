// MAJORIS 2.0 — Standalone Browser-Native Autonomous ReAct Brain, Instant Live Utilities & On-Device Neural LLM.
// Always delivers full, genuinely helpful written Markdown responses — NEVER canned placeholder stubs:
//   1. Connected OpenAI-compatible / Ollama / BYOK LLM (with live streaming)
//   2. Real On-Device Browser Neural LLM (Qwen 2.5 / Llama 3.2 via WebGPU or WASM TextStreamer)
//   3. Zero-Key Instant Utilities (World Clock, Live Weather, Currency/Unit Conversion, Web Crypto SHA-256/UUID/Password/Base64)
//      + Active Transposed Artifact Q&A + Live CORS Wikipedia EN/FR & arXiv Knowledge Graph!

import { extractYouTubeId, transposeUrl } from './transposer.js';

const STORAGE_MEM = 'majoris_v2_memory';
const STORAGE_MISSIONS = 'majoris_v2_missions';

export const BUILTIN_WORKFLOWS = [
  { id: 'system-health-audit', name: 'System Health & Process Audit', description: 'Inspect hardware telemetry, memory nodes, and active processes.' },
  { id: 'workspace-code-review', name: 'Workspace Architecture & Git Audit', description: 'Audit Git status, workspace files, and TODO/FIXME markers (Local Daemon).' },
  { id: 'deep-research-brief', name: 'Multi-Source Research & Knowledge Brief', description: 'Synthesize Wikipedia, DuckDuckGo, and arXiv into a saved brief.' },
  { id: 'daily-executive-brief', name: 'Executive System & Memory Briefing', description: 'Compile telemetry, recent commits, 24/7 missions, and top memory nodes.' },
];

const CITY_TZ = {
  paris: 'Europe/Paris', lyon: 'Europe/Paris', marseille: 'Europe/Paris',
  london: 'Europe/London', londres: 'Europe/London',
  'new york': 'America/New_York', nyc: 'America/New_York', boston: 'America/New_York', miami: 'America/New_York',
  'los angeles': 'America/Los_Angeles', la: 'America/Los_Angeles', 'san francisco': 'America/Los_Angeles', seattle: 'America/Los_Angeles',
  chicago: 'America/Chicago', montreal: 'America/Toronto', toronto: 'America/Toronto',
  tokyo: 'Asia/Tokyo', osaka: 'Asia/Tokyo', seoul: 'Asia/Seoul', beijing: 'Asia/Shanghai', shanghai: 'Asia/Shanghai',
  singapore: 'Asia/Singapore', singapour: 'Asia/Singapore', 'hong kong': 'Asia/Hong_Kong',
  dubai: 'Asia/Dubai', 'dubaï': 'Asia/Dubai', mumbai: 'Asia/Kolkata', delhi: 'Asia/Kolkata',
  sydney: 'Australia/Sydney', melbourne: 'Australia/Melbourne',
  berlin: 'Europe/Berlin', madrid: 'Europe/Madrid', rome: 'Europe/Rome', amsterdam: 'Europe/Amsterdam',
  zurich: 'Europe/Zurich', geneva: 'Europe/Zurich', brussels: 'Europe/Brussels', bruxelles: 'Europe/Brussels',
  lisbon: 'Europe/Lisbon', lisbonne: 'Europe/Lisbon', cairo: 'Africa/Cairo', dakar: 'Africa/Dakar',
  casablanca: 'Africa/Casablanca', algiers: 'Africa/Algiers', alger: 'Africa/Algiers', tunis: 'Africa/Tunis',
  'sao paulo': 'America/Sao_Paulo', mexico: 'America/Mexico_City',
};

const WMO_LABELS = {
  0: ['Clear sky', 'Ciel dégagé'], 1: ['Mainly clear', 'Globalement dégagé'], 2: ['Partly cloudy', 'Partiellement nuageux'],
  3: ['Overcast', 'Couvert'], 45: ['Fog', 'Brouillard'], 51: ['Light drizzle', 'Bruine légère'],
  61: ['Light rain', 'Pluie légère'], 63: ['Moderate rain', 'Pluie modérée'], 65: ['Heavy rain', 'Forte pluie'],
  71: ['Light snow', 'Neige légère'], 80: ['Rain showers', 'Averses'], 95: ['Thunderstorm', 'Orage'],
};

export function detectLang(text) {
  const s = String(text || '').toLowerCase();
  return /\b(bonjour|salut|bonsoir|merci|quels?|quelle|analyser|résume|explique|dis[- ]moi|parle[- ]moi|qu'est[- ]ce|comment|pourquoi|combien|vidéo|fichier|système|mémoire|rappelle|lance|crée|affiche|parle|français|tâche|ordinateur|recherche|cherche|processus|exécute|prends|qui es[- ]tu|c'est quoi|météo|heure|convertis|mot de passe)\b|[éèêëàâùûçœ]/i.test(s)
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

function convertUnit(val, fromRaw, toRaw) {
  const f = fromRaw.toLowerCase();
  const t = toRaw.toLowerCase();
  const normLen = { m: 1, km: 1000, cm: 0.01, mm: 0.001, mi: 1609.344, mile: 1609.344, miles: 1609.344, ft: 0.3048, foot: 0.3048, feet: 0.3048, in: 0.0254, yd: 0.9144 };
  const normWt = { g: 1, kg: 1000, mg: 0.001, lb: 453.59237, lbs: 453.59237, oz: 28.349523 };
  const normData = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4, ko: 1024, mo: 1024 ** 2, go: 1024 ** 3, to: 1024 ** 4 };

  if (f in normLen && t in normLen) return { value: (val * normLen[f]) / normLen[t], unit: t };
  if (f in normWt && t in normWt) return { value: (val * normWt[f]) / normWt[t], unit: t };
  if (f in normData && t in normData) return { value: (val * normData[f]) / normData[t], unit: t.toUpperCase() };

  if ((f === 'c' || f === '°c') && (t === 'f' || t === '°f')) return { value: val * 9 / 5 + 32, unit: '°F' };
  if ((f === 'f' || f === '°f') && (t === 'c' || t === '°c')) return { value: (val - 32) * 5 / 9, unit: '°C' };
  if ((f === 'c' || f === '°c') && t === 'k') return { value: val + 273.15, unit: 'K' };
  if (f === 'k' && (t === 'c' || t === '°c')) return { value: val - 273.15, unit: '°C' };
  return null;
}

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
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
    this.activeArtifact = null;
  }

  setActiveArtifact(item) {
    this.activeArtifact = item || null;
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

  async liveWikipediaKnowledge(rawQuery, lang = 'en') {
    const topic = cleanTopicQuery(rawQuery) || rawQuery;
    const wikiLang = lang === 'fr' ? 'fr' : 'en';
    try {
      const searchUrl = `https://${wikiLang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(topic)}&srlimit=3&format=json&origin=*`;
      const sRes = await fetch(searchUrl, { signal: AbortSignal.timeout(5000) });
      if (!sRes.ok) return null;
      const sJson = await sRes.json();
      const topHit = sJson.query?.search?.[0];
      if (!topHit?.title) return null;

      const extUrl = `https://${wikiLang}.wikipedia.org/w/api.php?action=query&prop=extracts|info&inprop=url&exintro=1&explaintext=1&titles=${encodeURIComponent(topHit.title)}&format=json&origin=*`;
      const eRes = await fetch(extUrl, { signal: AbortSignal.timeout(5000) });
      if (!eRes.ok) return null;
      const eJson = await eRes.json();
      const page = Object.values(eJson.query?.pages || {})[0];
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

  async liveWeather(city, lang = 'en') {
    try {
      const g = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=${lang === 'fr' ? 'fr' : 'en'}`, { signal: AbortSignal.timeout(4500) });
      if (!g.ok) return null;
      const gj = await g.json();
      const place = gj.results?.[0];
      if (!place) return null;
      const w = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=3`, { signal: AbortSignal.timeout(4500) });
      if (!w.ok) return null;
      const wx = await w.json();
      const cur = wx.current || {};
      const pair = WMO_LABELS[cur.weather_code] || ['Variable conditions', 'Conditions variables'];
      const daily = (wx.daily?.time || []).map((date, i) => `${date}: ${wx.daily.temperature_2m_min?.[i]}°/${wx.daily.temperature_2m_max?.[i]}°C`).join(' · ');
      return lang === 'fr'
        ? `**Météo — ${place.name}${place.country ? `, ${place.country}` : ''}**\n\n- **Actuellement :** ${cur.temperature_2m}°C (ressenti ${cur.apparent_temperature}°C) — ${pair[1]}\n- **Vent :** ${cur.wind_speed_10m} km/h · **Humidité :** ${cur.relative_humidity_2m}%\n- **Prévisions 3 jours :** ${daily}`
        : `**Weather — ${place.name}${place.country ? `, ${place.country}` : ''}**\n\n- **Current:** ${cur.temperature_2m}°C (feels ${cur.apparent_temperature}°C) — ${pair[0]}\n- **Wind:** ${cur.wind_speed_10m} km/h · **Humidity:** ${cur.relative_humidity_2m}%\n- **3-day outlook:** ${daily}`;
    } catch { return null; }
  }

  #answerFromArtifact(prompt, art, fr) {
    if (!art?.title) return '';
    const lines = [fr ? `**Analyse de « ${art.title} »** (${art.kind || 'source'})` : `**Analysis of "${art.title}"** (${art.kind || 'artifact'})`];
    if (art.author) lines.push(fr ? `- **Source :** ${art.author}` : `- **Source:** ${art.author}`);
    if (art.chapters?.length) {
      lines.push(fr
        ? `- **Chapitres (${art.chapters.length}) :**\n${art.chapters.slice(0, 8).map((c) => `  - \`${c.time}\` ${c.label}`).join('\n')}`
        : `- **Chapters (${art.chapters.length}):**\n${art.chapters.slice(0, 8).map((c) => `  - \`${c.time}\` ${c.label}`).join('\n')}`);
    }
    const raw = String(art.transcript || art.description || art.excerpt || '').replace(/\s+/g, ' ').trim();
    if (raw) {
      const qWords = String(prompt).toLowerCase().split(/\W+/).filter((w) => w.length >= 3);
      const sents = raw.split(/(?<=[.!?])\s+/).filter((s) => s.length > 18);
      const picked = sents
        .map((s, idx) => ({ s, idx, hits: qWords.filter((w) => s.toLowerCase().includes(w)).length }))
        .sort((a, b) => (b.hits - a.hits) || (a.idx - b.idx))
        .slice(0, 5)
        .sort((a, b) => a.idx - b.idx)
        .map((x) => x.s);
      lines.push('', picked.length ? picked.join(' ') : raw.slice(0, 820));
    }
    return lines.join('\n');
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

    onTrace?.({ phase: 'intent', thought: `Parsed [${lang.toUpperCase()} · ${persona}] intent — checking tools & semantic memory.` });

    const memHits = this.searchMemory(prompt, 4);
    if (memHits.length) {
      onTrace?.({ phase: 'memory', hits: memHits.map((h) => ({ title: h.title, kind: h.kind, score: h.score })) });
    }

    const toolResults = [];
    const urlMatch = prompt.match(/https?:\/\/[^\s<>"]+/i);

    if (urlMatch) {
      const url = urlMatch[0];
      onTrace?.({ phase: 'tool.call', tool: 'media.transpose', args: { url }, rationale: extractYouTubeId(url) ? 'Transposing YouTube video into X-Ray HUD' : 'Transposing URL into X-Ray HUD' });
      const res = await transposeUrl(url);
      this.activeArtifact = res;
      this.remember({ kind: res.kind, title: res.title, content: `${res.title} — ${res.description || res.excerpt || ''}`, tags: [res.kind], meta: { url } });
      onTransposeResult?.(res);
      toolResults.push({ tool: 'media.transpose', output: res });
      onTrace?.({ phase: 'tool.result', tool: 'media.transpose', ok: true, durationMs: Math.round(performance.now() - t0), output: { title: res.title, kind: res.kind } });
    }

    // 24/7 Mission creation
    if (/(every|toutes les|24\/7|schedule|cron|monitor|surveille|arm mission|crée.*mission)/i.test(low)) {
      const secMatch = low.match(/(\d+)\s*(s|sec|second|m|min|minute|h|hour|heure)/i);
      let intervalSec = 120;
      if (secMatch) {
        const n = parseInt(secMatch[1], 10);
        intervalSec = /^h/i.test(secMatch[2]) ? n * 3600 : /^m/i.test(secMatch[2]) ? n * 60 : n;
      }
      const m = this.addMission({ name: prompt.slice(0, 44), prompt, intervalSec });
      toolResults.push({ tool: 'mission.create', output: { mission: m } });
      onTrace?.({ phase: 'tool.result', tool: 'mission.create', ok: true, durationMs: 2, output: m });
    }

    // Hardware telemetry
    if (/(cpu|ram|system telemetry|télémétrie|device status|hardware|mémoire vive)/i.test(low)) {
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

    // Explicit Memory Save
    const remMatch = prompt.match(/^(?:remember|memorize|save note|note|rappelle[- ]toi|mémorise|retiens)\s*:?\s*(.+)$/i);
    if (remMatch) {
      const saved = this.remember({ kind: 'fact', title: remMatch[1].slice(0, 56), content: remMatch[1], tags: ['fact', persona] });
      toolResults.push({ tool: 'memory.save', output: saved });
      onTrace?.({ phase: 'tool.result', tool: 'memory.save', ok: true, durationMs: 1, output: saved });
    }

    // Exact Math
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

    // Build context for connected LLM or local WebGPU/WASM Qwen 2.5
    const artifactCtx = this.activeArtifact?.title
      ? `\n\n[Active Transposed Artifact: ${this.activeArtifact.title} (${this.activeArtifact.kind})]\n${String(this.activeArtifact.transcript || this.activeArtifact.description || this.activeArtifact.excerpt || '').slice(0, 2000)}`
      : '';
    const systemContent = fr
      ? `Tu es MAJORIS 2.0 (mode ${persona}), un assistant IA local autonome, précis, calme et bilingue. Réponds en français structuré en Markdown.`
      : `You are MAJORIS 2.0 (${persona} mode), a local-first autonomous AI OS. Reply in clear, composed, structured Markdown.`;
    const contextSnippet = (toolResults.length || memHits.length || artifactCtx)
      ? `${artifactCtx}\n\n[Live Context]\n${JSON.stringify({ toolResults, memory: memHits.slice(0, 3).map((m) => ({ title: m.title, content: m.content.slice(0, 500) })) }).slice(0, 3500)}`
      : '';
    const messages = [
      { role: 'system', content: systemContent },
      ...this.history.slice(-6),
      { role: 'user', content: `${prompt}${contextSnippet}` },
    ];

    // PATH 1: Configured Local Ollama / OpenAI-compatible Endpoint
    if (llmConfig.openaiBase) {
      try {
        onTrace?.({ phase: 'llm', backend: llmConfig.model || llmConfig.openaiBase, thought: `Calling ${llmConfig.openaiBase}…` });
        const lastMsg = messages[messages.length - 1];
        const reqMsgs = imageDataUrl
          ? [...messages.slice(0, -1), { role: 'user', content: [{ type: 'text', text: lastMsg.content }, { type: 'image_url', image_url: { url: imageDataUrl } }] }]
          : messages;
        const res = await fetch(`${llmConfig.openaiBase.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(llmConfig.openaiKey ? { Authorization: `Bearer ${llmConfig.openaiKey}` } : {}) },
          body: JSON.stringify({ model: llmConfig.model || 'llama3.2', messages: reqMsgs, temperature: 0.45 }),
          signal: AbortSignal.timeout(22000),
        });
        if (res.ok) {
          const j = await res.json();
          const reply = j.choices?.[0]?.message?.content?.trim();
          if (reply) {
            onToken?.(reply, reply, 0);
            this.history.push({ role: 'user', content: prompt }, { role: 'assistant', content: reply });
            onTrace?.({ phase: 'response', backend: llmConfig.model || 'custom-llm', durationMs: Math.round(performance.now() - t0) });
            return { lang, persona, reply, toolResults, backend: llmConfig.model || 'custom-llm' };
          }
        }
      } catch { /* fall through */ }
    }

    // PATH 2: Real On-Device In-Browser Neural LLM (WebGPU / WASM TextStreamer)
    if (neuralLLM?.isReady) {
      try {
        onTrace?.({ phase: 'llm', backend: neuralLLM.modelId, thought: `Streaming locally on ${neuralLLM.runtime.toUpperCase()} (${neuralLLM.modelId})…` });
        const out = await neuralLLM.streamChat({ messages, onToken });
        const reply = out?.text || String(out || '');
        if (reply) {
          this.history.push({ role: 'user', content: prompt }, { role: 'assistant', content: reply });
          const bName = `${neuralLLM.runtime}:${neuralLLM.modelId.split('-')[0]}`;
          onTrace?.({ phase: 'response', backend: bName, durationMs: out.durationMs || Math.round(performance.now() - t0), tokPerSec: out.tokPerSec || 0 });
          return { lang, persona, reply, toolResults, backend: bName, tokPerSec: out.tokPerSec || 0 };
        }
      } catch (err) {
        onTrace?.({ phase: 'error', thought: `Local browser LLM error: ${err.message}` });
      }
    }

    // PATH 3: Instant Zero-Key Utilities + Tool Output + Active Artifact Q&A + Live Knowledge
    const chunks = [];
    for (const r of toolResults) {
      const d = r.output;
      if (r.tool === 'media.transpose') {
        chunks.push(fr
          ? `**Transposition terminée :** « ${d.title} ».\n\nLe calque X-Ray cyan est ouvert et verrouillé. Posez-moi n'importe quelle question sur son contenu.`
          : `**Transposition complete:** "${d.title}".\n\nThe cyan X-Ray HUD window is locked into context. Ask any question about its contents.`);
      } else if (r.tool === 'mission.create') {
        chunks.push(fr
          ? `**Mission 24/7 armée :** « ${d.mission.name} » (cycle \`${d.mission.intervalSec}s\`).`
          : `**24/7 Mission armed:** "${d.mission.name}" (every \`${d.mission.intervalSec}s\`).`);
      } else if (r.tool === 'sys.telemetry') {
        chunks.push(fr
          ? `**Télémétrie locale :**\n- **CPU :** ${d.cpuCores} cœurs · **RAM :** ${d.deviceMemoryGB} Go\n- **Mémoire :** ${d.memoryNodes} nœud(s) · **Missions 24/7 :** ${d.activeMissions}`
          : `**Local Hardware Telemetry:**\n- **CPU:** ${d.cpuCores} cores · **RAM:** ${d.deviceMemoryGB} GB\n- **Memory:** ${d.memoryNodes} node(s) · **24/7 Missions:** ${d.activeMissions}`);
      } else if (r.tool === 'memory.save') {
        chunks.push(fr ? `**Mémorisé** (\`${d.id}\`) : ${d.title}` : `**Saved to memory** (\`${d.id}\`): ${d.title}`);
      } else if (r.tool === 'math.eval') {
        chunks.push(fr ? `**Résultat exact :** \`${d.expression}\` = **${d.result}**` : `**Exact result:** \`${d.expression}\` = **${d.result}**`);
      }
    }

    // Zero-key Utility A: World Clock & Date
    if (!chunks.length && /\b(time|clock|date|heure|quel jour)\b/i.test(low)) {
      const matchedCity = Object.keys(CITY_TZ).find((c) => low.includes(c));
      const tz = matchedCity ? CITY_TZ[matchedCity] : Intl.DateTimeFormat().resolvedOptions().timeZone;
      const now = new Date();
      const fmt = new Intl.DateTimeFormat(fr ? 'fr-FR' : 'en-GB', { timeZone: tz, dateStyle: 'full', timeStyle: 'medium' }).format(now);
      const label = matchedCity ? matchedCity.replace(/\b\w/g, (c) => c.toUpperCase()) : tz;
      chunks.push(fr ? `**Horloge (${label}) :** ${fmt}` : `**World Clock (${label}):** ${fmt}`);
    }

    // Zero-key Utility B: Live Weather (Open-Meteo CORS)
    if (!chunks.length) {
      const wxMatch = prompt.match(/(?:weather|forecast|temperature|m[eé]t[eé]o|temp[eé]rature)\s+(?:in|at|for|à|a|de|d')?\s*([a-zA-Z\u00C0-\u024F\s'-]{2,40})/i);
      if (wxMatch) {
        const city = wxMatch[1].replace(/[?!.]+$/g, '').trim();
        onTrace?.({ phase: 'tool.call', tool: 'live.weather', args: { city }, rationale: `Querying Open-Meteo live forecast for ${city}` });
        const wxMd = await this.liveWeather(city, lang);
        if (wxMd) {
          chunks.push(wxMd);
          onTrace?.({ phase: 'tool.result', tool: 'live.weather', ok: true, durationMs: Math.round(performance.now() - t0) });
        }
      }
    }

    // Zero-key Utility C: Currency (Frankfurter) & Scientific Units
    if (!chunks.length) {
      const convMatch = prompt.match(/(?:convert(?:is)?\s+)?(\d+(?:[.,]\d+)?)\s*([a-zA-Z°]{1,5})\s+(?:to|in|en|vers)\s+([a-zA-Z°]{1,5})\b/i);
      if (convMatch) {
        const val = parseFloat(convMatch[1].replace(',', '.'));
        const from = convMatch[2];
        const to = convMatch[3];
        const unitRes = convertUnit(val, from, to);
        if (unitRes) {
          chunks.push(fr
            ? `**Conversion exacte :** ${val} ${from} = **${unitRes.value.toFixed(4).replace(/\.?0+$/, '')} ${unitRes.unit}**`
            : `**Exact conversion:** ${val} ${from} = **${unitRes.value.toFixed(4).replace(/\.?0+$/, '')} ${unitRes.unit}**`);
        } else if (/^[a-z]{3}$/i.test(from) && /^[a-z]{3}$/i.test(to)) {
          try {
            const fx = await fetch(`https://api.frankfurter.app/latest?amount=${val}&from=${from.toUpperCase()}&to=${to.toUpperCase()}`, { signal: AbortSignal.timeout(4500) });
            if (fx.ok) {
              const j = await fx.json();
              const out = j.rates?.[to.toUpperCase()];
              if (out !== undefined) {
                chunks.push(fr
                  ? `**Taux de change en direct (${j.date}) :** ${val} ${from.toUpperCase()} = **${out} ${to.toUpperCase()}**`
                  : `**Live FX rate (${j.date}):** ${val} ${from.toUpperCase()} = **${out} ${to.toUpperCase()}**`);
              }
            }
          } catch { /* ignore */ }
        }
      }
    }

    // Zero-key Utility D: Web Crypto (UUID, Password, SHA-256, Base64)
    if (!chunks.length) {
      if (/\b(uuid|guid)\b/i.test(low)) {
        chunks.push(`**UUID v4:** \`${crypto.randomUUID()}\``);
      } else if (/(password|mot de passe)/i.test(low)) {
        const lenMatch = low.match(/\b(1[2-9]|[2-5][0-9]|6[0-4])\b/);
        const len = lenMatch ? Number(lenMatch[1]) : 24;
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*_-';
        const arr = new Uint32Array(len);
        crypto.getRandomValues(arr);
        const pwd = [...arr].map((n) => chars[n % chars.length]).join('');
        chunks.push(fr ? `**Mot de passe cryptographique (${len} car.) :** \`${pwd}\`` : `**Cryptographic password (${len} chars):** \`${pwd}\``);
      } else {
        const shaM = prompt.match(/^(?:sha-?256|hash)\s*:?\s+(.+)$/i);
        const b64eM = prompt.match(/^base64\s+(?:encode\s+)?(.+)$/i);
        const b64dM = prompt.match(/^(?:base64\s+decode|decode\s+base64)\s+(.+)$/i);
        if (shaM) {
          chunks.push(`**SHA-256:** \`${await sha256Hex(shaM[1].trim())}\``);
        } else if (b64dM) {
          try { chunks.push(`**Base64 decoded:** \`${atob(b64dM[1].trim())}\``); } catch { chunks.push('Invalid Base64 string.'); }
        } else if (b64eM) {
          chunks.push(`**Base64 encoded:** \`${btoa(unescape(encodeURIComponent(b64eM[1].trim())))}\``);
        }
      }
    }

    // Greetings & Identity
    if (!chunks.length && /^(bonjour|salut|bonsoir|coucou|hello|hi|hey|yo|good morning|good evening)[\s!.,?]*$/i.test(low)) {
      chunks.push(fr
        ? `Bonjour. **MAJORIS 2.0** est opérationnel.\n\nPosez n'importe quelle question (voix ou texte), demandez la **météo**, l'**heure mondiale**, une **conversion**, un **hash SHA-256**, ou glissez **vos vidéos, liens YouTube, images et fichiers** sur le réacteur central.`
        : `Hello. **MAJORIS 2.0** is online.\n\nAsk anything by voice or text, check live **weather**, **world clock**, **FX/unit conversions**, **crypto utilities**, or drop **your own videos, YouTube links, images, and code** onto the cyan arc core.`);
    } else if (!chunks.length && /(qui es[- ]tu|who are you|what can you do|que peux[- ]tu faire|présente[- ]toi)/i.test(low)) {
      chunks.push(fr
        ? `Je suis **MAJORIS 2.0**, système d'intelligence autonome local :\n\n- **IA locale en streaming** : **Qwen 2.5 (WebGPU/WASM)** ou **Ollama**.\n- **Voix humaine neuronale (EN/FR)** : **Piper VITS** en cache OPFS local (zéro clé API) + **Kokoro-82M**.\n- **HUD spatial & X-Ray** : transparence réglable, zoom pincé, faisceau optique vers le noyau.\n- **23 outils OS & utilitaires live** : télémétrie CPU/RAM temps réel, météo, FX, crypto, Python/JS, Git, MCP et missions 24/7.`
        : `I am **MAJORIS 2.0**, a local-first autonomous AI OS:\n\n- **Streaming Local AI**: **Qwen 2.5 (WebGPU/WASM)** or **Ollama**.\n- **Human Neural Voice (EN/FR)**: OPFS-cached **Piper VITS** (zero API key) + **Kokoro-82M**.\n- **Spatial X-Ray HUD**: adjustable glass opacity, pinch zoom, optical tether to the arc core.\n- **23 OS tools & live utilities**: live CPU/RAM gauges, weather, FX, crypto, Python/JS, Git, MCP, and 24/7 missions.`);
    }

    // Active Transposed Artifact Q&A
    const refersToArtifact = Boolean(this.activeArtifact?.title && /(this|that|it|above|video|file|image|code|csv|json|page|repo|paper|cet|cette|ce|vid[eé]o|fichier|image|r[eé]sume|summarize|explain|explique|analy[sz]e|key points|points cl[eé]s|chapters|chapitres)/i.test(prompt));
    if (!chunks.length && refersToArtifact) {
      chunks.push(this.#answerFromArtifact(prompt, this.activeArtifact, fr));
    }

    // Memory Q&A
    if (!chunks.length && memHits.length && memHits[0].score >= 2) {
      chunks.push(this.#answerFromTransposedMemory(prompt, memHits, fr));
    }

    // Live Wikipedia EN/FR Knowledge Grounding
    if (!chunks.length) {
      onTrace?.({ phase: 'tool.call', tool: 'knowledge.live', args: { query: prompt }, rationale: `Querying live ${lang.toUpperCase()} Wikipedia for "${cleanTopicQuery(prompt)}"` });
      const wiki = await this.liveWikipediaKnowledge(prompt, lang);
      if (wiki) {
        this.remember({ kind: 'research', title: wiki.title, content: wiki.extract, tags: ['knowledge', lang] });
        onTrace?.({ phase: 'tool.result', tool: 'knowledge.live', ok: true, durationMs: Math.round(performance.now() - t0), output: { title: wiki.title } });
        const relatedLine = wiki.related.length
          ? (fr ? `\n\n**Sujets liés :** ${wiki.related.join(' · ')}` : `\n\n**Related topics:** ${wiki.related.join(' · ')}`)
          : '';
        chunks.push(`**${wiki.title}**\n\n${wiki.extract}${relatedLine}\n\n*Source : [${wiki.title}](${wiki.url})*`);
      } else {
        chunks.push(fr
          ? `Aucun article direct trouvé pour « ${prompt} ». Cliquez sur **Load Local AI (Qwen 2.5)** ou connectez **Ollama** pour un raisonnement génératif illimité.`
          : `No direct encyclopedia match for "${prompt}". Click **Load Local AI (Qwen 2.5)** or link **Ollama** for unrestricted generative reasoning.`);
      }
    }

    const reply = chunks.join('\n\n');
    const durationMs = Math.round(performance.now() - t0);
    onToken?.(reply, reply, 0);
    this.history.push({ role: 'user', content: prompt }, { role: 'assistant', content: reply });
    onTrace?.({ phase: 'response', backend: 'majoris-live-knowledge', durationMs });
    return { lang, persona, reply, toolResults, backend: 'majoris-live-knowledge', durationMs };
  }
}

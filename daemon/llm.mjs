// MAJORIS 2.0 — Universal Local-First Intelligence & Multimodal Vision Router.
// Priority order:
//   1. Local Ollama (auto-detected on http://127.0.0.1:11434 — supports vision models like llama3.2-vision / llava / qwen2.5vl)
//   2. Any Local or Remote OpenAI-Compatible Endpoint (LM Studio, llama.cpp, vLLM, LocalAI, BYOK)
//   3. Built-In Zero-Dependency Bilingual (EN/FR) Autonomous Synthesizer (works 100% offline)

export const PERSONAS = {
  core: {
    label: 'Executive Core',
    en: 'You are MAJORIS 2.0, an executive local-first autonomous operating intelligence. Be composed, crisp, natural in tone, transparent, and strictly grounded in live tool results and local semantic memory.',
    fr: 'Tu es MAJORIS 2.0, une intelligence autonome locale de niveau professionnel. Sois calme, naturel, précis, transparent et strictement ancré dans les résultats d’outils et la mémoire sémantique locale.',
  },
  architect: {
    label: 'Systems Architect',
    en: 'You are MAJORIS 2.0 in Systems Architect mode. Focus on code architecture, performance bottlenecks, Git changes, security posture, and concrete engineering insights.',
    fr: 'Tu es MAJORIS 2.0 en mode Architecte Systèmes. Concentre-toi sur l’architecture logicielle, le code, Git, la sécurité et des recommandations techniques précises.',
  },
  researcher: {
    label: 'Deep Researcher',
    en: 'You are MAJORIS 2.0 in Deep Researcher mode. Synthesize academic papers, YouTube talks, Wikipedia, and primary web sources with clear structured takeaways and citations.',
    fr: 'Tu es MAJORIS 2.0 en mode Chercheur. Synthétise articles scientifiques, vidéos YouTube et sources web avec structure, rigueur et citations.',
  },
  sentinel: {
    label: '24/7 Sentinel',
    en: 'You are MAJORIS 2.0 in 24/7 Sentinel mode. Monitor host telemetry, processes, anomalies, and scheduled background missions with concise operational clarity.',
    fr: 'Tu es MAJORIS 2.0 en mode Sentinelle 24/7. Surveille la télémétrie, les processus et les missions autonomes avec une clarté opérationnelle immédiate.',
  },
};

export function detectLanguage(text) {
  const s = String(text || '').toLowerCase();
  const frHints = /\b(bonjour|salut|merci|quels?|quelle|analyser|résume|vidéo|fichier|système|mémoire|rappelle|lance|crée|affiche|parle|français|comment|pourquoi|combien|tâche|ordinateur|recherche|cherche|processus|exécute|prends)\b|[éèêëàâùûçœ]/i;
  return frHints.test(s) ? 'fr' : 'en';
}

export class IntelligenceRouter {
  constructor(config = {}) {
    this.ollamaUrl = config.ollamaUrl || process.env.MAJORIS_OLLAMA_URL || 'http://127.0.0.1:11434';
    this.openaiBase = config.openaiBase || process.env.MAJORIS_OPENAI_BASE || '';
    this.openaiKey = config.openaiKey || process.env.OPENAI_API_KEY || '';
    this.model = config.model || process.env.MAJORIS_MODEL || 'auto';
    this.detectedOllama = [];
    this._probeCache = null;
    this._probeAt = 0;
  }

  async probeLocalModels({ force = false } = {}) {
    const now = Date.now();
    if (!force && this._probeCache && now - this._probeAt < 25_000) return this._probeCache;
    try {
      const res = await fetch(`${this.ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(450) });
      if (res.ok) {
        const j = await res.json();
        this.detectedOllama = (j.models || []).map((m) => m.name);
        this._probeCache = { provider: 'ollama', url: this.ollamaUrl, models: this.detectedOllama };
        this._probeAt = now;
        return this._probeCache;
      }
    } catch { /* Ollama not running locally */ }
    this._probeCache = { provider: 'majoris-core-v2', url: 'embedded', models: ['majoris-core-v2 (built-in)'] };
    this._probeAt = now;
    return this._probeCache;
  }

  #buildArtifactSummary(activeArtifact) {
    if (!activeArtifact || !activeArtifact.title) return '';
    const bits = [
      `Title: ${activeArtifact.title}`,
      activeArtifact.kind ? `Type: ${activeArtifact.kind}` : '',
      activeArtifact.author ? `Source: ${activeArtifact.author}` : '',
      activeArtifact.chapters?.length
        ? `Chapters: ${activeArtifact.chapters.slice(0, 10).map((c) => `${c.time} ${c.label}`).join('; ')}`
        : '',
      activeArtifact.transcript
        ? `Transcript:\n${String(activeArtifact.transcript).slice(0, 1800)}`
        : (activeArtifact.description || activeArtifact.excerpt)
          ? `Content:\n${String(activeArtifact.description || activeArtifact.excerpt).slice(0, 1800)}`
          : '',
    ].filter(Boolean);
    return bits.join('\n').slice(0, 2400);
  }

  async synthesize(opts) {
    return this.synthesizeStream(opts);
  }

  async synthesizeStream({ prompt, lang, persona = 'core', toolResults = [], memoryHits = [], imageDataUrl = '', activeArtifact = null, overrideConfig = {}, onToken = null }) {
    const modelPref = overrideConfig.model || this.model;
    const ollamaUrl = overrideConfig.ollamaUrl || this.ollamaUrl;
    const openaiBase = overrideConfig.openaiBase || this.openaiBase;
    const openaiKey = overrideConfig.openaiKey || this.openaiKey;

    const pDef = PERSONAS[persona] || PERSONAS.core;
    const systemPrompt = lang === 'fr' ? pDef.fr : pDef.en;

    const artifactSummary = this.#buildArtifactSummary(activeArtifact);
    const contextObj = {
      toolResults,
      memoryHits: memoryHits.slice(0, 4),
      ...(artifactSummary ? { activeArtifact: artifactSummary } : {}),
    };
    const contextBlock = JSON.stringify(contextObj, null, 2).slice(0, 8000);
    const fullUser = `User request: ${prompt}\n\nLive Glass-Box Execution Data:\n${contextBlock}`;

    // 1. OpenAI-compatible endpoint (SSE live streaming — supports Vision)
    if (openaiBase && (openaiKey || openaiBase.includes('localhost') || openaiBase.includes('127.0.0.1'))) {
      try {
        const userContent = imageDataUrl
          ? [{ type: 'text', text: fullUser }, { type: 'image_url', image_url: { url: imageDataUrl } }]
          : fullUser;
        const res = await fetch(`${openaiBase.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(openaiKey ? { Authorization: `Bearer ${openaiKey}` } : {}),
          },
          body: JSON.stringify({
            model: modelPref === 'auto' ? 'gpt-4o-mini' : modelPref,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userContent },
            ],
            temperature: 0.35,
            stream: Boolean(onToken),
          }),
          signal: AbortSignal.timeout(24000),
        });
        if (res.ok) {
          if (onToken && res.body) {
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buf = '';
            let full = '';
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              buf += decoder.decode(value, { stream: true });
              const lines = buf.split('\n');
              buf = lines.pop() || '';
              for (const line of lines) {
                const t = line.trim();
                if (!t.startsWith('data:')) continue;
                const payload = t.slice(5).trim();
                if (payload === '[DONE]') continue;
                try {
                  const j = JSON.parse(payload);
                  const delta = j.choices?.[0]?.delta?.content || '';
                  if (delta) {
                    full += delta;
                    onToken(delta, full);
                  }
                } catch { /* ignore partial chunk */ }
              }
            }
            if (full.trim()) return { text: full.trim(), backend: `openai-compat:${modelPref}` };
          } else {
            const j = await res.json();
            const text = j.choices?.[0]?.message?.content?.trim();
            if (text) {
              onToken?.(text, text);
              return { text, backend: `openai-compat:${modelPref}` };
            }
          }
        }
      } catch { /* fall through cleanly */ }
    }

    // 2. Local Ollama (NDJSON live streaming — supports vision models)
    if (this.detectedOllama.length > 0 || (modelPref !== 'auto' && modelPref !== 'majoris-core-v2')) {
      const visionCandidate = imageDataUrl
        ? this.detectedOllama.find((m) => /vision|llava|vl|minicpm/i.test(m))
        : null;
      const targetModel = visionCandidate || (modelPref === 'auto' ? this.detectedOllama[0] : modelPref);
      if (targetModel) {
        try {
          const b64 = imageDataUrl ? imageDataUrl.replace(/^data:image\/[a-z+]+;base64,/i, '') : null;
          const res = await fetch(`${ollamaUrl}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: targetModel,
              stream: Boolean(onToken),
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: fullUser, ...(b64 ? { images: [b64] } : {}) },
              ],
            }),
            signal: AbortSignal.timeout(28000),
          });
          if (res.ok) {
            if (onToken && res.body) {
              const reader = res.body.getReader();
              const decoder = new TextDecoder();
              let buf = '';
              let full = '';
              while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                buf += decoder.decode(value, { stream: true });
                const lines = buf.split('\n');
                buf = lines.pop() || '';
                for (const line of lines) {
                  if (!line.trim()) continue;
                  try {
                    const j = JSON.parse(line);
                    const delta = j.message?.content || '';
                    if (delta) {
                      full += delta;
                      onToken(delta, full);
                    }
                  } catch { /* ignore partial */ }
                }
              }
              if (full.trim()) return { text: full.trim(), backend: `ollama:${targetModel}` };
            } else {
              const j = await res.json();
              const text = j.message?.content?.trim();
              if (text) {
                onToken?.(text, text);
                return { text, backend: `ollama:${targetModel}` };
              }
            }
          }
        } catch { /* fall through cleanly */ }
      }
    }

    // 3. Built-in Zero-Dependency Bilingual Autonomous Synthesizer
    const text = this.#synthesizeBuiltin({ prompt, lang, toolResults, memoryHits, imageDataUrl, activeArtifact });
    onToken?.(text, text);
    return { text, backend: 'majoris-core-v2' };
  }

  #synthesizeBuiltin({ prompt, lang, toolResults, memoryHits, imageDataUrl, activeArtifact }) {
    const fr = lang === 'fr';
    const parts = [];

    for (const r of toolResults) {
      const d = r.output || {};
      if (!r.ok) {
        parts.push(fr ? `Erreur sur ${r.tool} : ${r.error}.` : `Tool ${r.tool} reported an error: ${r.error}.`);
        continue;
      }
      if (r.tool === 'sys.telemetry') {
        const diskStr = d.disk ? (fr ? `, disque ${d.disk.used}/${d.disk.size} (${d.disk.pct})` : `, disk ${d.disk.used}/${d.disk.size} (${d.disk.pct})`) : '';
        parts.push(
          fr
            ? `Télémétrie locale sur ${d.hostname} (${d.platform}) : CPU ${d.cpuPct ?? 0}% (${d.cpuCores} cœurs, charge ${d.loadAvg1m}), RAM ${d.memoryUsedGB}/${d.memoryTotalGB} Go (${d.memoryPct}%)${diskStr}, actif depuis ${d.uptimeMinutes} min.`
            : `Host telemetry on ${d.hostname} (${d.platform}): CPU ${d.cpuPct ?? 0}% (${d.cpuCores} cores, load ${d.loadAvg1m}), RAM ${d.memoryUsedGB}/${d.memoryTotalGB} GB (${d.memoryPct}%)${diskStr}, uptime ${d.uptimeMinutes} min.`
        );
      } else if (r.tool === 'live.weather') {
        const forecastLine = (d.forecast || []).map((f) => `${f.date}: ${f.minC}°/${f.maxC}°C`).join(' · ');
        parts.push(
          fr
            ? `**Météo — ${d.city}${d.country ? `, ${d.country}` : ''}**\n\n- **Actuellement :** ${d.tempC}°C (ressenti ${d.feelsC}°C) — ${d.condition}\n- **Vent :** ${d.windKmh} km/h · **Humidité :** ${d.humidityPct}%\n${forecastLine ? `- **Prévisions 3 jours :** ${forecastLine}` : ''}`
            : `**Weather — ${d.city}${d.country ? `, ${d.country}` : ''}**\n\n- **Current:** ${d.tempC}°C (feels ${d.feelsC}°C) — ${d.condition}\n- **Wind:** ${d.windKmh} km/h · **Humidity:** ${d.humidityPct}%\n${forecastLine ? `- **3-day outlook:** ${forecastLine}` : ''}`
        );
      } else if (r.tool === 'sys.processes') {
        const top = (d.processes || []).slice(0, 4).map((p) => `${p.command} (${p.cpuPct}% CPU)`).join(', ');
        parts.push(fr ? `Processus principaux actifs : ${top}.` : `Top active processes: ${top}.`);
      } else if (r.tool === 'git.status') {
        parts.push(
          d.isGitRepo === false
            ? (fr ? `Aucun dépôt Git détecté dans cet espace.` : `No Git repository detected in the current workspace.`)
            : (fr
              ? `Branche Git « ${d.branch} » : ${d.clean ? 'propre' : `${d.changeCount} modification(s) en cours`}.`
              : `Git branch "${d.branch}": ${d.clean ? 'working tree clean' : `${d.changeCount} uncommitted change(s)`}.`)
        );
      } else if (r.tool === 'git.log') {
        const latest = (d.commits || []).slice(0, 3).map((c) => `${c.hash} (${c.subject})`).join(' · ');
        parts.push(fr ? `Derniers commits : ${latest || 'aucun'}.` : `Recent commits: ${latest || 'none'}.`);
      } else if (r.tool === 'code.run') {
        const out = (d.stdout || d.stderr || '').split('\n').slice(0, 4).join(' | ');
        parts.push(
          fr
            ? `Exécution ${d.language} terminée (${d.durationMs} ms, code ${d.exitCode}) : ${out || 'aucune sortie'}.`
            : `Executed ${d.language} snippet (${d.durationMs} ms, exit ${d.exitCode}): ${out || 'no output'}.`
        );
      } else if (r.tool === 'web.search') {
        const rawList = d.findings || [];
        const seen = new Set();
        const list = rawList.filter((f) => {
          const k = String(f.title || '').toLowerCase().trim();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        const cleanClip = (s, max) => {
          const str = String(s || '').trim();
          if (str.length <= max) return str;
          const cut = str.slice(0, max);
          const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
          return lastStop > max * 0.55 ? cut.slice(0, lastStop + 1) : `${cut.replace(/\s+\S*$/, '')}…`;
        };
        if (list.length) {
          const primary = list[0];
          const extras = list.slice(1).map((f) => `- **${f.source} — ${f.title}** : ${cleanClip(f.snippet, 220)}`).join('\n');
          const linkLine = primary.url ? `\n\n*Source : [${primary.title}](${primary.url})*` : '';
          parts.push(`**${primary.title}**\n\n${cleanClip(primary.snippet, 920)}${extras ? `\n\n${extras}` : ''}${linkLine}`);
        } else {
          parts.push(
            fr
              ? `Aucune source web directe trouvée pour « ${d.query} ». Activez le **Cerveau Neural Local (Qwen 2.5)** ou connectez **Ollama** pour un raisonnement génératif complet.`
              : `No direct web encyclopedia match found for "${d.query}". Activate the **Local Neural Brain (Qwen 2.5)** or connect **Ollama** for full generative reasoning.`
          );
        }
      } else if (r.tool === 'media.transpose') {
        if (d.kind === 'youtube') {
          const chNote = d.chapters?.length
            ? (fr ? ` ${d.chapters.length} chapitres extraits.` : ` Extracted ${d.chapters.length} chapters.`)
            : '';
          parts.push(
            fr
              ? `**Vidéo YouTube transposée :** « ${d.title} » par ${d.author}.${chNote}\n\nLes données transparentes sont indexées et prêtes pour vos questions.`
              : `**Transposed YouTube video:** "${d.title}" by ${d.author}.${chNote}\n\nTransparent data is indexed and ready for questions.`
          );
        } else if (d.kind === 'arxiv') {
          parts.push(
            fr
              ? `**Article arXiv transposé :** « ${d.title} » (${d.author}, ${d.published}).\n\n${(d.description || '').slice(0, 420)}`
              : `**Transposed arXiv paper:** "${d.title}" (${d.author}, ${d.published}).\n\n${(d.description || '').slice(0, 420)}`
          );
        } else if (d.kind === 'github') {
          parts.push(
            fr
              ? `**Dépôt GitHub transposé :** ${d.title} (${d.stats?.language || 'Multi'}, ${d.stats?.stars ?? 0} étoiles).\n\n${d.description || ''}`
              : `**Transposed GitHub repository:** ${d.title} (${d.stats?.language || 'Multi'}, ${d.stats?.stars ?? 0} stars).\n\n${d.description || ''}`
          );
        } else {
          parts.push(
            fr
              ? `**Source transposée :** « ${d.title} » (${d.wordCount || 0} mots) indexée en mémoire (\`${d.memoryId}\`).`
              : `**Transposed source:** "${d.title}" (${d.wordCount || 0} words) indexed into semantic memory (\`${d.memoryId}\`).`
          );
        }
      } else if (r.tool === 'fs.search') {
        const preview = (d.matches || []).slice(0, 6).map((m) => `- \`${m.file}:${m.line}\` — ${m.preview}`).join('\n');
        parts.push(
          fr
            ? `**Recherche dans le code (« ${d.query} ») :** ${d.matchCount} correspondance(s).\n${preview}`
            : `**Workspace search ("${d.query}"):** ${d.matchCount} match(es).\n${preview}`
        );
      } else if (r.tool === 'fs.list') {
        const names = (d.entries || []).slice(0, 12).map((e) => `\`${e.name}${e.type === 'dir' ? '/' : ''}\``).join(', ');
        parts.push(
          fr
            ? `**${d.count} éléments dans \`${d.path}\` :** ${names}${d.count > 12 ? '…' : ''}`
            : `**${d.count} entries in \`${d.path}\`:** ${names}${d.count > 12 ? '…' : ''}`
        );
      } else if (r.tool === 'fs.read') {
        parts.push(
          fr
            ? `**Fichier chargé :** \`${d.path}\` (${d.lines} lignes, ${d.bytes} octets).`
            : `**Loaded file:** \`${d.path}\` (${d.lines} lines, ${d.bytes} bytes).`
        );
      } else if (r.tool === 'notes.create') {
        parts.push(fr ? `**Note Markdown enregistrée :** \`${d.fileName}\`.` : `**Saved Markdown note:** \`${d.fileName}\`.`);
      } else if (r.tool === 'notes.list') {
        parts.push(fr ? `**${d.count} note(s)** dans votre coffre Markdown local.` : `**${d.count} note(s)** stored in your local Markdown vault.`);
      } else if (r.tool === 'workflow.run') {
        parts.push(
          fr
            ? `**Playbook « ${d.name} » exécuté** (${d.stepsExecuted} étapes autonomes complétées).`
            : `**Playbook "${d.name}" completed** (${d.stepsExecuted} autonomous steps executed).`
        );
      } else if (r.tool === 'shell.exec') {
        const out = (d.stdout || d.stderr || '').trim().slice(0, 600);
        parts.push(
          fr
            ? `**Commande exécutée** (code ${d.exitCode}, ${d.durationMs} ms) :\n\`\`\`\n${out || '(aucune sortie)'}\n\`\`\``
            : `**Command completed** (exit ${d.exitCode}, ${d.durationMs} ms):\n\`\`\`\n${out || '(no output)'}\n\`\`\``
        );
      } else if (r.tool === 'math.eval') {
        parts.push(fr ? `**Résultat exact :** \`${d.expression}\` = **${d.result}**` : `**Exact result:** \`${d.expression}\` = **${d.result}**`);
      } else if (r.tool === 'memory.save') {
        parts.push(fr ? `**Mémorisé localement** (\`${d.id}\`) : ${d.title}` : `**Committed to local memory** (\`${d.id}\`): ${d.title}`);
      } else if (r.tool === 'mission.create') {
        parts.push(
          fr
            ? `**Mission autonome 24/7 armée :** « ${d.mission.name} » toutes les \`${d.mission.intervalSec}s\`.`
            : `**24/7 autonomous mission armed:** "${d.mission.name}" every \`${d.mission.intervalSec}s\`.`
        );
      } else if (r.tool === 'mission.list') {
        parts.push(
          fr
            ? `**${d.missions.length} mission(s) 24/7** active(s) dans le démon local.`
            : `**${d.missions.length} autonomous 24/7 mission(s)** registered in the local daemon.`
        );
      }
    }

    if (!parts.length && activeArtifact && activeArtifact.title) {
      const a = activeArtifact;
      const lines = [fr ? `**Analyse de « ${a.title} »** (${a.kind || 'source'})` : `**Analysis of "${a.title}"** (${a.kind || 'artifact'})`];
      if (a.author) lines.push(fr ? `- **Source :** ${a.author}` : `- **Source:** ${a.author}`);
      if (a.chapters?.length) {
        lines.push(
          fr
            ? `- **Chapitres (${a.chapters.length}) :**\n${a.chapters.slice(0, 8).map((c) => `  - \`${c.time}\` ${c.label}`).join('\n')}`
            : `- **Chapters (${a.chapters.length}):**\n${a.chapters.slice(0, 8).map((c) => `  - \`${c.time}\` ${c.label}`).join('\n')}`
        );
      }
      const rawText = String(a.transcript || a.description || a.excerpt || '').replace(/\s+/g, ' ').trim();
      if (rawText) {
        const qWords = String(prompt || '').toLowerCase().split(/\W+/).filter((w) => w.length >= 3);
        const sents = rawText.split(/(?<=[.!?])\s+/).filter((s) => s.length > 18);
        const ranked = sents
          .map((s, idx) => ({ s, idx, hits: qWords.filter((w) => s.toLowerCase().includes(w)).length }))
          .sort((x, y) => (y.hits - x.hits) || (x.idx - y.idx))
          .slice(0, 5)
          .sort((x, y) => x.idx - y.idx)
          .map((x) => x.s);
        lines.push('', ranked.length ? ranked.join(' ') : rawText.slice(0, 850));
      }
      parts.push(lines.join('\n'));
    }

    if (!parts.length && imageDataUrl) {
      parts.push(
        fr
          ? `**Capture visuelle verrouillée.** Connectez un modèle vision local Ollama (\`llama3.2-vision\`, \`qwen2.5vl\` ou \`llava\`) ou un endpoint multimodal dans *Link* pour une interprétation visuelle approfondie.`
          : `**Visual frame locked.** Connect a local Ollama vision model (\`llama3.2-vision\`, \`qwen2.5vl\`, or \`llava\`) or a multimodal endpoint in *Link* for deep visual reasoning.`
      );
    }

    if (!parts.length && memoryHits.length > 0) {
      const top = memoryHits[0];
      const snippet = (top.content || '').replace(/\s+/g, ' ').slice(0, 520);
      parts.push(
        fr
          ? `**Mémoire sémantique locale (« ${top.title} ») :**\n\n${snippet}`
          : `**From local semantic memory ("${top.title}"):**\n\n${snippet}`
      );
    }

    if (!parts.length) {
      return fr
        ? `Bonjour. Je suis **MAJORIS 2.0**, votre système d'intelligence autonome local.\n\nPosez n'importe quelle question, déposez **vos propres vidéos, liens YouTube, images ou fichiers** sur le noyau central, exécutez du Python/shell ou activez le **Cerveau Neural Local (Qwen 2.5)** / **Ollama** pour un raisonnement génératif illimité.`
        : `Hello. I am **MAJORIS 2.0**, your local-first autonomous intelligence OS.\n\nAsk any question, drop **your own videos, YouTube links, images, or files** onto the central core, execute Python/shell tools, or activate the **Local Neural Brain (Qwen 2.5)** / **Ollama** for unrestricted local reasoning.`;
    }
    return parts.join('\n\n');
  }
}

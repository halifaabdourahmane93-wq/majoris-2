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
  }

  async probeLocalModels() {
    try {
      const res = await fetch(`${this.ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(1200) });
      if (res.ok) {
        const j = await res.json();
        this.detectedOllama = (j.models || []).map((m) => m.name);
        return { provider: 'ollama', url: this.ollamaUrl, models: this.detectedOllama };
      }
    } catch { /* Ollama not running locally */ }
    return { provider: 'majoris-core-v2', url: 'embedded', models: ['majoris-core-v2 (built-in)'] };
  }

  async synthesize({ prompt, lang, persona = 'core', toolResults = [], memoryHits = [], imageDataUrl = '', overrideConfig = {} }) {
    const modelPref = overrideConfig.model || this.model;
    const ollamaUrl = overrideConfig.ollamaUrl || this.ollamaUrl;
    const openaiBase = overrideConfig.openaiBase || this.openaiBase;
    const openaiKey = overrideConfig.openaiKey || this.openaiKey;

    const pDef = PERSONAS[persona] || PERSONAS.core;
    const systemPrompt = lang === 'fr' ? pDef.fr : pDef.en;

    const contextBlock = JSON.stringify({ toolResults, memoryHits: memoryHits.slice(0, 4) }, null, 2).slice(0, 7500);
    const fullUser = `User request: ${prompt}\n\nLive Glass-Box Execution Data:\n${contextBlock}`;

    // 1. OpenAI-compatible endpoint (LM Studio / vLLM / OpenAI BYOK — supports Vision if imageDataUrl supplied)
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
          }),
          signal: AbortSignal.timeout(20000),
        });
        if (res.ok) {
          const j = await res.json();
          const text = j.choices?.[0]?.message?.content?.trim();
          if (text) return { text, backend: `openai-compat:${modelPref}` };
        }
      } catch { /* fall through cleanly */ }
    }

    // 2. Local Ollama (supports multimodal vision when llama3.2-vision / llava / qwen2.5vl is installed)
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
              stream: false,
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: fullUser, ...(b64 ? { images: [b64] } : {}) },
              ],
            }),
            signal: AbortSignal.timeout(24000),
          });
          if (res.ok) {
            const j = await res.json();
            const text = j.message?.content?.trim();
            if (text) return { text, backend: `ollama:${targetModel}` };
          }
        } catch { /* fall through cleanly */ }
      }
    }

    // 3. Built-in Zero-Dependency Bilingual Autonomous Synthesizer
    return {
      text: this.#synthesizeBuiltin({ prompt, lang, toolResults, memoryHits, imageDataUrl }),
      backend: 'majoris-core-v2',
    };
  }

  #synthesizeBuiltin({ prompt, lang, toolResults, memoryHits, imageDataUrl }) {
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
            ? `Télémétrie locale sur ${d.hostname} (${d.platform}) : ${d.cpuCores} cœurs CPU (charge ${d.loadAvg1m}), RAM ${d.memoryUsedGB}/${d.memoryTotalGB} Go (${d.memoryPct}%)${diskStr}, actif depuis ${d.uptimeMinutes} min.`
            : `Host telemetry on ${d.hostname} (${d.platform}): ${d.cpuCores} CPU cores (load ${d.loadAvg1m}), RAM ${d.memoryUsedGB}/${d.memoryTotalGB} GB (${d.memoryPct}%)${diskStr}, uptime ${d.uptimeMinutes} min.`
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
        const first = d.findings?.[0];
        parts.push(
          first
            ? (fr
              ? `Recherche multi-sources sur « ${d.query} » (${d.findingCount} sources indexées) : ${first.snippet.slice(0, 260)}`
              : `Multi-source research on "${d.query}" (${d.findingCount} sources indexed): ${first.snippet.slice(0, 260)}`)
            : (fr ? `Recherche sur « ${d.query} » enregistrée en mémoire locale.` : `Research query "${d.query}" recorded in local memory.`)
        );
      } else if (r.tool === 'media.transpose') {
        if (d.kind === 'youtube') {
          const chNote = d.chapters?.length
            ? (fr ? ` ${d.chapters.length} chapitres extraits.` : ` Extracted ${d.chapters.length} chapters.`)
            : '';
          parts.push(
            fr
              ? `Vidéo YouTube transposée : « ${d.title} » par ${d.author}.${chNote} Les données transparentes sont prêtes pour vos questions.`
              : `Transposed YouTube video "${d.title}" by ${d.author}.${chNote} Transparent data is indexed and ready for questions.`
          );
        } else if (d.kind === 'arxiv') {
          parts.push(
            fr
              ? `Article arXiv transposé : « ${d.title} » (${d.author}, ${d.published}). Résumé indexé en mémoire locale.`
              : `Transposed arXiv paper "${d.title}" (${d.author}, ${d.published}). Abstract indexed into local memory.`
          );
        } else if (d.kind === 'github') {
          parts.push(
            fr
              ? `Dépôt GitHub transposé : ${d.title} (${d.stats?.language || 'Multi'}, ${d.stats?.stars ?? 0} étoiles).`
              : `Transposed GitHub repository ${d.title} (${d.stats?.language || 'Multi'}, ${d.stats?.stars ?? 0} stars).`
          );
        } else {
          parts.push(
            fr
              ? `Source transposée : « ${d.title} » (${d.wordCount || 0} mots) indexée en mémoire (${d.memoryId}).`
              : `Transposed "${d.title}" (${d.wordCount || 0} words) and indexed it into semantic memory (${d.memoryId}).`
          );
        }
      } else if (r.tool === 'fs.search') {
        parts.push(
          fr
            ? `Recherche dans le code (« ${d.query} ») : ${d.matchCount} correspondance(s) trouvée(s).`
            : `Workspace search for "${d.query}" found ${d.matchCount} match(es).`
        );
      } else if (r.tool === 'fs.list') {
        const names = (d.entries || []).slice(0, 8).map((e) => e.name).join(', ');
        parts.push(
          fr
            ? `${d.count} éléments dans ${d.path} : ${names}${d.count > 8 ? '…' : ''}.`
            : `Found ${d.count} entries in ${d.path}: ${names}${d.count > 8 ? '…' : ''}.`
        );
      } else if (r.tool === 'fs.read') {
        parts.push(
          fr
            ? `Fichier chargé : ${d.path} (${d.lines} lignes, ${d.bytes} octets).`
            : `Loaded ${d.path} (${d.lines} lines, ${d.bytes} bytes).`
        );
      } else if (r.tool === 'notes.create') {
        parts.push(fr ? `Note Markdown enregistrée dans le coffre local : ${d.fileName}.` : `Saved Markdown note to local vault: ${d.fileName}.`);
      } else if (r.tool === 'notes.list') {
        parts.push(fr ? `${d.count} note(s) dans votre coffre Markdown local.` : `${d.count} note(s) stored in your local Markdown vault.`);
      } else if (r.tool === 'workflow.run') {
        parts.push(
          fr
            ? `Workflow « ${d.name} » exécuté avec succès (${d.stepsExecuted} étapes complétées).`
            : `Workflow "${d.name}" completed (${d.stepsExecuted} autonomous steps executed).`
        );
      } else if (r.tool === 'shell.exec') {
        const out = (d.stdout || d.stderr || '').trim().split('\n').slice(0, 3).join(' | ');
        parts.push(
          fr
            ? `Commande exécutée (code ${d.exitCode}, ${d.durationMs} ms) : ${out || 'aucune sortie'}.`
            : `Command completed (exit ${d.exitCode}, ${d.durationMs} ms): ${out || 'no output'}.`
        );
      } else if (r.tool === 'math.eval') {
        parts.push(fr ? `Résultat exact : ${d.expression} = ${d.result}.` : `Exact result: ${d.expression} = ${d.result}.`);
      } else if (r.tool === 'memory.save') {
        parts.push(fr ? `Mémorisé localement (${d.id}) : « ${d.title} ».` : `Committed to local memory (${d.id}): "${d.title}".`);
      } else if (r.tool === 'mission.create') {
        parts.push(
          fr
            ? `Mission autonome 24/7 armée : « ${d.mission.name} » toutes les ${d.mission.intervalSec}s.`
            : `24/7 autonomous mission armed: "${d.mission.name}" every ${d.mission.intervalSec}s.`
        );
      } else if (r.tool === 'mission.list') {
        parts.push(
          fr
            ? `${d.missions.length} mission(s) 24/7 active(s) dans le démon local.`
            : `${d.missions.length} autonomous 24/7 mission(s) registered in the local daemon.`
        );
      }
    }

    if (!parts.length && imageDataUrl) {
      parts.push(
        fr
          ? `Capture visuelle transposée et verrouillée. Connectez un modèle vision local Ollama (llama3.2-vision ou llava) ou un endpoint multimodal dans « Link » pour une interprétation visuelle approfondie.`
          : `Live visual frame captured and transposed. Connect a local Ollama vision model (llama3.2-vision, qwen2.5vl, or llava) or a multimodal endpoint in Link for deep visual reasoning.`
      );
    }

    if (!parts.length && memoryHits.length > 0) {
      const top = memoryHits[0];
      const snippet = (top.content || '').replace(/\s+/g, ' ').slice(0, 320);
      parts.push(
        fr
          ? `D’après votre mémoire sémantique locale (« ${top.title} ») : ${snippet}`
          : `From local semantic memory ("${top.title}"): ${snippet}`
      );
    }

    if (!parts.length) {
      return fr
        ? `Majoris 2.0 opérationnel. Demandez une recherche web ou arXiv, transposez une vidéo YouTube ou un fichier sur le noyau, lancez du code Python ou JavaScript, inspectez Git ou armez une mission 24/7.`
        : `Majoris 2.0 ready. Run multi-source web or arXiv research, transpose any YouTube video or local file onto the core, execute Python or JavaScript code, audit Git, capture live vision, or arm a 24/7 mission.`;
    }
    return parts.join(' ');
  }
}

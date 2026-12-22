// MAJORIS 2.0 — Universal Local-First Intelligence Router.
// Priority order:
//   1. Local Ollama (auto-detected on http://127.0.0.1:11434)
//   2. Any Local OpenAI-Compatible Server (LM Studio, llama.cpp, vLLM, LocalAI)
//   3. Optional BYOK Cloud Provider (OpenAI / Anthropic / Gemini)
//   4. Built-In Zero-Dependency Autonomous Bilingual (EN/FR) ReAct Core (works 100% offline!)

export function detectLanguage(text) {
  const s = String(text || '').toLowerCase();
  const frHints = /\b(bonjour|salut|merci|quels?|quelle|analyse|résume|vidéo|fichier|système|mémoire|rappelle|lance|crée|affiche|parle|français|comment|pourquoi|combien|tâche|mission|ordinateur)\b|[éèêëàâùûçœ]/i;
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

  async synthesize({ prompt, lang, toolResults = [], memoryHits = [], overrideConfig = {} }) {
    const modelPref = overrideConfig.model || this.model;
    const ollamaUrl = overrideConfig.ollamaUrl || this.ollamaUrl;
    const openaiBase = overrideConfig.openaiBase || this.openaiBase;
    const openaiKey = overrideConfig.openaiKey || this.openaiKey;

    const systemPrompt = lang === 'fr'
      ? 'Tu es MAJORIS 2.0, un agent IA autonome local en mode J.A.R.V.I.S., précis, transparent, bilingue et synthétique. Réponds en français en t’appuyant exactement sur les résultats d’outils et la mémoire fournis.'
      : 'You are MAJORIS 2.0, a local-first autonomous J.A.R.V.I.S.-class AI OS. Be crisp, transparent, and grounded strictly in the provided live tool results and local memory.';

    const contextBlock = JSON.stringify({ toolResults, memoryHits: memoryHits.slice(0, 4) }, null, 2).slice(0, 6500);
    const fullUser = `User request: ${prompt}\n\nLive Glass-Box Execution Data:\n${contextBlock}`;

    // 1. Try explicit OpenAI-compatible endpoint (LM Studio / vLLM / OpenAI BYOK)
    if (openaiBase && (openaiKey || openaiBase.includes('localhost') || openaiBase.includes('127.0.0.1'))) {
      try {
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
              { role: 'user', content: fullUser },
            ],
            temperature: 0.4,
          }),
          signal: AbortSignal.timeout(18000),
        });
        if (res.ok) {
          const j = await res.json();
          const text = j.choices?.[0]?.message?.content?.trim();
          if (text) return { text, backend: `openai-compat:${modelPref}` };
        }
      } catch { /* fall through cleanly */ }
    }

    // 2. Try Local Ollama if available
    if (this.detectedOllama.length > 0 || (modelPref !== 'auto' && modelPref !== 'majoris-core-v2')) {
      const targetModel = modelPref === 'auto' ? this.detectedOllama[0] : modelPref;
      if (targetModel) {
        try {
          const res = await fetch(`${ollamaUrl}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: targetModel,
              stream: false,
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: fullUser },
              ],
            }),
            signal: AbortSignal.timeout(20000),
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
      text: this.#synthesizeBuiltin({ prompt, lang, toolResults, memoryHits }),
      backend: 'majoris-core-v2',
    };
  }

  #synthesizeBuiltin({ prompt, lang, toolResults, memoryHits }) {
    const fr = lang === 'fr';
    const parts = [];

    for (const r of toolResults) {
      const d = r.output || {};
      if (r.tool === 'sys.telemetry') {
        parts.push(
          fr
            ? `Télémétrie locale de ${d.hostname} (${d.platform}) : ${d.cpuCores} cœurs CPU (charge ${d.loadAvg1m}), RAM ${d.memoryUsedGB}/${d.memoryTotalGB} Go (${d.memoryPct}%), actif depuis ${d.uptimeMinutes} min.`
            : `Local telemetry on ${d.hostname} (${d.platform}): ${d.cpuCores} CPU cores (load ${d.loadAvg1m}), RAM ${d.memoryUsedGB}/${d.memoryTotalGB} GB (${d.memoryPct}%), uptime ${d.uptimeMinutes} min.`
        );
      } else if (r.tool === 'media.transpose') {
        if (d.kind === 'youtube') {
          const chNote = d.chapters?.length
            ? (fr ? ` ${d.chapters.length} chapitres extraits.` : ` Extracted ${d.chapters.length} chapters.`)
            : '';
          const trNote = d.transcript
            ? (fr ? ` Transcription indexée (${d.wordCount} mots).` : ` Transcript indexed (${d.wordCount} words).`)
            : (fr ? ` Métadonnées indexées en mémoire locale.` : ` Metadata indexed into local memory.`);
          parts.push(
            fr
              ? `Vidéo YouTube transposée : « ${d.title} » par ${d.author}.${chNote}${trNote} Posez-moi n’importe quelle question dessus.`
              : `Transposed YouTube video "${d.title}" by ${d.author}.${chNote}${trNote} Ask me anything about its contents.`
          );
        } else {
          parts.push(
            fr
              ? `Source transposée : « ${d.title} » (${d.wordCount} mots) indexée en mémoire locale (${d.memoryId}).`
              : `Transposed "${d.title}" (${d.wordCount} words) and indexed it into local semantic memory (${d.memoryId}).`
          );
        }
      } else if (r.tool === 'fs.list') {
        const names = (d.entries || []).slice(0, 10).map((e) => e.name).join(', ');
        parts.push(
          fr
            ? `${d.count} éléments trouvés dans ${d.path} : ${names}${d.count > 10 ? '…' : ''}.`
            : `Found ${d.count} entries in ${d.path}: ${names}${d.count > 10 ? '…' : ''}.`
        );
      } else if (r.tool === 'fs.read') {
        parts.push(
          fr
            ? `Fichier lu : ${d.path} (${d.lines} lignes, ${d.bytes} octets). Prêt pour vos questions.`
            : `Read ${d.path} (${d.lines} lines, ${d.bytes} bytes). Ready for analysis.`
        );
      } else if (r.tool === 'shell.exec') {
        const out = (d.stdout || d.stderr || '').trim().split('\n').slice(0, 4).join(' | ');
        parts.push(
          fr
            ? `Commande exécutée (code ${d.exitCode}, ${d.durationMs} ms) : ${out || 'aucune sortie'}`
            : `Command completed (exit ${d.exitCode}, ${d.durationMs} ms): ${out || 'no output'}`
        );
      } else if (r.tool === 'math.eval') {
        parts.push(fr ? `Résultat exact : ${d.expression} = ${d.result}` : `Exact result: ${d.expression} = ${d.result}`);
      } else if (r.tool === 'memory.save') {
        parts.push(fr ? `Mémorisé localement (${d.id}) : « ${d.title} ».` : `Stored in local memory (${d.id}): "${d.title}".`);
      } else if (r.tool === 'mission.create') {
        parts.push(
          fr
            ? `Mission autonome 24/7 armée : « ${d.mission.name} » toutes les ${d.mission.intervalSec}s (${d.mission.id}).`
            : `24/7 autonomous mission armed: "${d.mission.name}" running every ${d.mission.intervalSec}s (${d.mission.id}).`
        );
      } else if (r.tool === 'mission.list') {
        parts.push(
          fr
            ? `${d.missions.length} mission(s) 24/7 enregistrée(s) dans le démon Majoris.`
            : `${d.missions.length} autonomous 24/7 mission(s) registered in the Majoris daemon.`
        );
      }
    }

    if (!parts.length && memoryHits.length > 0) {
      const top = memoryHits[0];
      const snippet = (top.content || '').replace(/\s+/g, ' ').slice(0, 320);
      parts.push(
        fr
          ? `D’après ma mémoire locale (« ${top.title} ») : ${snippet}`
          : `From local semantic memory ("${top.title}"): ${snippet}`
      );
    }

    if (!parts.length) {
      return fr
        ? `Majoris 2.0 en ligne. J’ai analysé « ${prompt.slice(0, 72)} ». Vous pouvez glisser une vidéo YouTube ou un fichier sur mon cœur, demander la télémétrie système, lancer une commande locale, mémoriser un fait ou armer une mission 24/7.`
        : `Majoris 2.0 online. I analyzed "${prompt.slice(0, 72)}". Drag any YouTube URL or local file onto my core to transpose it, query system telemetry, run local commands, store facts, or arm a 24/7 autonomous mission.`;
    }
    return parts.join(' ');
  }
}

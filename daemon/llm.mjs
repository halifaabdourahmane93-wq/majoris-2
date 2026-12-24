// MAJORIS 2.0 — Universal Local-First Intelligence & Multimodal Vision Router.
// Parallel probing across Ollama (:11434), LM Studio (:1234), llama.cpp (:8080), vLLM (:8000),
// plus OpenAI-compatible (OpenAI, OpenRouter, Groq, Mistral, DeepSeek), Anthropic Claude,
// Google Gemini, and an upgraded zero-dependency bilingual (EN/FR) offline synthesizer.

import { detectLang as sharedDetectLang } from '../web/js/voice.js';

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
  return sharedDetectLang(text);
}

function createAbortError(message = 'Request aborted') {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function composeSignal(externalSignal, timeoutMs) {
  const ac = new AbortController();
  let timedOut = false;
  let timer = null;

  const onExtAbort = () => {
    ac.abort(externalSignal?.reason || createAbortError('Aborted by caller'));
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      onExtAbort();
    } else {
      externalSignal.addEventListener('abort', onExtAbort, { once: true });
    }
  }
  const resetStall = () => {
    if (timer) clearTimeout(timer);
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        ac.abort(new Error(`LLM stream stalled after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();
    }
  };
  resetStall();

  return {
    signal: ac.signal,
    resetStall,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timer) clearTimeout(timer);
      externalSignal?.removeEventListener?.('abort', onExtAbort);
    },
  };
}

async function readWithAbort(reader, signal) {
  if (signal?.aborted) {
    reader.cancel?.().catch(() => {});
    throw createAbortError('Stream aborted');
  }
  let onAbort;
  const abortPromise = new Promise((_, reject) => {
    onAbort = () => {
      reader.cancel?.().catch(() => {});
      reject(createAbortError('Stream aborted'));
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([reader.read(), abortPromise]);
  } finally {
    if (onAbort) signal?.removeEventListener?.('abort', onAbort);
  }
}

export class IntelligenceRouter {
  constructor(config = {}) {
    this.ollamaUrl = String(config.ollamaUrl || process.env.MAJORIS_OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
    this.lmStudioUrl = String(config.lmStudioUrl || process.env.MAJORIS_LMSTUDIO_URL || 'http://127.0.0.1:1234').replace(/\/$/, '');
    this.llamaCppUrl = String(config.llamaCppUrl || process.env.MAJORIS_LLAMACPP_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
    this.vllmUrl = String(config.vllmUrl || process.env.MAJORIS_VLLM_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
    this.openaiBase = String(config.openaiBase || process.env.MAJORIS_OPENAI_BASE || '').replace(/\/$/, '');
    this.openaiKey = config.openaiKey || process.env.OPENAI_API_KEY || '';
    this.anthropicBase = String(config.anthropicBase || process.env.MAJORIS_ANTHROPIC_BASE || 'https://api.anthropic.com').replace(/\/$/, '');
    this.anthropicKey = config.anthropicKey || process.env.ANTHROPIC_API_KEY || '';
    this.geminiBase = String(config.geminiBase || process.env.MAJORIS_GEMINI_BASE || 'https://generativelanguage.googleapis.com').replace(/\/$/, '');
    this.geminiKey = config.geminiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';
    this.model = config.model || process.env.MAJORIS_MODEL || 'auto';
    this.fetchImpl = config.fetchImpl || globalThis.fetch;
    this.onTrace = config.onTrace || null;

    this.detectedOllama = [];
    this.detectedLocalServers = [];
    this._probeCache = null;
    this._probeAt = 0;
  }

  async #probeOllama(url) {
    try {
      const res = await this.fetchImpl(`${url}/api/tags`, { signal: AbortSignal.timeout(450) });
      if (!res.ok) return null;
      const j = await res.json();
      const models = (j.models || []).map((m) => m.name).filter(Boolean);
      if (!models.length) return null;
      return { provider: 'ollama', url, models };
    } catch {
      return null;
    }
  }

  async #probeOpenAiLocal(provider, url) {
    try {
      const res = await this.fetchImpl(`${url}/v1/models`, { signal: AbortSignal.timeout(450) });
      if (!res.ok) return null;
      const j = await res.json();
      const models = (j.data || []).map((m) => m.id).filter(Boolean);
      if (!models.length) return null;
      return { provider, url: `${url}/v1`, models };
    } catch {
      return null;
    }
  }

  async probeLocalModels({ force = false } = {}) {
    const now = Date.now();
    if (!force && this._probeCache && now - this._probeAt < 25_000) return this._probeCache;

    const results = await Promise.all([
      this.#probeOllama(this.ollamaUrl),
      this.#probeOpenAiLocal('lmstudio', this.lmStudioUrl),
      this.#probeOpenAiLocal('llamacpp', this.llamaCppUrl),
      this.#probeOpenAiLocal('vllm', this.vllmUrl),
    ]);

    const found = results.filter(Boolean);
    this.detectedLocalServers = found;
    const ollama = found.find((f) => f.provider === 'ollama');
    this.detectedOllama = ollama ? ollama.models : [];

    if (found.length > 0) {
      const primary = found[0];
      this._probeCache = {
        provider: primary.provider,
        url: primary.url,
        models: primary.models,
        servers: found,
        anthropicConfigured: Boolean(this.anthropicKey),
        geminiConfigured: Boolean(this.geminiKey),
        openaiConfigured: Boolean(this.openaiKey || this.openaiBase),
      };
    } else {
      this._probeCache = {
        provider: 'majoris-core-v2',
        url: 'embedded',
        models: ['majoris-core-v2 (built-in)'],
        servers: [],
        anthropicConfigured: Boolean(this.anthropicKey),
        geminiConfigured: Boolean(this.geminiKey),
        openaiConfigured: Boolean(this.openaiKey || this.openaiBase),
      };
    }
    this._probeAt = now;
    return this._probeCache;
  }

  async embed(text, { signal = null } = {}) {
    const input = String(text || '').trim();
    if (!input) return null;
    if (this.detectedOllama.length > 0) {
      const embedModel = this.detectedOllama.find((m) => /embed|nomic|bge|mxbai/i.test(m));
      if (embedModel) {
        try {
          const res = await this.fetchImpl(`${this.ollamaUrl}/api/embeddings`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: embedModel, prompt: input.slice(0, 4000) }),
            signal: signal || AbortSignal.timeout(4000),
          });
          if (res.ok) {
            const j = await res.json();
            if (Array.isArray(j.embedding) && j.embedding.length) return j.embedding;
          }
        } catch { /* fall through */ }
      }
    }
    if (this.openaiKey) {
      const base = this.openaiBase || 'https://api.openai.com/v1';
      try {
        const res = await this.fetchImpl(`${base}/embeddings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.openaiKey}` },
          body: JSON.stringify({ model: 'text-embedding-3-small', input: input.slice(0, 4000) }),
          signal: signal || AbortSignal.timeout(4000),
        });
        if (res.ok) {
          const j = await res.json();
          const vec = j.data?.[0]?.embedding;
          if (Array.isArray(vec) && vec.length) return vec;
        }
      } catch { /* ignore */ }
    }
    return null;
  }

  #buildArtifactSummary(activeArtifact) {
    if (!activeArtifact || !activeArtifact.title) return '';
    const bits = [
      `Title: ${activeArtifact.title}`,
      activeArtifact.kind ? `Type: ${activeArtifact.kind}` : '',
      activeArtifact.author || activeArtifact.subtitle ? `Source: ${activeArtifact.author || activeArtifact.subtitle}` : '',
      activeArtifact.chapters?.length
        ? `Chapters: ${activeArtifact.chapters.slice(0, 12).map((c) => `${c.time} ${c.label}`).join('; ')}`
        : '',
      activeArtifact.summary ? `Summary: ${String(activeArtifact.summary).slice(0, 1200)}` : '',
      activeArtifact.transcript
        ? `Transcript:\n${String(activeArtifact.transcript).slice(0, 2200)}`
        : (activeArtifact.extractedText || activeArtifact.description || activeArtifact.excerpt)
          ? `Content:\n${String(activeArtifact.extractedText || activeArtifact.description || activeArtifact.excerpt).slice(0, 2200)}`
          : '',
    ].filter(Boolean);
    return bits.join('\n').slice(0, 3200);
  }

  #normalizeOpenAiTools(tools) {
    if (!Array.isArray(tools) || !tools.length) return null;
    return tools.map((t) => {
      if (t?.type === 'function' && t?.function?.name) return t;
      return {
        type: 'function',
        function: {
          name: t.name,
          description: t.description || t.name,
          parameters: t.inputSchema || t.parameters || { type: 'object', properties: {} },
        },
      };
    });
  }

  hasLiveLlm(overrideConfig = {}) {
    return Boolean(
      overrideConfig.provider ||
      overrideConfig.openaiBase ||
      overrideConfig.openaiKey ||
      overrideConfig.anthropicBase ||
      overrideConfig.anthropicKey ||
      overrideConfig.geminiBase ||
      overrideConfig.geminiKey ||
      overrideConfig.ollamaUrl ||
      this.openaiBase ||
      this.openaiKey ||
      this.anthropicKey ||
      this.geminiKey ||
      this.detectedLocalServers.length > 0 ||
      this.detectedOllama.length > 0
    );
  }

  async #streamOpenAiCompat({ base, apiKey, model, messages, tools = null, imageDataUrl = '', signal = null, stallMs = 24000, onToken = null }) {
    const composed = composeSignal(signal, stallMs);
    const formatted = messages.map((m, idx) => {
      if (imageDataUrl && idx === messages.length - 1 && m.role === 'user') {
        return {
          role: 'user',
          content: [{ type: 'text', text: String(m.content || '') }, { type: 'image_url', image_url: { url: imageDataUrl } }],
        };
      }
      return m;
    });
    const normTools = this.#normalizeOpenAiTools(tools);
    const body = {
      model,
      messages: formatted,
      temperature: 0.35,
      stream: Boolean(onToken),
      ...(normTools?.length ? { tools: normTools, tool_choice: 'auto' } : {}),
    };
    try {
      const res = await this.fetchImpl(`${base.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify(body),
        signal: composed.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      if (body.stream && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        let full = '';
        let ttftMs = null;
        const t0 = Date.now();
        const tcMap = new Map();
        while (true) {
          const { value, done } = await readWithAbort(reader, composed.signal);
          if (done) break;
          composed.resetStall();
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
              const d = j.choices?.[0]?.delta;
              const delta = d?.content || '';
              if (delta) {
                if (ttftMs === null) ttftMs = Date.now() - t0;
                full += delta;
                onToken?.(delta, full);
              }
              if (Array.isArray(d?.tool_calls)) {
                for (const tc of d.tool_calls) {
                  const idx = tc.index ?? tcMap.size;
                  const entry = tcMap.get(idx) || { id: '', name: '', rawArgs: '' };
                  if (tc.id) entry.id = tc.id;
                  if (tc.function?.name) entry.name += tc.function.name;
                  if (tc.function?.arguments) entry.rawArgs += tc.function.arguments;
                  tcMap.set(idx, entry);
                }
              }
            } catch { /* partial chunk */ }
          }
        }
        const toolCalls = [...tcMap.values()].map((tc) => {
          let args = {};
          try { args = JSON.parse(tc.rawArgs || '{}'); } catch { args = {}; }
          return { id: tc.id || '', name: tc.name || '', args };
        }).filter((tc) => tc.name);
        return { text: full.trim(), toolCalls, ttftMs };
      }

      const j = await res.json();
      const msg = j.choices?.[0]?.message || {};
      const text = String(msg.content || '').trim();
      const toolCalls = Array.isArray(msg.tool_calls)
        ? msg.tool_calls.map((tc) => {
            let args = {};
            try { args = typeof tc.function?.arguments === 'string' ? JSON.parse(tc.function.arguments || '{}') : (tc.function?.arguments || {}); } catch { args = {}; }
            return { id: tc.id || '', name: tc.function?.name || '', args };
          }).filter((tc) => tc.name)
        : [];
      if (text && onToken) onToken(text, text);
      return { text, toolCalls, ttftMs: 0 };
    } finally {
      composed.cleanup();
    }
  }

  async #streamOllama({ base, model, messages, tools = null, imageDataUrl = '', signal = null, stallMs = 28000, onToken = null }) {
    const composed = composeSignal(signal, stallMs);
    const b64 = imageDataUrl ? imageDataUrl.replace(/^data:image\/[a-z+]+;base64,/i, '') : null;
    const formatted = messages.map((m, idx) => {
      if (b64 && idx === messages.length - 1 && m.role === 'user') {
        return { ...m, images: [b64] };
      }
      return m;
    });
    const normTools = this.#normalizeOpenAiTools(tools);
    const body = {
      model,
      messages: formatted,
      stream: Boolean(onToken),
      ...(normTools?.length ? { tools: normTools } : {}),
    };
    try {
      const res = await this.fetchImpl(`${base.replace(/\/$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: composed.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      if (body.stream && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        let full = '';
        let ttftMs = null;
        const toolCalls = [];
        const t0 = Date.now();
        while (true) {
          const { value, done } = await readWithAbort(reader, composed.signal);
          if (done) break;
          composed.resetStall();
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              const j = JSON.parse(line);
              const delta = j.message?.content || '';
              if (delta) {
                if (ttftMs === null) ttftMs = Date.now() - t0;
                full += delta;
                onToken?.(delta, full);
              }
              if (Array.isArray(j.message?.tool_calls)) {
                for (const tc of j.message.tool_calls) {
                  if (tc.function?.name) {
                    toolCalls.push({
                      id: tc.id || '',
                      name: tc.function.name,
                      args: tc.function.arguments && typeof tc.function.arguments === 'object' ? tc.function.arguments : {},
                    });
                  }
                }
              }
            } catch { /* partial line */ }
          }
        }
        return { text: full.trim(), toolCalls, ttftMs };
      }

      const j = await res.json();
      const text = String(j.message?.content || '').trim();
      const toolCalls = Array.isArray(j.message?.tool_calls)
        ? j.message.tool_calls.map((tc) => ({
            id: tc.id || '',
            name: tc.function?.name || '',
            args: tc.function?.arguments && typeof tc.function.arguments === 'object' ? tc.function.arguments : {},
          })).filter((tc) => tc.name)
        : [];
      if (text && onToken) onToken(text, text);
      return { text, toolCalls, ttftMs: 0 };
    } finally {
      composed.cleanup();
    }
  }

  async #streamAnthropic({ base = '', apiKey, model, systemPrompt, userMessages, tools = null, imageDataUrl = '', signal = null, stallMs = 24000, onToken = null }) {
    const composed = composeSignal(signal, stallMs);
    const msgs = userMessages.map((m, idx) => {
      if (imageDataUrl && idx === userMessages.length - 1 && m.role === 'user') {
        const match = imageDataUrl.match(/^data:(image\/[a-z+]+);base64,(.+)$/i);
        if (match) {
          return {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: match[1], data: match[2] } },
              { type: 'text', text: String(m.content || '') },
            ],
          };
        }
      }
      return { role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '') };
    });
    const aBase = String(base || this.anthropicBase || 'https://api.anthropic.com').replace(/\/$/, '').replace(/\/v1$/, '');
    const aTools = Array.isArray(tools) && tools.length
      ? tools.map((t) => ({
          name: t.name || t.function?.name,
          description: t.description || t.function?.description || '',
          input_schema: t.inputSchema || t.input_schema || t.function?.parameters || { type: 'object', properties: {} },
        })).filter((t) => t.name)
      : null;

    try {
      const res = await this.fetchImpl(`${aBase}/v1/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: model || 'claude-sonnet-4-20250514',
          max_tokens: 1536,
          system: systemPrompt,
          messages: msgs,
          ...(aTools?.length ? { tools: aTools } : {}),
          stream: Boolean(onToken),
        }),
        signal: composed.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      if (onToken && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        let full = '';
        let ttftMs = null;
        const t0 = Date.now();
        const toolBlocks = new Map();
        while (true) {
          const { value, done } = await readWithAbort(reader, composed.signal);
          if (done) break;
          composed.resetStall();
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            const t = line.trim();
            if (!t.startsWith('data:')) continue;
            try {
              const j = JSON.parse(t.slice(5).trim());
              if (j.type === 'content_block_start' && j.content_block?.type === 'tool_use') {
                toolBlocks.set(j.index ?? toolBlocks.size, {
                  id: j.content_block.id || '',
                  name: j.content_block.name || '',
                  rawJson: '',
                });
              } else if (j.type === 'content_block_delta' && j.delta?.text) {
                if (ttftMs === null) ttftMs = Date.now() - t0;
                full += j.delta.text;
                onToken(j.delta.text, full);
              } else if (j.type === 'content_block_delta' && j.delta?.type === 'input_json_delta') {
                const blk = toolBlocks.get(j.index ?? 0);
                if (blk) blk.rawJson += j.delta.partial_json || '';
              }
            } catch { /* ignore */ }
          }
        }
        const toolCalls = [...toolBlocks.values()].map((b) => {
          let args = {};
          try { args = JSON.parse(b.rawJson || '{}'); } catch { args = {}; }
          return { id: b.id, name: b.name, args };
        }).filter((tc) => tc.name);
        return { text: full.trim(), toolCalls, ttftMs };
      }

      const j = await res.json();
      const text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('').trim();
      const toolCalls = (j.content || []).filter((c) => c.type === 'tool_use').map((c) => ({
        id: c.id || '',
        name: c.name || '',
        args: c.input && typeof c.input === 'object' ? c.input : {},
      })).filter((tc) => tc.name);
      if (text && onToken) onToken(text, text);
      return { text, toolCalls, ttftMs: 0 };
    } finally {
      composed.cleanup();
    }
  }

  async #streamGemini({ base = '', apiKey, model, systemPrompt, userMessages, imageDataUrl = '', signal = null, stallMs = 24000, onToken = null }) {
    const composed = composeSignal(signal, stallMs);
    const mdl = model || 'gemini-2.5-flash';
    const contents = userMessages.map((m, idx) => {
      const parts = [{ text: String(m.content || '') }];
      if (imageDataUrl && idx === userMessages.length - 1 && m.role === 'user') {
        const match = imageDataUrl.match(/^data:(image\/[a-z+]+);base64,(.+)$/i);
        if (match) parts.push({ inline_data: { mime_type: match[1], data: match[2] } });
      }
      return { role: m.role === 'assistant' ? 'model' : 'user', parts };
    });
    const gBase = String(base || this.geminiBase || 'https://generativelanguage.googleapis.com').replace(/\/$/, '');
    const endpoint = onToken
      ? `${gBase}/v1beta/models/${encodeURIComponent(mdl)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`
      : `${gBase}/v1beta/models/${encodeURIComponent(mdl)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    try {
      const res = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: { temperature: 0.35 },
        }),
        signal: composed.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      if (onToken && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        let full = '';
        let ttftMs = null;
        const toolCalls = [];
        const t0 = Date.now();
        while (true) {
          const { value, done } = await readWithAbort(reader, composed.signal);
          if (done) break;
          composed.resetStall();
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            const t = line.trim();
            if (!t.startsWith('data:')) continue;
            try {
              const j = JSON.parse(t.slice(5).trim());
              const parts = j.candidates?.[0]?.content?.parts || [];
              const delta = parts.map((p) => p.text || '').join('');
              if (delta) {
                if (ttftMs === null) ttftMs = Date.now() - t0;
                full += delta;
                onToken(delta, full);
              }
              for (const p of parts) {
                if (p.functionCall?.name) {
                  toolCalls.push({ id: '', name: p.functionCall.name, args: p.functionCall.args || {} });
                }
              }
            } catch { /* ignore */ }
          }
        }
        return { text: full.trim(), toolCalls, ttftMs };
      }

      const j = await res.json();
      const parts = j.candidates?.[0]?.content?.parts || [];
      const text = parts.map((p) => p.text || '').join('').trim();
      const toolCalls = parts.filter((p) => p.functionCall?.name).map((p) => ({
        id: '',
        name: p.functionCall.name,
        args: p.functionCall.args || {},
      }));
      if (text && onToken) onToken(text, text);
      return { text, toolCalls, ttftMs: 0 };
    } finally {
      composed.cleanup();
    }
  }

  async generate({
    messages = [],
    tools = null,
    overrideConfig = {},
    onToken = null,
    onTrace = null,
    signal = null,
    imageDataUrl = '',
  } = {}) {
    if (signal?.aborted) throw createAbortError('Aborted');

    const msgList = Array.isArray(messages) ? messages : [];
    const sysMsg = msgList.find((m) => m.role === 'system');
    const systemPrompt = sysMsg ? String(sysMsg.content || '') : PERSONAS.core.en;
    const nonSysMessages = msgList.filter((m) => m.role !== 'system');
    const fullMessages = sysMsg ? msgList : [{ role: 'system', content: systemPrompt }, ...nonSysMessages];

    const prov = String(overrideConfig.provider || '').toLowerCase();
    const modelPref = overrideConfig.model || this.model || 'auto';
    const ollamaUrl = String(overrideConfig.ollamaUrl || this.ollamaUrl || '').replace(/\/$/, '');
    const openaiBase = String(
      overrideConfig.openaiBase || this.openaiBase || (overrideConfig.openaiKey || this.openaiKey ? 'https://api.openai.com/v1' : '')
    ).replace(/\/$/, '');
    const openaiKey = overrideConfig.openaiKey || this.openaiKey || '';
    const anthropicBase = String(overrideConfig.anthropicBase || this.anthropicBase || 'https://api.anthropic.com').replace(/\/$/, '');
    const anthropicKey = overrideConfig.anthropicKey || this.anthropicKey || '';
    const geminiBase = String(overrideConfig.geminiBase || this.geminiBase || 'https://generativelanguage.googleapis.com').replace(/\/$/, '');
    const geminiKey = overrideConfig.geminiKey || this.geminiKey || '';
    const failoverTrace = [];
    const traceFn = onTrace || this.onTrace;

    const tryAnthropic = async () => {
      if (!anthropicKey) return null;
      const mdl = modelPref !== 'auto' && /claude/i.test(modelPref) ? modelPref : 'claude-sonnet-4-20250514';
      const res = await this.#streamAnthropic({
        base: anthropicBase,
        apiKey: anthropicKey,
        model: mdl,
        systemPrompt,
        userMessages: nonSysMessages,
        tools,
        imageDataUrl,
        signal,
        onToken,
      });
      if (res.text || res.toolCalls?.length) {
        return { ...res, provider: 'anthropic', model: mdl, backend: `anthropic:${mdl}`, failoverTrace };
      }
      return null;
    };

    const tryGemini = async () => {
      if (!geminiKey) return null;
      const mdl = modelPref !== 'auto' && /gemini/i.test(modelPref) ? modelPref : 'gemini-2.5-flash';
      const res = await this.#streamGemini({
        base: geminiBase,
        apiKey: geminiKey,
        model: mdl,
        systemPrompt,
        userMessages: nonSysMessages,
        imageDataUrl,
        signal,
        onToken,
      });
      if (res.text || res.toolCalls?.length) {
        return { ...res, provider: 'gemini', model: mdl, backend: `gemini:${mdl}`, failoverTrace };
      }
      return null;
    };

    const tryOpenAi = async () => {
      const oaLocal = this.detectedLocalServers.find((s) => s.provider !== 'ollama');
      const chosenOaBase = openaiBase || oaLocal?.url || '';
      const canUseOa = Boolean(chosenOaBase && (openaiKey || /localhost|127\.0\.0\.1/.test(chosenOaBase)));
      if (!canUseOa) return null;
      const mdl = modelPref === 'auto' ? (oaLocal?.models?.[0] || 'gpt-4o-mini') : modelPref;
      const res = await this.#streamOpenAiCompat({
        base: chosenOaBase,
        apiKey: openaiKey,
        model: mdl,
        messages: fullMessages,
        tools,
        imageDataUrl,
        signal,
        onToken,
      });
      if (res.text || res.toolCalls?.length) {
        const provider = oaLocal && !openaiBase ? oaLocal.provider : 'openai-compat';
        return { ...res, provider, model: mdl, backend: `${provider}:${mdl}`, failoverTrace };
      }
      return null;
    };

    const tryOllama = async () => {
      if (!this.detectedOllama.length && !overrideConfig.ollamaUrl) return null;
      const mdl = overrideConfig.model && overrideConfig.model !== 'auto'
        ? overrideConfig.model
        : (this.model !== 'auto' ? this.model : (this.detectedOllama[0] || 'mock-qwen2.5:7b'));
      const res = await this.#streamOllama({
        base: ollamaUrl,
        model: mdl,
        messages: fullMessages,
        tools,
        imageDataUrl,
        signal,
        onToken,
      });
      if (res.text || res.toolCalls?.length) {
        return { ...res, provider: 'ollama', model: mdl, backend: `ollama:${mdl}`, failoverTrace };
      }
      return null;
    };

    const order = [];
    if (prov === 'anthropic' || prov === 'claude') order.push(['anthropic', tryAnthropic]);
    else if (prov === 'gemini' || prov === 'google') order.push(['gemini', tryGemini]);
    else if (prov === 'openai' || prov === 'openai-compat') order.push(['openai-compat', tryOpenAi]);
    else if (prov === 'ollama') order.push(['ollama', tryOllama]);

    for (const entry of [
      ['openai-compat', tryOpenAi],
      ['anthropic', tryAnthropic],
      ['gemini', tryGemini],
      ['ollama', tryOllama],
    ]) {
      if (!order.some(([k]) => k === entry[0])) order.push(entry);
    }

    for (const [name, fn] of order) {
      try {
        const out = await fn();
        if (out) return out;
      } catch (err) {
        if (signal?.aborted) throw err;
        const entry = { phase: 'llm.failover', provider: name, error: err?.message || String(err) };
        failoverTrace.push(entry);
        traceFn?.(entry);
      }
    }

    const lastUser = [...nonSysMessages].reverse().find((m) => m.role === 'user')?.content || '';
    const lang = detectLanguage(String(lastUser));
    const fallbackText = this.#synthesizeBuiltin({
      prompt: String(lastUser),
      lang,
      toolResults: [],
      memoryHits: [],
    }) || (lang === 'fr' ? 'Mode de repli local actif.' : 'Offline fallback active.');

    return {
      text: fallbackText,
      toolCalls: [],
      provider: 'majoris-core-v2',
      model: 'majoris-core-v2',
      backend: 'majoris-core-v2',
      ttftMs: 0,
      failoverTrace,
      failover: failoverTrace,
      warnings: failoverTrace,
    };
  }

  async synthesize(opts) {
    return this.synthesizeStream(opts);
  }

  async synthesizeStream({
    prompt,
    lang = 'en',
    persona = 'core',
    history = [],
    toolResults = [],
    memoryHits = [],
    imageDataUrl = '',
    activeArtifact = null,
    overrideConfig = {},
    toolSchemas = null,
    signal = null,
    onToken = null,
  }) {
    if (signal?.aborted) throw createAbortError('Aborted');

    const modelPref = overrideConfig.model || this.model || 'auto';
    const ollamaUrl = String(overrideConfig.ollamaUrl || this.ollamaUrl).replace(/\/$/, '');
    const openaiBase = String(overrideConfig.openaiBase || this.openaiBase || (overrideConfig.openaiKey || this.openaiKey ? 'https://api.openai.com/v1' : '')).replace(/\/$/, '');
    const openaiKey = overrideConfig.openaiKey || this.openaiKey || '';
    const anthropicBase = String(overrideConfig.anthropicBase || this.anthropicBase || 'https://api.anthropic.com').replace(/\/$/, '');
    const anthropicKey = overrideConfig.anthropicKey || this.anthropicKey || '';
    const geminiBase = String(overrideConfig.geminiBase || this.geminiBase || 'https://generativelanguage.googleapis.com').replace(/\/$/, '');
    const geminiKey = overrideConfig.geminiKey || this.geminiKey || '';

    const pDef = PERSONAS[persona] || PERSONAS.core;
    const systemPrompt = lang === 'fr' ? pDef.fr : pDef.en;

    const artifactSummary = this.#buildArtifactSummary(activeArtifact);
    const contextObj = {
      ...(toolResults.length ? { toolResults } : {}),
      ...(memoryHits.length ? { memoryHits: memoryHits.slice(0, 4).map(({ tf, embedding, ...rest }) => rest) } : {}),
      ...(artifactSummary ? { activeArtifact: artifactSummary } : {}),
    };
    const contextBlock = Object.keys(contextObj).length
      ? `\n\nLive Glass-Box Execution Data:\n${JSON.stringify(contextObj, null, 2).slice(0, 8000)}`
      : '';
    const fullUser = `${prompt}${contextBlock}`;

    const historyMsgs = Array.isArray(history)
      ? history.slice(-12).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '') }))
      : [];
    const messages = [{ role: 'system', content: systemPrompt }, ...historyMsgs, { role: 'user', content: fullUser }];
    const userMessages = [...historyMsgs, { role: 'user', content: fullUser }];
    const failoverTrace = [];

    // 1. OpenAI-compatible (explicit BYOK or local LM Studio / llama.cpp / vLLM)
    const oaLocal = this.detectedLocalServers.find((s) => s.provider !== 'ollama');
    const chosenOaBase = openaiBase || oaLocal?.url || '';
    const canUseOa = Boolean(chosenOaBase && (openaiKey || /localhost|127\.0\.0\.1/.test(chosenOaBase)));
    if (canUseOa && modelPref !== 'majoris-core-v2') {
      const mdl = modelPref === 'auto' ? (oaLocal?.models?.[0] || 'gpt-4o-mini') : modelPref;
      try {
        const res = await this.#streamOpenAiCompat({
          base: chosenOaBase,
          apiKey: openaiKey,
          model: mdl,
          messages,
          tools: toolSchemas,
          imageDataUrl,
          signal,
          onToken,
        });
        if (res.text || res.toolCalls.length) {
          return {
            text: res.text,
            toolCalls: res.toolCalls,
            provider: oaLocal && !openaiBase ? oaLocal.provider : 'openai-compat',
            model: mdl,
            backend: `${oaLocal && !openaiBase ? oaLocal.provider : 'openai-compat'}:${mdl}`,
            ttftMs: res.ttftMs,
            failoverTrace,
          };
        }
      } catch (err) {
        if (signal?.aborted) throw err;
        failoverTrace.push({ provider: 'openai-compat', model: mdl, error: err?.message || String(err) });
      }
    }

    // 2. Anthropic Claude
    if (anthropicKey && modelPref !== 'majoris-core-v2') {
      const mdl = modelPref !== 'auto' && /claude/i.test(modelPref) ? modelPref : 'claude-sonnet-4-20250514';
      try {
        const res = await this.#streamAnthropic({
          base: anthropicBase,
          apiKey: anthropicKey,
          model: mdl,
          systemPrompt,
          userMessages,
          tools: toolSchemas,
          imageDataUrl,
          signal,
          onToken,
        });
        if (res.text || res.toolCalls?.length) {
          return {
            text: res.text,
            toolCalls: res.toolCalls || [],
            provider: 'anthropic',
            model: mdl,
            backend: `anthropic:${mdl}`,
            ttftMs: res.ttftMs,
            failoverTrace,
          };
        }
      } catch (err) {
        if (signal?.aborted) throw err;
        failoverTrace.push({ provider: 'anthropic', model: mdl, error: err?.message || String(err) });
      }
    }

    // 3. Google Gemini
    if (geminiKey && modelPref !== 'majoris-core-v2') {
      const mdl = modelPref !== 'auto' && /gemini/i.test(modelPref) ? modelPref : 'gemini-2.5-flash';
      try {
        const res = await this.#streamGemini({
          base: geminiBase,
          apiKey: geminiKey,
          model: mdl,
          systemPrompt,
          userMessages,
          imageDataUrl,
          signal,
          onToken,
        });
        if (res.text || res.toolCalls?.length) {
          return {
            text: res.text,
            toolCalls: res.toolCalls || [],
            provider: 'gemini',
            model: mdl,
            backend: `gemini:${mdl}`,
            ttftMs: res.ttftMs,
            failoverTrace,
          };
        }
      } catch (err) {
        if (signal?.aborted) throw err;
        failoverTrace.push({ provider: 'gemini', model: mdl, error: err?.message || String(err) });
      }
    }

    // 4. Local Ollama (supports native tool calling + vision models)
    if (this.detectedOllama.length > 0 || (overrideConfig.ollamaUrl && modelPref !== 'majoris-core-v2')) {
      const visionCandidate = imageDataUrl
        ? this.detectedOllama.find((m) => /vision|llava|vl|minicpm/i.test(m))
        : null;
      const targetModel = visionCandidate || (modelPref === 'auto' ? this.detectedOllama[0] : modelPref);
      if (targetModel && targetModel !== 'majoris-core-v2') {
        try {
          const res = await this.#streamOllama({
            base: ollamaUrl,
            model: targetModel,
            messages,
            tools: toolSchemas,
            imageDataUrl,
            signal,
            onToken,
          });
          if (res.text || res.toolCalls.length) {
            return {
              text: res.text,
              toolCalls: res.toolCalls,
              provider: 'ollama',
              model: targetModel,
              backend: `ollama:${targetModel}`,
              ttftMs: res.ttftMs,
              failoverTrace,
            };
          }
        } catch (err) {
          if (signal?.aborted) throw err;
          failoverTrace.push({ provider: 'ollama', model: targetModel, error: err?.message || String(err) });
        }
      }
    }

    // 5. Built-In Zero-Dependency Bilingual Autonomous Synthesizer
    const text = this.#synthesizeBuiltin({ prompt, lang, toolResults, memoryHits, imageDataUrl, activeArtifact });
    onToken?.(text, text);
    return {
      text,
      toolCalls: [],
      provider: 'majoris-core-v2',
      model: 'majoris-core-v2',
      backend: 'majoris-core-v2',
      ttftMs: 0,
      failoverTrace,
    };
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
        const host = d.host || d.hostname || 'localhost';
        const diskStr = d.disk ? (fr ? `, disque ${d.disk.used}/${d.disk.size} (${d.disk.pct})` : `, disk ${d.disk.used}/${d.disk.size} (${d.disk.pct})`) : '';
        parts.push(
          fr
            ? `Télémétrie locale sur ${host} (${d.platform}) : CPU ${d.cpuPct ?? 0}% (${d.cpuCores} cœurs, charge ${d.loadAvg1m}), RAM ${d.memoryUsedGB}/${d.memoryTotalGB} Go (${d.memoryPct}%)${diskStr}, actif depuis ${d.uptimeMinutes} min.`
            : `Host telemetry on ${host} (${d.platform}): CPU ${d.cpuPct ?? 0}% (${d.cpuCores} cores, load ${d.loadAvg1m}), RAM ${d.memoryUsedGB}/${d.memoryTotalGB} GB (${d.memoryPct}%)${diskStr}, uptime ${d.uptimeMinutes} min.`
        );
      } else if (r.tool === 'live.weather') {
        const forecastLine = (d.forecast || []).map((f) => `${f.date}: ${f.minC}°/${f.maxC}°C`).join(' · ');
        parts.push(
          fr
            ? `**Météo — ${d.city}${d.country ? `, ${d.country}` : ''}**\n\n- **Actuellement :** ${d.tempC}°C (ressenti ${d.feelsC}°C) — ${d.condition}\n- **Vent :** ${d.windKmh} km/h · **Humidité :** ${d.humidityPct}%\n${forecastLine ? `- **Prévisions 3 jours :** ${forecastLine}` : ''}`
            : `**Weather — ${d.city}${d.country ? `, ${d.country}` : ''}**\n\n- **Current:** ${d.tempC}°C (feels ${d.feelsC}°C) — ${d.condition}\n- **Wind:** ${d.windKmh} km/h · **Humidity:** ${d.humidityPct}%\n${forecastLine ? `- **3-day outlook:** ${forecastLine}` : ''}`
        );
      } else if (r.tool === 'sys.processes') {
        const top = (d.processes || []).slice(0, 5).map((p) => `${p.command} (${p.cpuPct}% CPU)`).join(', ');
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
        const latest = (d.commits || []).slice(0, 4).map((c) => `${c.hash} (${c.subject})`).join(' · ');
        parts.push(fr ? `Derniers commits : ${latest || 'aucun'}.` : `Recent commits: ${latest || 'none'}.`);
      } else if (r.tool === 'git.diff') {
        const diff = String(d.diff || '').slice(0, 1200);
        parts.push(diff ? `\`\`\`diff\n${diff}\n\`\`\`` : (fr ? 'Aucune différence Git en attente.' : 'No pending Git diff.'));
      } else if (r.tool === 'code.run') {
        const out = (d.stdout || d.stderr || '').split('\n').slice(0, 6).join('\n');
        parts.push(
          fr
            ? `Exécution ${d.language} terminée (${d.durationMs} ms, code ${d.exitCode}) :\n\`\`\`\n${out || '(aucune sortie)'}\n\`\`\``
            : `Executed ${d.language} snippet (${d.durationMs} ms, exit ${d.exitCode}):\n\`\`\`\n${out || '(no output)'}\n\`\`\``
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
          const extras = list.slice(1).map((f) => `- **${f.source} — ${f.title}**: ${cleanClip(f.snippet, 220)}`).join('\n');
          const linkLine = primary.url ? `\n\n*Source: [${primary.title}](${primary.url})*` : '';
          parts.push(`**${primary.title}**\n\n${cleanClip(primary.snippet, 920)}${extras ? `\n\n${extras}` : ''}${linkLine}`);
        } else {
          parts.push(
            fr
              ? `Aucune source web directe trouvée pour « ${d.query || prompt} ». Connectez **Ollama** ou une clé API pour un raisonnement génératif complet.`
              : `No direct web match found for "${d.query || prompt}". Connect **Ollama** or configure a provider key for full generative reasoning.`
          );
        }
      } else if (r.tool === 'media.transpose') {
        if (d.kind === 'youtube') {
          const chNote = d.chapters?.length
            ? (fr ? ` ${d.chapters.length} chapitres extraits.` : ` Extracted ${d.chapters.length} chapters.`)
            : '';
          parts.push(
            fr
              ? `**Vidéo YouTube transposée :** « ${d.title} » par ${d.author || 'YouTube'}.${chNote}`
              : `**Transposed YouTube video:** "${d.title}" by ${d.author || 'YouTube'}.${chNote}`
          );
        } else if (d.kind === 'arxiv') {
          parts.push(`**${d.title}** (${d.author || 'arXiv'})\n\n${String(d.description || '').slice(0, 500)}`);
        } else if (d.kind === 'github') {
          parts.push(`**${d.title}** (${d.stats?.language || 'Multi'}, ${d.stats?.stars ?? 0} stars)\n\n${d.description || ''}`);
        } else {
          parts.push(
            fr
              ? `**Source transposée :** « ${d.title} » (${d.wordCount || 0} mots) indexée en mémoire (\`${d.memoryId || 'ok'}\`).`
              : `**Transposed source:** "${d.title}" (${d.wordCount || 0} words) indexed into semantic memory (\`${d.memoryId || 'ok'}\`).`
          );
        }
      } else if (r.tool === 'fs.search') {
        const preview = (d.matches || []).slice(0, 6).map((m) => `- \`${m.file}:${m.line}\` — ${m.preview}`).join('\n');
        parts.push(
          fr
            ? `**Recherche (« ${d.query} ») :** ${d.matchCount} correspondance(s).\n${preview}`
            : `**Workspace search ("${d.query}"):** ${d.matchCount} match(es).\n${preview}`
        );
      } else if (r.tool === 'fs.list') {
        const names = (d.entries || []).slice(0, 14).map((e) => `\`${e.name}${e.type === 'dir' ? '/' : ''}\``).join(', ');
        parts.push(
          fr
            ? `**${d.count} éléments dans \`${d.path}\` :** ${names}${d.count > 14 ? '…' : ''}`
            : `**${d.count} entries in \`${d.path}\`:** ${names}${d.count > 14 ? '…' : ''}`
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
        parts.push(fr ? `**${d.count} note(s)** dans le coffre Markdown local.` : `**${d.count} note(s)** in the local Markdown vault.`);
      } else if (r.tool === 'workflow.run') {
        parts.push(
          fr
            ? `**Playbook « ${d.name} » exécuté** (${d.stepsExecuted} étapes autonomes).`
            : `**Playbook "${d.name}" completed** (${d.stepsExecuted} autonomous steps).`
        );
      } else if (r.tool === 'shell.exec') {
        const out = (d.stdout || d.stderr || '').trim().slice(0, 800);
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
            ? `**Mission autonome 24/7 armée :** « ${d.mission?.name || d.name} ».`
            : `**24/7 autonomous mission armed:** "${d.mission?.name || d.name}".`
        );
      } else if (r.tool === 'mission.list') {
        const count = Array.isArray(d.missions) ? d.missions.length : 0;
        parts.push(
          fr
            ? `**${count} mission(s) 24/7** enregistrée(s) dans le démon local.`
            : `**${count} autonomous 24/7 mission(s)** registered in the local daemon.`
        );
      }
    }

    if (!parts.length && activeArtifact?.title) {
      const a = activeArtifact;
      const lines = [fr ? `**Analyse de « ${a.title} »** (${a.kind || 'source'})` : `**Analysis of "${a.title}"** (${a.kind || 'artifact'})`];
      if (a.author || a.subtitle) lines.push(fr ? `- **Source :** ${a.author || a.subtitle}` : `- **Source:** ${a.author || a.subtitle}`);
      if (a.chapters?.length) {
        lines.push(
          `- **${fr ? 'Chapitres' : 'Chapters'} (${a.chapters.length}):**\n${a.chapters.slice(0, 8).map((c) => `  - \`${c.time}\` ${c.label}`).join('\n')}`
        );
      }
      const rawText = String(a.transcript || a.extractedText || a.summary || a.description || a.excerpt || '').replace(/\s+/g, ' ').trim();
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
          ? `**Capture visuelle verrouillée.** Connectez un modèle vision Ollama (\`llama3.2-vision\`, \`qwen2.5vl\`, \`llava\`) ou une clé API multimodale.`
          : `**Visual frame locked.** Connect a local Ollama vision model (\`llama3.2-vision\`, \`qwen2.5vl\`, \`llava\`) or a multimodal API key.`
      );
    }

    if (!parts.length && memoryHits.length > 0) {
      const top = memoryHits[0];
      parts.push(
        fr
          ? `**Mémoire sémantique locale (« ${top.title} ») :**\n\n${String(top.content || '').replace(/\s+/g, ' ').slice(0, 520)}`
          : `**From local semantic memory ("${top.title}"):**\n\n${String(top.content || '').replace(/\s+/g, ' ').slice(0, 520)}`
      );
    }

    if (!parts.length) {
      return fr
        ? `Bonjour. Je suis **MAJORIS 2.0**, votre système d'intelligence autonome local.\n\nPosez une question, déposez **vos propres vidéos, liens YouTube, images ou fichiers** sur le noyau central, exécutez des outils locaux ou connectez **Ollama** / une clé API pour un raisonnement génératif complet.`
        : `Hello. I am **MAJORIS 2.0**, your local-first autonomous intelligence OS.\n\nAsk any question, drop **your own videos, YouTube links, images, or files** onto the central core, run local tools, or connect **Ollama** / a provider key for full generative reasoning.`;
    }
    return parts.join('\n\n');
  }
}

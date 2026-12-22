// MAJORIS 2.0 — Master Spatial Intelligence OS Orchestrator.
// Connects the 3D Volumetric Golden Holographic Core, Permanent Streaming Markdown Dialogue Feed,
// On-Device WebGPU/WASM Neural LLM (Qwen 2.5 / Llama 3.2), On-Device Human Neural Voice (Piper VITS EN/FR & Kokoro-82M),
// User-Driven Spatial X-Ray Transposition (zero hardcoded videos!), Live Screen/Camera Vision, and Local OS Daemon + SSE Bridge.

import { HolographicArcCore } from './arcCore.js';
import { BrowserNeuralLLM, BROWSER_MODELS } from './neuralEngine.js';
import { MajorisVoice } from './voice.js';
import { SpatialStage } from './spatialHud.js';
import { transposeFile, transposeUrl, captureVisionFrame } from './transposer.js';
import { BrowserBrain, BUILTIN_WORKFLOWS } from './localBrain.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const state = {
  lang: 'auto',
  persona: localStorage.getItem('majoris_persona') || 'core',
  daemonUrl: localStorage.getItem('majoris_daemon_url') || (location.port === '7777' ? location.origin : ''),
  daemonToken: localStorage.getItem('majoris_daemon_token') || '',
  daemonOnline: false,
  llmConfig: JSON.parse(localStorage.getItem('majoris_llm_cfg') || '{}'),
  voiceConfig: JSON.parse(localStorage.getItem('majoris_voice_cfg') || '{"provider":"auto","speed":0.98}'),
  sse: null,
  deferredInstallPrompt: null,
  traceLog: [],
  sessionLog: [],
  workflows: BUILTIN_WORKFLOWS,
  lastVisionDataUrl: '',
};

const core = new HolographicArcCore($('#arc-canvas'));
const neuralLLM = new BrowserNeuralLLM();
const brain = new BrowserBrain();

const voice = new MajorisVoice({
  onTranscript: ({ text, final }) => {
    $('#cmd-input').value = text;
    if (final) submitCommand(text);
  },
  onStateChange: (mode) => {
    core.setMode(mode);
    updateOrbStatus(mode);
    const micBtn = $('#btn-mic');
    micBtn.setAttribute('aria-pressed', String(voice.listening));
    micBtn.classList.toggle('is-live', voice.listening);
  },
  onAudioLevel: (bins, level) => core.setAudioSpectrum(bins, level),
  onVoiceBackend: (label) => {
    const clean = String(label || 'OS Natural').slice(0, 22);
    if ($('#tel-voice')) $('#tel-voice').textContent = clean.toUpperCase();
    if ($('#banner-voice')) $('#banner-voice').textContent = clean;
    populateVoiceSelect();
  },
  onNeuralProgress: ({ progress, text, error }) => {
    core.setLoadProgress(progress || 0);
    if ($('#voice-progress-fill')) $('#voice-progress-fill').style.inlineSize = `${Math.round((progress || 0) * 100)}%`;
    if ($('#voice-progress-text')) $('#voice-progress-text').textContent = text || '';
    if (progress >= 1) {
      setTimeout(() => core.setLoadProgress(0), 900);
      $('#btn-quick-voice')?.classList.add('is-ready');
      if ($('#btn-quick-voice')) $('#btn-quick-voice').textContent = '✓ Human Voice';
    }
    if (error) pushTrace({ phase: 'error', thought: error });
  },
});
voice.setConfig(state.voiceConfig);

const stage = new SpatialStage({
  host: $('#spatial-stage'),
  arcCore: core,
  onDropToCore: async (item) => {
    core.setMode('transposing');
    core.pulseShockwave([245, 166, 35], 2);
    voice.playSfx('transpose');
    pushTrace({ phase: 'transpose', tool: 'spatial.core', thought: `Gesture-transposed "${item.title}" directly into Majoris core` });
    const summary = item.description || item.excerpt || item.title;
    brain.remember({ kind: item.kind, title: item.title, content: summary, tags: [item.kind || 'artifact'] });
    if (item.dataUrl) state.lastVisionDataUrl = item.dataUrl;
    renderMemoryPanel();
    const fr = state.lang === 'fr';
    const msg = fr
      ? `**Objet verrouillé dans le noyau :** « ${item.title} ».\n\nLe calque de données transparent X-Ray est actif. Posez-moi n'importe quelle question sur son contenu.`
      : `**Locked into Majoris core:** "${item.title}".\n\nTransparent X-Ray data is indexed. Ask any question about it.`;
    appendMessage('assistant', msg, { meta: 'SPATIAL TRANSPOSITION', lang: fr ? 'fr' : 'en' });
    voice.speak(msg, fr ? 'fr' : 'en');
    setTimeout(() => core.setMode('idle'), 1300);
  },
  onAskItem: (item) => {
    if (item.dataUrl) state.lastVisionDataUrl = item.dataUrl;
    const inp = $('#cmd-input');
    inp.value = state.lang === 'fr'
      ? `Analyse et résume « ${item.title} »`
      : `Analyze and summarize "${item.title}"`;
    inp.focus();
  },
});

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Clean lightweight Markdown renderer for rich written responses (headings, bold, italic, links, lists, code blocks)
function renderMarkdown(md) {
  let src = String(md || '');
  const codeBlocks = [];
  src = src.replace(/```([a-z0-9_-]*)\n?([\s\S]*?)```/gi, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre><code>${escapeHtml(code.trim())}</code></pre>`);
    return `@@CODE_${idx}@@`;
  });

  const blocks = src.split(/\n{2,}/).map((block) => {
    const trimmed = block.trim();
    if (!trimmed) return '';
    if (/^@@CODE_\d+@@$/.test(trimmed)) return trimmed;

    const lines = trimmed.split('\n');
    const isList = lines.every((l) => /^\s*[-*•]\s+/.test(l));
    if (isList) {
      const items = lines.map((l) => `<li>${formatInline(l.replace(/^\s*[-*•]\s+/, ''))}</li>`).join('');
      return `<ul>${items}</ul>`;
    }
    return `<p>${lines.map((l) => formatInline(l)).join('<br>')}</p>`;
  }).filter(Boolean).join('');

  return blocks.replace(/@@CODE_(\d+)@@/g, (_, i) => codeBlocks[Number(i)] || '');
}

function formatInline(raw) {
  let s = escapeHtml(raw);
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  return s;
}

// ---------------------------------------------------------------------------
// Permanent Live Written Markdown Dialogue Feed
// ---------------------------------------------------------------------------
function appendMessage(role, text, { meta = '', lang = 'en', streaming = false } = {}) {
  const host = $('#chat-stream');
  const card = document.createElement('article');
  card.className = `msg msg--${role === 'user' ? 'user' : 'ai'}${streaming ? ' msg--streaming' : ''}`;
  const ts = new Date().toLocaleTimeString('en-GB', { hour12: false });

  card.innerHTML = `
    <div class="msg__head">
      <span>${role === 'user' ? 'YOU' : 'MAJORIS 2.0'}${meta ? ` · ${escapeHtml(meta)}` : ''}</span>
      <div class="msg__head-btns">
        <span>${ts}</span>
        ${role !== 'user' ? '<button type="button" class="msg__mini msg-speak">Speak</button><button type="button" class="msg__mini msg-copy">Copy</button>' : ''}
      </div>
    </div>
    <div class="msg__body">${renderMarkdown(text)}</div>
  `;

  let currentText = text;
  if (role !== 'user') {
    card.querySelector('.msg-speak')?.addEventListener('click', () => voice.speak(currentText, lang));
    const copyBtn = card.querySelector('.msg-copy');
    copyBtn?.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(currentText); } catch { /* ignore */ }
      copyBtn.textContent = 'Copied';
      setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1400);
    });
  }

  host.append(card);
  host.scrollTop = host.scrollHeight;

  const entry = { role, text, meta, at: new Date().toISOString() };
  state.sessionLog.push(entry);
  if (state.sessionLog.length > 100) state.sessionLog.shift();

  return {
    el: card,
    update(newText, newMeta = '') {
      currentText = newText;
      entry.text = newText;
      if (newMeta) {
        entry.meta = newMeta;
        card.querySelector('.msg__head span:first-child').textContent = `MAJORIS 2.0 · ${newMeta}`;
      }
      card.querySelector('.msg__body').innerHTML = renderMarkdown(newText);
      host.scrollTop = host.scrollHeight;
    },
    finish(finalText, finalMeta = '', finalLang = 'en') {
      lang = finalLang;
      card.classList.remove('msg--streaming');
      this.update(finalText, finalMeta);
    },
  };
}

function exportSessionMarkdown() {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const md = `# MAJORIS 2.0 Session Dossier\n\n_Exported ${new Date().toISOString()}_\n\n` +
    state.sessionLog.map((t) => `### ${t.role === 'user' ? 'User' : 'MAJORIS 2.0'} (${t.at}${t.meta ? ` · ${t.meta}` : ''})\n\n${t.text}\n`).join('\n---\n\n');
  const blob = new Blob([md], { type: 'text/markdown' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `majoris-session-${stamp}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------------------------------------------------------------------------
// Glass-Box Live Trace & Status
// ---------------------------------------------------------------------------
function pushTrace(evt) {
  state.traceLog.unshift({ time: new Date().toLocaleTimeString('en-GB', { hour12: false }), ...evt });
  if (state.traceLog.length > 80) state.traceLog.length = 80;
  renderTraceLog();
}

function renderTraceLog() {
  const host = $('#glassbox-stream');
  if (!host) return;
  host.innerHTML = '';
  for (const e of state.traceLog.slice(0, 28)) {
    const row = document.createElement('div');
    row.className = `gb-row gb-row--${(e.phase || 'info').replace('.', '-')}`;
    const detail = e.thought
      || (Array.isArray(e.steps)
        ? (e.steps.length
          ? `Execution plan (${e.steps.length} step${e.steps.length === 1 ? '' : 's'}): ${e.steps.map((s) => s.tool).join(' → ')}`
          : 'Direct neural synthesis')
        : '')
      || (e.tool ? `${e.tool}${e.durationMs !== undefined ? ` (${e.durationMs}ms)` : ''}${e.rationale ? ` — ${e.rationale}` : ''}` : '')
      || (e.hits ? `Recalled ${e.hits.length} memory node(s): ${e.hits.map((h) => (h.title.length > 42 ? `${h.title.slice(0, 41)}…` : h.title)).join(' · ')}` : '')
      || (e.backend ? `Synthesized via ${e.backend} (${e.durationMs}ms)` : '')
      || e.summary
      || `${e.phase || 'event'} ok`;
    row.innerHTML = `<span class="gb-time">${e.time}</span><span class="gb-phase">${escapeHtml(e.phase || 'evt')}</span><span class="gb-msg">${escapeHtml(detail)}</span>`;
    host.append(row);
  }
}

function updateOrbStatus(mode) {
  const labels = {
    idle: state.daemonOnline ? 'LOCAL OS ONLINE · 24/7' : (neuralLLM.isReady ? 'LOCAL NEURAL BRAIN ACTIVE' : 'CORE STANDBY'),
    listening: 'LISTENING · VOICE CAPTURE',
    thinking: 'REASONING · GLASS-BOX ACTIVE',
    speaking: 'SPEAKING · NEURAL VOICE',
    transposing: 'TRANSPOSING ARTIFACT',
    loading: 'LOADING LOCAL NEURAL MODEL',
    mission: '24/7 AUTONOMOUS CYCLE',
  };
  $('#core-status').textContent = labels[mode] || 'ONLINE';
  document.body.dataset.coreMode = mode;
}

function updateBrainBanner(label) {
  if ($('#tel-brain')) $('#tel-brain').textContent = label.toUpperCase();
  const statusEl = $('#engine-status-text');
  if (statusEl) {
    const voiceLbl = $('#banner-voice')?.textContent || voice.activeVoiceLabel || 'OS Natural';
    statusEl.innerHTML = `Brain: <strong>${escapeHtml(label)}</strong> · Voice: <strong id="banner-voice">${escapeHtml(voiceLbl)}</strong>`;
  }
}

// ---------------------------------------------------------------------------
// On-Device Local Neural Brain Loader (WebGPU Qwen 2.5 / WASM Fallback)
// ---------------------------------------------------------------------------
async function loadLocalNeuralBrain(modelId = '') {
  try {
    core.setMode('loading');
    updateOrbStatus('loading');
    $('#btn-load-brain').disabled = true;
    $('#btn-quick-llm').textContent = 'Loading…';
    pushTrace({ phase: 'llm', thought: `Initializing on-device local neural LLM (${modelId || 'auto WebGPU/WASM'})…` });

    await neuralLLM.load(modelId, {
      onProgress: ({ progress, text }) => {
        core.setLoadProgress(progress);
        if ($('#brain-progress-fill')) $('#brain-progress-fill').style.inlineSize = `${Math.round(progress * 100)}%`;
        if ($('#brain-progress-text')) $('#brain-progress-text').textContent = text;
        if ($('#btn-quick-llm')) $('#btn-quick-llm').textContent = progress < 1 ? `AI ${Math.round(progress * 100)}%` : '✓ Qwen 2.5 Ready';
      },
    });

    const shortName = neuralLLM.modelId.split('-').slice(0, 2).join(' ');
    updateBrainBanner(`${shortName} (${neuralLLM.runtime.toUpperCase()})`);
    const pill = $('#daemon-pill');
    if (!state.daemonOnline && pill) {
      pill.className = 'status-pill status-pill--neural';
      pill.textContent = `ON-DEVICE ${neuralLLM.runtime.toUpperCase()} · ${shortName}`;
    }
    core.pulseShockwave([245, 166, 35], 2);
    setTimeout(() => { core.setLoadProgress(0); core.setMode('idle'); updateOrbStatus('idle'); }, 800);
    appendMessage('assistant',
      state.lang === 'fr'
        ? `**Cerveau Neural Local activé (${neuralLLM.modelId})** via \`${neuralLLM.runtime.toUpperCase()}\`.\n\nJe fonctionne désormais 100 % localement sur votre appareil, même hors ligne, pour répondre librement à toutes vos questions en français et en anglais.`
        : `**On-Device Local Neural Brain active (${neuralLLM.modelId})** via \`${neuralLLM.runtime.toUpperCase()}\`.\n\nI am now running 100% locally on your device for open-ended reasoning, coding, writing, and Q&A in English and French.`,
      { meta: neuralLLM.runtime.toUpperCase(), lang: state.lang === 'fr' ? 'fr' : 'en' }
    );
  } catch (err) {
    core.setLoadProgress(0);
    core.setMode('idle');
    if ($('#btn-quick-llm')) $('#btn-quick-llm').textContent = '⚡ Load Local AI';
    appendMessage('assistant', `Unable to load on-device model: ${err.message}. You can also connect local **Ollama** in *Install & Link*.`, { meta: 'LOCAL AI' });
  } finally {
    $('#btn-load-brain').disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Daemon Connection + Live SSE Stream
// ---------------------------------------------------------------------------
async function connectDaemon(baseUrl = state.daemonUrl) {
  if (!baseUrl) {
    const probeUrl = location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? 'http://127.0.0.1:7777' : '';
    if (!probeUrl) { updateDaemonBadge(false); return false; }
    baseUrl = probeUrl;
  }
  const clean = baseUrl.replace(/\/$/, '');
  try {
    const headers = state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {};
    const res = await fetch(`${clean}/api/status`, { headers, signal: AbortSignal.timeout(2200) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const info = await res.json();
    state.daemonUrl = clean;
    state.daemonOnline = true;
    localStorage.setItem('majoris_daemon_url', clean);
    voice.setDaemonContext({ url: clean, token: state.daemonToken, online: true });
    updateDaemonBadge(true, info);
    openSse(clean);
    await refreshDaemonPanels();
    pushTrace({
      phase: 'daemon',
      thought: `Linked to Local OS Daemon (${info.telemetry?.hostname}) · ${info.toolNames?.length || 22} tools · MCP ready · LLM: ${info.llm?.provider}`,
    });
    return true;
  } catch {
    state.daemonOnline = false;
    voice.setDaemonContext({ online: false });
    updateDaemonBadge(false);
    return false;
  }
}

function openSse(baseUrl) {
  if (state.sse) state.sse.close();
  const qs = state.daemonToken ? `?token=${encodeURIComponent(state.daemonToken)}` : '';
  const es = new EventSource(`${baseUrl}/api/events${qs}`);
  es.onmessage = (e) => {
    try {
      const evt = JSON.parse(e.data);
      if (evt.phase) pushTrace(evt);
      if (evt.type === 'mission.running') { core.setMode('mission'); core.pulseShockwave([245, 166, 35], 1); }
      else if (evt.type === 'mission.completed' || evt.type === 'mission.updated') { refreshDaemonPanels(); setTimeout(() => core.setMode('idle'), 900); }
    } catch { /* ignore */ }
  };
  state.sse = es;
}

function updateDaemonBadge(online, info = null) {
  const pill = $('#daemon-pill');
  pill.className = online ? 'status-pill status-pill--live' : 'status-pill';
  pill.textContent = online
    ? `LOCAL DAEMON · ${info?.llm?.models?.[0] || 'CORE'}`
    : 'STANDALONE LOCAL PWA';
  if (info?.telemetry && $('#tel-host')) {
    $('#tel-host').textContent = `${info.telemetry.hostname} · ${info.telemetry.cpuCores}C · ${info.telemetry.memoryPct}% RAM`;
  }
  if (info?.toolNames && $('#tel-tools')) $('#tel-tools').textContent = `${info.toolNames.length} READY`;
  if (online && info?.llm?.provider === 'ollama') updateBrainBanner(`Ollama (${info.llm.models?.[0] || 'local'})`);
  updateOrbStatus(core.mode);
}

async function refreshDaemonPanels() {
  if (!state.daemonOnline) {
    renderMissionsPanel();
    renderMemoryPanel();
    renderWorkflowsPanel();
    return;
  }
  const headers = state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {};
  try {
    const [mRes, memRes, graphRes, wfRes] = await Promise.all([
      fetch(`${state.daemonUrl}/api/missions`, { headers }),
      fetch(`${state.daemonUrl}/api/memory`, { headers }),
      fetch(`${state.daemonUrl}/api/memory/graph`, { headers }),
      fetch(`${state.daemonUrl}/api/workflows`, { headers }),
    ]);
    if (mRes.ok) renderMissionsPanel((await mRes.json()).missions);
    if (memRes.ok) {
      const items = (await memRes.json()).items;
      const graph = graphRes.ok ? await graphRes.json() : null;
      renderMemoryPanel(items, graph);
    }
    if (wfRes.ok) {
      state.workflows = (await wfRes.json()).workflows || BUILTIN_WORKFLOWS;
      renderWorkflowsPanel();
    }
  } catch { /* keep cached */ }
}

// ---------------------------------------------------------------------------
// Command Execution — Always Streams Full Written Markdown + Natural Voice
// ---------------------------------------------------------------------------
async function submitCommand(rawText, { imageDataUrl = '' } = {}) {
  const text = String(rawText || '').trim();
  if (!text) return;
  $('#cmd-input').value = '';
  appendMessage('user', text, { meta: state.persona.toUpperCase() });

  const aiBubble = appendMessage('assistant', 'Analyzing…', { meta: 'REASONING', streaming: true });
  core.setMode('thinking');
  core.pulseShockwave([245, 166, 35], 1);
  voice.playSfx('tap');
  updateOrbStatus('thinking');

  const attachedVision = imageDataUrl || (/(screen|image|frame|camera|photo|what do you see|vois|capture|écran)/i.test(text) ? state.lastVisionDataUrl : '');

  try {
    let result;
    // If on-device browser neural LLM is loaded and request is general (not an explicit OS shell/git/python/workflow tool),
    // prefer streaming directly from the local neural LLM even if daemon has no Ollama!
    const needsLocalOsTool = /^(?:py|python|js|node|run|exec|shell|\$|workflow:|git\s+|grep|list files|read\s+|note:|remember|rappelle)/i.test(text)
      || /(telemetry|télémétrie|processus|processes|every\s+\d|toutes les\s+\d)/i.test(text);

    if (state.daemonOnline && (!neuralLLM.isReady || needsLocalOsTool)) {
      const headers = {
        'Content-Type': 'application/json',
        ...(state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {}),
      };
      const res = await fetch(`${state.daemonUrl}/api/agent`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          prompt: text,
          lang: state.lang,
          persona: state.persona,
          imageDataUrl: attachedVision,
          llmConfig: state.llmConfig,
        }),
      });
      if (!res.ok) throw new Error(`Daemon HTTP ${res.status}`);
      result = await res.json();
      for (const tr of result.toolResults || []) {
        if (!tr.ok || !tr.output) continue;
        if (tr.tool === 'media.transpose') {
          stage.spawnProjection(tr.output, { xrayOpen: true });
          core.pulseShockwave([245, 166, 35], 2);
          voice.playSfx('transpose');
        } else if (tr.tool === 'code.run') {
          stage.spawnProjection({
            kind: 'code',
            title: `${tr.output.language.toUpperCase()} Sandbox (${tr.output.durationMs}ms · exit ${tr.output.exitCode})`,
            excerpt: `CODE:\n${tr.output.code}\n\nSTDOUT:\n${tr.output.stdout || '(empty)'}${tr.output.stderr ? `\n\nSTDERR:\n${tr.output.stderr}` : ''}`,
            keywords: [{ word: tr.output.language, count: 1 }, { word: `exit:${tr.output.exitCode}`, count: 1 }],
          }, { xrayOpen: true });
        }
      }
      await refreshDaemonPanels();
    } else {
      result = await brain.run(text, {
        langPref: state.lang,
        persona: state.persona,
        imageDataUrl: attachedVision,
        llmConfig: state.llmConfig,
        neuralLLM,
        onTrace: pushTrace,
        onToken: (_delta, full) => aiBubble.update(full, neuralLLM.isReady ? `${neuralLLM.runtime.toUpperCase()} STREAM` : 'LIVE SYNTHESIS'),
        onTransposeResult: (item) => {
          stage.spawnProjection(item, { xrayOpen: true });
          core.pulseShockwave([245, 166, 35], 2);
          voice.playSfx('transpose');
        },
      });
      renderMissionsPanel();
      renderMemoryPanel();
    }

    const meta = `${(result.lang || 'en').toUpperCase()} · ${result.backend || 'majoris-core'}`;
    aiBubble.finish(result.reply, meta, result.lang || 'en');
    voice.speak(result.reply, result.lang || 'en');
    if (voice.muted) setTimeout(() => core.setMode(voice.listening ? 'listening' : 'idle'), 1000);
  } catch (err) {
    pushTrace({ phase: 'error', thought: err.message });
    aiBubble.finish(`Error: ${err.message}`, 'ERROR', 'en');
    core.setMode('idle');
  }
}

async function handleUrlTranspose(url) {
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl) return;
  core.setMode('transposing');
  core.pulseShockwave([245, 166, 35], 2);
  voice.playSfx('transpose');
  pushTrace({ phase: 'transpose', tool: 'media.transpose', thought: `Transposing user URL: ${cleanUrl}` });
  const data = await transposeUrl(cleanUrl, {
    daemonBase: state.daemonOnline ? state.daemonUrl : null,
    daemonToken: state.daemonToken,
  });
  stage.spawnProjection(data, { xrayOpen: true });
  brain.remember({ kind: data.kind, title: data.title, content: `${data.title} — ${data.description || data.excerpt || ''}`, tags: [data.kind] });
  await refreshDaemonPanels();
  const fr = state.lang === 'fr';
  const msg = fr
    ? `**Source transposée :** « ${data.title} ».\n\nLe calque X-Ray transparent est ouvert. Vous pouvez le glisser sur le noyau ou poser vos questions directement ici.`
    : `**Transposed source:** "${data.title}".\n\nTransparent X-Ray layer active — drag the frame onto the core or ask questions right here.`;
  appendMessage('assistant', msg, { meta: `${(data.kind || 'DATA').toUpperCase()} X-RAY`, lang: fr ? 'fr' : 'en' });
  voice.speak(msg, fr ? 'fr' : 'en');
  setTimeout(() => core.setMode('idle'), 1100);
}

async function handleFileDrop(file) {
  core.setMode('transposing');
  core.pulseShockwave([245, 166, 35], 2);
  voice.playSfx('transpose');
  pushTrace({ phase: 'transpose', tool: 'file.transpose', thought: `Transposing user file "${file.name}" (${(file.size / 1024).toFixed(1)} KB)` });
  const item = await transposeFile(file);
  if (item.dataUrl) state.lastVisionDataUrl = item.dataUrl;
  stage.spawnProjection(item, { xrayOpen: true });
  brain.remember({ kind: item.kind, title: item.title, content: item.excerpt || item.title, tags: [item.kind] });
  if (state.daemonOnline && item.excerpt) {
    const headers = { 'Content-Type': 'application/json', ...(state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {}) };
    fetch(`${state.daemonUrl}/api/transpose`, { method: 'POST', headers, body: JSON.stringify({ title: item.title, rawText: item.excerpt }) }).catch(() => {});
  }
  await refreshDaemonPanels();
  const fr = state.lang === 'fr';
  const msg = fr
    ? `**Fichier transposé (${item.kind}) :** « ${item.title} ».\n\n${item.excerpt ? item.excerpt.slice(0, 260) : 'Données indexées et prêtes pour vos questions.'}`
    : `**Transposed file (${item.kind}):** "${item.title}".\n\n${item.excerpt ? item.excerpt.slice(0, 260) : 'Structured X-Ray data indexed and ready.'}`;
  appendMessage('assistant', msg, { meta: `FILE · ${item.kind.toUpperCase()}`, lang: fr ? 'fr' : 'en' });
  voice.speak(msg, fr ? 'fr' : 'en');
  setTimeout(() => core.setMode('idle'), 1100);
}

async function handleVisionCapture(source = 'screen') {
  try {
    core.setMode('transposing');
    pushTrace({ phase: 'vision', thought: `Requesting live ${source} frame capture…` });
    const frame = await captureVisionFrame(source);
    state.lastVisionDataUrl = frame.dataUrl;
    stage.spawnProjection(frame, { xrayOpen: true });
    brain.remember({ kind: 'vision', title: frame.title, content: frame.excerpt, tags: ['vision', source] });
    core.pulseShockwave([114, 200, 255], 2);
    voice.playSfx('transpose');
    renderMemoryPanel();
    const fr = state.lang === 'fr';
    const msg = fr
      ? `**Capture ${source === 'camera' ? 'caméra' : 'écran'} verrouillée** (${frame.width}×${frame.height}px, luminance ${frame.meanLuminance}). Posez-moi vos questions sur cette image.`
      : `**Live ${source} capture locked** (${frame.width}×${frame.height}px, luminance ${frame.meanLuminance}). Ask me anything about this frame.`;
    appendMessage('assistant', msg, { meta: `VISION · ${source.toUpperCase()}`, lang: fr ? 'fr' : 'en' });
    voice.speak(msg, fr ? 'fr' : 'en');
    setTimeout(() => core.setMode('idle'), 1100);
  } catch (err) {
    core.setMode('idle');
    appendMessage('assistant', `Vision capture cancelled or unavailable: ${err.message}`, { meta: 'VISION' });
  }
}

// ---------------------------------------------------------------------------
// Drag & Drop Anywhere Onto Spatial Viewport
// ---------------------------------------------------------------------------
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; core.setDropTarget(true); });
window.addEventListener('dragover', (e) => { e.preventDefault(); core.setPointer(e.clientX, e.clientY); });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) core.setDropTarget(false); });
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  core.setDropTarget(false);
  const files = [...(e.dataTransfer?.files || [])];
  if (files.length) {
    for (const f of files.slice(0, 4)) await handleFileDrop(f);
    return;
  }
  const droppedText = e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain') || '';
  const url = droppedText.match(/https?:\/\/[^\s]+/i)?.[0];
  if (url) await handleUrlTranspose(url);
  else if (droppedText.trim()) await submitCommand(droppedText.trim());
});

// ---------------------------------------------------------------------------
// Drawers & Panels
// ---------------------------------------------------------------------------
function toggleDrawer(name) {
  $$('.drawer').forEach((d) => {
    const show = d.dataset.drawer === name && d.hidden;
    d.hidden = !show;
  });
  $$('[data-open-drawer]').forEach((b) => {
    const target = $(`.drawer[data-drawer="${b.dataset.openDrawer}"]`);
    b.setAttribute('aria-pressed', String(target && !target.hidden));
  });
  if (name === 'memory') renderMemoryPanel();
  if (name === 'voice') populateVoiceSelect();
}

function renderWorkflowsPanel() {
  const host = $('#workflows-list');
  if (!host) return;
  host.innerHTML = '';
  for (const wf of state.workflows) {
    const card = document.createElement('div');
    card.className = 'wf-card';
    card.innerHTML = `
      <div class="wf-head">
        <strong>${escapeHtml(wf.name)}</strong>
        <button type="button" class="mini-btn mini-btn--primary" data-wf-run="${wf.id}">Run</button>
      </div>
      <p>${escapeHtml(wf.description)}</p>
    `;
    card.querySelector('[data-wf-run]').addEventListener('click', async () => {
      const topic = $('#wf-topic')?.value.trim() || '';
      toggleDrawer(null);
      await submitCommand(`workflow:${wf.id}${topic ? ` ${topic}` : ''}`);
    });
    host.append(card);
  }
}

function renderMissionsPanel(list = brain.missions) {
  const host = $('#missions-list');
  if (!host) return;
  host.innerHTML = '';
  if (!list.length) {
    host.innerHTML = '<p class="drawer__sub">No 24/7 missions armed yet. Create one above to run autonomously in the background.</p>';
    return;
  }
  for (const m of list) {
    const card = document.createElement('div');
    card.className = `msn-card${m.enabled ? '' : ' is-paused'}`;
    card.innerHTML = `
      <div class="msn-top">
        <strong>${escapeHtml(m.name)}</strong>
        <span class="msn-cadence">${m.enabled ? 'ACTIVE' : 'PAUSED'} · ${m.intervalSec}s · #${m.runCount || 0}</span>
      </div>
      <p class="msn-summary">${escapeHtml(m.lastSummary || m.prompt)}</p>
      <div class="msn-actions">
        <button type="button" class="mini-btn" data-msn-run="${m.id}">Run Now</button>
        <button type="button" class="mini-btn" data-msn-toggle="${m.id}">${m.enabled ? 'Pause' : 'Resume'}</button>
        <button type="button" class="mini-btn mini-btn--danger" data-msn-del="${m.id}">Delete</button>
      </div>
    `;
    card.querySelector('[data-msn-run]').addEventListener('click', async () => {
      if (state.daemonOnline) {
        const headers = state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {};
        await fetch(`${state.daemonUrl}/api/missions/${m.id}/run`, { method: 'POST', headers });
        await refreshDaemonPanels();
      } else await submitCommand(m.prompt);
    });
    card.querySelector('[data-msn-toggle]').addEventListener('click', async () => {
      if (state.daemonOnline) {
        const headers = state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {};
        await fetch(`${state.daemonUrl}/api/missions/${m.id}/toggle`, { method: 'POST', headers });
        await refreshDaemonPanels();
      } else { brain.toggleMission(m.id); renderMissionsPanel(); }
    });
    card.querySelector('[data-msn-del]').addEventListener('click', async () => {
      if (state.daemonOnline) {
        const headers = state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {};
        await fetch(`${state.daemonUrl}/api/missions/${m.id}`, { method: 'DELETE', headers });
        await refreshDaemonPanels();
      } else { brain.deleteMission(m.id); renderMissionsPanel(); }
    });
    host.append(card);
  }
}

function drawKnowledgeGraph(graph) {
  const canvas = $('#memory-graph-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#030508';
  ctx.fillRect(0, 0, w, h);

  const nodes = (graph?.nodes || []).slice(0, 14);
  if (!nodes.length) {
    ctx.fillStyle = 'rgba(181, 175, 162, 0.5)';
    ctx.font = '400 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('Memory graph builds automatically as you ask, remember, or transpose', w / 2, h / 2);
    return;
  }

  const cx = w / 2, cy = h / 2, rx = w * 0.37, ry = h * 0.34;
  const pos = new Map();
  nodes.forEach((n, i) => {
    const a = (i / Math.max(1, nodes.length)) * Math.PI * 2 - Math.PI / 2;
    pos.set(n.id, { x: nodes.length === 1 ? cx : cx + Math.cos(a) * rx, y: nodes.length === 1 ? cy : cy + Math.sin(a) * ry, n });
  });

  ctx.strokeStyle = 'rgba(245, 166, 35, 0.25)';
  ctx.lineWidth = 1;
  for (const e of graph?.edges || []) {
    const a = pos.get(e.source), b = pos.get(e.target);
    if (!a || !b) continue;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }

  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  for (const { x, y, n } of pos.values()) {
    ctx.fillStyle = n.kind === 'youtube' || n.kind === 'research' ? '#72c8ff' : '#ffd27d';
    ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(244, 241, 234, 0.8)';
    ctx.fillText((n.title || '').slice(0, 15), x, y + 13);
  }
}

function renderMemoryPanel(items = brain.memory, graph = null) {
  const host = $('#memory-list');
  if ($('#tel-mem')) $('#tel-mem').textContent = `${items.length} NODE${items.length === 1 ? '' : 'S'}`;
  drawKnowledgeGraph(graph || brain.buildMemoryGraph());
  if (!host) return;
  host.innerHTML = '';
  if (!items.length) {
    host.innerHTML = '<p class="drawer__sub">No memories stored yet. Say "Remember: ..." or transpose any file/link to populate your semantic memory.</p>';
    return;
  }
  for (const it of items.slice(0, 22)) {
    const card = document.createElement('div');
    card.className = 'mem-card';
    card.innerHTML = `
      <div class="mem-head">
        <span class="holo-kind">${escapeHtml((it.kind || 'FACT').toUpperCase())}</span>
        <strong>${escapeHtml(it.title)}</strong>
      </div>
      <p>${escapeHtml((it.content || '').slice(0, 170))}</p>
    `;
    host.append(card);
  }
}

function populateVoiceSelect() {
  const sel = $('#cfg-voice-select');
  if (!sel) return;
  const current = state.voiceConfig.voiceName || '';
  const list = voice.listBrowserVoices('all');
  sel.innerHTML = '<option value="">Auto-Select Highest Naturalness</option>';
  for (const v of list.slice(0, 40)) {
    const opt = document.createElement('option');
    opt.value = v.name;
    opt.textContent = `${v.natural ? '★ ' : ''}${v.name} (${v.lang})`;
    if (v.name === current) opt.selected = true;
    sel.append(opt);
  }
}

function populateBrowserModels() {
  const sel = $('#cfg-browser-model');
  if (!sel) return;
  sel.innerHTML = '';
  for (const m of BROWSER_MODELS) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.label;
    sel.append(opt);
  }
}

// ---------------------------------------------------------------------------
// User-Driven Transpose Modal & Command Palette (ZERO Hardcoded Random Content!)
// ---------------------------------------------------------------------------
function openTransposeModal() {
  $('#transpose-backdrop').hidden = false;
  $('#transpose-url-input').value = '';
  $('#transpose-url-input').focus();
}
function closeTransposeModal() { $('#transpose-backdrop').hidden = true; }

const CMDK_ACTIONS = [
  { title: 'Transpose Your Own URL / YouTube / arXiv / GitHub', desc: 'Paste any link you choose to inspect its transparent X-Ray data', tag: 'TRANSPOSE', run: openTransposeModal },
  { title: 'Open Local File (Video, Audio, Image, CSV, JSON, Code)', desc: 'Pick any file from your computer or smartphone', tag: 'FILE', run: () => $('#file-input').click() },
  { title: 'Load On-Device Local AI Brain (Qwen 2.5 WebGPU / WASM)', desc: 'Run a real local LLM directly in your browser with zero API key', tag: 'LOCAL AI', run: () => toggleDrawer('brain') },
  { title: 'Activate Human Neural Voice (Piper EN/FR or Kokoro-82M)', desc: 'Replace robotic browser speech with real on-device neural voices', tag: 'VOICE', run: () => toggleDrawer('voice') },
  { title: 'Live Screen Vision Capture', desc: 'Capture your live display into a spatial X-Ray window', tag: 'VISION', run: () => handleVisionCapture('screen') },
  { title: 'Live Camera Vision Capture', desc: 'Capture webcam or smartphone camera frame', tag: 'VISION', run: () => handleVisionCapture('camera') },
  { title: 'Run Playbook: System Health & Process Audit', desc: 'Inspect host CPU, RAM, disk, and top live processes', tag: 'PLAYBOOK', run: () => submitCommand('workflow:system-health-audit') },
  { title: 'Run Playbook: Workspace Git & Code Audit', desc: 'Check Git branch, changes, and workspace files', tag: 'PLAYBOOK', run: () => submitCommand('workflow:workspace-code-review') },
  { title: 'Open Glass-Box Live Trace', desc: 'Inspect every intent, memory hit, tool call & latency', tag: 'TRACE', run: () => toggleDrawer('glassbox') },
  { title: 'Export Written Session (.md)', desc: 'Download full Markdown conversation dossier', tag: 'EXPORT', run: exportSessionMarkdown },
];

function openCmdk() {
  $('#cmdk-backdrop').hidden = false;
  $('#cmdk-input').value = '';
  renderCmdk('');
  $('#cmdk-input').focus();
}
function closeCmdk() { $('#cmdk-backdrop').hidden = true; }

function renderCmdk(filter) {
  const q = String(filter || '').toLowerCase().trim();
  const host = $('#cmdk-list');
  host.innerHTML = '';
  for (const act of CMDK_ACTIONS.filter((a) => !q || `${a.title} ${a.desc} ${a.tag}`.toLowerCase().includes(q))) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cmdk-item';
    btn.innerHTML = `<div><strong>${escapeHtml(act.title)}</strong><span>${escapeHtml(act.desc)}</span></div><span class="cmdk-tag">${escapeHtml(act.tag)}</span>`;
    btn.addEventListener('click', () => { closeCmdk(); act.run(); });
    host.append(btn);
  }
}

// ---------------------------------------------------------------------------
// Wire All UI Events
// ---------------------------------------------------------------------------
window.addEventListener('pointermove', (e) => core.setPointer(e.clientX, e.clientY), { passive: true });
window.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if ($('#cmdk-backdrop').hidden) openCmdk(); else closeCmdk();
  } else if (e.key === 'Escape') {
    closeCmdk();
    closeTransposeModal();
  }
});

$('#btn-cmdk').addEventListener('click', openCmdk);
$('#cmdk-backdrop').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeCmdk(); });
$('#cmdk-input').addEventListener('input', (e) => renderCmdk(e.target.value));

$('#btn-close-transpose').addEventListener('click', closeTransposeModal);
$('#transpose-backdrop').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeTransposeModal(); });
$('#transpose-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = $('#transpose-url-input').value.trim();
  if (!url) return;
  closeTransposeModal();
  await handleUrlTranspose(url);
});
$('#transpose-file-input').addEventListener('change', async (e) => {
  closeTransposeModal();
  for (const f of [...(e.target.files || [])]) await handleFileDrop(f);
  e.target.value = '';
});

$('#cmd-form').addEventListener('submit', (e) => {
  e.preventDefault();
  submitCommand($('#cmd-input').value);
});

$('#btn-mic').addEventListener('click', () => {
  if (voice.listening) { voice.stopListening(); return; }
  try {
    voice.langMode = state.lang;
    voice.startListening({ continuous: $('#chk-wake').checked });
  } catch (err) {
    appendMessage('assistant', err.message, { meta: 'VOICE' });
  }
});

$('#btn-mute').addEventListener('click', (e) => {
  voice.muted = !voice.muted;
  e.currentTarget.setAttribute('aria-pressed', String(!voice.muted));
  if (voice.muted) voice.stopSpeaking();
});

$('#sel-persona').value = state.persona;
$('#sel-persona').addEventListener('change', (e) => {
  state.persona = e.target.value;
  localStorage.setItem('majoris_persona', state.persona);
  pushTrace({ phase: 'persona', thought: `Switched cognitive profile to ${state.persona.toUpperCase()}` });
});

$$('[data-lang]').forEach((b) => b.addEventListener('click', () => {
  state.lang = b.dataset.lang;
  voice.langMode = state.lang;
  $$('[data-lang]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
}));

$$('[data-open-drawer]').forEach((b) => b.addEventListener('click', () => toggleDrawer(b.dataset.openDrawer)));
$$('.drawer-close').forEach((b) => b.addEventListener('click', () => {
  b.closest('.drawer').hidden = true;
  $$('[data-open-drawer]').forEach((x) => x.setAttribute('aria-pressed', 'false'));
}));

// Quick Action Chips (100% user-driven — zero uninvited demo videos!)
$('#chip-transpose').addEventListener('click', openTransposeModal);
$('#chip-vision').addEventListener('click', () => handleVisionCapture('screen'));
$('#chip-brain').addEventListener('click', () => toggleDrawer('brain'));
$('#chip-voice').addEventListener('click', () => toggleDrawer('voice'));
$('#chip-audit').addEventListener('click', () => submitCommand('workflow:system-health-audit'));
$('#file-input').addEventListener('change', async (e) => {
  for (const f of [...(e.target.files || [])]) await handleFileDrop(f);
  e.target.value = '';
});

// Dialogue header & inline activation buttons
$('#btn-export-md').addEventListener('click', exportSessionMarkdown);
$('#btn-clear-chat').addEventListener('click', () => {
  state.sessionLog = [];
  brain.history = [];
  $('#chat-stream').innerHTML = '';
});
$('#btn-quick-llm').addEventListener('click', () => loadLocalNeuralBrain());
$('#btn-quick-voice').addEventListener('click', async () => {
  const targetLang = state.lang === 'fr' ? 'fr' : 'en';
  try {
    await voice.enableLocalNeuralVoice({ engine: 'vits', lang: targetLang });
    voice.speak(
      targetLang === 'fr'
        ? 'Voix neuronale humaine activée. Majoris deux point zéro est prêt.'
        : 'Human neural voice active. Majoris two point zero is ready.',
      targetLang
    );
  } catch (err) {
    appendMessage('assistant', `Neural voice download interrupted: ${err.message}`, { meta: 'VOICE' });
  }
});

// Local Neural Brain Drawer
$('#brain-form').addEventListener('submit', (e) => {
  e.preventDefault();
  loadLocalNeuralBrain($('#cfg-browser-model').value);
});
$('#btn-purge-brain').addEventListener('click', async () => {
  await neuralLLM.purgeCache();
  $('#brain-progress-fill').style.inlineSize = '0%';
  $('#brain-progress-text').textContent = 'Model cache purged from local browser storage.';
  updateBrainBanner('Live Knowledge');
});

// Human Voice Studio Drawer
$('#btn-enable-vits-fr').addEventListener('click', async () => {
  await voice.enableLocalNeuralVoice({ engine: 'vits', lang: 'fr' });
  voice.speak('Bonjour. Ma voix neuronale française naturelle est désormais active en local.', 'fr');
});
$('#btn-enable-vits-en').addEventListener('click', async () => {
  await voice.enableLocalNeuralVoice({ engine: 'vits', lang: 'en' });
  voice.speak('Hello. My local human neural voice is now online and ready to assist you.', 'en');
});
$('#btn-enable-kokoro').addEventListener('click', async () => {
  await voice.enableLocalNeuralVoice({ engine: 'kokoro', lang: 'en' });
  voice.speak('Kokoro neural voice engine initialized locally. Ready for voice and written commands.', 'en');
});

$('#cfg-voice-provider').value = state.voiceConfig.provider || 'auto';
$('#cfg-voice-custom').value = state.voiceConfig.customVoice || '';
$('#cfg-tts-url').value = state.voiceConfig.ttsBaseUrl || '';
$('#cfg-voice-speed').value = String(state.voiceConfig.speed || 0.98);
$('#voice-speed-val').textContent = `${Number(state.voiceConfig.speed || 0.98).toFixed(2)}×`;
$('#cfg-voice-speed').addEventListener('input', (e) => { $('#voice-speed-val').textContent = `${Number(e.target.value).toFixed(2)}×`; });
$('#voice-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const custom = $('#cfg-voice-custom').value.trim();
  const selected = $('#cfg-voice-select').value;
  state.voiceConfig = {
    ...state.voiceConfig,
    provider: $('#cfg-voice-provider').value,
    voiceName: custom || selected,
    customVoice: custom,
    ttsBaseUrl: $('#cfg-tts-url').value.trim(),
    apiKey: $('#cfg-tts-key').value.trim() || state.voiceConfig.apiKey || '',
    speed: Number($('#cfg-voice-speed').value) || 0.98,
  };
  localStorage.setItem('majoris_voice_cfg', JSON.stringify(state.voiceConfig));
  voice.setConfig(state.voiceConfig);
  appendMessage('assistant', `Voice Studio updated (**${state.voiceConfig.provider}** · \`${state.voiceConfig.speed}×\`).`, { meta: 'VOICE STUDIO' });
});
$('#btn-test-fr').addEventListener('click', () => voice.speak('Majoris deux point zéro opérationnel. Calibration vocale terminée.', 'fr'));
$('#btn-test-en').addEventListener('click', () => voice.speak('Majoris two point zero operational. Voice calibration complete.', 'en'));

// 24/7 Mission Form
$('#mission-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('#msn-name').value.trim();
  const prompt = $('#msn-prompt').value.trim();
  const webhookUrl = $('#msn-webhook').value.trim();
  const intervalSec = parseInt($('#msn-sec').value, 10) || 120;
  if (!prompt) return;
  if (state.daemonOnline) {
    const headers = { 'Content-Type': 'application/json', ...(state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {}) };
    await fetch(`${state.daemonUrl}/api/missions`, { method: 'POST', headers, body: JSON.stringify({ name, prompt, intervalSec, webhookUrl }) });
    await refreshDaemonPanels();
  } else {
    brain.addMission({ name, prompt, intervalSec, webhookUrl });
    renderMissionsPanel();
  }
  $('#msn-name').value = '';
  $('#msn-prompt').value = '';
  $('#msn-webhook').value = '';
  core.pulseShockwave([245, 166, 35], 2);
});

// Daemon + Ollama / BYOK Form
$('#connect-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  state.daemonUrl = $('#cfg-daemon').value.trim();
  state.daemonToken = $('#cfg-token').value.trim();
  state.llmConfig = {
    openaiBase: $('#cfg-llm-base').value.trim(),
    openaiKey: $('#cfg-llm-key').value.trim(),
    model: $('#cfg-llm-model').value.trim() || 'llama3.2',
  };
  localStorage.setItem('majoris_daemon_url', state.daemonUrl);
  localStorage.setItem('majoris_daemon_token', state.daemonToken);
  localStorage.setItem('majoris_llm_cfg', JSON.stringify(state.llmConfig));
  const ok = await connectDaemon(state.daemonUrl);
  appendMessage('assistant', ok ? `Connected to local MAJORIS daemon at \`${state.daemonUrl}\`.` : 'Connection settings saved (Standalone / BYOK mode).', { meta: 'BRIDGE' });
});

$$('[data-copy-cmd]').forEach((btn) => btn.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(btn.dataset.copyCmd); } catch { /* ignore */ }
  const orig = btn.textContent;
  btn.textContent = 'Copied';
  setTimeout(() => { btn.textContent = orig; }, 1500);
}));

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  state.deferredInstallPrompt = e;
  $('#btn-install-pwa').hidden = false;
});
$('#btn-install-pwa').addEventListener('click', async () => {
  if (state.deferredInstallPrompt) {
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
  } else toggleDrawer('connect');
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// ---------------------------------------------------------------------------
// Boot Sequence
// ---------------------------------------------------------------------------
$('#cfg-daemon').value = state.daemonUrl;
$('#cfg-llm-base').value = state.llmConfig.openaiBase || '';
$('#cfg-llm-model').value = state.llmConfig.model || 'llama3.2';

populateBrowserModels();
populateVoiceSelect();
renderWorkflowsPanel();
renderMissionsPanel();
renderMemoryPanel();

appendMessage('assistant',
  '**MAJORIS 2.0 online.** Ask any question in **English or French**, drag **your own videos, YouTube links, images, or files** onto the golden core, or click **⚡ Load Local AI** & **◉ Human Voice** above to run Qwen 2.5 and natural neural speech 100% locally on your device.',
  { meta: 'SYSTEM READY', lang: 'en' }
);

pushTrace({ phase: 'boot', thought: 'MAJORIS 2.0 Volumetric Golden Core initialized · Permanent Markdown Dialogue · On-Device Qwen 2.5 & Piper/Kokoro Neural Voice ready.' });
connectDaemon();
core.pulseShockwave([245, 166, 35], 1);

window.MAJORIS = {
  state,
  core,
  stage,
  brain,
  neuralLLM,
  voice,
  submitCommand,
  handleUrlTranspose,
  handleVisionCapture,
  loadLocalNeuralBrain,
  openTransposeModal,
  closeTransposeModal,
  toggleDrawer,
  openCmdk,
  closeCmdk,
  exportSessionMarkdown,
};

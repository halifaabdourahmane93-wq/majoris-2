// MAJORIS 2.0 — Master Electric-Cyan Holographic Spatial Intelligence OS Orchestrator.
// Wires: 60-120fps Arc-Reactor Core, 3-zone Live Telemetry Gauges & Glass-Box Trace Rail,
// Mini Audio Oscilloscope, NDJSON Streaming Daemon (/api/agent/stream) with Abort & tok/s,
// On-Device WebGPU/WASM Qwen 2.5 LLM, Automatic OPFS-Cached Human Neural Voice (Piper EN/FR & Kokoro-82M)
// with Sentence-Level Streaming Speech Queue, User-Driven X-Ray Transposition, and Native <dialog> Modals.

import { HolographicArcCore } from './arcCore.js';
import { BrowserNeuralLLM, BROWSER_MODELS } from './neuralEngine.js';
import { MajorisVoice } from './voice.js';
import { SpatialStage } from './spatialHud.js';
import { transposeFile, transposeUrl, captureVisionFrame } from './transposer.js';
import { BrowserBrain, BUILTIN_WORKFLOWS } from './localBrain.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const GAUGE_CIRC = 163.36; // 2 * Math.PI * 26

const state = {
  lang: 'auto',
  persona: localStorage.getItem('majoris_persona') || 'core',
  daemonUrl: localStorage.getItem('majoris_daemon_url') || (location.port === '7777' ? location.origin : ''),
  daemonToken: localStorage.getItem('majoris_daemon_token') || '',
  daemonOnline: false,
  llmConfig: JSON.parse(localStorage.getItem('majoris_llm_cfg') || '{}'),
  voiceConfig: JSON.parse(localStorage.getItem('majoris_voice_cfg') || '{"provider":"auto","speed":0.98,"vitsVoiceEn":"en_GB-alan-medium","vitsVoiceFr":"fr_FR-tom-medium"}'),
  autoWarmVoice: localStorage.getItem('majoris_autowarm_voice') !== 'off',
  sse: null,
  deferredInstallPrompt: null,
  traceLog: [],
  sessionLog: [],
  workflows: BUILTIN_WORKFLOWS,
  lastVisionDataUrl: '',
  activeArtifact: null,
  streamAbort: null,
  lastLatencyMs: 0,
  cpuPct: 0,
  ramPct: 0,
  audioBins: null,
  audioLevel: 0,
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
  onAudioLevel: (bins, level) => {
    state.audioBins = bins;
    state.audioLevel = level;
    core.setAudioSpectrum(bins, level);
  },
  onVoiceBackend: (label) => {
    const clean = String(label || 'OS Natural').slice(0, 20);
    if ($('#tel-voice')) $('#tel-voice').textContent = clean.toUpperCase();
    if ($('#m-voice')) $('#m-voice').textContent = clean.slice(0, 10).toUpperCase();
    if ($('#banner-voice')) $('#banner-voice').textContent = clean;
    core.setHudData({ voice: clean.toUpperCase() });
    populateVoiceSelect();
  },
  onNeuralProgress: ({ progress, text, error }) => {
    const pct = Math.round((progress || 0) * 100);
    core.setLoadProgress(progress || 0, pct < 100 ? `NEURAL VOICE ${pct}%` : '');
    if ($('#voice-progress-fill')) $('#voice-progress-fill').style.inlineSize = `${pct}%`;
    if ($('#voice-progress-text')) $('#voice-progress-text').textContent = text || '';
    if (progress >= 1) {
      setTimeout(() => core.setLoadProgress(0, ''), 900);
      $('#btn-quick-voice')?.classList.add('is-ready');
      $('#btn-side-voice')?.classList.add('is-ready');
      if ($('#btn-quick-voice')) $('#btn-quick-voice').textContent = '✓ Human Voice';
    }
    if (error) pushTrace({ phase: 'error', thought: error });
  },
});
voice.setConfig(state.voiceConfig);

function compactArtifactForWire(item) {
  if (!item?.title) return null;
  return {
    kind: item.kind,
    title: item.title,
    author: item.author || '',
    chapters: (item.chapters || []).slice(0, 10),
    description: String(item.description || '').slice(0, 1500),
    transcript: String(item.transcript || '').slice(0, 2000),
    excerpt: String(item.excerpt || '').slice(0, 1600),
  };
}

function setActiveArtifact(item) {
  state.activeArtifact = item || null;
  brain.setActiveArtifact(item);
}

const stage = new SpatialStage({
  host: $('#spatial-stage'),
  arcCore: core,
  onFocusItem: (item) => setActiveArtifact(item),
  onDropToCore: async (item) => {
    setActiveArtifact(item);
    core.setMode('transposing');
    core.pulseShockwave([0, 229, 255], 2);
    voice.playSfx('transpose');
    pushTrace({ phase: 'transpose', tool: 'spatial.core', thought: `Locked "${item.title}" onto cyan arc core` });
    const summary = item.description || item.excerpt || item.title;
    brain.remember({ kind: item.kind, title: item.title, content: summary, tags: [item.kind || 'artifact'] });
    if (item.dataUrl) state.lastVisionDataUrl = item.dataUrl;
    renderMemoryPanel();
    const fr = state.lang === 'fr';
    const msg = fr
      ? `**Objet verrouillé dans le noyau :** « ${item.title} ».\n\nLe calque X-Ray cyan est actif. Posez-moi n'importe quelle question sur son contenu.`
      : `**Locked into Majoris core:** "${item.title}".\n\nCyan X-Ray data is indexed. Ask any question about it.`;
    appendMessage('assistant', msg, { meta: 'SPATIAL TRANSPOSITION', lang: fr ? 'fr' : 'en' });
    voice.speak(msg, fr ? 'fr' : 'en');
    setTimeout(() => core.setMode('idle'), 1100);
  },
  onAskItem: (item) => {
    setActiveArtifact(item);
    if (item.dataUrl) state.lastVisionDataUrl = item.dataUrl;
    const inp = $('#cmd-input');
    inp.value = state.lang === 'fr'
      ? `Résume et analyse « ${item.title} »`
      : `Summarize and analyze "${item.title}"`;
    inp.focus();
  },
});

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Rich lightweight Markdown renderer (code blocks, headings, tables, lists, bold, italic, links)
function renderMarkdown(md) {
  let src = String(md || '');
  const codeBlocks = [];
  src = src.replace(/```([a-z0-9_-]*)\n?([\s\S]*?)```/gi, (_, _lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre><code>${escapeHtml(code.trim())}</code></pre>`);
    return `@@CODE_${idx}@@`;
  });

  const blocks = src.split(/\n{2,}/).map((block) => {
    const trimmed = block.trim();
    if (!trimmed) return '';
    if (/^@@CODE_\d+@@$/.test(trimmed)) return trimmed;

    const lines = trimmed.split('\n');
    if (lines.length === 1 && /^###\s+/.test(lines[0])) return `<h3>${formatInline(lines[0].replace(/^###\s+/, ''))}</h3>`;
    if (lines.length === 1 && /^##\s+/.test(lines[0])) return `<h2>${formatInline(lines[0].replace(/^##\s+/, ''))}</h2>`;

    // Markdown table support
    if (lines.length >= 2 && lines[0].includes('|') && /^\s*\|?\s*[-:]+[-|:\s]*$/.test(lines[1])) {
      const parseRow = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const headers = parseRow(lines[0]).map((h) => `<th>${formatInline(h)}</th>`).join('');
      const rows = lines.slice(2).filter((r) => r.includes('|')).map((r) => `<tr>${parseRow(r).map((c) => `<td>${formatInline(c)}</td>`).join('')}</tr>`).join('');
      return `<table><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table>`;
    }

    if (lines.every((l) => /^\s*[-*•]\s+/.test(l))) {
      return `<ul>${lines.map((l) => `<li>${formatInline(l.replace(/^\s*[-*•]\s+/, ''))}</li>`).join('')}</ul>`;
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
// Live Dialogue Feed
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
// Glass-Box Live Trace (both left tactical rail AND expandable drawer!)
// ---------------------------------------------------------------------------
function formatTraceDetail(e) {
  return e.thought
    || (Array.isArray(e.steps)
      ? (e.steps.length
        ? `Plan (${e.steps.length}): ${e.steps.map((s) => s.tool).join(' → ')}`
        : 'Direct synthesis')
      : '')
    || (e.tool ? `${e.tool}${e.durationMs !== undefined ? ` (${e.durationMs}ms)` : ''}${e.rationale ? ` — ${e.rationale}` : ''}` : '')
    || (e.hits ? `Recalled ${e.hits.length} node(s): ${e.hits.map((h) => h.title.slice(0, 26)).join(' · ')}` : '')
    || (e.backend ? `${e.backend} (${e.durationMs}ms${e.tokPerSec ? ` · ${e.tokPerSec} tok/s` : ''})` : '')
    || e.summary
    || `${e.phase || 'event'} ok`;
}

function pushTrace(evt) {
  if (evt?.id && state.traceLog.some((x) => x.id === evt.id)) return;
  state.traceLog.unshift({ time: new Date().toLocaleTimeString('en-GB', { hour12: false }), ...evt });
  if (state.traceLog.length > 80) state.traceLog.length = 80;
  renderTraceLog();
}

function renderTraceLog() {
  const drawerHost = $('#glassbox-stream');
  if (drawerHost) {
    drawerHost.innerHTML = '';
    for (const e of state.traceLog.slice(0, 28)) {
      const row = document.createElement('div');
      row.className = `gb-row gb-row--${(e.phase || 'info').replace('.', '-')}`;
      row.innerHTML = `<span class="gb-time">${e.time}</span><span class="gb-phase">${escapeHtml(e.phase || 'evt')}</span><span class="gb-msg">${escapeHtml(formatTraceDetail(e))}</span>`;
      drawerHost.append(row);
    }
  }
  const railHost = $('#hud-trace-live');
  if (railHost) {
    railHost.innerHTML = '';
    for (const e of state.traceLog.slice(0, 12)) {
      const row = document.createElement('div');
      row.className = `ht-row ht-row--${(e.phase || 'info').replace('.', '-')}`;
      row.innerHTML = `<strong>${escapeHtml(e.phase || 'evt')}</strong>${escapeHtml(formatTraceDetail(e))}`;
      railHost.append(row);
    }
  }
}

function updateOrbStatus(mode) {
  const labels = {
    idle: state.daemonOnline ? 'LOCAL OS ONLINE · 24/7' : (neuralLLM.isReady ? 'LOCAL NEURAL ACTIVE' : 'CORE STANDBY'),
    listening: 'LISTENING · VOICE CAPTURE',
    thinking: 'COMPUTING · GLASS-BOX',
    speaking: 'SPEAKING · NEURAL VOICE',
    transposing: 'TRANSPOSING ARTIFACT',
    loading: 'LOADING NEURAL ENGINE',
    mission: '24/7 AUTONOMOUS CYCLE',
  };
  $('#core-status').textContent = labels[mode] || 'ONLINE';
  document.body.dataset.coreMode = mode;
}

function updateBrainBanner(label) {
  if ($('#tel-brain')) $('#tel-brain').textContent = label.toUpperCase();
  if ($('#m-brain')) $('#m-brain').textContent = label.split(' ')[0].toUpperCase();
  core.setHudData({ brain: label.toUpperCase() });
  const statusEl = $('#engine-status-text');
  if (statusEl) {
    const voiceLbl = $('#banner-voice')?.textContent || voice.activeVoiceLabel || 'OS Natural';
    statusEl.innerHTML = `Brain: <strong>${escapeHtml(label)}</strong> · Voice: <strong id="banner-voice">${escapeHtml(voiceLbl)}</strong>`;
  }
}

// ---------------------------------------------------------------------------
// Live Circular SVG Telemetry Gauges, Clock & Mini Acoustic Oscilloscope
// ---------------------------------------------------------------------------
function setGauge(circleId, txtId, pct, labelOverride = null) {
  const clamped = Math.max(0, Math.min(100, pct));
  const el = $(circleId);
  const txt = $(txtId);
  if (el) el.style.strokeDashoffset = String((GAUGE_CIRC * (1 - clamped / 100)).toFixed(2));
  if (txt) txt.textContent = labelOverride !== null ? labelOverride : `${Math.round(clamped)}%`;
}

function updateClockAndPerf() {
  if (document.hidden) return;
  const nowStr = new Date().toLocaleTimeString('en-GB', { hour12: false });
  if ($('#hud-clock')) $('#hud-clock').textContent = nowStr;
  const perf = core.getPerfStats();
  setGauge('#gauge-fps', '#gauge-fps-txt', Math.min(100, (perf.fps / 60) * 100), String(perf.fps));
  if ($('#m-fps')) $('#m-fps').textContent = String(perf.fps);
  if ($('#tel-perf')) $('#tel-perf').textContent = `${perf.frameMs.toFixed(1)}ms`;
  if (!state.daemonOnline) {
    const heap = performance.memory ? Math.round((performance.memory.usedJSHeapSize / performance.memory.jsHeapSizeLimit) * 100) : Math.min(38, 12 + Math.round(brain.memory.length * 0.6));
    const pseudoCpu = Math.min(95, Math.round(4 + core.energy * 26 + state.audioLevel * 35));
    setGauge('#gauge-cpu', '#gauge-cpu-txt', pseudoCpu);
    setGauge('#gauge-ram', '#gauge-ram-txt', heap);
    if ($('#m-cpu')) $('#m-cpu').textContent = `${pseudoCpu}%`;
    if ($('#m-ram')) $('#m-ram').textContent = `${heap}%`;
    core.setHudData({ cpuPct: pseudoCpu, ramPct: heap, memNodes: brain.memory.length });
  }
}

async function pollLiveTelemetry() {
  if (!state.daemonOnline || document.hidden) return;
  try {
    const headers = state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {};
    const res = await fetch(`${state.daemonUrl}/api/telemetry`, { headers, signal: AbortSignal.timeout(1500) });
    if (!res.ok) return;
    const d = await res.json();
    const t = d.telemetry || {};
    state.cpuPct = t.cpuPct ?? 0;
    state.ramPct = t.memoryPct ?? 0;
    setGauge('#gauge-cpu', '#gauge-cpu-txt', state.cpuPct);
    setGauge('#gauge-ram', '#gauge-ram-txt', state.ramPct);
    if ($('#m-cpu')) $('#m-cpu').textContent = `${state.cpuPct}%`;
    if ($('#m-ram')) $('#m-ram').textContent = `${state.ramPct}%`;
    if ($('#tel-host')) $('#tel-host').textContent = `${t.hostname} · ${t.cpuCores}C`;
    if ($('#tel-tools')) $('#tel-tools').textContent = `${d.toolCount || 23} TOOLS`;
    if ($('#tel-mem')) $('#tel-mem').textContent = `${d.memoryCount ?? 0} NODES`;
    core.setHudData({ cpuPct: state.cpuPct, ramPct: state.ramPct, memNodes: d.memoryCount ?? 0 });
  } catch { /* silent */ }
}

const scopeCanvas = $('#mini-scope');
const scopeCtx = scopeCanvas ? scopeCanvas.getContext('2d') : null;
let scopePhase = 0;
function drawMiniScope() {
  requestAnimationFrame(drawMiniScope);
  if (!scopeCtx || document.hidden || core.paused) return;
  const w = scopeCanvas.width, h = scopeCanvas.height;
  scopeCtx.fillStyle = '#000c18';
  scopeCtx.fillRect(0, 0, w, h);

  // Faint center grid line
  scopeCtx.strokeStyle = 'rgba(0, 229, 255, 0.14)';
  scopeCtx.lineWidth = 1;
  scopeCtx.beginPath();
  scopeCtx.moveTo(0, h / 2);
  scopeCtx.lineTo(w, h / 2);
  scopeCtx.stroke();

  scopePhase += 0.12 + state.audioLevel * 0.2;
  const bins = state.audioBins;
  scopeCtx.strokeStyle = state.audioLevel > 0.04 ? '#7df9ff' : '#00e5ff';
  scopeCtx.lineWidth = 1.6;
  scopeCtx.beginPath();
  for (let x = 0; x < w; x += 3) {
    let amp;
    if (bins && state.audioLevel > 0.03) {
      const idx = Math.floor((x / w) * Math.min(64, bins.length));
      amp = (bins[idx] / 255) * (h * 0.44);
    } else {
      amp = Math.sin(x * 0.09 + scopePhase) * (3 + core.energy * 6) * Math.sin((x / w) * Math.PI);
    }
    const y = h / 2 + amp * Math.sin(x * 0.18 - scopePhase * 0.8);
    if (x === 0) scopeCtx.moveTo(x, y);
    else scopeCtx.lineTo(x, y);
  }
  scopeCtx.stroke();
}

// ---------------------------------------------------------------------------
// On-Device Local Neural Brain Loader (WebGPU Qwen 2.5 / WASM TextStreamer)
// ---------------------------------------------------------------------------
async function loadLocalNeuralBrain(modelId = '') {
  try {
    core.setMode('loading');
    updateOrbStatus('loading');
    $('#btn-load-brain').disabled = true;
    $('#btn-quick-llm').textContent = 'Loading…';
    pushTrace({ phase: 'llm', thought: `Initializing local neural LLM (${modelId || 'auto WebGPU/WASM'})…` });

    await neuralLLM.load(modelId, {
      onProgress: ({ progress, text }) => {
        const pct = Math.round(progress * 100);
        core.setLoadProgress(progress, pct < 100 ? `LOCAL AI ${pct}%` : '');
        if ($('#brain-progress-fill')) $('#brain-progress-fill').style.inlineSize = `${pct}%`;
        if ($('#brain-progress-text')) $('#brain-progress-text').textContent = text;
        if ($('#btn-quick-llm')) $('#btn-quick-llm').textContent = pct < 100 ? `AI ${pct}%` : '✓ Qwen 2.5 Ready';
      },
    });

    const shortName = neuralLLM.modelId.split('-').slice(0, 2).join(' ');
    updateBrainBanner(`${shortName} (${neuralLLM.runtime.toUpperCase()})`);
    $('#btn-quick-llm')?.classList.add('is-ready');
    $('#btn-side-llm')?.classList.add('is-ready');
    const pill = $('#daemon-pill');
    if (!state.daemonOnline && pill) {
      pill.className = 'status-pill status-pill--neural';
      pill.textContent = `ON-DEVICE ${neuralLLM.runtime.toUpperCase()} · ${shortName}`;
    }
    core.pulseShockwave([0, 229, 255], 2);
    setTimeout(() => { core.setLoadProgress(0, ''); core.setMode('idle'); updateOrbStatus('idle'); }, 800);
    appendMessage('assistant',
      state.lang === 'fr'
        ? `**Cerveau Neural Local activé (${neuralLLM.modelId})** via \`${neuralLLM.runtime.toUpperCase()}\`.\n\nJe génère désormais mes réponses en streaming 100 % localement sur votre appareil.`
        : `**On-Device Local Neural Brain active (${neuralLLM.modelId})** via \`${neuralLLM.runtime.toUpperCase()}\`.\n\nGenerating live streamed tokens 100% locally on your device.`,
      { meta: neuralLLM.runtime.toUpperCase(), lang: state.lang === 'fr' ? 'fr' : 'en' }
    );
  } catch (err) {
    core.setLoadProgress(0, '');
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
      thought: `Linked to Local OS Daemon (${info.telemetry?.hostname}) · ${info.toolNames?.length || 23} tools · MCP ready · LLM: ${info.llm?.provider}`,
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
      if (evt.type === 'mission.running') { core.setMode('mission'); core.pulseShockwave([46, 242, 165], 1); }
      else if (evt.type === 'mission.completed' || evt.type === 'mission.updated') { refreshDaemonPanels(); setTimeout(() => core.setMode('idle'), 900); }
    } catch { /* ignore */ }
  };
  state.sse = es;
}

function updateDaemonBadge(online, info = null) {
  const pill = $('#daemon-pill');
  pill.className = online ? 'status-pill status-pill--live' : 'status-pill';
  pill.textContent = online
    ? `DAEMON LIVE · ${info?.llm?.models?.[0] || 'CORE'}`
    : 'STANDALONE LOCAL PWA';
  if (info?.telemetry) {
    if ($('#tel-host')) $('#tel-host').textContent = `${info.telemetry.hostname} · ${info.telemetry.cpuCores}C`;
    setGauge('#gauge-cpu', '#gauge-cpu-txt', info.telemetry.cpuPct ?? 0);
    setGauge('#gauge-ram', '#gauge-ram-txt', info.telemetry.memoryPct ?? 0);
    core.setHudData({ cpuPct: info.telemetry.cpuPct ?? 0, ramPct: info.telemetry.memoryPct ?? 0 });
  }
  if (info?.toolNames && $('#tel-tools')) $('#tel-tools').textContent = `${info.toolNames.length} TOOLS`;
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
// Command Execution — Real NDJSON Stream + Live Speech Queue + Stop Button
// ---------------------------------------------------------------------------
async function submitCommand(rawText, { imageDataUrl = '' } = {}) {
  const text = String(rawText || '').trim();
  if (!text) return;
  $('#cmd-input').value = '';
  appendMessage('user', text, { meta: state.persona.toUpperCase() });

  const tStart = performance.now();
  const aiBubble = appendMessage('assistant', 'Analyzing…', { meta: 'COMPUTING', streaming: true });
  const stopBtn = $('#btn-stop-gen');
  if (stopBtn) stopBtn.hidden = false;
  if ($('#dialogue-metrics')) $('#dialogue-metrics').textContent = 'STREAMING…';

  state.streamAbort?.abort();
  const abortCtrl = new AbortController();
  state.streamAbort = abortCtrl;

  core.setMode('thinking');
  core.pulseShockwave([0, 229, 255], 1);
  voice.playSfx('tap');
  updateOrbStatus('thinking');

  const guessLang = state.lang === 'auto' ? (/[éèêëàâùûçœ]|\b(bonjour|salut|météo|explique|résume|qui|comment)\b/i.test(text) ? 'fr' : 'en') : state.lang;
  const attachedVision = imageDataUrl || (/(screen|image|frame|camera|photo|what do you see|vois|capture|écran)/i.test(text) ? state.lastVisionDataUrl : '');

  try {
    let result = null;
    const needsLocalOsTool = /^(?:py|python|js|node|run|exec|shell|\$|workflow:|git\s+|grep|list files|read\s+|note:|remember|rappelle)/i.test(text)
      || /(telemetry|télémétrie|processus|processes|every\s+\d|toutes les\s+\d)/i.test(text);
    const isBrowserInstantUtil = /\b(uuid|guid|sha-?256|base64|password|mot de passe|time|clock|heure|convert(?:is)?)\b/i.test(text)
      && !needsLocalOsTool;

    if (state.daemonOnline && (!neuralLLM.isReady || needsLocalOsTool) && !isBrowserInstantUtil) {
      const headers = {
        'Content-Type': 'application/json',
        ...(state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {}),
      };
      const res = await fetch(`${state.daemonUrl}/api/agent/stream`, {
        method: 'POST',
        headers,
        signal: abortCtrl.signal,
        body: JSON.stringify({
          prompt: text,
          lang: state.lang,
          persona: state.persona,
          imageDataUrl: attachedVision,
          activeArtifact: compactArtifactForWire(state.activeArtifact),
          llmConfig: state.llmConfig,
        }),
      });
      if (!res.ok || !res.body) throw new Error(`Daemon HTTP ${res.status}`);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let fullStreamed = '';
      let streamStartedSpeech = false;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          let frame;
          try { frame = JSON.parse(line); } catch { continue; }
          if (frame.type === 'trace' && frame.event?.phase) {
            pushTrace(frame.event);
          } else if (frame.type === 'token' && frame.delta) {
            fullStreamed += frame.delta;
            aiBubble.update(fullStreamed, 'STREAMING');
            if (!voice.muted) {
              if (!streamStartedSpeech) {
                voice.beginStreamSpeech(guessLang);
                streamStartedSpeech = true;
              }
              voice.pushStreamDelta(frame.delta);
            }
          } else if (frame.type === 'done') {
            result = frame.result;
          } else if (frame.type === 'error') {
            throw new Error(frame.error);
          }
        }
      }
      if (streamStartedSpeech) voice.endStreamSpeech(result?.lang || guessLang);

      if (result) {
        for (const tr of result.toolResults || []) {
          if (!tr.ok || !tr.output) continue;
          if (tr.tool === 'media.transpose') {
            stage.spawnProjection(tr.output, { xrayOpen: true });
            core.pulseShockwave([0, 229, 255], 2);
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
      }
    } else {
      let streamStartedSpeech = false;
      result = await brain.run(text, {
        langPref: state.lang,
        persona: state.persona,
        imageDataUrl: attachedVision,
        llmConfig: state.llmConfig,
        neuralLLM,
        onTrace: pushTrace,
        onToken: (delta, full, tokPerSec) => {
          aiBubble.update(full, neuralLLM.isReady ? `${neuralLLM.runtime.toUpperCase()} · ${tokPerSec || 0} TOK/S` : 'LIVE SYNTHESIS');
          if ($('#dialogue-metrics') && tokPerSec) $('#dialogue-metrics').textContent = `${tokPerSec} TOK/S`;
          if (!voice.muted && delta) {
            if (!streamStartedSpeech) {
              voice.beginStreamSpeech(guessLang);
              streamStartedSpeech = true;
            }
            voice.pushStreamDelta(delta);
          }
        },
        onTransposeResult: (item) => {
          stage.spawnProjection(item, { xrayOpen: true });
          core.pulseShockwave([0, 229, 255], 2);
          voice.playSfx('transpose');
        },
      });
      if (streamStartedSpeech) voice.endStreamSpeech(result?.lang || guessLang);
      renderMissionsPanel();
      renderMemoryPanel();
    }

    const totalMs = Math.round(performance.now() - tStart);
    state.lastLatencyMs = totalMs;
    core.setHudData({ latencyMs: totalMs });
    if ($('#dialogue-metrics')) {
      $('#dialogue-metrics').textContent = result?.tokPerSec ? `${result.tokPerSec} TOK/S · ${totalMs}ms` : `${totalMs}ms`;
    }

    const meta = `${(result?.lang || 'en').toUpperCase()} · ${result?.backend || 'majoris-core'}`;
    aiBubble.finish(result?.reply || 'No response.', meta, result?.lang || 'en');
    if (voice.muted) {
      setTimeout(() => {
        const nextMode = voice.listening ? 'listening' : 'idle';
        core.setMode(nextMode);
        updateOrbStatus(nextMode);
      }, 350);
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      aiBubble.finish('Generation stopped.', 'ABORTED', 'en');
    } else {
      pushTrace({ phase: 'error', thought: err.message });
      aiBubble.finish(`Error: ${err.message}`, 'ERROR', 'en');
    }
    core.setMode('idle');
    updateOrbStatus('idle');
    if ($('#dialogue-metrics')) $('#dialogue-metrics').textContent = 'IDLE';
  } finally {
    if (stopBtn) stopBtn.hidden = true;
    state.streamAbort = null;
  }
}

async function handleUrlTranspose(url) {
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl) return;
  core.setMode('transposing');
  core.pulseShockwave([0, 229, 255], 2);
  voice.playSfx('transpose');
  pushTrace({ phase: 'transpose', tool: 'media.transpose', thought: `Transposing URL: ${cleanUrl}` });
  const data = await transposeUrl(cleanUrl, {
    daemonBase: state.daemonOnline ? state.daemonUrl : null,
    daemonToken: state.daemonToken,
  });
  setActiveArtifact(data);
  stage.spawnProjection(data, { xrayOpen: true });
  brain.remember({ kind: data.kind, title: data.title, content: `${data.title} — ${data.description || data.excerpt || ''}`, tags: [data.kind] });
  await refreshDaemonPanels();
  const fr = state.lang === 'fr';
  const msg = fr
    ? `**Source transposée :** « ${data.title} ».\n\nLe calque X-Ray cyan est verrouillé. Ajustez sa transparence ou posez vos questions directement ici.`
    : `**Transposed source:** "${data.title}".\n\nCyan X-Ray window active — adjust opacity, pinch/zoom, drag onto the core, or ask questions right here.`;
  appendMessage('assistant', msg, { meta: `${(data.kind || 'DATA').toUpperCase()} X-RAY`, lang: fr ? 'fr' : 'en' });
  voice.speak(msg, fr ? 'fr' : 'en');
  setTimeout(() => core.setMode('idle'), 1100);
}

async function handleFileDrop(file) {
  core.setMode('transposing');
  core.pulseShockwave([0, 229, 255], 2);
  voice.playSfx('transpose');
  pushTrace({ phase: 'transpose', tool: 'file.transpose', thought: `Transposing "${file.name}" (${(file.size / 1024).toFixed(1)} KB)` });
  const item = await transposeFile(file);
  if (item.dataUrl) state.lastVisionDataUrl = item.dataUrl;
  setActiveArtifact(item);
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
    pushTrace({ phase: 'vision', thought: `Requesting live ${source} capture…` });
    const frame = await captureVisionFrame(source);
    state.lastVisionDataUrl = frame.dataUrl;
    setActiveArtifact(frame);
    stage.spawnProjection(frame, { xrayOpen: true });
    brain.remember({ kind: 'vision', title: frame.title, content: frame.excerpt, tags: ['vision', source] });
    core.pulseShockwave([125, 249, 255], 2);
    voice.playSfx('transpose');
    renderMemoryPanel();
    const fr = state.lang === 'fr';
    const msg = fr
      ? `**Capture ${source === 'camera' ? 'caméra' : 'écran'} verrouillée** (${frame.width}×${frame.height}px). Posez-moi vos questions sur cette image.`
      : `**Live ${source} capture locked** (${frame.width}×${frame.height}px). Ask me anything about this frame.`;
    appendMessage('assistant', msg, { meta: `VISION · ${source.toUpperCase()}`, lang: fr ? 'fr' : 'en' });
    voice.speak(msg, fr ? 'fr' : 'en');
    setTimeout(() => core.setMode('idle'), 1100);
  } catch (err) {
    core.setMode('idle');
    appendMessage('assistant', `Vision capture cancelled or unavailable: ${err.message}`, { meta: 'VISION' });
  }
}

// ---------------------------------------------------------------------------
// Drag & Drop Anywhere Onto Viewport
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
    host.innerHTML = '<p class="drawer__sub">No 24/7 missions armed yet. Create one above to run autonomously.</p>';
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
  ctx.fillStyle = '#010810';
  ctx.fillRect(0, 0, w, h);

  const nodes = (graph?.nodes || []).slice(0, 14);
  if (!nodes.length) {
    ctx.fillStyle = 'rgba(154, 212, 230, 0.55)';
    ctx.font = '400 10.5px "JetBrains Mono", monospace';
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

  ctx.strokeStyle = 'rgba(0, 229, 255, 0.3)';
  ctx.lineWidth = 1;
  for (const e of graph?.edges || []) {
    const a = pos.get(e.source), b = pos.get(e.target);
    if (!a || !b) continue;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }

  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  for (const { x, y, n } of pos.values()) {
    ctx.fillStyle = n.kind === 'youtube' || n.kind === 'research' ? '#2ef2a5' : '#00e5ff';
    ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(232, 251, 255, 0.86)';
    ctx.fillText((n.title || '').slice(0, 15), x, y + 13);
  }
}

function renderMemoryPanel(items = brain.memory, graph = null) {
  const host = $('#memory-list');
  if ($('#tel-mem')) $('#tel-mem').textContent = `${items.length} NODE${items.length === 1 ? '' : 'S'}`;
  core.setHudData({ memNodes: items.length });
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
// Native <dialog> Modals + Progressive Light-Dismiss Fallback
// ---------------------------------------------------------------------------
const transposeDialog = $('#transpose-dialog');
const cmdkDialog = $('#cmdk-dialog');

if (!('closedBy' in HTMLDialogElement.prototype)) {
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e, dialog); });
    dialog.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e, dialog)) dialog.close(); });
  }
}

function openTransposeModal() {
  $('#transpose-url-input').value = '';
  if (!transposeDialog.open) transposeDialog.showModal();
}
function closeTransposeModal() { if (transposeDialog.open) transposeDialog.close(); }

const CMDK_ACTIONS = [
  { title: 'Transpose Your Own URL / YouTube / arXiv / GitHub', desc: 'Paste any link to open its cyan X-Ray HUD window', tag: 'TRANSPOSE', run: openTransposeModal },
  { title: 'Open Local File (Video, Audio, Image, CSV, JSON, Code)', desc: 'Pick any file from your device', tag: 'FILE', run: () => $('#file-input').click() },
  { title: 'Load On-Device Local AI Brain (Qwen 2.5 WebGPU / WASM)', desc: 'Stream a real local LLM directly inside your browser', tag: 'LOCAL AI', run: () => toggleDrawer('brain') },
  { title: 'Human Neural Voice Studio (Piper EN/FR & Kokoro-82M)', desc: 'Switch between Alan UK, Tom FR, Siwis FR, or Kokoro-82M', tag: 'VOICE', run: () => toggleDrawer('voice') },
  { title: 'Live Screen Vision Capture', desc: 'Capture your screen into a spatial X-Ray window', tag: 'VISION', run: () => handleVisionCapture('screen') },
  { title: 'Live Camera Vision Capture', desc: 'Capture webcam or smartphone camera frame', tag: 'VISION', run: () => handleVisionCapture('camera') },
  { title: 'Check Live Weather (Paris)', desc: 'Real-time Open-Meteo conditions & 3-day outlook', tag: 'LIVE', run: () => submitCommand('weather in Paris') },
  { title: 'Run Playbook: System Health & Process Audit', desc: 'Inspect CPU, RAM, disk, and top live processes', tag: 'PLAYBOOK', run: () => submitCommand('workflow:system-health-audit') },
  { title: 'Open Glass-Box Live Trace', desc: 'Inspect every intent, memory hit, tool call & latency', tag: 'TRACE', run: () => toggleDrawer('glassbox') },
  { title: 'Export Written Session (.md)', desc: 'Download full Markdown conversation dossier', tag: 'EXPORT', run: exportSessionMarkdown },
];

function openCmdk() {
  $('#cmdk-input').value = '';
  renderCmdk('');
  if (!cmdkDialog.open) cmdkDialog.showModal();
}
function closeCmdk() { if (cmdkDialog.open) cmdkDialog.close(); }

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
    if (cmdkDialog.open) closeCmdk(); else openCmdk();
  }
});

$('#btn-cmdk').addEventListener('click', openCmdk);
$('#cmdk-input').addEventListener('input', (e) => renderCmdk(e.target.value));
$('#btn-close-transpose').addEventListener('click', closeTransposeModal);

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

$('#btn-stop-gen').addEventListener('click', () => {
  state.streamAbort?.abort();
  neuralLLM.abort();
  voice.stopSpeaking();
});

$('#btn-motion').addEventListener('click', (e) => {
  const nextPaused = !core.paused;
  core.setPaused(nextPaused);
  e.currentTarget.textContent = nextPaused ? 'Play' : 'Pause';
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

// Left tactical rail buttons
$('#btn-expand-trace').addEventListener('click', () => toggleDrawer('glassbox'));
$('#btn-side-llm').addEventListener('click', () => toggleDrawer('brain'));
$('#btn-side-voice').addEventListener('click', () => toggleDrawer('voice'));

// Quick Action Chips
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
        ? 'Voix neuronale humaine activée. Majoris deux point zéro est opérationnel.'
        : 'Human neural voice online. Majoris two point zero is ready.',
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
$('#chk-autowarm-voice').checked = state.autoWarmVoice;
$('#chk-autowarm-voice').addEventListener('change', (e) => {
  state.autoWarmVoice = e.target.checked;
  localStorage.setItem('majoris_autowarm_voice', state.autoWarmVoice ? 'on' : 'off');
});
$('#btn-enable-vits-en').addEventListener('click', async () => {
  await voice.enableLocalNeuralVoice({ engine: 'vits', lang: 'en', voiceId: 'en_GB-alan-medium' });
  voice.speak('Hello. My British human neural voice is now cached locally and ready.', 'en');
});
$('#btn-enable-vits-fr-m').addEventListener('click', async () => {
  await voice.enableLocalNeuralVoice({ engine: 'vits', lang: 'fr', voiceId: 'fr_FR-tom-medium' });
  voice.speak('Bonjour. Ma voix masculine française neuronale est désormais active en local.', 'fr');
});
$('#btn-enable-vits-fr').addEventListener('click', async () => {
  await voice.enableLocalNeuralVoice({ engine: 'vits', lang: 'fr', voiceId: 'fr_FR-siwis-medium' });
  voice.speak('Bonjour. Ma voix féminine française neuronale est désormais active en local.', 'fr');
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
  core.pulseShockwave([46, 242, 165], 2);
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
updateClockAndPerf();
setInterval(updateClockAndPerf, 250);
setInterval(pollLiveTelemetry, 2500);
requestAnimationFrame(drawMiniScope);

appendMessage('assistant',
  '**MAJORIS 2.0 online.** Ask anything in **English or French** (knowledge, live **weather**, **world clock**, **FX / units**, **SHA-256 / UUID**, Python/JS), drag **your own videos, YouTube links, or files** onto the cyan arc core, or click **⚡ Load Local AI** for streaming on-device Qwen 2.5.',
  { meta: 'SYSTEM READY', lang: 'en' }
);

pushTrace({ phase: 'boot', thought: 'Cyan Arc-Reactor HUD online · 3-zone telemetry · NDJSON streaming · OPFS human neural voice warming…' });
connectDaemon().then(() => pollLiveTelemetry());
core.pulseShockwave([0, 229, 255], 1);

// Restore cached OPFS human neural voices immediately; auto-warm primary language voice in background
voice.initCachedVoices().then((cached) => {
  if (!cached.length && state.autoWarmVoice) {
    const initialLang = state.lang === 'fr' || /^fr/i.test(navigator.language || '') ? 'fr' : 'en';
    setTimeout(() => {
      if (state.autoWarmVoice) voice.warmNeuralVoice(initialLang, { silent: true });
    }, 1200);
  }
});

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

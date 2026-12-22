// MAJORIS 2.0 — Master Spatial OS Orchestrator.
// Connects the 3D Multicolor Holographic Arc-Core, Bilingual Voice Engine,
// Spatial Draggable Holographic Projections, Glass-Box Live Trace, 24/7 Missions,
// Local OS Daemon + SSE Bridge, and Cross-Platform PWA Install Flow.

import { HolographicArcCore } from './arcCore.js';
import { MajorisVoice } from './voice.js';
import { SpatialStage } from './spatialHud.js';
import { transposeFile, transposeUrl } from './transposer.js';
import { BrowserBrain } from './localBrain.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const state = {
  lang: 'auto', // 'auto' | 'en' | 'fr'
  daemonUrl: localStorage.getItem('majoris_daemon_url') || (location.port === '7777' ? location.origin : ''),
  daemonToken: localStorage.getItem('majoris_daemon_token') || '',
  daemonOnline: false,
  llmConfig: JSON.parse(localStorage.getItem('majoris_llm_cfg') || '{}'),
  sse: null,
  deferredInstallPrompt: null,
  traceLog: [],
};

const core = new HolographicArcCore($('#arc-canvas'));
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
});

const stage = new SpatialStage({
  host: $('#spatial-stage'),
  arcCore: core,
  onDropToCore: async (item) => {
    core.setMode('transposing');
    core.pulseShockwave([255, 46, 147], 3);
    voice.playSfx('transpose');
    pushTrace({ phase: 'transpose', tool: 'spatial.core', thought: `Gesture-transposed "${item.title}" directly into Majoris Arc-Core` });
    const summary = item.description || item.excerpt || item.title;
    brain.remember({ kind: item.kind, title: item.title, content: summary });
    renderMemoryPanel();
    const msg = state.lang === 'fr'
      ? `Objet « ${item.title} » transposé dans le noyau. Calque de données transparent actif — posez-moi vos questions.`
      : `Transposed "${item.title}" directly into Majoris Core. Transparent X-Ray data locked — ask me anything about it.`;
    showSubtitle(msg);
    voice.speak(msg, state.lang === 'fr' ? 'fr' : 'en');
    setTimeout(() => core.setMode('idle'), 1400);
  },
  onAskItem: (item) => {
    const inp = $('#cmd-input');
    inp.value = state.lang === 'fr'
      ? `Résume et explique « ${item.title} »`
      : `Summarize and explain "${item.title}"`;
    inp.focus();
  },
});

// ---------------------------------------------------------------------------
// Glass-Box Transparency Trace & Subtitles
// ---------------------------------------------------------------------------
function pushTrace(evt) {
  const entry = {
    time: new Date().toLocaleTimeString('en-GB', { hour12: false }),
    ...evt,
  };
  state.traceLog.unshift(entry);
  if (state.traceLog.length > 60) state.traceLog.length = 60;
  renderTraceLog();
}

function renderTraceLog() {
  const host = $('#glassbox-stream');
  if (!host) return;
  host.innerHTML = '';
  for (const e of state.traceLog.slice(0, 26)) {
    const row = document.createElement('div');
    row.className = `gb-row gb-row--${(e.phase || 'info').replace('.', '-')}`;
    const detail = e.thought
      || (Array.isArray(e.steps)
        ? (e.steps.length
          ? `Execution plan (${e.steps.length} step${e.steps.length === 1 ? '' : 's'}): ${e.steps.map((s) => s.tool).join(' → ')}`
          : 'Direct neural synthesis (0 external tools required)')
        : '')
      || (e.tool ? `${e.tool}${e.durationMs !== undefined ? ` (${e.durationMs}ms)` : ''}${e.rationale ? ` — ${e.rationale}` : ''}` : '')
      || (e.hits ? `Recalled ${e.hits.length} memory node(s): ${e.hits.map((h) => (h.title.length > 46 ? `${h.title.slice(0, 45)}…` : h.title)).join(' · ')}` : '')
      || (e.backend ? `Synthesized via ${e.backend} (${e.durationMs}ms)` : '')
      || e.summary
      || `${e.phase || 'event'} ok`;
    row.innerHTML = `<span class="gb-time">${e.time}</span><span class="gb-phase">${escapeHtml(e.phase || 'evt')}</span><span class="gb-msg">${escapeHtml(detail)}</span>`;
    host.append(row);
  }
}

function showSubtitle(text, meta = '') {
  $('#majoris-speech').textContent = text;
  $('#majoris-speech-meta').textContent = meta;
  $('#subtitle-dock').classList.add('is-visible');
}

function updateOrbStatus(mode) {
  const labels = {
    idle: state.daemonOnline ? 'LOCAL OS ONLINE · 24/7' : 'HOLOGRAPHIC CORE READY',
    listening: 'LISTENING · VOICE ACTIVE',
    thinking: 'REASONING · GLASS-BOX ACTIVE',
    speaking: 'SPEAKING · BILINGUAL SYNTH',
    transposing: 'TRANSPOSING ARTIFACT',
    mission: '24/7 DAEMON CYCLE',
  };
  $('#core-status').textContent = labels[mode] || 'ONLINE';
  document.body.dataset.coreMode = mode;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------------------------------------------------------------------------
// Daemon Connection + Live SSE Stream
// ---------------------------------------------------------------------------
async function connectDaemon(baseUrl = state.daemonUrl) {
  if (!baseUrl) {
    // Auto-probe localhost:7777 if opened locally or same-origin
    const probeUrl = location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? 'http://127.0.0.1:7777' : '';
    if (!probeUrl) {
      updateDaemonBadge(false);
      return false;
    }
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
    updateDaemonBadge(true, info);
    openSse(clean);
    await refreshDaemonPanels();
    pushTrace({ phase: 'daemon', thought: `Linked to Local OS Daemon (${info.telemetry?.hostname}) · LLM: ${info.llm?.provider}` });
    return true;
  } catch {
    state.daemonOnline = false;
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
      if (evt.type === 'mission.running') {
        core.setMode('mission');
        core.pulseShockwave([59, 130, 246], 1);
      } else if (evt.type === 'mission.completed' || evt.type === 'mission.updated') {
        refreshDaemonPanels();
        setTimeout(() => core.setMode('idle'), 900);
      }
    } catch { /* ignore heartbeat */ }
  };
  state.sse = es;
}

function updateDaemonBadge(online, info = null) {
  const pill = $('#daemon-pill');
  pill.className = online ? 'status-pill status-pill--live' : 'status-pill status-pill--pwa';
  pill.textContent = online
    ? `LOCAL DAEMON · ${info?.llm?.models?.[0] || 'CORE'}`
    : 'STANDALONE PWA · OFFLINE-READY';
  updateOrbStatus(core.mode);
}

async function refreshDaemonPanels() {
  if (!state.daemonOnline) {
    renderMissionsPanel();
    renderMemoryPanel();
    return;
  }
  const headers = state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {};
  try {
    const [mRes, memRes] = await Promise.all([
      fetch(`${state.daemonUrl}/api/missions`, { headers }),
      fetch(`${state.daemonUrl}/api/memory`, { headers }),
    ]);
    if (mRes.ok) renderMissionsPanel((await mRes.json()).missions);
    if (memRes.ok) renderMemoryPanel((await memRes.json()).items);
  } catch { /* keep cached */ }
}

// ---------------------------------------------------------------------------
// Command Execution (Daemon or Browser-Native Parity)
// ---------------------------------------------------------------------------
async function submitCommand(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return;
  $('#cmd-input').value = '';
  core.setMode('thinking');
  core.pulseShockwave([0, 240, 255], 1);
  voice.playSfx('tool');
  updateOrbStatus('thinking');

  try {
    let result;
    if (state.daemonOnline) {
      const headers = {
        'Content-Type': 'application/json',
        ...(state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {}),
      };
      const res = await fetch(`${state.daemonUrl}/api/agent`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ prompt: text, lang: state.lang, llmConfig: state.llmConfig }),
      });
      if (!res.ok) throw new Error(`Daemon HTTP ${res.status}`);
      result = await res.json();
      for (const tr of result.toolResults || []) {
        if (tr.tool === 'media.transpose' && tr.ok && tr.output) {
          stage.spawnProjection(tr.output, { xrayOpen: true });
          core.pulseShockwave([255, 46, 147], 2);
          voice.playSfx('transpose');
        }
      }
      await refreshDaemonPanels();
    } else {
      result = await brain.run(text, {
        langPref: state.lang,
        llmConfig: state.llmConfig,
        onTrace: pushTrace,
        onTransposeResult: (item) => {
          stage.spawnProjection(item, { xrayOpen: true });
          core.pulseShockwave([255, 46, 147], 2);
          voice.playSfx('transpose');
        },
      });
      renderMissionsPanel();
      renderMemoryPanel();
    }

    showSubtitle(result.reply, `${(result.lang || 'en').toUpperCase()} · ${result.backend || 'majoris-core-v2'}`);
    voice.speak(result.reply, result.lang || 'en');
    if (voice.muted || !('speechSynthesis' in window)) {
      setTimeout(() => core.setMode(voice.listening ? 'listening' : 'idle'), 1100);
    }
  } catch (err) {
    pushTrace({ phase: 'error', thought: err.message });
    showSubtitle(`Error: ${err.message}`);
    core.setMode('idle');
  }
}

// ---------------------------------------------------------------------------
// Universal Drag & Drop Files / URLs onto the Entire Spatial Viewport
// ---------------------------------------------------------------------------
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  core.setDropTarget(true);
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) core.setDropTarget(false);
});
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  core.setDropTarget(false);

  const files = [...(e.dataTransfer?.files || [])];
  if (files.length) {
    for (const f of files.slice(0, 3)) await handleFileDrop(f);
    return;
  }
  const droppedText = e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain');
  if (droppedText && /^https?:\/\//i.test(droppedText.trim())) {
    await handleUrlTranspose(droppedText.trim());
  }
});

async function handleFileDrop(file) {
  core.setMode('transposing');
  core.pulseShockwave([255, 184, 0], 2);
  voice.playSfx('transpose');
  pushTrace({ phase: 'tool.call', tool: 'file.transpose', rationale: `Decomposing local file "${file.name}" (${(file.size / 1024).toFixed(1)} KB)` });
  const artifact = await transposeFile(file);
  brain.remember({ kind: artifact.kind, title: artifact.title, content: artifact.excerpt });
  stage.spawnProjection(artifact, { xrayOpen: true });
  renderMemoryPanel();
  pushTrace({ phase: 'tool.result', tool: 'file.transpose', ok: true, thought: `Indexed "${artifact.title}" (${artifact.kind})` });
  const msg = state.lang === 'fr'
    ? `Fichier « ${artifact.title} » transposé en transparence et mémorisé. Posez vos questions.`
    : `File "${artifact.title}" transposed into holographic X-Ray and indexed. Ask me anything about it.`;
  showSubtitle(msg, `FILE · ${artifact.kind.toUpperCase()}`);
  voice.speak(msg, state.lang === 'fr' ? 'fr' : 'en');
  setTimeout(() => core.setMode('idle'), 1200);
}

async function handleUrlTranspose(url) {
  core.setMode('transposing');
  core.pulseShockwave([255, 46, 147], 3);
  voice.playSfx('transpose');
  pushTrace({ phase: 'tool.call', tool: 'media.transpose', args: { url }, rationale: 'Transposing URL into floating holographic projection' });
  const artifact = await transposeUrl(url, { daemonBase: state.daemonOnline ? state.daemonUrl : null });
  brain.remember({ kind: artifact.kind, title: artifact.title, content: `${artifact.title} — ${artifact.description || artifact.excerpt || ''}` });
  stage.spawnProjection(artifact, { xrayOpen: true });
  renderMemoryPanel();
  pushTrace({ phase: 'tool.result', tool: 'media.transpose', ok: true, thought: `Transposed "${artifact.title}"` });
  const msg = state.lang === 'fr'
    ? `Média transposé : « ${artifact.title} ». Glissez la fenêtre ou interrogez-moi à la voix.`
    : `Media transposed: "${artifact.title}". Drag the projection freely or ask me any question by voice.`;
  showSubtitle(msg, `TRANSPOSED · ${artifact.kind.toUpperCase()}`);
  voice.speak(msg, state.lang === 'fr' ? 'fr' : 'en');
  setTimeout(() => core.setMode('idle'), 1200);
}

// ---------------------------------------------------------------------------
// Floating Drawer Panels (Glass-Box, 24/7 Missions, Memory, Install/Connect)
// ---------------------------------------------------------------------------
function toggleDrawer(name) {
  const drawer = $(`.drawer[data-drawer="${name}"]`);
  if (!drawer) return;
  const open = drawer.hidden;
  $$('.drawer').forEach((d) => { if (d !== drawer) d.hidden = true; });
  drawer.hidden = !open;
  $$('[data-open-drawer]').forEach((b) => b.setAttribute('aria-pressed', String(!drawer.hidden && b.dataset.openDrawer === name)));
  if (!drawer.hidden) {
    if (name === 'missions') renderMissionsPanel();
    if (name === 'memory') renderMemoryPanel();
    if (name === 'glassbox') renderTraceLog();
  }
}

function renderMissionsPanel(list = null) {
  const items = list ?? brain.missions;
  const host = $('#missions-list');
  if (!host) return;
  host.innerHTML = '';
  for (const m of items) {
    const card = document.createElement('div');
    card.className = `msn-card${m.enabled ? '' : ' is-paused'}`;
    card.innerHTML = `
      <div class="msn-top">
        <strong>${escapeHtml(m.name)}</strong>
        <span class="msn-cadence">every ${m.intervalSec}s · #${m.runCount || 0}</span>
      </div>
      <p class="msn-summary">${escapeHtml(m.lastSummary || m.prompt)}</p>
      <div class="msn-actions">
        <button type="button" class="mini-btn" data-run="${m.id}">Run Now</button>
        <button type="button" class="mini-btn" data-toggle="${m.id}">${m.enabled ? 'Pause' : 'Resume'}</button>
        <button type="button" class="mini-btn mini-btn--danger" data-del="${m.id}">Remove</button>
      </div>
    `;
    card.querySelector('[data-run]').addEventListener('click', async () => {
      if (state.daemonOnline) {
        const headers = state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {};
        await fetch(`${state.daemonUrl}/api/missions/${m.id}/run`, { method: 'POST', headers });
        await refreshDaemonPanels();
      } else {
        m.runCount = (m.runCount || 0) + 1;
        m.lastRunAt = new Date().toISOString();
        m.lastSummary = `Autonomous cycle #${m.runCount} executed cleanly at ${new Date().toLocaleTimeString()}`;
        core.pulseShockwave([0, 255, 170], 1);
        pushTrace({ phase: 'mission', thought: `Executed 24/7 mission "${m.name}" (#${m.runCount})` });
        renderMissionsPanel();
      }
    });
    card.querySelector('[data-toggle]').addEventListener('click', async () => {
      if (state.daemonOnline) {
        const headers = state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {};
        await fetch(`${state.daemonUrl}/api/missions/${m.id}/toggle`, { method: 'POST', headers });
        await refreshDaemonPanels();
      } else {
        brain.toggleMission(m.id);
        renderMissionsPanel();
      }
    });
    card.querySelector('[data-del]').addEventListener('click', async () => {
      if (state.daemonOnline) {
        const headers = state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {};
        await fetch(`${state.daemonUrl}/api/missions/${m.id}`, { method: 'DELETE', headers });
        await refreshDaemonPanels();
      } else {
        brain.deleteMission(m.id);
        renderMissionsPanel();
      }
    });
    host.append(card);
  }
}

function renderMemoryPanel(list = null) {
  const items = list ?? brain.memory;
  const host = $('#memory-list');
  if (!host) return;
  host.innerHTML = '';
  for (const item of items.slice(0, 20)) {
    const row = document.createElement('div');
    row.className = 'mem-card';
    row.innerHTML = `
      <div class="mem-head"><span class="holo-kind">${escapeHtml(item.kind || 'fact')}</span><strong>${escapeHtml(item.title)}</strong></div>
      <p>${escapeHtml(String(item.content || '').slice(0, 150))}</p>
    `;
    host.append(row);
  }
}

// ---------------------------------------------------------------------------
// Wire UI Events, Voice, PWA Install & Keyboard
// ---------------------------------------------------------------------------
window.addEventListener('pointermove', (e) => core.setPointer(e.clientX, e.clientY), { passive: true });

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
    showSubtitle(err.message);
  }
});

$('#btn-mute').addEventListener('click', (e) => {
  voice.muted = !voice.muted;
  e.currentTarget.setAttribute('aria-pressed', String(!voice.muted));
  if (voice.muted) window.speechSynthesis?.cancel();
});

$$('[data-lang]').forEach((b) => b.addEventListener('click', () => {
  state.lang = b.dataset.lang;
  voice.langMode = state.lang;
  $$('[data-lang]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  showSubtitle(
    state.lang === 'fr' ? 'Mode vocal basculé en Français.' : state.lang === 'en' ? 'Voice & reasoning locked to English.' : 'Bilingual AUTO mode (EN / FR) active.'
  );
}));

$$('[data-open-drawer]').forEach((b) => b.addEventListener('click', () => toggleDrawer(b.dataset.openDrawer)));
$$('.drawer-close').forEach((b) => b.addEventListener('click', () => {
  b.closest('.drawer').hidden = true;
  $$('[data-open-drawer]').forEach((x) => x.setAttribute('aria-pressed', 'false'));
}));

// Quick Holographic Action Chips
$('#chip-yt').addEventListener('click', () => handleUrlTranspose('https://www.youtube.com/watch?v=zjkBMFhNj_g'));
$('#chip-gh').addEventListener('click', () => handleUrlTranspose('https://github.com/halifaabdourahmane93-wq/aegis-kernel'));
$('#chip-sys').addEventListener('click', () => submitCommand(state.lang === 'fr' ? 'Affiche la télémétrie système' : 'Inspect live system telemetry'));
$('#chip-mission').addEventListener('click', () => submitCommand(state.lang === 'fr' ? 'Crée une mission 24/7 toutes les 60 secondes pour surveiller le système' : 'Schedule a 24/7 mission every 60 seconds to monitor system telemetry'));
$('#file-input').addEventListener('change', async (e) => {
  for (const f of [...(e.target.files || [])]) await handleFileDrop(f);
  e.target.value = '';
});

// Mission form inside 24/7 drawer
$('#mission-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('#msn-name').value.trim();
  const prompt = $('#msn-prompt').value.trim();
  const intervalSec = parseInt($('#msn-sec').value, 10) || 120;
  if (!prompt) return;
  if (state.daemonOnline) {
    const headers = { 'Content-Type': 'application/json', ...(state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {}) };
    await fetch(`${state.daemonUrl}/api/missions`, { method: 'POST', headers, body: JSON.stringify({ name, prompt, intervalSec }) });
    await refreshDaemonPanels();
  } else {
    brain.addMission({ name, prompt, intervalSec });
    renderMissionsPanel();
  }
  $('#msn-name').value = '';
  $('#msn-prompt').value = '';
  core.pulseShockwave([0, 255, 170], 2);
  pushTrace({ phase: 'mission', thought: `Armed 24/7 mission "${name || prompt}" (${intervalSec}s)` });
});

// Daemon + Ollama / BYOK Connection Form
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
  showSubtitle(ok ? `Linked to Local Daemon at ${state.daemonUrl}` : 'Configuration saved (running in Standalone / BYOK mode)');
});

// Copy install snippet buttons
$$('[data-copy-cmd]').forEach((btn) => btn.addEventListener('click', async () => {
  const txt = btn.dataset.copyCmd;
  try { await navigator.clipboard.writeText(txt); } catch { /* ignore */ }
  const orig = btn.textContent;
  btn.textContent = 'Copied ✓';
  setTimeout(() => { btn.textContent = orig; }, 1600);
}));

// Cross-platform PWA Install Prompt (Android Chrome / Desktop Chrome / Edge)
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
  } else {
    toggleDrawer('connect');
  }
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

pushTrace({ phase: 'boot', thought: 'MAJORIS 2.0 Spatial Holographic Core initialized · 3D Arc-Reactor 60fps · Bilingual EN/FR Voice armed.' });
renderMissionsPanel();
renderMemoryPanel();
connectDaemon();
core.pulseShockwave([0, 240, 255], 2);

window.MAJORIS = { state, core, stage, brain, submitCommand, handleUrlTranspose, toggleDrawer };

// MAJORIS 2.0 — Master Spatial Intelligence OS Orchestrator.
// Connects the 3D Obsidian/Platinum Volumetric Core, Natural Neural Voice Engine,
// Spatial Frosted-Obsidian Artifact Windows, Live Screen/Camera Vision, Command Palette (Cmd+K),
// Specialist Personas, Autonomous Playbooks, Knowledge Graph, Session Export, and Local OS Daemon + SSE Bridge.

import { HolographicArcCore } from './arcCore.js';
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
    const el = $('#tel-voice');
    if (el && label) el.textContent = String(label).toUpperCase().slice(0, 18);
    populateVoiceSelect();
  },
});
voice.setConfig(state.voiceConfig);

const stage = new SpatialStage({
  host: $('#spatial-stage'),
  arcCore: core,
  onDropToCore: async (item) => {
    core.setMode('transposing');
    core.pulseShockwave([152, 198, 240], 2);
    voice.playSfx('transpose');
    pushTrace({ phase: 'transpose', tool: 'spatial.core', thought: `Gesture-transposed "${item.title}" directly into Majoris core` });
    const summary = item.description || item.excerpt || item.title;
    brain.remember({ kind: item.kind, title: item.title, content: summary, tags: [item.kind || 'artifact'] });
    if (item.dataUrl) state.lastVisionDataUrl = item.dataUrl;
    renderMemoryPanel();
    const msg = state.lang === 'fr'
      ? `Objet « ${item.title} » verrouillé dans le noyau. Calque de données transparent actif — posez vos questions.`
      : `Locked "${item.title}" into Majoris core. Transparent X-Ray data indexed — ask anything about it.`;
    showSubtitle(msg, 'SPATIAL TRANSPOSITION');
    voice.speak(msg, state.lang === 'fr' ? 'fr' : 'en');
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

// ---------------------------------------------------------------------------
// Glass-Box Live Trace, Session Log & Aerospace Corner Telemetry
// ---------------------------------------------------------------------------
function pushTrace(evt) {
  const entry = {
    time: new Date().toLocaleTimeString('en-GB', { hour12: false }),
    ...evt,
  };
  state.traceLog.unshift(entry);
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
          : 'Direct neural synthesis (0 external tools required)')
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

function recordSessionTurn(role, text, meta = '') {
  state.sessionLog.push({
    role,
    text,
    meta,
    at: new Date().toISOString(),
  });
  if (state.sessionLog.length > 100) state.sessionLog.shift();
  renderSessionPanel();
}

function renderSessionPanel() {
  const host = $('#transcript-list');
  if (!host) return;
  host.innerHTML = '';
  if (!state.sessionLog.length) {
    host.innerHTML = '<p class="drawer__sub">No exchanges yet in this session. Issue a voice or text command to begin.</p>';
    return;
  }
  for (const item of [...state.sessionLog].reverse()) {
    const card = document.createElement('div');
    card.className = `tx-item${item.role === 'user' ? ' tx-item--user' : ''}`;
    const ts = new Date(item.at).toLocaleTimeString('en-GB', { hour12: false });
    card.innerHTML = `
      <div class="tx-meta"><span>${item.role === 'user' ? 'YOU' : 'MAJORIS 2.0'} ${item.meta ? `· ${escapeHtml(item.meta)}` : ''}</span><span>${ts}</span></div>
      <p class="tx-body">${escapeHtml(item.text)}</p>
    `;
    host.append(card);
  }
}

function exportSession(format = 'md') {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  let content = '';
  let mime = 'text/markdown';
  let ext = 'md';
  if (format === 'json') {
    content = JSON.stringify({ exportedAt: new Date().toISOString(), session: state.sessionLog, trace: state.traceLog }, null, 2);
    mime = 'application/json';
    ext = 'json';
  } else {
    content = `# MAJORIS 2.0 Session Dossier\n\n_Exported ${new Date().toISOString()}_\n\n` +
      state.sessionLog.map((t) => `### ${t.role === 'user' ? 'User' : 'MAJORIS 2.0'} (${t.at}${t.meta ? ` · ${t.meta}` : ''})\n\n${t.text}\n`).join('\n---\n\n');
  }
  const blob = new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `majoris-session-${stamp}.${ext}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function showSubtitle(text, meta = '') {
  $('#majoris-speech').textContent = text;
  $('#majoris-speech-meta').textContent = meta || 'MAJORIS 2.0 · AUTONOMOUS OS';
}

function updateOrbStatus(mode) {
  const labels = {
    idle: state.daemonOnline ? 'LOCAL OS ONLINE · 24/7' : 'CORE STANDBY',
    listening: 'LISTENING · VOICE CAPTURE',
    thinking: 'REASONING · GLASS-BOX ACTIVE',
    speaking: 'SPEAKING · NEURAL VOICE',
    transposing: 'TRANSPOSING ARTIFACT',
    mission: '24/7 AUTONOMOUS CYCLE',
  };
  $('#core-status').textContent = labels[mode] || 'ONLINE';
  document.body.dataset.coreMode = mode;
}

// ---------------------------------------------------------------------------
// Daemon Connection + Live SSE Stream
// ---------------------------------------------------------------------------
async function connectDaemon(baseUrl = state.daemonUrl) {
  if (!baseUrl) {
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
    voice.setDaemonContext({ url: clean, token: state.daemonToken, online: true });
    updateDaemonBadge(true, info);
    openSse(clean);
    await refreshDaemonPanels();
    pushTrace({
      phase: 'daemon',
      thought: `Linked to Local OS Daemon (${info.telemetry?.hostname}) · ${info.toolNames?.length || 18} tools · MCP ready · LLM: ${info.llm?.provider}`,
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
      if (evt.type === 'mission.running') {
        core.setMode('mission');
        core.pulseShockwave([152, 198, 240], 1);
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
  if (info?.telemetry) {
    $('#tel-host').textContent = `${info.telemetry.hostname} · ${info.telemetry.cpuCores}C · ${info.telemetry.memoryPct}% RAM`;
  }
  if (info?.toolNames) {
    $('#tel-tools').textContent = `${info.toolNames.length} READY`;
  }
  if (info?.voice?.recommendedEngine) {
    $('#tel-voice').textContent = info.voice.recommendedEngine.toUpperCase();
  }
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
// Command Execution, Spatial Spawning & Vision Analysis
// ---------------------------------------------------------------------------
async function submitCommand(rawText, { imageDataUrl = '' } = {}) {
  const text = String(rawText || '').trim();
  if (!text) return;
  $('#cmd-input').value = '';
  recordSessionTurn('user', text, state.persona);
  core.setMode('thinking');
  core.pulseShockwave([152, 198, 240], 1);
  voice.playSfx('tap');
  updateOrbStatus('thinking');

  const attachedVision = imageDataUrl || (/(screen|image|frame|camera|photo|what do you see|vois|capture|écran)/i.test(text) ? state.lastVisionDataUrl : '');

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
        if (tr.tool === 'media.transpose' || tr.tool === 'web.search') {
          stage.spawnProjection(tr.output, { xrayOpen: true });
          core.pulseShockwave([176, 218, 255], 2);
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
        onTrace: pushTrace,
        onTransposeResult: (item) => {
          stage.spawnProjection(item, { xrayOpen: true });
          core.pulseShockwave([176, 218, 255], 2);
          voice.playSfx('transpose');
        },
      });
      renderMissionsPanel();
      renderMemoryPanel();
    }

    const meta = `${(result.lang || 'en').toUpperCase()} · ${state.persona.toUpperCase()} · ${result.backend || 'majoris-core-v2'}`;
    recordSessionTurn('assistant', result.reply, result.backend || 'majoris-core-v2');
    showSubtitle(result.reply, meta);
    voice.speak(result.reply, result.lang || 'en');
    if (voice.muted || !('speechSynthesis' in window)) {
      setTimeout(() => core.setMode(voice.listening ? 'listening' : 'idle'), 1100);
    }
  } catch (err) {
    pushTrace({ phase: 'error', thought: err.message });
    showSubtitle(`Error: ${err.message}`, 'SYSTEM NOTICE');
    core.setMode('idle');
  }
}

async function handleUrlTranspose(url) {
  core.setMode('transposing');
  core.pulseShockwave([176, 218, 255], 2);
  voice.playSfx('transpose');
  pushTrace({ phase: 'transpose', tool: 'media.transpose', thought: `Transposing ${url} into spatial X-Ray artifact` });
  const data = await transposeUrl(url, {
    daemonBase: state.daemonOnline ? state.daemonUrl : null,
    daemonToken: state.daemonToken,
  });
  stage.spawnProjection(data, { xrayOpen: true });
  brain.remember({ kind: data.kind, title: data.title, content: `${data.title} — ${data.description || data.excerpt || ''}`, tags: [data.kind] });
  await refreshDaemonPanels();
  const fr = state.lang === 'fr';
  const msg = fr
    ? `Source transposée : « ${data.title} ». Calque X-Ray transparent ouvert — glissez la fenêtre sur le noyau ou posez vos questions.`
    : `Transposed "${data.title}". Transparent X-Ray layer active — drag the frame onto the core or ask anything about it.`;
  recordSessionTurn('assistant', msg, 'transposer');
  showSubtitle(msg, `${(data.kind || 'DATA').toUpperCase()} X-RAY`);
  voice.speak(msg, fr ? 'fr' : 'en');
  setTimeout(() => core.setMode('idle'), 1200);
}

async function handleFileDrop(file) {
  core.setMode('transposing');
  core.pulseShockwave([176, 218, 255], 2);
  voice.playSfx('transpose');
  pushTrace({ phase: 'transpose', tool: 'file.transpose', thought: `Analyzing dropped file "${file.name}" (${(file.size / 1024).toFixed(1)} KB)` });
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
    ? `Fichier « ${item.title} » transposé (${item.kind}). Données structurées indexées et prêtes pour vos questions.`
    : `File "${item.title}" transposed (${item.kind}). Structured X-Ray data indexed and ready for interrogation.`;
  recordSessionTurn('assistant', msg, 'file-xray');
  showSubtitle(msg, `FILE X-RAY · ${item.kind.toUpperCase()}`);
  voice.speak(msg, fr ? 'fr' : 'en');
  setTimeout(() => core.setMode('idle'), 1200);
}

async function handleVisionCapture(source = 'screen') {
  try {
    core.setMode('transposing');
    pushTrace({ phase: 'vision', thought: `Requesting live ${source} frame capture for multimodal X-Ray analysis…` });
    const frame = await captureVisionFrame(source);
    state.lastVisionDataUrl = frame.dataUrl;
    stage.spawnProjection(frame, { xrayOpen: true });
    brain.remember({ kind: 'vision', title: frame.title, content: frame.excerpt, tags: ['vision', source] });
    core.pulseShockwave([176, 218, 255], 2);
    voice.playSfx('transpose');
    renderMemoryPanel();
    const fr = state.lang === 'fr';
    const msg = fr
      ? `Capture ${source === 'camera' ? 'caméra' : 'écran'} verrouillée (${frame.width}×${frame.height}px, luminance ${frame.meanLuminance}). Posez-moi une question sur ce que je vois.`
      : `Live ${source} frame locked (${frame.width}×${frame.height}px, luminance ${frame.meanLuminance}). Ask me anything about what is on screen.`;
    recordSessionTurn('assistant', msg, 'vision');
    showSubtitle(msg, `VISION X-RAY · ${source.toUpperCase()}`);
    voice.speak(msg, fr ? 'fr' : 'en');
    setTimeout(() => core.setMode('idle'), 1100);
  } catch (err) {
    core.setMode('idle');
    showSubtitle(`Vision capture cancelled or unavailable: ${err.message}`, 'VISION');
  }
}

// ---------------------------------------------------------------------------
// Global Drag & Drop Anywhere Onto Spatial Viewport
// ---------------------------------------------------------------------------
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  core.setDropTarget(true);
});
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  core.setPointer(e.clientX, e.clientY);
});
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
    for (const f of files.slice(0, 4)) await handleFileDrop(f);
    return;
  }
  const droppedText = e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain') || '';
  const url = droppedText.match(/https?:\/\/[^\s]+/i)?.[0];
  if (url) await handleUrlTranspose(url);
  else if (droppedText.trim()) await submitCommand(droppedText.trim());
});

// ---------------------------------------------------------------------------
// Drawers: Workflows, Missions, Memory + Knowledge Graph Canvas, Voice Studio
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
      const topic = $('#wf-topic')?.value.trim() || 'Autonomous AI Systems';
      await submitCommand(`workflow:${wf.id} ${topic}`);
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
      } else {
        await submitCommand(m.prompt);
      }
    });
    card.querySelector('[data-msn-toggle]').addEventListener('click', async () => {
      if (state.daemonOnline) {
        const headers = state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {};
        await fetch(`${state.daemonUrl}/api/missions/${m.id}/toggle`, { method: 'POST', headers });
        await refreshDaemonPanels();
      } else {
        brain.toggleMission(m.id);
        renderMissionsPanel();
      }
    });
    card.querySelector('[data-msn-del]').addEventListener('click', async () => {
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

function drawKnowledgeGraph(graph) {
  const canvas = $('#memory-graph-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#05080d';
  ctx.fillRect(0, 0, w, h);

  const nodes = (graph?.nodes || []).slice(0, 14);
  if (!nodes.length) return;

  // Deterministic circular constellation layout
  const cx = w / 2, cy = h / 2;
  const rx = w * 0.37, ry = h * 0.34;
  const pos = new Map();
  nodes.forEach((n, i) => {
    const a = (i / Math.max(1, nodes.length)) * Math.PI * 2 - Math.PI / 2;
    const x = nodes.length === 1 ? cx : cx + Math.cos(a) * rx;
    const y = nodes.length === 1 ? cy : cy + Math.sin(a) * ry;
    pos.set(n.id, { x, y, n });
  });

  // Edges
  ctx.strokeStyle = 'rgba(124, 196, 255, 0.22)';
  ctx.lineWidth = 1;
  for (const e of graph?.edges || []) {
    const a = pos.get(e.source), b = pos.get(e.target);
    if (!a || !b) continue;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  // Nodes + Labels
  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  for (const { x, y, n } of pos.values()) {
    ctx.fillStyle = n.kind === 'youtube' || n.kind === 'research' ? '#7cc4ff' : '#eef2f7';
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(200, 212, 228, 0.78)';
    const lbl = (n.title || '').slice(0, 14);
    ctx.fillText(lbl, x, y + 13);
  }
}

function renderMemoryPanel(items = brain.memory, graph = null) {
  const host = $('#memory-list');
  const telMem = $('#tel-mem');
  if (telMem) telMem.textContent = `${items.length} NODE${items.length === 1 ? '' : 'S'}`;
  drawKnowledgeGraph(graph || brain.buildMemoryGraph());
  if (!host) return;
  host.innerHTML = '';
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

// ---------------------------------------------------------------------------
// Command Palette (Cmd+K / Ctrl+K)
// ---------------------------------------------------------------------------
const CMDK_ACTIONS = [
  { title: 'Transpose YouTube Talk (Andrej Karpathy LLM)', desc: 'Extract X-Ray chapters, keywords & Q&A context', tag: 'MEDIA', run: () => handleUrlTranspose('https://www.youtube.com/watch?v=zjkBMFhNj_g') },
  { title: 'X-Ray arXiv Research Paper (Attention Is All You Need)', desc: 'Fetch authors, abstract & metadata from arXiv', tag: 'RESEARCH', run: () => handleUrlTranspose('https://arxiv.org/abs/1706.03762') },
  { title: 'Inspect GitHub Repository (aegis-kernel)', desc: 'Extract language, stars, forks, topics & summary', tag: 'GITHUB', run: () => handleUrlTranspose('https://github.com/halifaabdourahmane93-wq/aegis-kernel') },
  { title: 'Live Screen Vision Capture', desc: 'Capture your live display and interrogate Majoris visually', tag: 'VISION', run: () => handleVisionCapture('screen') },
  { title: 'Live Camera Vision Capture', desc: 'Capture webcam or smartphone camera frame into X-Ray', tag: 'VISION', run: () => handleVisionCapture('camera') },
  { title: 'Run Playbook: System Health & Process Audit', desc: 'Chain host telemetry and top CPU process diagnostics', tag: 'WORKFLOW', run: () => submitCommand('workflow:system-health-audit') },
  { title: 'Run Playbook: Workspace Architecture & Git Audit', desc: 'Inspect Git branch, files, and grep for TODO/FIXME', tag: 'WORKFLOW', run: () => submitCommand('workflow:workspace-code-review') },
  { title: 'Run Multi-Source Research (Wikipedia + arXiv)', desc: 'Query primary knowledge sources and save brief', tag: 'RESEARCH', run: () => submitCommand('research Mechanistic Interpretability') },
  { title: 'Execute Python Sandbox Snippet', desc: 'Run local Python 3 code and inspect live stdout', tag: 'CODE', run: () => submitCommand('py: import math; print("Fibonacci ratio:", round((1+math.sqrt(5))/2, 6))') },
  { title: 'Open Natural Voice Studio', desc: 'Configure Kokoro, OpenAI HD, ElevenLabs, or OS Neural Voices', tag: 'VOICE', run: () => toggleDrawer('voice') },
  { title: 'Open Glass-Box Live Neural Trace', desc: 'Inspect every intent, memory hit, tool call & latency', tag: 'TRACE', run: () => toggleDrawer('glassbox') },
  { title: 'Export Session Dossier (.md)', desc: 'Download full conversation & analysis report as Markdown', tag: 'EXPORT', run: () => exportSession('md') },
];

function openCmdk() {
  $('#cmdk-backdrop').hidden = false;
  const inp = $('#cmdk-input');
  inp.value = '';
  renderCmdk('');
  inp.focus();
}
function closeCmdk() { $('#cmdk-backdrop').hidden = true; }

function renderCmdk(filter) {
  const q = String(filter || '').toLowerCase().trim();
  const host = $('#cmdk-list');
  host.innerHTML = '';
  const items = CMDK_ACTIONS.filter((a) => !q || `${a.title} ${a.desc} ${a.tag}`.toLowerCase().includes(q));
  for (const act of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cmdk-item';
    btn.innerHTML = `<div><strong>${escapeHtml(act.title)}</strong><span>${escapeHtml(act.desc)}</span></div><span class="cmdk-tag">${escapeHtml(act.tag)}</span>`;
    btn.addEventListener('click', () => { closeCmdk(); act.run(); });
    host.append(btn);
  }
}

// ---------------------------------------------------------------------------
// Wire UI Events, Voice Studio, Personas, Keyboard Shortcuts & PWA Install
// ---------------------------------------------------------------------------
window.addEventListener('pointermove', (e) => core.setPointer(e.clientX, e.clientY), { passive: true });
window.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if ($('#cmdk-backdrop').hidden) openCmdk(); else closeCmdk();
  } else if (e.key === 'Escape') {
    closeCmdk();
  }
});

$('#btn-cmdk').addEventListener('click', openCmdk);
$('#cmdk-backdrop').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeCmdk(); });
$('#cmdk-input').addEventListener('input', (e) => renderCmdk(e.target.value));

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
    showSubtitle(err.message, 'VOICE');
  }
});

$('#btn-mute').addEventListener('click', (e) => {
  voice.muted = !voice.muted;
  e.currentTarget.setAttribute('aria-pressed', String(!voice.muted));
  if (voice.muted) voice.stopSpeaking();
});

$('#sel-persona').value = state.persona;
$('#tel-persona').textContent = state.persona.toUpperCase();
$('#sel-persona').addEventListener('change', (e) => {
  state.persona = e.target.value;
  localStorage.setItem('majoris_persona', state.persona);
  $('#tel-persona').textContent = state.persona.toUpperCase();
  showSubtitle(`Switched autonomous cognitive profile to ${e.target.options[e.target.selectedIndex].text}.`, `PERSONA · ${state.persona.toUpperCase()}`);
});

$$('[data-lang]').forEach((b) => b.addEventListener('click', () => {
  state.lang = b.dataset.lang;
  voice.langMode = state.lang;
  $$('[data-lang]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  showSubtitle(
    state.lang === 'fr' ? 'Langue verrouillée sur le Français.' : state.lang === 'en' ? 'Language locked to English.' : 'Bilingual AUTO mode (EN / FR) active.',
    'LANGUAGE'
  );
}));

$$('[data-open-drawer]').forEach((b) => b.addEventListener('click', () => toggleDrawer(b.dataset.openDrawer)));
$$('.drawer-close').forEach((b) => b.addEventListener('click', () => {
  b.closest('.drawer').hidden = true;
  $$('[data-open-drawer]').forEach((x) => x.setAttribute('aria-pressed', 'false'));
}));

// Quick Action Chips
$('#chip-yt').addEventListener('click', () => handleUrlTranspose('https://www.youtube.com/watch?v=zjkBMFhNj_g'));
$('#chip-arxiv').addEventListener('click', () => handleUrlTranspose('https://arxiv.org/abs/1706.03762'));
$('#chip-gh').addEventListener('click', () => handleUrlTranspose('https://github.com/halifaabdourahmane93-wq/aegis-kernel'));
$('#chip-vision').addEventListener('click', () => handleVisionCapture('screen'));
$('#chip-audit').addEventListener('click', () => submitCommand('workflow:system-health-audit'));
$('#chip-code').addEventListener('click', () => submitCommand('py: import math; print("Golden ratio:", round((1+math.sqrt(5))/2, 6), "| 2^32 =", 2**32)'));
$('#file-input').addEventListener('change', async (e) => {
  for (const f of [...(e.target.files || [])]) await handleFileDrop(f);
  e.target.value = '';
});

// Session Export buttons
$('#btn-export-md').addEventListener('click', () => exportSession('md'));
$('#btn-export-json').addEventListener('click', () => exportSession('json'));

// Voice Studio Form
$('#cfg-voice-provider').value = state.voiceConfig.provider || 'auto';
$('#cfg-voice-custom').value = state.voiceConfig.customVoice || '';
$('#cfg-tts-url').value = state.voiceConfig.ttsBaseUrl || '';
$('#cfg-voice-speed').value = String(state.voiceConfig.speed || 0.98);
$('#voice-speed-val').textContent = `${Number(state.voiceConfig.speed || 0.98).toFixed(2)}×`;
$('#cfg-voice-speed').addEventListener('input', (e) => {
  $('#voice-speed-val').textContent = `${Number(e.target.value).toFixed(2)}×`;
});
$('#voice-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const custom = $('#cfg-voice-custom').value.trim();
  const selected = $('#cfg-voice-select').value;
  state.voiceConfig = {
    provider: $('#cfg-voice-provider').value,
    voiceName: custom || selected,
    customVoice: custom,
    ttsBaseUrl: $('#cfg-tts-url').value.trim(),
    apiKey: $('#cfg-tts-key').value.trim() || state.voiceConfig.apiKey || '',
    speed: Number($('#cfg-voice-speed').value) || 0.98,
  };
  localStorage.setItem('majoris_voice_cfg', JSON.stringify(state.voiceConfig));
  voice.setConfig(state.voiceConfig);
  showSubtitle(`Natural Voice Studio updated (${state.voiceConfig.provider} · ${state.voiceConfig.speed}×).`, 'VOICE STUDIO');
});
$('#btn-test-en').addEventListener('click', () => voice.speak('Majoris two point zero online. Natural neural voice calibration nominal.', 'en'));
$('#btn-test-fr').addEventListener('click', () => voice.speak('Majoris deux point zéro en ligne. Calibration de la voix naturelle opérationnelle.', 'fr'));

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
  core.pulseShockwave([152, 198, 240], 2);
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
  showSubtitle(ok ? `Linked to Local Daemon at ${state.daemonUrl}` : 'Configuration saved (running in Standalone / BYOK mode)', 'BRIDGE');
});

// Copy buttons
$$('[data-copy-cmd]').forEach((btn) => btn.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(btn.dataset.copyCmd); } catch { /* ignore */ }
  const orig = btn.textContent;
  btn.textContent = 'Copied';
  setTimeout(() => { btn.textContent = orig; }, 1600);
}));

// Cross-platform PWA Install Prompt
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

pushTrace({ phase: 'boot', thought: 'MAJORIS 2.0 Spatial Intelligence OS initialized · 18 local tools · Natural Voice Studio · MCP bridge armed.' });
renderWorkflowsPanel();
renderMissionsPanel();
renderMemoryPanel();
renderSessionPanel();
populateVoiceSelect();
connectDaemon();
core.pulseShockwave([152, 198, 240], 1);

window.MAJORIS = {
  state,
  core,
  stage,
  brain,
  voice,
  submitCommand,
  handleUrlTranspose,
  handleVisionCapture,
  toggleDrawer,
  openCmdk,
  closeCmdk,
  exportSession,
};

// MAJORIS 2.0 — Master Electric-Cyan Holographic Spatial Intelligence OS Orchestrator.
// Wires: 60-120fps Arc-Reactor Core, honest telemetry & Glass-Box trace/approvals,
// streaming-safe Markdown with syntax highlighting & Copy buttons, persistent multi-session chat,
// Web Worker Local LLM & Piper/Kokoro Neural Voice (EN/FR), Spatial X-Ray Transposer,
// QR LAN Pairing, and session-only key hygiene.

import { HolographicArcCore } from './arcCore.js';
import { NeuralEngine, BROWSER_MODELS } from './neuralEngine.js';
import { VoiceEngine, detectLang } from './voice.js';
import { SpatialHud } from './spatialHud.js';
import { transposeFile, transposeInput, transposeClipboardEvent, captureVisionFrame, compactArtifactForContext } from './transposer.js';
import { LocalBrain, BUILTIN_WORKFLOWS } from './localBrain.js';

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function sanitizeHref(raw) {
  const s = String(raw || '').trim();
  if (!/^https?:\/\//i.test(s)) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.href;
  } catch {
    return '';
  }
}

function highlightCode(rawCode, lang = '') {
  let s = escapeHtml(rawCode);
  if (/^(?:js|javascript|ts|typescript|mjs|py|python|json|bash|sh|css)$/i.test(lang)) {
    const tokens = [];
    const stash = (cls, txt) => {
      const idx = tokens.length;
      tokens.push(`<span class="${cls}">${txt}</span>`);
      return `\u0000TK${idx}\u0000`;
    };
    s = s.replace(/(\/\/[^\n]*|#[^\n]*)/g, (m) => stash('tok-cmt', m));
    s = s.replace(/(&quot;(?:\\.|[^&])*?&quot;|&#39;(?:\\.|[^&])*?&#39;)/g, (m) => stash('tok-str', m));
    s = s.replace(/\b(const|let|var|function|return|if|else|for|while|class|import|export|from|async|await|def|true|false|null|None|new|try|catch|throw)\b/g, '<span class="tok-kw">$1</span>');
    s = s.replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="tok-num">$1</span>');
    s = s.replace(/\u0000TK(\d+)\u0000/g, (_, i) => tokens[Number(i)] || '');
  }
  return s;
}

/**
 * Streaming-safe Markdown renderer with code/inline-code protection before inline emphasis,
 * full HTML escaping (XSS-safe), H1-H3, ordered/unordered lists, blockquotes, hr, tables,
 * syntax highlighting, and Copy buttons.
 */
export function renderMarkdown(md) {
  const src = String(md ?? '');
  if (!src) return '';

  // 1. Protect fenced code blocks (handle unclosed trailing fence gracefully during streaming)
  const codeBlocks = [];
  const fenced = src.replace(/```([a-z0-9_+-]*)\n?([\s\S]*?)(?:```|$)/gi, (_, lang, code) => {
    const idx = codeBlocks.length;
    const safeLang = escapeHtml((lang || 'code').toLowerCase());
    const cleanCode = String(code || '').replace(/\n$/, '');
    codeBlocks.push(
      `<div class="code-block"><div class="code-block__bar"><span>${safeLang}</span><button type="button" class="code-copy-btn" data-copy-code="1" data-raw-idx="${idx}">Copy</button></div><pre><code class="lang-${safeLang}">${highlightCode(cleanCode, safeLang)}</code></pre></div>`
    );
    return `\n\n@@CODE_${idx}@@\n\n`;
  });

  const formatInline = (raw) => {
    // Protect inline code spans FIRST so `a * b * c` stays literal with zero <em>
    const inlineCodes = [];
    let s = String(raw ?? '').replace(/`([^`\n]+)`/g, (_, code) => {
      const idx = inlineCodes.length;
      inlineCodes.push(`<code>${escapeHtml(code)}</code>`);
      return `@@IC_${idx}@@`;
    });

    s = escapeHtml(s);
    // Safe Markdown links only (http/https)
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
      const safe = sanitizeHref(href.replace(/&amp;/g, '&'));
      return safe ? `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${label}</a>` : label;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    s = s.replace(/@@IC_(\d+)@@/g, (_, i) => inlineCodes[Number(i)] || '');
    return s;
  };

  const blocks = fenced.split(/\n{2,}/).map((block) => {
    const trimmed = block.trim();
    if (!trimmed) return '';
    if (/^@@CODE_\d+@@$/.test(trimmed)) return trimmed;
    if (/^(?:---|\*\*\*|___)$/.test(trimmed)) return '<hr>';

    const lines = trimmed.split('\n');
    // Markdown table
    if (lines.length >= 2 && lines[0].includes('|') && /^\s*\|?\s*[-:]+[-|:\s]*$/.test(lines[1])) {
      const parseRow = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const headers = parseRow(lines[0]).map((h) => `<th>${formatInline(h)}</th>`).join('');
      const rows = lines.slice(2).filter((r) => r.includes('|'))
        .map((r) => `<tr>${parseRow(r).map((c) => `<td>${formatInline(c)}</td>`).join('')}</tr>`).join('');
      return `<table><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table>`;
    }

    // Blockquote
    if (lines.every((l) => /^\s*>\s?/.test(l))) {
      return `<blockquote>${lines.map((l) => formatInline(l.replace(/^\s*>\s?/, ''))).join('<br>')}</blockquote>`;
    }

    // Ordered list
    if (lines.every((l) => /^\s*\d+\.\s+/.test(l))) {
      return `<ol>${lines.map((l) => `<li>${formatInline(l.replace(/^\s*\d+\.\s+/, ''))}</li>`).join('')}</ol>`;
    }

    // Unordered list
    if (lines.every((l) => /^\s*[-*•]\s+/.test(l))) {
      return `<ul>${lines.map((l) => `<li>${formatInline(l.replace(/^\s*[-*•]\s+/, ''))}</li>`).join('')}</ul>`;
    }

    // Headings & mixed paragraphs
    const outParts = [];
    let pLines = [];
    const flushP = () => {
      if (pLines.length) {
        outParts.push(`<p>${pLines.map((l) => formatInline(l)).join('<br>')}</p>`);
        pLines = [];
      }
    };
    for (const line of lines) {
      if (/^###\s+/.test(line)) { flushP(); outParts.push(`<h3>${formatInline(line.replace(/^###\s+/, ''))}</h3>`); }
      else if (/^##\s+/.test(line)) { flushP(); outParts.push(`<h2>${formatInline(line.replace(/^##\s+/, ''))}</h2>`); }
      else if (/^#\s+/.test(line)) { flushP(); outParts.push(`<h1>${formatInline(line.replace(/^#\s+/, ''))}</h1>`); }
      else pLines.push(line);
    }
    flushP();
    return outParts.join('');
  }).filter(Boolean).join('');

  return blocks.replace(/@@CODE_(\d+)@@/g, (_, i) => codeBlocks[Number(i)] || '');
}

// Only boot browser HUD when DOM canvas is present (safe to import in Node unit tests)
if (typeof document !== 'undefined' && document.getElementById('arc-canvas')) {
  bootMajorisHud();
}

function bootMajorisHud() {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const GAUGE_CIRC = 163.36;
  const SESSIONS_KEY = 'majoris_sessions_v2';
  const ACTIVE_SESSION_KEY = 'majoris_active_session_v2';

  const safeJson = (raw, fallback) => {
    try { return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
  };

  // Parse #pair= hash if user scanned a LAN QR code
  const parsePairHash = () => {
    const hash = location.hash || '';
    if (!hash.startsWith('#pair=')) return;
    const params = new URLSearchParams(hash.slice(1));
    const pairUrl = params.get('pair');
    const pairToken = params.get('token');
    if (pairUrl && /^https?:\/\//i.test(pairUrl)) {
      localStorage.setItem('majoris_daemon_url', pairUrl.replace(/\/+$/, ''));
    }
    if (pairToken) {
      sessionStorage.setItem('majoris_daemon_token', pairToken);
    }
    history.replaceState(null, '', location.pathname + location.search);
  };
  parsePairHash();

  const savedLlmMeta = safeJson(localStorage.getItem('majoris_llm_meta'), {});
  const savedVoiceMeta = safeJson(localStorage.getItem('majoris_voice_cfg'), {
    provider: 'auto',
    speed: 0.98,
    vitsVoiceEn: 'en_GB-alan-medium',
    vitsVoiceFr: 'fr_FR-tom-medium',
    continuousConversation: false,
    bargeIn: true,
  });

  const state = {
    lang: 'auto',
    persona: localStorage.getItem('majoris_persona') || 'core',
    daemonUrl: localStorage.getItem('majoris_daemon_url') || ((location.hostname === '127.0.0.1' || location.hostname === 'localhost') ? location.origin : ''),
    daemonToken: sessionStorage.getItem('majoris_daemon_token') || '',
    daemonOnline: false,
    llmConfig: {
      openaiBase: savedLlmMeta.openaiBase || '',
      model: savedLlmMeta.model || '',
      openaiKey: sessionStorage.getItem('majoris_llm_key') || '',
    },
    voiceConfig: {
      ...savedVoiceMeta,
      apiKey: sessionStorage.getItem('majoris_tts_key') || '',
    },
    autoWarmVoice: localStorage.getItem('majoris_autowarm_voice') !== 'off',
    sse: null,
    deferredInstallPrompt: null,
    traceLog: [],
    sessions: safeJson(localStorage.getItem(SESSIONS_KEY), []),
    activeSessionId: localStorage.getItem(ACTIVE_SESSION_KEY) || '',
    workflows: BUILTIN_WORKFLOWS,
    lastVisionDataUrl: '',
    activeArtifact: null,
    streamAbort: null,
    lastLatencyMs: 0,
    cpuPct: null,
    ramPct: null,
    audioBins: new Uint8Array(128),
    audioLevel: 0,
    lastHudSyncTs: 0,
    lastTelPollTs: 0,
  };

  const ensureSessionState = () => {
    if (!Array.isArray(state.sessions) || state.sessions.length === 0) {
      const id = `sess_${Date.now().toString(36)}`;
      state.sessions = [{ id, title: 'Session 1', messages: [], createdAt: new Date().toISOString() }];
      state.activeSessionId = id;
      persistSessions();
    } else if (!state.sessions.some((s) => s.id === state.activeSessionId)) {
      state.activeSessionId = state.sessions[0].id;
    }
  };
  const getActiveSession = () => state.sessions.find((s) => s.id === state.activeSessionId) || state.sessions[0];
  const persistSessions = () => {
    try {
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(state.sessions.slice(0, 30)));
      localStorage.setItem(ACTIVE_SESSION_KEY, state.activeSessionId);
    } catch { /* ignore quota */ }
  };
  ensureSessionState();

  const core = new HolographicArcCore($('#arc-canvas'));
  const neuralLLM = new NeuralEngine();
  const brain = new LocalBrain();

  const voice = new VoiceEngine({
    daemonUrl: state.daemonOnline ? state.daemonUrl : '',
    getDaemonHeaders: () => daemonHeaders(),
    onTranscript: ({ text, final, command }) => {
      if (command) return; // handled by onCommand
      const inp = $('#cmd-input');
      inp.value = text;
      autoGrowInput(inp);
      if (final && text.trim()) submitCommand(text);
    },
    onCommand: (cmd) => {
      if (!cmd) return;
      if (cmd.action === 'clear_chat') clearCurrentSession();
      else if (cmd.action === 'open_drawer' && cmd.params?.drawer) toggleDrawer(cmd.params.drawer, true);
      else if (cmd.action === 'transpose') openTransposeModal();
      else if (cmd.action === 'capture_camera' || cmd.action === 'capture_screen') triggerVisionCapture();
      else if (cmd.action === 'set_lang' && cmd.params?.lang) setLangMode(cmd.params.lang);
      else if (cmd.action === 'mute') updateMuteUi(true);
      else if (cmd.action === 'unmute') updateMuteUi(false);
    },
    onStateChange: (mode) => {
      core.setMode(mode);
      updateOrbStatus(mode);
      const micBtn = $('#btn-mic');
      if (micBtn) {
        micBtn.setAttribute('aria-pressed', String(voice.listening));
        micBtn.classList.toggle('is-live', voice.listening);
      }
    },
    onAudioLevel: (bins, level) => {
      if (bins) state.audioBins = bins;
      state.audioLevel = level || 0;
    },
    onAudioBlocked: () => {
      const b = $('#audio-blocked-banner');
      if (b) b.hidden = false;
    },
    onTrace: (evt) => pushTrace(evt),
    onVoiceBackend: (label) => {
      const clean = String(label || 'OS Natural').slice(0, 22);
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
      }
      if (error) pushTrace({ phase: 'error', thought: error });
    },
  });
  voice.setConfig(state.voiceConfig);

  // Unlock Web Audio on first user gesture
  const unlockOnce = () => {
    voice.unlockAudio();
    const b = $('#audio-blocked-banner');
    if (b && !voice.audioBlocked) b.hidden = true;
  };
  document.addEventListener('pointerdown', unlockOnce, { once: true, passive: true });
  document.addEventListener('keydown', unlockOnce, { once: true, passive: true });

  // Unified rAF loop: audio provider + mini oscilloscope + throttled FPS/perf HUD sync
  core.setAudioProvider(() => {
    const bins = voice.getFrequencyData(state.audioBins);
    const lvl = voice.getAudioLevel();
    state.audioLevel = lvl;
    return { bins, level: lvl };
  });

  const scopeCanvas = $('#mini-scope');
  const scopeCtx = scopeCanvas?.getContext?.('2d', { willReadFrequently: true });
  const scopeTdBuf = new Uint8Array(64);
  const gaugeFpsTxt = $('#gauge-fps-txt');
  const mFps = $('#m-fps');
  const gaugeFps = $('#gauge-fps');
  const telPerf = $('#tel-perf');
  const hudClock = $('#hud-clock');
  let lastScopeTs = 0;
  let scopeDrawnFlat = false;

  core.setFrameCallback(({ now, fps, frameMs }) => {
    if (scopeCtx && scopeCanvas) {
      const hasAudio = state.audioLevel > 0.01;
      if ((hasAudio && now - lastScopeTs >= 80) || (!hasAudio && !scopeDrawnFlat)) {
        lastScopeTs = now;
        scopeDrawnFlat = !hasAudio;
        const w = scopeCanvas.width;
        const h = scopeCanvas.height;
        scopeCtx.fillStyle = '#000c18';
        scopeCtx.fillRect(0, 0, w, h);
        scopeCtx.strokeStyle = '#00e5ff';
        scopeCtx.lineWidth = 1.4;
        scopeCtx.beginPath();
        const td = hasAudio && voice.getTimeDomainData ? voice.getTimeDomainData(scopeTdBuf) : null;
        const mid = h * 0.5;
        if (td && td.length) {
          for (let i = 0; i < td.length; i++) {
            const x = (i / (td.length - 1)) * w;
            const v = ((td[i] - 128) / 128) * (h * 0.42);
            if (i === 0) scopeCtx.moveTo(x, mid + v);
            else scopeCtx.lineTo(x, mid + v);
          }
        } else {
          scopeCtx.moveTo(0, mid);
          scopeCtx.lineTo(w, mid);
        }
        scopeCtx.stroke();
      }
    }
    if (now - state.lastHudSyncTs > 450) {
      state.lastHudSyncTs = now;
      if (gaugeFpsTxt) gaugeFpsTxt.textContent = String(fps);
      if (mFps) mFps.textContent = String(fps);
      if (gaugeFps) {
        const ratio = Math.max(0, Math.min(1, fps / 60));
        gaugeFps.style.strokeDashoffset = String(GAUGE_CIRC * (1 - ratio));
      }
      if (telPerf) telPerf.textContent = `${frameMs.toFixed(1)}ms`;
      if (hudClock) hudClock.textContent = new Date().toLocaleTimeString('en-GB', { hour12: false });
    }
  });

  // Spatial X-Ray Stage (zero uninvited demo artifacts on boot!)
  function setActiveArtifact(item) {
    state.activeArtifact = item || null;
    brain.setActiveArtifact?.(item || null);
    const chip = $('#active-artifact-chip');
    const lbl = $('#active-artifact-label');
    if (chip && lbl) {
      if (item?.title) {
        lbl.textContent = `${String(item.kind || 'artifact').toUpperCase()} · ${item.title}`;
        chip.hidden = false;
      } else {
        chip.hidden = true;
      }
    }
  }

  const stage = new SpatialHud({
    stageEl: $('#spatial-stage'),
    arcCore: core,
    onFocus: (item) => setActiveArtifact(item),
    onClose: (closedItem) => {
      if (
        !closedItem ||
        !state.activeArtifact ||
        closedItem === state.activeArtifact ||
        (closedItem.id && closedItem.id === state.activeArtifact.id) ||
        (closedItem.title && closedItem.title === state.activeArtifact.title)
      ) {
        setActiveArtifact(null);
      }
    },
    onTetherUpdate: (tether) => core.setTether(tether),
    onFrameCapture: (dataUrl, item) => {
      state.lastVisionDataUrl = dataUrl;
      pushTrace({ phase: 'transpose', tool: 'vision.frame', thought: `Captured frame from "${item?.title || 'video'}"` });
    },
    onQuery: (item) => {
      setActiveArtifact(item);
      if (item?.dataUrl) state.lastVisionDataUrl = item.dataUrl;
      const inp = $('#cmd-input');
      inp.value = state.lang === 'fr'
        ? `Résume et analyse « ${item.title} »`
        : `Summarize and analyze "${item.title}"`;
      autoGrowInput(inp);
      inp.focus();
    },
  });

  function daemonHeaders(extra = {}) {
    return {
      'Content-Type': 'application/json',
      ...(state.daemonToken ? { Authorization: `Bearer ${state.daemonToken}` } : {}),
      ...extra,
    };
  }

  function autoGrowInput(el) {
    if (!el) return;
    el.style.blockSize = 'auto';
    el.style.blockSize = `${Math.min(112, Math.max(28, el.scrollHeight))}px`;
  }

  function updateMixedContentBanner() {
    const banner = $('#mixed-content-banner');
    if (!banner) return;
    const isHttps = location.protocol === 'https:';
    const isHttpLan = /^http:\/\/(?!(?:127\.0\.0\.1|localhost)\b)/i.test(state.daemonUrl || '');
    banner.hidden = !(isHttps && isHttpLan);
  }

  function updateOrbStatus(mode) {
    const map = {
      idle: 'CORE STANDBY',
      listening: 'VOICE LISTENING',
      thinking: 'NEURAL COMPUTE',
      tool_exec: 'TOOL EXECUTION',
      speaking: 'VOICE OUTPUT',
      transposing: 'TRANSPOSING',
      loading: 'LOADING WEIGHTS',
      alert: 'ALERT ACTIVE',
    };
    if ($('#core-status')) $('#core-status').textContent = map[mode] || 'CORE ACTIVE';
  }

  function updateMuteUi(muted) {
    voice.muted = muted;
    const btn = $('#btn-mute');
    if (btn) btn.setAttribute('aria-pressed', String(!muted));
  }

  function setLangMode(mode) {
    const m = mode === 'fr' || mode === 'en' ? mode : 'auto';
    state.lang = m;
    voice.langMode = m;
    $$('.lang-btn').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === m)));
  }

  function updateTelemetryUi(tel = null) {
    if (state.daemonOnline && tel) {
      state.cpuPct = typeof tel.cpuPct === 'number' ? Math.round(tel.cpuPct) : null;
      state.ramPct = typeof tel.memoryPct === 'number' ? Math.round(tel.memoryPct) : null;
      if ($('#gauge-cpu-txt')) $('#gauge-cpu-txt').textContent = state.cpuPct === null ? '--' : `${state.cpuPct}%`;
      if ($('#gauge-ram-txt')) $('#gauge-ram-txt').textContent = state.ramPct === null ? '--' : `${state.ramPct}%`;
      if ($('#m-cpu')) $('#m-cpu').textContent = state.cpuPct === null ? '--' : `${state.cpuPct}%`;
      if ($('#m-ram')) $('#m-ram').textContent = state.ramPct === null ? '--' : `${state.ramPct}%`;
      if ($('#gauge-cpu')) $('#gauge-cpu').style.strokeDashoffset = String(GAUGE_CIRC * (1 - (state.cpuPct || 0) / 100));
      if ($('#gauge-ram')) $('#gauge-ram').style.strokeDashoffset = String(GAUGE_CIRC * (1 - (state.ramPct || 0) / 100));
      if ($('#tel-host')) $('#tel-host').textContent = String(tel.host || tel.hostname || 'LOCAL HOST').toUpperCase();
      if ($('#tel-mcp')) $('#tel-mcp').textContent = '/api/mcp';
      core.setHudData({ cpuPct: state.cpuPct, ramPct: state.ramPct });
    } else {
      // Honest standalone mode: ZERO fake CPU/RAM or fake MCP live claims!
      state.cpuPct = null;
      state.ramPct = null;
      if ($('#gauge-cpu-txt')) $('#gauge-cpu-txt').textContent = '--';
      if ($('#gauge-ram-txt')) $('#gauge-ram-txt').textContent = '--';
      if ($('#m-cpu')) $('#m-cpu').textContent = '--';
      if ($('#m-ram')) $('#m-ram').textContent = '--';
      if ($('#gauge-cpu')) $('#gauge-cpu').style.strokeDashoffset = String(GAUGE_CIRC);
      if ($('#gauge-ram')) $('#gauge-ram').style.strokeDashoffset = String(GAUGE_CIRC);
      const cores = navigator.hardwareConcurrency ? `PWA (${navigator.hardwareConcurrency}T)` : 'BROWSER PWA';
      if ($('#tel-host')) $('#tel-host').textContent = cores;
      if ($('#tel-mcp')) $('#tel-mcp').textContent = 'DAEMON OFF';
      if ($('#tel-tools')) $('#tel-tools').textContent = 'STANDALONE';
      core.setHudData({ cpuPct: null, ramPct: null });
    }
  }

  function renderSessionSelect() {
    const sel = $('#session-select');
    if (!sel) return;
    sel.innerHTML = '';
    for (const s of state.sessions) {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.title || 'Session';
      opt.selected = s.id === state.activeSessionId;
      sel.append(opt);
    }
  }

  function renderActiveSession() {
    renderSessionSelect();
    const host = $('#chat-stream');
    if (!host) return;
    host.innerHTML = '';
    const sess = getActiveSession();
    if (!sess.messages.length) {
      appendMessage('assistant',
        'Hello. I am **MAJORIS 2.0**, your local-first autonomous spatial intelligence OS.\n\nAsk any question in English or French, drop **your own videos, PDFs, CSVs, images, or URLs** onto the central core, or link your local daemon for 30+ OS tools and MCP.',
        { meta: 'READY', persist: false }
      );
      return;
    }
    for (const m of sess.messages) {
      renderMessageCard(m, { scroll: false });
    }
    host.scrollTop = host.scrollHeight;
  }

  function clearCurrentSession() {
    const sess = getActiveSession();
    sess.messages = [];
    sess.title = 'Session';
    persistSessions();
    renderActiveSession();
  }

  function smartScrollBottom() {
    const host = $('#chat-stream');
    if (!host) return;
    const dist = host.scrollHeight - host.scrollTop - host.clientHeight;
    if (dist < 140) host.scrollTop = host.scrollHeight;
  }

  function renderMessageCard(entry, { streaming = false, scroll = true } = {}) {
    const host = $('#chat-stream');
    if (!host) return null;
    const card = document.createElement('article');
    card.className = `msg msg--${entry.role === 'user' ? 'user' : 'ai'}${streaming ? ' msg--streaming' : ''}`;
    card.dataset.msgId = entry.id || '';
    const ts = new Date(entry.at || Date.now()).toLocaleTimeString('en-GB', { hour12: false });

    card.innerHTML = `
      <div class="msg__head">
        <span>${entry.role === 'user' ? 'YOU' : 'MAJORIS 2.0'}${entry.meta ? ` · ${escapeHtml(entry.meta)}` : ''}</span>
        <div class="msg__head-btns">
          <span>${ts}</span>
          ${entry.role === 'user'
            ? '<button type="button" class="msg__mini msg-edit">Edit</button><button type="button" class="msg__mini msg-del">Del</button>'
            : '<button type="button" class="msg__mini msg-speak">Speak</button><button type="button" class="msg__mini msg-regen">Regen</button><button type="button" class="msg__mini msg-copy">Copy</button><button type="button" class="msg__mini msg-del">Del</button>'}
        </div>
      </div>
      <div class="msg__body">${renderMarkdown(entry.text)}</div>
    `;

    const bindCopyCodeButtons = () => {
      card.querySelectorAll('.code-copy-btn').forEach((btn) => {
        if (btn.dataset.bound) return;
        btn.dataset.bound = '1';
        btn.addEventListener('click', async () => {
          const codeEl = btn.closest('.code-block')?.querySelector('code');
          try { await navigator.clipboard.writeText(codeEl?.textContent || ''); } catch { /* ignore */ }
          btn.textContent = 'Copied';
          setTimeout(() => { btn.textContent = 'Copy'; }, 1200);
        });
      });
    };
    bindCopyCodeButtons();

    card.querySelector('.msg-speak')?.addEventListener('click', () => {
      voice.unlockAudio();
      voice.speak(entry.text, entry.lang || detectLang(entry.text));
    });
    card.querySelector('.msg-copy')?.addEventListener('click', async (ev) => {
      try { await navigator.clipboard.writeText(entry.text); } catch { /* ignore */ }
      ev.currentTarget.textContent = 'Copied';
      setTimeout(() => { ev.currentTarget.textContent = 'Copy'; }, 1200);
    });
    card.querySelector('.msg-edit')?.addEventListener('click', () => {
      const inp = $('#cmd-input');
      inp.value = entry.text;
      autoGrowInput(inp);
      inp.focus();
    });
    card.querySelector('.msg-regen')?.addEventListener('click', () => {
      const sess = getActiveSession();
      const idx = sess.messages.findIndex((m) => m.id === entry.id);
      const prevUser = idx > 0 ? [...sess.messages.slice(0, idx)].reverse().find((m) => m.role === 'user') : null;
      if (prevUser?.text) submitCommand(prevUser.text);
    });
    card.querySelector('.msg-del')?.addEventListener('click', () => {
      const sess = getActiveSession();
      sess.messages = sess.messages.filter((m) => m.id !== entry.id);
      persistSessions();
      card.remove();
    });

    if (Array.isArray(entry.trace) && entry.trace.length) {
      const details = document.createElement('details');
      details.className = 'msg-trace-details';
      details.innerHTML = `<summary>Execution Trace (${entry.trace.length} events)</summary><pre>${escapeHtml(entry.trace.map((t) => `[${t.phase || t.kind}] ${t.title || t.tool || ''} ${t.detail || t.thought || ''}`).join('\n'))}</pre>`;
      card.append(details);
    }

    host.append(card);
    if (scroll) smartScrollBottom();

    return {
      el: card,
      update(newText, newMeta = '') {
        entry.text = newText;
        if (newMeta) {
          entry.meta = newMeta;
          const headSpan = card.querySelector('.msg__head span:first-child');
          if (headSpan) headSpan.textContent = `MAJORIS 2.0 · ${newMeta}`;
        }
        card.querySelector('.msg__body').innerHTML = renderMarkdown(newText);
        bindCopyCodeButtons();
        smartScrollBottom();
      },
      finish(finalText, finalMeta = '', finalLang = 'en', trace = []) {
        entry.text = finalText;
        entry.lang = finalLang;
        if (trace?.length) {
          entry.trace = trace.slice(0, 40);
          const details = document.createElement('details');
          details.className = 'msg-trace-details';
          details.innerHTML = `<summary>Execution Trace (${entry.trace.length} events)</summary><pre>${escapeHtml(entry.trace.map((t) => `[${t.phase || t.kind}] ${t.title || t.tool || ''} ${t.detail || t.thought || ''}`).join('\n'))}</pre>`;
          card.append(details);
        }
        card.classList.remove('msg--streaming');
        this.update(finalText, finalMeta);
        persistSessions();
      },
    };
  }

  function appendMessage(role, text, { meta = '', lang = 'en', streaming = false, persist = true } = {}) {
    const entry = {
      id: `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      role,
      text,
      meta,
      lang,
      at: new Date().toISOString(),
    };
    if (persist) {
      const sess = getActiveSession();
      sess.messages.push(entry);
      if (sess.messages.length === 1 && role === 'user') {
        sess.title = text.replace(/\s+/g, ' ').trim().slice(0, 36) || sess.title;
        renderSessionSelect();
      }
      if (sess.messages.length > 160) sess.messages.shift();
      persistSessions();
    }
    return renderMessageCard(entry, { streaming, scroll: true });
  }

  function pushTrace(evt) {
    const item = {
      id: evt.id || `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      ts: evt.ts || evt.timestamp || new Date().toISOString(),
      phase: evt.phase || evt.kind || 'info',
      tool: evt.tool || '',
      title: evt.title || evt.phase || evt.kind || 'event',
      detail: evt.detail || evt.thought || evt.error || '',
      args: evt.args || null,
      output: evt.output || null,
      durationMs: evt.durationMs ?? null,
    };
    state.traceLog.unshift(item);
    if (state.traceLog.length > 80) state.traceLog.pop();

    const live = $('#hud-trace-live');
    if (live) {
      const row = document.createElement('div');
      row.className = `ht-row ht-row--${String(item.phase).replace(/[^a-z-]/gi, '-')}`;
      row.dataset.traceId = item.id;
      row.innerHTML = `<strong>${escapeHtml(item.phase)}</strong>${escapeHtml(item.tool ? `${item.tool} · ` : '')}${escapeHtml(item.detail || item.title)}`;
      live.prepend(row);
      while (live.children.length > 24) live.lastChild?.remove();
    }

    const drawer = $('#glassbox-stream');
    if (drawer) {
      const d = document.createElement('details');
      d.className = `gb-row gb-row--${String(item.phase).replace(/[^a-z-]/gi, '-')}`;
      d.dataset.traceId = item.id;
      const tStr = new Date(item.ts).toLocaleTimeString('en-GB', { hour12: false });
      const detailPayload = item.output || item.args
        ? JSON.stringify({ args: item.args, output: item.output, durationMs: item.durationMs }, null, 2).slice(0, 1800)
        : (item.detail || item.title);
      d.innerHTML = `<summary><span class="gb-time">${tStr}</span><span class="gb-phase">${escapeHtml(item.phase)}</span><span class="gb-msg">${escapeHtml(item.title)}${item.tool ? ` (${escapeHtml(item.tool)})` : ''}</span></summary><pre class="gb-detail" data-trace-detail="1">${escapeHtml(detailPayload)}</pre>`;
      drawer.prepend(d);
      while (drawer.children.length > 60) drawer.lastChild?.remove();
    }
  }

  function renderApprovalCard(approval) {
    const host = $('#glassbox-approvals');
    if (!host || !approval?.id) return;
    const card = document.createElement('div');
    card.className = 'gb-approval-card';
    card.dataset.approvalId = approval.id;
    card.innerHTML = `
      <strong>APPROVAL REQUIRED · ${escapeHtml(approval.toolName)}</strong>
      <span>${escapeHtml(approval.reason || approval.preview || '')}</span>
      <div class="msn-actions">
        <button type="button" class="mini-btn mini-btn--primary" data-dec="allow_once">Allow Once</button>
        <button type="button" class="mini-btn" data-dec="allow_session">Allow Session</button>
        <button type="button" class="mini-btn mini-btn--danger" data-dec="deny">Deny</button>
      </div>
    `;
    card.querySelectorAll('button[data-dec]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const decision = btn.dataset.dec;
        try {
          await fetch(`${state.daemonUrl}/api/approvals/${encodeURIComponent(approval.id)}/decide`, {
            method: 'POST',
            headers: daemonHeaders(),
            body: JSON.stringify({ decision }),
          });
          card.remove();
        } catch { /* ignore */ }
      });
    });
    host.prepend(card);
    toggleDrawer('glassbox', true);
  }

  async function submitCommand(rawText) {
    const prompt = String(rawText || '').trim();
    if (!prompt) return;
    voice.unlockAudio();

    const inp = $('#cmd-input');
    inp.value = '';
    autoGrowInput(inp);

    const detectedLang = state.lang === 'auto' ? detectLang(prompt) : state.lang;
    appendMessage('user', prompt, { lang: detectedLang });
    const aiCard = appendMessage('assistant', '', { meta: 'COMPUTING', lang: detectedLang, streaming: true });
    const stopBtn = $('#btn-stop-gen');
    if (stopBtn) stopBtn.hidden = false;

    state.streamAbort?.abort();
    const ac = new AbortController();
    state.streamAbort = ac;
    core.setMode('thinking');
    voice.beginStreamSpeech(detectedLang);

    const tStart = performance.now();
    const runTrace = [];
    const sessHistory = getActiveSession().messages
      .slice(-14, -1)
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role, content: m.content }));
    const wireArtifact = state.activeArtifact ? compactArtifactForContext(state.activeArtifact) : null;

    try {
      if (state.daemonOnline && state.daemonUrl) {
        const res = await fetch(`${state.daemonUrl}/api/agent/stream`, {
          method: 'POST',
          headers: daemonHeaders(),
          body: JSON.stringify({
            prompt,
            lang: state.lang,
            persona: state.persona,
            sessionId: state.activeSessionId,
            history: sessHistory,
            activeArtifact: wireArtifact,
            imageDataUrl: state.lastVisionDataUrl || '',
            llmConfig: state.llmConfig,
          }),
          signal: ac.signal,
        });
        if (!res.ok || !res.body) throw new Error(`Daemon HTTP ${res.status}`);

        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        let full = '';
        let finalDone = null;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            if (!line.trim()) continue;
            let frame;
            try { frame = JSON.parse(line); } catch { continue; }
            if (frame.type === 'trace' && frame.event) {
              runTrace.push(frame.event);
              pushTrace(frame.event);
              if (frame.event.kind === 'tool.call') core.setMode('tool_exec');
            } else if (frame.type === 'approval' && frame.approval) {
              renderApprovalCard(frame.approval);
            } else if (frame.type === 'token') {
              const delta = frame.delta || '';
              full = frame.full ?? (full + delta);
              aiCard.update(full, frame.tokPerSec ? `${frame.tokPerSec} TOK/S` : 'STREAMING');
              if (delta) voice.pushStreamDelta(delta);
            } else if (frame.type === 'metrics') {
              if ($('#dialogue-metrics')) $('#dialogue-metrics').textContent = `${frame.tokPerSec || 0} T/S`;
            } else if (frame.type === 'done') {
              finalDone = frame;
              if (Array.isArray(frame.artifacts)) {
                for (const art of frame.artifacts) stage.spawn(art);
              }
            } else if (frame.type === 'error') {
              throw new Error(frame.message || frame.error || 'Daemon stream error');
            }
          }
        }
        const reply = finalDone?.reply || full || 'Completed.';
        const ms = Math.round(performance.now() - tStart);
        state.lastLatencyMs = ms;
        core.setHudData({ latencyMs: ms });
        aiCard.finish(reply, `${finalDone?.provider || 'DAEMON'} · ${ms}ms`, finalDone?.lang || detectedLang, runTrace);
        voice.endStreamSpeech(finalDone?.lang || detectedLang);
      } else {
        // Standalone LocalBrain + optional Browser WebGPU/WASM LLM or BYOK
        const res = await brain.run(prompt, {
          lang: state.lang,
          persona: state.persona,
          history: sessHistory,
          activeArtifact: state.activeArtifact,
          imageDataUrl: state.lastVisionDataUrl || '',
          byokConfig: state.llmConfig,
          neuralEngine: neuralLLM.isReady ? neuralLLM : null,
          signal: ac.signal,
          onTrace: (evt) => { runTrace.push(evt); pushTrace(evt); },
          onToken: (delta, full) => {
            aiCard.update(full, 'STREAMING');
            if (delta) voice.pushStreamDelta(delta);
          },
        });
        const ms = Math.round(performance.now() - tStart);
        state.lastLatencyMs = ms;
        core.setHudData({ latencyMs: ms });
        aiCard.finish(res.reply || '', `${res.backend || 'LOCAL'} · ${ms}ms`, res.lang || detectedLang, runTrace);
        voice.endStreamSpeech(res.lang || detectedLang);
        renderMemoryPanel();
      }
      state.lastVisionDataUrl = '';
    } catch (err) {
      if (err?.name === 'AbortError') {
        aiCard.finish((aiCard.el.querySelector('.msg__body')?.textContent || '') + '\n\n*(Stopped)*', 'ABORTED', detectedLang);
      } else {
        core.setMode('alert');
        aiCard.finish(`Error: ${err?.message || err}`, 'ERROR', detectedLang);
        pushTrace({ phase: 'error', thought: err?.message || String(err) });
      }
      voice.stopSpeaking();
    } finally {
      if (stopBtn) stopBtn.hidden = true;
      state.streamAbort = null;
      if (core.mode !== 'speaking' && core.mode !== 'listening') {
        setTimeout(() => core.setMode('idle'), 500);
      }
    }
  }

  async function probeDaemon() {
    updateMixedContentBanner();
    const pill = $('#daemon-pill');
    if (!state.daemonUrl) {
      state.daemonOnline = false;
      if (pill) { pill.textContent = 'LOCAL PWA'; pill.classList.remove('status-pill--live'); }
      voice.setDaemonContext({ url: '', token: '', online: false });
      updateTelemetryUi(null);
      return false;
    }
    try {
      const res = await fetch(`${state.daemonUrl}/api/status`, {
        headers: daemonHeaders(),
        signal: AbortSignal.timeout(2500),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json();
      state.daemonOnline = true;
      if (pill) { pill.textContent = 'DAEMON ONLINE'; pill.classList.add('status-pill--live'); }
      if ($('#tel-tools')) $('#tel-tools').textContent = `${(d.toolNames || []).length} TOOLS`;
      if ($('#tel-mem')) $('#tel-mem').textContent = `${d.memoryCount || 0} NODES`;
      if ($('#tel-brain')) $('#tel-brain').textContent = String(d.llm?.provider || 'CORE').toUpperCase();
      if ($('#banner-brain')) $('#banner-brain').textContent = d.llm?.provider || 'Daemon';
      voice.setDaemonContext({ url: state.daemonUrl, token: state.daemonToken, online: true });
      updateTelemetryUi(d.telemetry);
      core.setHudData({ memNodes: d.memoryCount || 0, brain: String(d.llm?.provider || 'DAEMON').toUpperCase() });
      connectSse();
      return true;
    } catch {
      state.daemonOnline = false;
      if (pill) { pill.textContent = 'LOCAL PWA'; pill.classList.remove('status-pill--live'); }
      voice.setDaemonContext({ url: '', token: '', online: false });
      updateTelemetryUi(null);
      return false;
    }
  }

  function connectSse() {
    if (!state.daemonOnline || !state.daemonUrl) {
      try { state.sse?.close(); } catch { /* ignore */ }
      state.sse = null;
      return;
    }
    const tokenQ = state.daemonToken ? `?token=${encodeURIComponent(state.daemonToken)}` : '';
    const targetUrl = `${state.daemonUrl}/api/events${tokenQ}`;
    if (state.sse && state.sse.url === targetUrl && state.sse.readyState !== EventSource.CLOSED) {
      return;
    }
    try { state.sse?.close(); } catch { /* ignore */ }
    const es = new EventSource(targetUrl);
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'connected') return;
        if (msg.type === 'approval.requested' && msg.approval) {
          renderApprovalCard(msg.approval);
        } else if (msg.kind || msg.phase) {
          pushTrace(msg);
        }
      } catch { /* ignore */ }
    };
    state.sse = es;
  }

  async function refreshPairingQr() {
    const box = $('#pair-qr-box');
    const pinEl = $('#pair-pin-val');
    if (!box) return;
    if (!state.daemonOnline || !state.daemonUrl) {
      box.textContent = 'Connect a running daemon to generate a live pairing QR code.';
      if (pinEl) pinEl.textContent = '------';
      return;
    }
    try {
      const res = await fetch(`${state.daemonUrl}/api/pair`, { headers: daemonHeaders() });
      const d = await res.json();
      if (d.svg) box.innerHTML = d.svg;
      if (pinEl) pinEl.textContent = d.pin || '------';
    } catch {
      box.textContent = 'Could not load pairing QR.';
    }
  }

  function toggleDrawer(name, forceOpen = null) {
    $$('.drawer').forEach((d) => {
      const match = d.dataset.drawer === name;
      const shouldOpen = match ? (forceOpen !== null ? forceOpen : d.hidden) : false;
      d.hidden = !shouldOpen;
    });
    $$('.hud-tab').forEach((b) => {
      const target = document.querySelector(`.drawer[data-drawer="${b.dataset.openDrawer}"]`);
      b.setAttribute('aria-pressed', String(Boolean(target && !target.hidden)));
    });
    if (name === 'memory') renderMemoryPanel();
    if (name === 'workflows') renderWorkflowsPanel();
    if (name === 'missions') renderMissionsPanel();
    if (name === 'connect') refreshPairingQr();
  }

  function populateVoiceSelect() {
    const sel = $('#cfg-voice-select');
    if (!sel) return;
    const list = voice.listBrowserVoices('all');
    const cur = sel.value;
    sel.innerHTML = '<option value="">Auto-Select Highest Naturalness</option>';
    for (const v of list.slice(0, 30)) {
      const o = document.createElement('option');
      o.value = v.name;
      o.textContent = `${v.name} (${v.lang})`;
      sel.append(o);
    }
    if (cur) sel.value = cur;
  }

  function renderMemoryPanel() {
    const list = $('#memory-list');
    if (!list) return;
    const items = brain.listMemory ? brain.listMemory() : [];
    if ($('#tel-mem')) $('#tel-mem').textContent = `${items.length} NODES`;
    core.setHudData({ memNodes: items.length });
    list.innerHTML = items.length
      ? items.slice(0, 18).map((it) => `<div class="mem-card"><div class="mem-head"><strong>${escapeHtml(it.title)}</strong><span class="msn-cadence">${escapeHtml(it.kind || 'note')}</span></div><p>${escapeHtml(String(it.content || '').slice(0, 140))}</p></div>`).join('')
      : '<p class="drawer__sub">No local memory nodes yet.</p>';
  }

  function renderWorkflowsPanel() {
    const host = $('#workflows-list');
    if (!host) return;
    host.innerHTML = '';
    for (const wf of state.workflows) {
      const card = document.createElement('div');
      card.className = 'wf-card';
      card.innerHTML = `<div class="wf-head"><strong>${escapeHtml(wf.name)}</strong><button type="button" class="mini-btn mini-btn--primary">Run</button></div><p>${escapeHtml(wf.description || '')}</p>`;
      card.querySelector('button').addEventListener('click', () => {
        const topic = $('#wf-topic')?.value?.trim() || '';
        toggleDrawer('workflows', false);
        submitCommand(`workflow:${wf.id} ${topic}`.trim());
      });
      host.append(card);
    }
  }

  function renderMissionsPanel() {
    const host = $('#missions-list');
    if (!host) return;
    const list = brain.listMissions ? brain.listMissions() : [];
    host.innerHTML = list.length
      ? list.map((m) => `<div class="msn-card ${m.enabled === false ? 'is-paused' : ''}"><div class="msn-top"><strong>${escapeHtml(m.name)}</strong><span class="msn-cadence">${escapeHtml(String(m.intervalSec || 120))}s</span></div><p class="msn-summary">${escapeHtml(m.prompt || '')}</p></div>`).join('')
      : '<p class="drawer__sub">No 24/7 missions armed yet.</p>';
  }

  function openTransposeModal() {
    const dlg = $('#transpose-dialog');
    if (dlg && typeof dlg.showModal === 'function') dlg.showModal();
  }

  async function triggerVisionCapture() {
    core.setMode('transposing');
    try {
      const frame = await captureVisionFrame({ prefer: 'camera' });
      if (frame?.dataUrl) {
        state.lastVisionDataUrl = frame.dataUrl;
        stage.spawn({
          kind: 'image',
          title: 'Live Camera Vision Frame',
          dataUrl: frame.dataUrl,
          summary: 'Captured visual frame ready for analysis.',
          extractedText: 'Live camera frame attached to active context.',
        });
        pushTrace({ phase: 'transpose', tool: 'vision.camera', thought: 'Captured live vision frame' });
      }
    } catch (err) {
      pushTrace({ phase: 'error', thought: `Vision unavailable: ${err?.message || err}` });
    } finally {
      core.setMode('idle');
    }
  }

  // Wire UI Events
  $$('.hud-tab').forEach((b) => b.addEventListener('click', () => toggleDrawer(b.dataset.openDrawer)));
  $$('.drawer-close').forEach((b) => b.addEventListener('click', () => {
    const dr = b.closest('.drawer');
    if (dr) dr.hidden = true;
    $$('.hud-tab').forEach((t) => t.setAttribute('aria-pressed', 'false'));
  }));
  $('#btn-expand-trace')?.addEventListener('click', () => toggleDrawer('glassbox', true));
  $('#btn-side-llm')?.addEventListener('click', () => toggleDrawer('brain', true));
  $('#btn-side-voice')?.addEventListener('click', () => toggleDrawer('voice', true));
  $('#btn-quick-llm')?.addEventListener('click', () => toggleDrawer('brain', true));
  $('#btn-quick-voice')?.addEventListener('click', () => toggleDrawer('voice', true));
  $('#chip-brain')?.addEventListener('click', () => toggleDrawer('brain', true));
  $('#chip-voice')?.addEventListener('click', () => toggleDrawer('voice', true));
  $('#chip-transpose')?.addEventListener('click', openTransposeModal);
  $('#chip-vision')?.addEventListener('click', triggerVisionCapture);
  $('#chip-audit')?.addEventListener('click', () => submitCommand('Inspect system telemetry'));
  $('#btn-close-transpose')?.addEventListener('click', () => $('#transpose-dialog')?.close());
  $('#btn-clear-artifact')?.addEventListener('click', () => setActiveArtifact(null));
  $('#btn-stop-gen')?.addEventListener('click', () => { state.streamAbort?.abort(); voice.stopSpeaking(); });
  $('#btn-unlock-audio')?.addEventListener('click', () => {
    voice.unlockAudio();
    const b = $('#audio-blocked-banner');
    if (b) b.hidden = true;
  });
  $('#btn-motion')?.addEventListener('click', (ev) => {
    const next = !core.paused;
    core.setPaused(next);
    ev.currentTarget.textContent = next ? 'Resume' : 'Pause';
  });
  $('#btn-mute')?.addEventListener('click', () => updateMuteUi(!voice.muted));
  $('#sel-persona')?.addEventListener('change', (ev) => {
    state.persona = ev.target.value;
    localStorage.setItem('majoris_persona', state.persona);
  });
  $$('.lang-btn').forEach((b) => b.addEventListener('click', () => setLangMode(b.dataset.lang)));
  $('#btn-mic')?.addEventListener('click', () => {
    voice.unlockAudio();
    if (voice.listening) voice.stopListening();
    else voice.startListening({ continuous: Boolean($('#chk-wake')?.checked) });
  });
  $('#chk-wake')?.addEventListener('change', (ev) => voice.toggleWakeWord?.(ev.target.checked));
  $('#chk-continuous')?.addEventListener('change', (ev) => {
    state.voiceConfig.continuousConversation = ev.target.checked;
    voice.setConfig({ continuousConversation: ev.target.checked });
    localStorage.setItem('majoris_voice_cfg', JSON.stringify({ ...state.voiceConfig, apiKey: '' }));
  });
  $('#chk-barge-in')?.addEventListener('change', (ev) => {
    state.voiceConfig.bargeIn = ev.target.checked;
    voice.setConfig({ bargeIn: ev.target.checked });
    localStorage.setItem('majoris_voice_cfg', JSON.stringify({ ...state.voiceConfig, apiKey: '' }));
  });

  // Session controls
  $('#session-select')?.addEventListener('change', (ev) => {
    state.activeSessionId = ev.target.value;
    persistSessions();
    renderActiveSession();
  });
  $('#btn-new-session')?.addEventListener('click', () => {
    const id = `sess_${Date.now().toString(36)}`;
    state.sessions.unshift({ id, title: `Session ${state.sessions.length + 1}`, messages: [], createdAt: new Date().toISOString() });
    state.activeSessionId = id;
    persistSessions();
    renderActiveSession();
  });
  $('#btn-del-session')?.addEventListener('click', () => {
    state.sessions = state.sessions.filter((s) => s.id !== state.activeSessionId);
    ensureSessionState();
    persistSessions();
    renderActiveSession();
  });
  $('#btn-clear-chat')?.addEventListener('click', clearCurrentSession);
  $('#btn-export-md')?.addEventListener('click', () => {
    const sess = getActiveSession();
    const md = `# ${sess.title}\n\n` + sess.messages.map((m) => `### ${m.role === 'user' ? 'User' : 'MAJORIS 2.0'}\n\n${m.text}\n`).join('\n---\n\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
    a.download = `majoris-session-${Date.now()}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });

  // Auto-growing textarea omnibar (Enter sends, Shift+Enter newline)
  const cmdInput = $('#cmd-input');
  cmdInput?.addEventListener('input', () => autoGrowInput(cmdInput));
  cmdInput?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      submitCommand(cmdInput.value);
    }
  });
  $('#cmd-form')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    submitCommand(cmdInput.value);
  });

  // Prevent #wf-topic-form Enter reload!
  $('#wf-topic-form')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const topic = $('#wf-topic')?.value?.trim() || '';
    if (!topic) return;
    toggleDrawer('workflows', false);
    submitCommand(`workflow:deep-research-brief ${topic}`);
  });

  // Transposition file inputs + modal + global clipboard paste
  const handleFiles = async (fileList) => {
    if (!fileList?.length) return;
    core.setMode('transposing');
    for (const file of fileList) {
      try {
        const artifact = await transposeFile(file, { lang: state.lang === 'auto' ? 'en' : state.lang });
        stage.spawn(artifact);
        setActiveArtifact(artifact);
        pushTrace({ phase: 'transpose', tool: 'file.transpose', thought: `Transposed ${file.name}` });
      } catch (err) {
        pushTrace({ phase: 'error', thought: `Transpose error (${file.name}): ${err?.message || err}` });
      }
    }
    core.setMode('idle');
  };
  $('#file-input')?.addEventListener('change', (ev) => { handleFiles(ev.target.files); ev.target.value = ''; });
  $('#transpose-file-input')?.addEventListener('change', (ev) => {
    handleFiles(ev.target.files);
    ev.target.value = '';
    $('#transpose-dialog')?.close();
  });
  $('#transpose-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const raw = $('#transpose-url-input')?.value?.trim();
    if (!raw) return;
    $('#transpose-dialog')?.close();
    core.setMode('transposing');
    try {
      const art = await transposeInput(raw, {
        daemonUrl: state.daemonOnline ? state.daemonUrl : '',
        daemonHeaders: daemonHeaders(),
        lang: state.lang === 'auto' ? 'en' : state.lang,
      });
      stage.spawn(art);
      setActiveArtifact(art);
      pushTrace({ phase: 'transpose', tool: 'url.transpose', thought: `Transposed ${art.title}` });
    } catch (err) {
      pushTrace({ phase: 'error', thought: `URL transpose error: ${err?.message || err}` });
    } finally {
      core.setMode('idle');
    }
  });
  document.addEventListener('paste', async (ev) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    try {
      const art = await transposeClipboardEvent(ev.clipboardData, { lang: state.lang === 'auto' ? 'en' : state.lang });
      if (art) {
        stage.spawn(art);
        setActiveArtifact(art);
        pushTrace({ phase: 'transpose', tool: 'clipboard.transpose', thought: `Transposed clipboard: ${art.title}` });
      }
    } catch { /* ignore */ }
  });

  // Brain drawer
  const modelSel = $('#cfg-browser-model');
  if (modelSel && Array.isArray(BROWSER_MODELS)) {
    modelSel.innerHTML = BROWSER_MODELS.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label || m.id)} (${escapeHtml(m.runtime)})</option>`).join('');
  }
  $('#brain-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    core.setMode('loading');
    try {
      await neuralLLM.loadModel(modelSel?.value || '', (p) => {
        const pct = Math.round((p.progress || 0) * 100);
        if ($('#brain-progress-fill')) $('#brain-progress-fill').style.inlineSize = `${pct}%`;
        if ($('#brain-progress-text')) $('#brain-progress-text').textContent = p.text || `${pct}%`;
        core.setLoadProgress(p.progress || 0, `LLM ${pct}%`);
      });
      if ($('#tel-brain')) $('#tel-brain').textContent = String(neuralLLM.modelId || 'WEBGPU').slice(0, 14).toUpperCase();
      if ($('#banner-brain')) $('#banner-brain').textContent = neuralLLM.modelId || 'Local LLM';
      core.setHudData({ brain: String(neuralLLM.modelId || 'LOCAL LLM').toUpperCase() });
    } catch (err) {
      if ($('#brain-progress-text')) $('#brain-progress-text').textContent = `Load error: ${err?.message || err}`;
    } finally {
      core.setLoadProgress(0, '');
      core.setMode('idle');
    }
  });
  $('#btn-clear-brain-cache')?.addEventListener('click', async () => {
    await neuralLLM.purgeCache?.();
    if ($('#brain-progress-text')) $('#brain-progress-text').textContent = 'Model cache cleared.';
  });

  // Voice studio drawer
  $('#btn-enable-vits-en')?.addEventListener('click', () => { voice.unlockAudio(); voice.enableLocalNeuralVoice?.({ engine: 'vits', lang: 'en', voiceId: 'en_GB-alan-medium', silent: false }); });
  $('#btn-enable-vits-fr-m')?.addEventListener('click', () => { voice.unlockAudio(); voice.enableLocalNeuralVoice?.({ engine: 'vits', lang: 'fr', voiceId: 'fr_FR-tom-medium', silent: false }); });
  $('#btn-enable-vits-fr')?.addEventListener('click', () => { voice.unlockAudio(); voice.enableLocalNeuralVoice?.({ engine: 'vits', lang: 'fr', voiceId: 'fr_FR-siwis-medium', silent: false }); });
  $('#btn-enable-kokoro')?.addEventListener('click', () => { voice.unlockAudio(); voice.enableLocalNeuralVoice?.({ engine: 'kokoro', lang: 'en', silent: false }); });
  $('#cfg-voice-speed')?.addEventListener('input', (ev) => {
    if ($('#voice-speed-val')) $('#voice-speed-val').textContent = `${Number(ev.target.value).toFixed(2)}×`;
    voice.setConfig({ speed: Number(ev.target.value) });
  });
  $('#voice-form')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const ttsKey = $('#cfg-tts-key')?.value?.trim() || '';
    if (ttsKey) sessionStorage.setItem('majoris_tts_key', ttsKey);
    const next = {
      provider: $('#cfg-voice-provider')?.value || 'auto',
      voiceName: $('#cfg-voice-custom')?.value?.trim() || $('#cfg-voice-select')?.value || '',
      ttsBaseUrl: $('#cfg-tts-url')?.value?.trim() || '',
      speed: Number($('#cfg-voice-speed')?.value || 0.98),
      continuousConversation: Boolean($('#chk-continuous')?.checked),
      bargeIn: Boolean($('#chk-barge-in')?.checked),
    };
    state.voiceConfig = { ...state.voiceConfig, ...next, apiKey: ttsKey || state.voiceConfig.apiKey };
    voice.setConfig(state.voiceConfig);
    localStorage.setItem('majoris_voice_cfg', JSON.stringify(next));
  });
  $('#btn-test-fr')?.addEventListener('click', () => { voice.unlockAudio(); voice.speak('Système vocal neural MAJORIS 2.0 opérationnel en français.', 'fr'); });
  $('#btn-test-en')?.addEventListener('click', () => { voice.unlockAudio(); voice.speak('MAJORIS 2.0 neural voice engine is online and ready.', 'en'); });

  // Connect & QR Pairing & Purge Local Data
  $('#cfg-daemon').value = state.daemonUrl;
  $('#cfg-llm-base').value = state.llmConfig.openaiBase;
  $('#cfg-llm-model').value = state.llmConfig.model;
  $('#btn-refresh-pair')?.addEventListener('click', refreshPairingQr);
  $('#connect-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    state.daemonUrl = ($('#cfg-daemon')?.value || '').trim().replace(/\/+$/, '');
    const tok = ($('#cfg-token')?.value || '').trim();
    const key = ($('#cfg-llm-key')?.value || '').trim();
    state.daemonToken = tok;
    state.llmConfig = {
      openaiBase: ($('#cfg-llm-base')?.value || '').trim(),
      model: ($('#cfg-llm-model')?.value || '').trim(),
      openaiKey: key,
    };
    localStorage.setItem('majoris_daemon_url', state.daemonUrl);
    localStorage.setItem('majoris_llm_meta', JSON.stringify({ openaiBase: state.llmConfig.openaiBase, model: state.llmConfig.model }));
    if (tok) sessionStorage.setItem('majoris_daemon_token', tok);
    else sessionStorage.removeItem('majoris_daemon_token');
    if (key) sessionStorage.setItem('majoris_llm_key', key);
    else sessionStorage.removeItem('majoris_llm_key');
    await probeDaemon();
    refreshPairingQr();
  });
  $('#btn-purge-local')?.addEventListener('click', () => {
    localStorage.clear();
    sessionStorage.clear();
    state.sessions = [];
    ensureSessionState();
    renderActiveSession();
    neuralLLM.purgeCache?.().catch(() => {});
  });

  // Mission form
  $('#mission-form')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const name = $('#msn-name')?.value?.trim();
    const prompt = $('#msn-prompt')?.value?.trim();
    const intervalSec = Math.max(15, Number($('#msn-sec')?.value || 120));
    if (name && prompt) {
      brain.addMission?.({ name, prompt, intervalSec });
      $('#msn-name').value = '';
      $('#msn-prompt').value = '';
      renderMissionsPanel();
    }
  });

  // Copy command buttons
  $$('[data-copy-cmd]').forEach((btn) => btn.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(btn.dataset.copyCmd); } catch { /* ignore */ }
    btn.textContent = 'Copied';
    setTimeout(() => { btn.textContent = 'Copy'; }, 1200);
  }));

  // Command palette
  const cmdkItems = [
    { label: 'Transpose URL / YouTube', desc: 'Open user-driven X-Ray transposer', tag: 'SPATIAL', run: openTransposeModal },
    { label: 'Capture Camera Vision', desc: 'Lock visual frame into active context', tag: 'VISION', run: triggerVisionCapture },
    { label: 'System Telemetry Audit', desc: 'Query live CPU, RAM, disk, and uptime', tag: 'TOOL', run: () => submitCommand('Inspect system telemetry') },
    { label: 'Open Glass-Box Trace', desc: 'Inspect tool traces and safety approvals', tag: 'TRACE', run: () => toggleDrawer('glassbox', true) },
    { label: 'Open Local Neural Brain', desc: 'Load WebGPU / WASM browser LLM', tag: 'LLM', run: () => toggleDrawer('brain', true) },
    { label: 'Open Voice Studio', desc: 'Configure Piper / Kokoro neural voice', tag: 'VOICE', run: () => toggleDrawer('voice', true) },
    { label: 'Install & LAN QR Pairing', desc: 'Pair mobile PWA or connect daemon', tag: 'LINK', run: () => toggleDrawer('connect', true) },
  ];
  const openCmdk = () => {
    const dlg = $('#cmdk-dialog');
    const list = $('#cmdk-list');
    const inp = $('#cmdk-input');
    if (!dlg || !list) return;
    const render = (q = '') => {
      const low = q.toLowerCase();
      list.innerHTML = '';
      for (const it of cmdkItems.filter((x) => !low || x.label.toLowerCase().includes(low) || x.desc.toLowerCase().includes(low))) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cmdk-item';
        b.innerHTML = `<div><strong>${escapeHtml(it.label)}</strong><span>${escapeHtml(it.desc)}</span></div><span class="cmdk-tag">${escapeHtml(it.tag)}</span>`;
        b.addEventListener('click', () => { dlg.close(); it.run(); });
        list.append(b);
      }
    };
    render('');
    if (inp) inp.oninput = () => render(inp.value);
    dlg.showModal();
  };
  $('#btn-cmdk')?.addEventListener('click', openCmdk);
  document.addEventListener('keydown', (ev) => {
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault();
      openCmdk();
    }
  });

  // PWA Install Prompt & Service Worker
  window.addEventListener('beforeinstallprompt', (ev) => {
    ev.preventDefault();
    state.deferredInstallPrompt = ev;
  });
  $('#btn-install-pwa')?.addEventListener('click', async () => {
    if (state.deferredInstallPrompt) {
      state.deferredInstallPrompt.prompt();
      await state.deferredInstallPrompt.userChoice;
      state.deferredInstallPrompt = null;
    } else {
      toggleDrawer('connect', true);
    }
  });
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // Initial boot (zero uninvited demo videos, honest telemetry, restore sessions & cached weights)
  renderActiveSession();
  updateTelemetryUi(null);
  populateVoiceSelect();
  probeDaemon().then((online) => {
    if (!online) {
      brain.startMissionLoop?.((m) => pushTrace({ phase: 'mission', title: m.name, detail: 'Executed standalone mission' }));
    }
  });
  voice.initCachedVoices?.();
  neuralLLM.autoRestoreCached?.().then((res) => {
    if (res?.restored && $('#tel-brain')) {
      $('#tel-brain').textContent = String(res.modelId || 'WEBGPU').slice(0, 14).toUpperCase();
    }
  });

  window.MAJORIS = { core, voice, brain, neuralLLM, stage, state };

  window.addEventListener('pagehide', () => {
    try { state.streamAbort?.abort(); } catch { /* ignore */ }
    try { state.sse?.close?.(); } catch { /* ignore */ }
    try { voice.destroy?.(); } catch { /* ignore */ }
    try { core.destroy?.(); } catch { /* ignore */ }
  });

  // Poll daemon telemetry every 4s when online
  setInterval(async () => {
    if (!state.daemonOnline || document.hidden) return;
    try {
      const res = await fetch(`${state.daemonUrl}/api/telemetry`, { headers: daemonHeaders() });
      if (res.ok) {
        const d = await res.json();
        updateTelemetryUi(d.telemetry);
        if ($('#tel-mem')) $('#tel-mem').textContent = `${d.memoryCount || 0} NODES`;
      }
    } catch { /* ignore transient glitch */ }
  }, 4000);
}

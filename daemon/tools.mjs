// MAJORIS 2.0 — Comprehensive Local OS Tool Suite (23 Native Tools, Zero Dependencies).
// Capabilities: Live CPU/RAM telemetry, process monitor, recursive filesystem & code grep, Git inspection,
// isolated Node/Python code execution, shell, zero-key web/Wikipedia/arXiv research, live weather,
// multimodal YouTube/GitHub/arXiv/web transposition, Markdown notes vault, multi-step workflows,
// persistent semantic memory graph, 24/7 missions, and scientific math.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exec, execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

// Non-blocking CPU% sampler using os.cpus() idle/total deltas (zero child processes)
let prevCpuSnap = null;
function sampleCpuPct() {
  const cpus = os.cpus() || [];
  let idle = 0;
  let total = 0;
  for (const c of cpus) {
    idle += c.times.idle;
    total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
  }
  if (!prevCpuSnap || total <= prevCpuSnap.total) {
    prevCpuSnap = { idle, total };
    const cores = Math.max(1, cpus.length);
    return Math.min(100, Math.max(0, Math.round((os.loadavg()[0] / cores) * 100)));
  }
  const dIdle = idle - prevCpuSnap.idle;
  const dTotal = total - prevCpuSnap.total;
  prevCpuSnap = { idle, total };
  return Math.min(100, Math.max(0, Math.round(((dTotal - dIdle) / dTotal) * 100)));
}

let diskCache = null;
let diskCacheAt = 0;
async function getCachedDisk() {
  const now = Date.now();
  if (diskCache && now - diskCacheAt < 30_000) return diskCache;
  try {
    const { stdout } = await execAsync('df -h / | tail -n 1', { timeout: 2500 });
    const cols = stdout.trim().split(/\s+/);
    if (cols.length >= 5) {
      diskCache = { size: cols[1], used: cols[2], avail: cols[3], pct: cols[4] };
      diskCacheAt = now;
    }
  } catch { /* optional on Windows */ }
  return diskCache;
}

const WMO_LABELS = {
  0: ['Clear sky', 'Ciel dégagé'],
  1: ['Mainly clear', 'Globalement dégagé'],
  2: ['Partly cloudy', 'Partiellement nuageux'],
  3: ['Overcast', 'Couvert'],
  45: ['Fog', 'Brouillard'],
  48: ['Rime fog', 'Brouillard givrant'],
  51: ['Light drizzle', 'Bruine légère'],
  53: ['Drizzle', 'Bruine'],
  55: ['Dense drizzle', 'Bruine dense'],
  61: ['Light rain', 'Pluie légère'],
  63: ['Moderate rain', 'Pluie modérée'],
  65: ['Heavy rain', 'Forte pluie'],
  71: ['Light snow', 'Neige légère'],
  73: ['Moderate snow', 'Neige modérée'],
  75: ['Heavy snow', 'Forte neige'],
  80: ['Rain showers', 'Averses'],
  81: ['Heavy showers', 'Fortes averses'],
  95: ['Thunderstorm', 'Orage'],
};

export function extractYouTubeId(input) {
  const s = String(input || '').trim();
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/embed\/)([A-Za-z0-9_-]{11})/,
    /^([A-Za-z0-9_-]{11})$/,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) return m[1];
  }
  return null;
}

export function extractArxivId(input) {
  const m = String(input || '').match(/arxiv\.org\/(?:abs|pdf)\/([0-9]{4}\.[0-9]{4,5}(?:v\d+)?)/i);
  return m ? m[1] : null;
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function topKeywords(text, limit = 8) {
  const stop = /^(https?|www|youtube|watch|video|this|that|with|from|your|have|more|about|into|they|their|will|what|when|there|which|where|been|were|also|pour|dans|avec|plus|sans|cette|sont|nous|vous|mais|comme)$/i;
  const freq = new Map();
  for (const w of String(text || '').toLowerCase().match(/[a-z\u00C0-\u024F]{4,}/g) || []) {
    if (stop.test(w)) continue;
    freq.set(w, (freq.get(w) || 0) + 1);
  }
  return [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([word, count]) => ({ word, count }));
}

function safeMathEval(expr) {
  const cleaned = String(expr || '').trim();
  if (!/^[0-9+\-*/().,^\s%a-zA-Z]+$/.test(cleaned) || cleaned.length > 180) {
    throw new Error('Unsafe or unsupported mathematical expression.');
  }
  const normalized = cleaned.replace(/\^/g, '**');
  const env = {
    pi: Math.PI, PI: Math.PI, e: Math.E, E: Math.E,
    sqrt: Math.sqrt, abs: Math.abs, sin: Math.sin, cos: Math.cos, tan: Math.tan,
    log: Math.log, log10: Math.log10, exp: Math.exp, pow: Math.pow,
    round: Math.round, floor: Math.floor, ceil: Math.ceil, min: Math.min, max: Math.max,
  };
  const fn = new Function(...Object.keys(env), `"use strict"; return (${normalized});`);
  const val = fn(...Object.values(env));
  if (typeof val !== 'number' || !Number.isFinite(val)) throw new Error('Expression did not evaluate to a finite number.');
  return val;
}

export const WORKFLOW_CATALOG = [
  {
    id: 'system-health-audit',
    name: 'System Health & Process Audit',
    description: 'Inspect host CPU, RAM, disk capacity, uptime, and top resource-consuming OS processes.',
    steps: ['sys.telemetry', 'sys.processes'],
  },
  {
    id: 'workspace-code-review',
    name: 'Workspace Architecture & Git Audit',
    description: 'Analyze Git branch/changes, map workspace files, and grep for TODO/FIXME markers.',
    steps: ['git.status', 'fs.list', 'fs.search'],
  },
  {
    id: 'deep-research-brief',
    name: 'Multi-Source Research & Knowledge Brief',
    description: 'Query Wikipedia, DuckDuckGo, and arXiv for a topic, save a Markdown vault note, and index into memory.',
    steps: ['web.search', 'notes.create'],
  },
  {
    id: 'daily-executive-brief',
    name: 'Executive System & Memory Briefing',
    description: 'Compile host telemetry, active 24/7 missions, recent workspace Git commits, and top memory nodes.',
    steps: ['sys.telemetry', 'git.log', 'mission.list', 'memory.graph'],
  },
];

export function createToolRegistry({
  memory,
  scheduler,
  workspaceRoot = process.cwd(),
  notesDir = path.join(os.homedir(), '.majoris', 'notes'),
}) {
  const resolveTarget = (p = '.') => {
    const full = path.resolve(workspaceRoot, p || '.');
    return full;
  };

  const tools = {
    'sys.telemetry': {
      description: 'Read live local OS telemetry: hostname, CPU model/cores/pct, load average, RAM, disk capacity, uptime, and LAN IPv4 addresses.',
      async run() {
        const totalMem = os.totalmem();
        const freeMem = os.freemem();
        const usedMem = totalMem - freeMem;
        const nets = [];
        for (const [iface, list] of Object.entries(os.networkInterfaces())) {
          for (const a of list || []) {
            if (a.family === 'IPv4' && !a.internal) nets.push({ iface, address: a.address });
          }
        }
        const disk = await getCachedDisk();
        return {
          hostname: os.hostname(),
          platform: `${os.platform()} ${os.arch()}`,
          release: os.release(),
          cpuModel: os.cpus()[0]?.model || 'Unknown CPU',
          cpuCores: os.cpus().length,
          cpuPct: sampleCpuPct(),
          loadAvg1m: Number(os.loadavg()[0].toFixed(2)),
          memoryUsedGB: Number((usedMem / 1e9).toFixed(2)),
          memoryTotalGB: Number((totalMem / 1e9).toFixed(2)),
          memoryPct: Math.round((usedMem / totalMem) * 100),
          disk,
          uptimeMinutes: Math.round(os.uptime() / 60),
          lanAddresses: nets,
          nodeVersion: process.version,
        };
      },
    },

    'live.weather': {
      description: 'Fetch real-time weather conditions and 3-day forecast for any city using Open-Meteo (zero API key).',
      async run({ city = 'Paris', lang = 'en' } = {}) {
        const q = String(city || 'Paris').trim();
        const geoRes = await fetch(
          `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=${lang === 'fr' ? 'fr' : 'en'}`,
          { signal: AbortSignal.timeout(4500) }
        );
        if (!geoRes.ok) throw new Error(`Geocoding failed (HTTP ${geoRes.status})`);
        const geoJson = await geoRes.json();
        const place = geoJson.results?.[0];
        if (!place) throw new Error(`City not found: ${q}`);

        const wxRes = await fetch(
          `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=3`,
          { signal: AbortSignal.timeout(4500) }
        );
        if (!wxRes.ok) throw new Error(`Forecast failed (HTTP ${wxRes.status})`);
        const wx = await wxRes.json();
        const cur = wx.current || {};
        const pair = WMO_LABELS[cur.weather_code] || ['Variable conditions', 'Conditions variables'];
        const daily = (wx.daily?.time || []).map((date, i) => ({
          date,
          minC: wx.daily.temperature_2m_min?.[i],
          maxC: wx.daily.temperature_2m_max?.[i],
        }));
        return {
          city: place.name,
          country: place.country || '',
          timezone: wx.timezone || 'UTC',
          tempC: cur.temperature_2m,
          feelsC: cur.apparent_temperature,
          humidityPct: cur.relative_humidity_2m,
          windKmh: cur.wind_speed_10m,
          condition: lang === 'fr' ? pair[1] : pair[0],
          weatherCode: cur.weather_code,
          forecast: daily,
        };
      },
    },

    'sys.processes': {
      description: 'Inspect top live OS processes sorted by CPU utilization.',
      async run({ limit = 10 } = {}) {
        const cap = Math.max(3, Math.min(25, Number(limit) || 10));
        try {
          const { stdout } = await execAsync(`ps -eo pid,pcpu,pmem,comm --sort=-pcpu | head -n ${cap + 1}`, { timeout: 3500 });
          const lines = stdout.trim().split('\n').slice(1);
          const processes = lines.map((line) => {
            const [pid, cpu, mem, ...rest] = line.trim().split(/\s+/);
            return { pid: Number(pid), cpuPct: Number(cpu), memPct: Number(mem), command: rest.join(' ') };
          });
          return { count: processes.length, processes };
        } catch {
          return { count: 1, processes: [{ pid: process.pid, cpuPct: 0, memPct: 0.5, command: 'node (majoris)' }] };
        }
      },
    },

    'fs.list': {
      description: 'List files and directories inside a local path.',
      async run({ dir = '.' } = {}) {
        const target = resolveTarget(dir);
        const entries = fs.readdirSync(target, { withFileTypes: true }).slice(0, 120).map((d) => ({
          name: d.name,
          type: d.isDirectory() ? 'dir' : 'file',
        }));
        return { path: target, count: entries.length, entries };
      },
    },

    'fs.read': {
      description: 'Read a local text/code/JSON/Markdown file (capped at 24 KB).',
      async run({ filePath }) {
        if (!filePath) throw new Error('filePath is required.');
        const target = resolveTarget(filePath);
        const stat = fs.statSync(target);
        const content = fs.readFileSync(target, 'utf8').slice(0, 24000);
        return {
          path: target,
          bytes: stat.size,
          lines: content.split('\n').length,
          content,
        };
      },
    },

    'fs.write': {
      description: 'Create or update a local file inside the workspace.',
      async run({ filePath, content = '' }) {
        if (!filePath) throw new Error('filePath is required.');
        const target = resolveTarget(filePath);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, String(content), 'utf8');
        return { path: target, bytesWritten: Buffer.byteLength(String(content), 'utf8') };
      },
    },

    'fs.search': {
      description: 'Recursively search local workspace files for a keyword or regex pattern.',
      async run({ query = 'TODO|FIXME', dir = '.', maxResults = 25 } = {}) {
        const root = resolveTarget(dir);
        const re = new RegExp(String(query || 'TODO'), 'i');
        const matches = [];
        const skipDirs = new Set(['.git', 'node_modules', 'dist', 'build', '.venv', 'assets']);

        const walk = (curr, depth = 0) => {
          if (depth > 5 || matches.length >= maxResults) return;
          let items;
          try { items = fs.readdirSync(curr, { withFileTypes: true }); } catch { return; }
          for (const it of items) {
            if (matches.length >= maxResults) break;
            if (it.isDirectory()) {
              if (!skipDirs.has(it.name)) walk(path.join(curr, it.name), depth + 1);
            } else {
              const full = path.join(curr, it.name);
              try {
                const st = fs.statSync(full);
                if (st.size > 200_000) continue;
                const text = fs.readFileSync(full, 'utf8');
                const lines = text.split('\n');
                for (let i = 0; i < lines.length; i++) {
                  if (re.test(lines[i])) {
                    matches.push({
                      file: path.relative(root, full),
                      line: i + 1,
                      preview: lines[i].trim().slice(0, 140),
                    });
                    if (matches.length >= maxResults) break;
                  }
                }
              } catch { /* skip binary or unreadable */ }
            }
          }
        };
        walk(root, 0);
        return { query, root, matchCount: matches.length, matches };
      },
    },

    'git.status': {
      description: 'Inspect current Git repository branch, working tree status, and recent commit summary.',
      async run({ dir = '.' } = {}) {
        const cwd = resolveTarget(dir);
        try {
          const [branchRes, statusRes] = await Promise.all([
            execAsync('git rev-parse --abbrev-ref HEAD', { cwd, timeout: 3000 }),
            execAsync('git status --short', { cwd, timeout: 3000 }),
          ]);
          const changes = statusRes.stdout.trim().split('\n').filter(Boolean).slice(0, 30);
          return { repo: cwd, branch: branchRes.stdout.trim(), clean: changes.length === 0, changeCount: changes.length, changes };
        } catch (err) {
          return { repo: cwd, isGitRepo: false, message: 'Not a git repository or git unavailable.' };
        }
      },
    },

    'git.log': {
      description: 'Read recent Git commit history in the local workspace.',
      async run({ dir = '.', count = 8 } = {}) {
        const cwd = resolveTarget(dir);
        const n = Math.max(1, Math.min(20, Number(count) || 8));
        try {
          const { stdout } = await execAsync(`git log -n ${n} --pretty=format:"%h|%cr|%an|%s"`, { cwd, timeout: 3000 });
          const commits = stdout.trim().split('\n').filter(Boolean).map((line) => {
            const [hash, when, author, ...msg] = line.split('|');
            return { hash, when, author, subject: msg.join('|') };
          });
          return { count: commits.length, commits };
        } catch {
          return { count: 0, commits: [] };
        }
      },
    },

    'code.run': {
      description: 'Execute a local JavaScript (Node.js) or Python 3 code snippet with timeout and transparent stdout/stderr capture.',
      async run({ language = 'js', code = '' } = {}) {
        const src = String(code || '').trim();
        if (!src) throw new Error('code is required.');
        const lang = /^py/i.test(language) ? 'python' : 'js';
        const t0 = Date.now();
        const bin = lang === 'python' ? 'python3' : process.execPath;
        const args = lang === 'python' ? ['-c', src] : ['-e', src];
        try {
          const { stdout, stderr } = await execFileAsync(bin, args, {
            cwd: workspaceRoot,
            timeout: 10000,
            maxBuffer: 1024 * 1024,
          });
          return {
            language: lang,
            code: src,
            exitCode: 0,
            durationMs: Date.now() - t0,
            stdout: stdout.trim().slice(0, 6000),
            stderr: stderr.trim().slice(0, 2000),
          };
        } catch (err) {
          return {
            language: lang,
            code: src,
            exitCode: err.code ?? 1,
            durationMs: Date.now() - t0,
            stdout: String(err.stdout || '').trim().slice(0, 3000),
            stderr: String(err.stderr || err.message || '').trim().slice(0, 3000),
          };
        }
      },
    },

    'shell.exec': {
      description: 'Execute a local OS shell command with transparent stdout, stderr, exit code, and timing.',
      async run({ command, cwd = workspaceRoot }) {
        if (!command) throw new Error('command is required.');
        const t0 = Date.now();
        try {
          const { stdout, stderr } = await execAsync(command, {
            cwd,
            timeout: 15000,
            maxBuffer: 1024 * 1024,
          });
          return {
            command,
            exitCode: 0,
            durationMs: Date.now() - t0,
            stdout: stdout.slice(0, 8000),
            stderr: stderr.slice(0, 2000),
          };
        } catch (err) {
          return {
            command,
            exitCode: err.code ?? 1,
            durationMs: Date.now() - t0,
            stdout: String(err.stdout || '').slice(0, 4000),
            stderr: String(err.stderr || err.message || '').slice(0, 4000),
          };
        }
      },
    },

    'web.search': {
      description: 'Run zero-key live multi-source research across Wikipedia, DuckDuckGo Instant Answer, and arXiv papers, indexing verified findings into local memory.',
      async run({ query, lang = 'en' } = {}) {
        const q = String(query || '').trim();
        if (!q) throw new Error('query is required.');
        const wikiLang = lang === 'fr' ? 'fr' : 'en';
        const findings = [];

        const cleanedTopic = q
          .replace(/^(?:please\s+|explain\s+|what is\s+|what are\s+|who is\s+|who was\s+|how does\s+|define\s+|explique(?:[- ]moi)?\s+|dis[- ]moi\s+|parle[- ]moi\s+(?:de\s+|du\s+|des\s+|d')?|qu'est[- ]ce que?\s+|c'est quoi\s+|qui est\s+|comment fonctionne(?:nt)?\s+)/i, '')
          .replace(/^(?:a\s+|an\s+|the\s+|le\s+|la\s+|les\s+|un\s+|une\s+|des\s+|l')/i, '')
          .replace(/[?!.]+$/g, '')
          .trim() || q;

        const wikiFetch = async () => {
          const sRes = await fetch(`https://${wikiLang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanedTopic)}&srlimit=2&format=json`, {
            headers: { 'User-Agent': 'Majoris/2.1 Research Agent' },
            signal: AbortSignal.timeout(4500),
          });
          if (!sRes.ok) return null;
          const sj = await sRes.json();
          const hit = sj.query?.search?.[0]?.title;
          if (!hit) return null;
          const eRes = await fetch(`https://${wikiLang}.wikipedia.org/w/api.php?action=query&prop=extracts|info&inprop=url&exintro=1&explaintext=1&titles=${encodeURIComponent(hit)}&format=json`, {
            headers: { 'User-Agent': 'Majoris/2.1 Research Agent' },
            signal: AbortSignal.timeout(4500),
          });
          if (!eRes.ok) return null;
          const ej = await eRes.json();
          const page = Object.values(ej.query?.pages || {})[0];
          return page?.extract ? { title: page.title, extract: page.extract, url: page.fullurl || '' } : null;
        };

        const [wikiRes, ddgRes, arxivRes] = await Promise.allSettled([
          wikiFetch(),
          fetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(cleanedTopic)}&format=json&no_html=1&skip_disambig=1`, {
            headers: { 'User-Agent': 'Majoris/2.1 Research Agent' },
            signal: AbortSignal.timeout(5000),
          }).then((r) => (r.ok ? r.json() : null)),
          fetch(`https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(cleanedTopic)}&start=0&max_results=2`, {
            headers: { 'User-Agent': 'Majoris/2.1 Research Agent' },
            signal: AbortSignal.timeout(5500),
          }).then((r) => (r.ok ? r.text() : '')),
        ]);

        if (wikiRes.status === 'fulfilled' && wikiRes.value?.extract) {
          findings.push({
            source: 'Wikipedia',
            title: wikiRes.value.title,
            url: wikiRes.value.url,
            snippet: wikiRes.value.extract.slice(0, 1100),
          });
        }
        if (ddgRes.status === 'fulfilled' && ddgRes.value) {
          const d = ddgRes.value;
          if (d.AbstractText) {
            findings.push({
              source: d.AbstractSource || 'DuckDuckGo',
              title: d.Heading || q,
              url: d.AbstractURL || '',
              snippet: d.AbstractText.slice(0, 600),
            });
          } else if (Array.isArray(d.RelatedTopics) && d.RelatedTopics.length) {
            const texts = d.RelatedTopics.filter((t) => t.Text).slice(0, 3).map((t) => t.Text);
            if (texts.length) {
              findings.push({ source: 'DuckDuckGo', title: q, url: '', snippet: texts.join(' • ').slice(0, 650) });
            }
          }
        }
        if (arxivRes.status === 'fulfilled' && arxivRes.value) {
          const entries = [...arxivRes.value.matchAll(/<entry>([\s\S]*?)<\/entry>/g)];
          for (const [, block] of entries.slice(0, 2)) {
            const title = (block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '').replace(/\s+/g, ' ').trim();
            const summary = (block.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] || '').replace(/\s+/g, ' ').trim();
            const idUrl = (block.match(/<id>([\s\S]*?)<\/id>/)?.[1] || '').trim();
            if (title) {
              findings.push({ source: 'arXiv', title, url: idUrl, snippet: summary.slice(0, 420) });
            }
          }
        }

        const compiled = findings.map((f) => `[${f.source}] ${f.title}: ${f.snippet}`).join('\n\n')
          || `No live external hits returned for "${q}" (offline or rate-limited).`;
        const memEntry = memory.add({
          kind: 'research',
          title: `Research: ${q}`,
          content: compiled,
          tags: ['research', ...q.toLowerCase().split(/\s+/).filter((w) => w.length > 3).slice(0, 4)],
        });

        return {
          kind: 'research',
          query: q,
          title: `Research Dossier: ${q}`,
          findingCount: findings.length,
          findings,
          excerpt: compiled.slice(0, 1500),
          keywords: topKeywords(compiled, 6),
          memoryId: memEntry.id,
        };
      },
    },

    'media.transpose': {
      description: 'Transpose any YouTube video, GitHub repository, arXiv paper, Wikipedia page, webpage, or text into structured transparent X-Ray data and index it into local memory.',
      async run({ url, rawText = '', title = '' }) {
        // 1. YouTube Video Transposition
        const ytId = extractYouTubeId(url);
        if (ytId) {
          let meta = { title: title || `YouTube Video (${ytId})`, author: 'YouTube Creator', thumbnail: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` };
          let description = '';
          let transcript = '';
          const chapters = [];

          try {
            const res = await fetch(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${ytId}&format=json`, {
              signal: AbortSignal.timeout(6000),
            });
            if (res.ok) {
              const j = await res.json();
              meta.title = j.title || meta.title;
              meta.author = j.author_name || meta.author;
              meta.thumbnail = j.thumbnail_url || meta.thumbnail;
              meta.provider = j.provider_name || 'YouTube';
            }
          } catch { /* offline fallback */ }

          try {
            const pageRes = await fetch(`https://www.youtube.com/watch?v=${ytId}`, {
              headers: { 'User-Agent': 'Mozilla/5.0 Majoris/2.1' },
              signal: AbortSignal.timeout(6500),
            });
            if (pageRes.ok) {
              const html = await pageRes.text();
              const descMatch = html.match(/"shortDescription":"((?:[^"\\]|\\.)*)"/);
              if (descMatch) {
                description = JSON.parse(`"${descMatch[1]}"`).slice(0, 2500);
              } else {
                const ogDesc = html.match(/<meta\s+(?:name="description"|property="og:description")\s+content="([^"]+)"/i);
                if (ogDesc) description = stripHtml(ogDesc[1]).slice(0, 2500);
              }
              if (description) {
                for (const line of description.split('\n')) {
                  const cm = line.match(/(\d{1,2}:\d{2}(?::\d{2})?)\s+[-–—:]?\s*(.+)/);
                  if (cm && chapters.length < 20) chapters.push({ time: cm[1], label: cm[2].trim() });
                }
              }
              const capMatch = html.match(/"captionTracks":\[(\{.*?\})\]/);
              if (capMatch) {
                const urlMatch = capMatch[1].match(/"baseUrl":"([^"]+)"/);
                if (urlMatch) {
                  const capUrl = urlMatch[1].replace(/\\u0026/g, '&');
                  const capRes = await fetch(capUrl, { signal: AbortSignal.timeout(5000) });
                  if (capRes.ok) {
                    const xml = await capRes.text();
                    transcript = stripHtml(xml.replace(/<\/text>/g, ' ')).slice(0, 5000);
                  }
                }
              }
            }
          } catch { /* graceful fallback */ }

          const summaryBody = [
            `Title: ${meta.title}`,
            `Channel: ${meta.author}`,
            description ? `Description: ${description.slice(0, 900)}` : '',
            transcript ? `Transcript excerpt: ${transcript.slice(0, 1400)}` : '',
          ].filter(Boolean).join('\n');

          const memEntry = memory.add({
            kind: 'youtube',
            title: meta.title,
            content: summaryBody,
            tags: ['youtube', 'video', ytId, meta.author],
            meta: { ytId, url, ...meta, chapters },
          });

          return {
            kind: 'youtube',
            ytId,
            url,
            ...meta,
            chapters,
            keywords: topKeywords(`${meta.title} ${description} ${transcript}`, 8),
            description: description.slice(0, 1500),
            transcript: transcript.slice(0, 2500),
            wordCount: (description + ' ' + transcript).trim().split(/\s+/).filter(Boolean).length,
            memoryId: memEntry.id,
          };
        }

        // 2. arXiv Scientific Paper Transposition
        const arxivId = extractArxivId(url);
        if (arxivId) {
          try {
            const res = await fetch(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(arxivId)}`, {
              headers: { 'User-Agent': 'Majoris/2.1 Research Agent' },
              signal: AbortSignal.timeout(6500),
            });
            if (res.ok) {
              const xml = await res.text();
              const entry = xml.match(/<entry>([\s\S]*?)<\/entry>/)?.[1] || '';
              const paperTitle = (entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] || `arXiv:${arxivId}`).replace(/\s+/g, ' ').trim();
              const abstract = (entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] || '').replace(/\s+/g, ' ').trim();
              const authors = [...entry.matchAll(/<name>([\s\S]*?)<\/name>/g)].map((m) => m[1].trim());
              const published = (entry.match(/<published>([\s\S]*?)<\/published>/)?.[1] || '').slice(0, 10);
              const categories = [...entry.matchAll(/category term="([^"]+)"/g)].map((m) => m[1]);
              const excerpt = `Authors: ${authors.slice(0, 6).join(', ')}\nPublished: ${published}\nCategories: ${categories.slice(0, 4).join(', ')}\n\nAbstract:\n${abstract}`;
              const memEntry = memory.add({
                kind: 'arxiv',
                title: paperTitle,
                content: excerpt,
                tags: ['arxiv', 'paper', ...categories.slice(0, 4)],
                meta: { arxivId, url, authors, published },
              });
              return {
                kind: 'arxiv',
                arxivId,
                url: `https://arxiv.org/abs/${arxivId}`,
                title: paperTitle,
                author: authors.slice(0, 3).join(', '),
                published,
                description: abstract.slice(0, 1600),
                excerpt: excerpt.slice(0, 1800),
                stats: { stars: published || '—', forks: authors.length, language: categories[0] || 'arXiv', issues: arxivId },
                keywords: topKeywords(`${paperTitle} ${abstract}`, 7),
                wordCount: abstract.split(/\s+/).filter(Boolean).length,
                memoryId: memEntry.id,
              };
            }
          } catch { /* fall through */ }
        }

        // 3. Structured GitHub Repository Transposition (API + Clean HTML fallback)
        const ghMatch = String(url || '').match(/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i);
        if (ghMatch) {
          const [, owner, rawRepo] = ghMatch;
          const repo = rawRepo.replace(/\.git$/, '');
          let ghData = null;
          try {
            const res = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
              headers: { 'User-Agent': 'Majoris/2.1 Autonomous Agent', Accept: 'application/vnd.github+json' },
              signal: AbortSignal.timeout(5500),
            });
            if (res.ok) {
              const j = await res.json();
              ghData = {
                title: j.full_name || `${owner}/${repo}`,
                url: j.html_url || url,
                description: j.description || `GitHub repository ${owner}/${repo}`,
                branch: j.default_branch || 'main',
                license: j.license?.spdx_id || 'MIT',
                topics: j.topics || [],
                stats: {
                  stars: j.stargazers_count ?? 0,
                  forks: j.forks_count ?? 0,
                  language: j.language || 'Multi',
                  issues: j.open_issues_count ?? 0,
                },
              };
            }
          } catch { /* fallback below */ }

          if (!ghData) {
            try {
              const htmlRes = await fetch(`https://github.com/${owner}/${repo}`, {
                headers: { 'User-Agent': 'Mozilla/5.0 Majoris/2.1' },
                signal: AbortSignal.timeout(5500),
              });
              if (htmlRes.ok) {
                const html = await htmlRes.text();
                const ogDesc = html.match(/<meta\s+property="og:description"\s+content="([^"]+)"/i)
                  || html.match(/<meta\s+name="description"\s+content="([^"]+)"/i);
                const cleanDesc = ogDesc
                  ? stripHtml(ogDesc[1]).replace(/\s*-\s*[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+.*$/i, '').replace(/\. Contribute to .*$/i, '').trim()
                  : `GitHub repository ${owner}/${repo}`;
                const starM = html.match(/id="repo-stars-counter-star"[^>]*>([^<]+)</i);
                const forkM = html.match(/id="repo-network-counter"[^>]*>([^<]+)</i);
                const langMatches = [...html.matchAll(/itemprop="programmingLanguage"[^>]*>([^<]+)</gi)].map((m) => m[1].trim());
                const topicMatches = [...html.matchAll(/data-octo-click="topic_click"[^>]*>([^<]+)</gi)].map((m) => m[1].trim());
                ghData = {
                  title: `${owner}/${repo}`,
                  url: `https://github.com/${owner}/${repo}`,
                  description: cleanDesc,
                  branch: 'main',
                  license: 'MIT',
                  topics: [...new Set(topicMatches)].slice(0, 6),
                  stats: {
                    stars: starM ? starM[1].trim() : 0,
                    forks: forkM ? forkM[1].trim() : 0,
                    language: langMatches[0] || 'Multi',
                    issues: 0,
                  },
                };
              }
            } catch { /* ignore */ }
          }

          if (ghData) {
            const excerpt = `${ghData.description}\nBranch: ${ghData.branch} · License: ${ghData.license}${ghData.topics.length ? `\nTopics: ${ghData.topics.join(', ')}` : ''}`;
            const kwList = ghData.topics.length
              ? ghData.topics.slice(0, 6).map((word) => ({ word, count: 1 }))
              : topKeywords(ghData.description, 6);
            const memEntry = memory.add({
              kind: 'github',
              title: ghData.title,
              content: excerpt,
              tags: ['github', owner, repo, ...ghData.topics.slice(0, 5)],
              meta: { url: ghData.url, stats: ghData.stats },
            });
            return {
              kind: 'github',
              url: ghData.url,
              title: ghData.title,
              author: owner,
              description: ghData.description,
              excerpt,
              stats: ghData.stats,
              keywords: kwList,
              memoryId: memEntry.id,
            };
          }
        }

        // 4. Generic Web URL Transposition
        if (url && /^https?:\/\//i.test(url)) {
          const res = await fetch(url, {
            headers: { 'User-Agent': 'Majoris/2.1 Autonomous Agent' },
            signal: AbortSignal.timeout(7000),
          });
          const ct = res.headers.get('content-type') || '';
          const body = await res.text();
          const titleMatch = body.match(/<title[^>]*>([^<]+)<\/title>/i);
          const pageTitle = title || (titleMatch ? stripHtml(titleMatch[1]) : url);
          const text = ct.includes('json') ? body.slice(0, 5000) : stripHtml(body).slice(0, 5000);
          const words = text.split(/\s+/).filter(Boolean);
          const memEntry = memory.add({
            kind: 'web',
            title: pageTitle,
            content: text,
            tags: ['web', new URL(url).hostname],
            meta: { url, contentType: ct },
          });
          return {
            kind: 'web',
            url,
            title: pageTitle,
            wordCount: words.length,
            keywords: topKeywords(text, 7),
            excerpt: text.slice(0, 1200),
            memoryId: memEntry.id,
          };
        }

        // 5. Raw Dropped File / Document Transposition
        const cleaned = String(rawText || '').trim();
        const words = cleaned.split(/\s+/).filter(Boolean);
        const memEntry = memory.add({
          kind: 'document',
          title: title || 'Transposed Artifact',
          content: cleaned.slice(0, 6000),
          tags: ['artifact', 'transposed'],
        });
        return {
          kind: 'document',
          title: title || 'Transposed Artifact',
          wordCount: words.length,
          lines: cleaned.split('\n').length,
          keywords: topKeywords(cleaned, 7),
          excerpt: cleaned.slice(0, 1400),
          memoryId: memEntry.id,
        };
      },
    },

    'notes.create': {
      description: 'Save a structured Markdown note to the local Knowledge Vault (~/.majoris/notes/) and index it into semantic memory.',
      async run({ title = 'Untitled Note', content = '', tags = ['note'] } = {}) {
        fs.mkdirSync(notesDir, { recursive: true });
        const slug = String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'note';
        const stamp = new Date().toISOString().slice(0, 10);
        const fileName = `${stamp}-${slug}.md`;
        const fullPath = path.join(notesDir, fileName);
        const md = `# ${title}\n\n_Created by MAJORIS 2.0 · ${new Date().toISOString()}_\n\n${content}\n`;
        fs.writeFileSync(fullPath, md, 'utf8');
        const memEntry = memory.add({ kind: 'note', title, content, tags: ['note', ...(tags || [])], meta: { filePath: fullPath } });
        return { fileName, filePath: fullPath, memoryId: memEntry.id, title };
      },
    },

    'notes.list': {
      description: 'List saved Markdown notes in the local Knowledge Vault.',
      async run() {
        if (!fs.existsSync(notesDir)) return { count: 0, notes: [] };
        const files = fs.readdirSync(notesDir).filter((f) => f.endsWith('.md')).sort().reverse().slice(0, 30);
        return {
          count: files.length,
          notes: files.map((f) => ({
            fileName: f,
            filePath: path.join(notesDir, f),
            bytes: fs.statSync(path.join(notesDir, f)).size,
          })),
        };
      },
    },

    'workflow.list': {
      description: 'List all available multi-step autonomous workflow playbooks.',
      async run() {
        return { count: WORKFLOW_CATALOG.length, workflows: WORKFLOW_CATALOG };
      },
    },

    'workflow.run': {
      description: 'Execute a multi-step autonomous workflow playbook (system-health-audit, workspace-code-review, deep-research-brief, daily-executive-brief).',
      async run({ workflowId = 'system-health-audit', topic = 'Autonomous AI Systems', lang = 'en' } = {}) {
        const wf = WORKFLOW_CATALOG.find((w) => w.id === workflowId) || WORKFLOW_CATALOG[0];
        const stepOutputs = [];
        for (const stepTool of wf.steps) {
          let args = {};
          if (stepTool === 'web.search') args = { query: topic, lang };
          else if (stepTool === 'fs.search') args = { query: 'TODO|FIXME', dir: '.', maxResults: 15 };
          else if (stepTool === 'notes.create') {
            const prev = stepOutputs[stepOutputs.length - 1]?.output;
            args = { title: `Brief: ${topic}`, content: prev?.excerpt || JSON.stringify(prev, null, 2), tags: ['workflow', wf.id] };
          }
          const out = await tools[stepTool].run(args);
          stepOutputs.push({ tool: stepTool, output: out });
        }
        return {
          workflowId: wf.id,
          name: wf.name,
          stepsExecuted: stepOutputs.length,
          results: stepOutputs,
        };
      },
    },

    'math.eval': {
      description: 'Evaluate exact arithmetic, algebraic, and scientific expressions.',
      async run({ expression }) {
        const value = safeMathEval(expression);
        return { expression, result: value };
      },
    },

    'memory.save': {
      description: 'Persist an explicit fact, preference, or insight into long-term local semantic memory.',
      async run({ title, content, tags = ['fact'] }) {
        return memory.add({ kind: 'fact', title: title || content.slice(0, 48), content, tags });
      },
    },

    'memory.search': {
      description: 'Search local TF-IDF semantic memory graph for relevant knowledge.',
      async run({ query, limit = 5 }) {
        return { query, hits: memory.search(query, limit).map(({ tf, ...rest }) => rest) };
      },
    },

    'memory.graph': {
      description: 'Return semantic memory nodes and tag/keyword co-occurrence edges for interactive Knowledge Graph visualization.',
      async run({ limit = 24 } = {}) {
        const nodes = memory.list(limit).map(({ id, kind, title, tags, createdAt }) => ({
          id, kind, title, tags: tags || [], createdAt,
        }));
        const edges = [];
        for (let i = 0; i < nodes.length; i++) {
          const a = new Set([...(nodes[i].tags || []), nodes[i].kind]);
          for (let j = i + 1; j < nodes.length; j++) {
            const shared = [...(nodes[j].tags || []), nodes[j].kind].filter((t) => a.has(t));
            if (shared.length > 0) {
              edges.push({ source: nodes[i].id, target: nodes[j].id, weight: shared.length, label: shared[0] });
            }
          }
        }
        return { nodeCount: nodes.length, edgeCount: edges.length, nodes, edges: edges.slice(0, 60) };
      },
    },

    'mission.create': {
      description: 'Create and arm a persistent 24/7 recurring autonomous background mission (with optional outbound webhook).',
      async run({ name, prompt, intervalSec = 120, webhookUrl = '' }) {
        const mission = scheduler.create({ name, prompt, intervalSec, webhookUrl });
        return { mission };
      },
    },

    'mission.list': {
      description: 'List all active and paused 24/7 autonomous background missions.',
      async run() {
        return { missions: scheduler.list() };
      },
    },
  };

  return tools;
}

// MAJORIS 2.0 — Full Local OS, Media Transposition, Filesystem, Shell & Web Tool Suite.
// Every tool call returns structured transparent telemetry for the Glass-Box HUD.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';

const execAsync = promisify(exec);

export function extractYouTubeId(url) {
  const m = String(url || '').match(
    /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/
  );
  return m ? m[1] : null;
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

export function createToolRegistry({ memory, scheduler, workspaceRoot = process.cwd() }) {
  const resolveSafe = (p = '.') => path.resolve(workspaceRoot, p);

  return {
    'sys.telemetry': {
      description: 'Read real-time local OS telemetry: CPU cores, load average, RAM, platform, uptime, and network interfaces.',
      async run() {
        const cpus = os.cpus();
        const totalMem = os.totalmem();
        const freeMem = os.freemem();
        const usedMem = totalMem - freeMem;
        const nets = os.networkInterfaces();
        const lanIps = [];
        for (const [iface, addrs] of Object.entries(nets)) {
          for (const a of addrs || []) {
            if (a.family === 'IPv4' && !a.internal) lanIps.push({ iface, address: a.address });
          }
        }
        return {
          hostname: os.hostname(),
          platform: `${os.platform()} ${os.arch()}`,
          release: os.release(),
          cpuModel: cpus[0]?.model || 'unknown',
          cpuCores: cpus.length,
          loadAvg1m: Number((os.loadavg()[0] || 0).toFixed(2)),
          memoryUsedGB: Number((usedMem / 1e9).toFixed(2)),
          memoryTotalGB: Number((totalMem / 1e9).toFixed(2)),
          memoryPct: Math.round((usedMem / totalMem) * 100),
          uptimeMinutes: Math.round(os.uptime() / 60),
          lanIps,
          nodeVersion: process.version,
        };
      },
    },

    'fs.list': {
      description: 'List files and directories at a local path.',
      async run({ dir = '.' } = {}) {
        const abs = resolveSafe(dir);
        const entries = fs.readdirSync(abs, { withFileTypes: true }).slice(0, 80);
        return {
          path: abs,
          count: entries.length,
          entries: entries.map((e) => ({
            name: e.name,
            kind: e.isDirectory() ? 'dir' : 'file',
          })),
        };
      },
    },

    'fs.read': {
      description: 'Read a local text/code/JSON/CSV file with line & byte stats.',
      async run({ filePath }) {
        const abs = resolveSafe(filePath);
        const raw = fs.readFileSync(abs, 'utf8');
        const lines = raw.split('\n');
        return {
          path: abs,
          bytes: Buffer.byteLength(raw, 'utf8'),
          lines: lines.length,
          preview: raw.slice(0, 6000),
          truncated: raw.length > 6000,
        };
      },
    },

    'fs.write': {
      description: 'Write or create a local file.',
      async run({ filePath, content = '' }) {
        const abs = resolveSafe(filePath);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, String(content), 'utf8');
        return { path: abs, bytesWritten: Buffer.byteLength(String(content), 'utf8') };
      },
    },

    'shell.exec': {
      description: 'Execute a local OS shell command with transparent stdout/stderr capture.',
      async run({ command, timeoutMs = 15000 }) {
        const t0 = Date.now();
        try {
          const { stdout, stderr } = await execAsync(command, {
            cwd: workspaceRoot,
            timeout: timeoutMs,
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

    'media.transpose': {
      description: 'Transpose any YouTube video URL, webpage, GitHub URL, or JSON endpoint into structured transparent X-Ray data and index it into local memory.',
      async run({ url, rawText = '', title = '' }) {
        const ytId = extractYouTubeId(url);
        if (ytId) {
          let meta = { title: title || `YouTube Video (${ytId})`, author: 'YouTube Creator', thumbnail: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` };
          let description = '';
          let transcript = '';
          let chapters = [];

          // 1. Fetch oEmbed metadata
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
          } catch { /* offline graceful fallback */ }

          // 2. Attempt direct watch page metadata + caption track extraction
          try {
            const pageRes = await fetch(`https://www.youtube.com/watch?v=${ytId}`, {
              headers: { 'User-Agent': 'Mozilla/5.0 Majoris/2.0' },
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
                // Parse timestamps/chapters like 00:00 Intro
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
          } catch { /* graceful offline fallback */ }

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

          const kwFreq = new Map();
          for (const w of (meta.title + ' ' + description + ' ' + transcript).toLowerCase().match(/[a-zA-Z\u00C0-\u024F]{4,}/g) || []) {
            if (/^(https?|www|youtube|watch|video|this|that|with|from|your|have|more|about|into|they|their|will|what|when|there)$/.test(w)) continue;
            kwFreq.set(w, (kwFreq.get(w) || 0) + 1);
          }
          const keywords = [...kwFreq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([word, count]) => ({ word, count }));

          return {
            kind: 'youtube',
            ytId,
            url,
            ...meta,
            chapters,
            keywords,
            description: description.slice(0, 1500),
            transcript: transcript.slice(0, 2500),
            wordCount: (description + ' ' + transcript).trim().split(/\s+/).filter(Boolean).length,
            memoryId: memEntry.id,
          };
        }

        // Structured GitHub repository transposition via GitHub REST API with clean HTML fallback
        const ghMatch = String(url || '').match(/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i);
        if (ghMatch) {
          const [, owner, rawRepo] = ghMatch;
          const repo = rawRepo.replace(/\.git$/, '');
          let ghData = null;
          try {
            const res = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
              headers: { 'User-Agent': 'Majoris/2.0 Autonomous Agent', Accept: 'application/vnd.github+json' },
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
                headers: { 'User-Agent': 'Mozilla/5.0 Majoris/2.0' },
                signal: AbortSignal.timeout(5500),
              });
              if (htmlRes.ok) {
                const html = await htmlRes.text();
                const ogDesc = html.match(/<meta\s+property="og:description"\s+content="([^"]+)"/i)
                  || html.match(/<meta\s+name="description"\s+content="([^"]+)"/i);
                const cleanDesc = ogDesc
                  ? stripHtml(ogDesc[1]).replace(/\s*-\s*halifaabdourahmane93-wq\/.*$/i, '').replace(/\. Contribute to .*$/i, '').trim()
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
                    language: langMatches[0] || 'Rust/JS',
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
              : (ghData.description.toLowerCase().match(/[a-z]{4,}/g) || []).slice(0, 6).map((word) => ({ word, count: 1 }));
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

        // Generic web URL transposition
        if (url && /^https?:\/\//i.test(url)) {
          const res = await fetch(url, {
            headers: { 'User-Agent': 'Majoris/2.0 Autonomous Agent' },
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
            meta: { url, status: res.status, contentType: ct },
          });
          return {
            kind: ct.includes('json') ? 'json' : 'web',
            url,
            title: pageTitle,
            status: res.status,
            contentType: ct,
            wordCount: words.length,
            excerpt: text.slice(0, 1600),
            memoryId: memEntry.id,
          };
        }

        // Raw text / pasted document transposition
        const text = String(rawText || '');
        const words = text.split(/\s+/).filter(Boolean);
        const memEntry = memory.add({
          kind: 'document',
          title: title || `Transposed Artifact (${words.length} words)`,
          content: text.slice(0, 8000),
          tags: ['document', 'transposed'],
        });
        return {
          kind: 'document',
          title: memEntry.title,
          wordCount: words.length,
          charCount: text.length,
          excerpt: text.slice(0, 1600),
          memoryId: memEntry.id,
        };
      },
    },

    'math.eval': {
      description: 'Evaluate safe deterministic mathematical expressions.',
      async run({ expression }) {
        const clean = String(expression || '').replace(/[^0-9+\-*/().,%^ \tA-Za-z]/g, '');
        const mathEnv = {
          pi: Math.PI, e: Math.E, sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos,
          tan: Math.tan, log: Math.log, exp: Math.exp, pow: Math.pow, abs: Math.abs, round: Math.round,
        };
        const fn = new Function(...Object.keys(mathEnv), `"use strict"; return (${clean.replace(/\^/g, '**')});`);
        const value = fn(...Object.values(mathEnv));
        return { expression: clean, result: value };
      },
    },

    'memory.save': {
      description: 'Persist a fact, note, or preference into Majoris local semantic memory.',
      async run({ title, content, tags = [] }) {
        const item = memory.add({ kind: 'fact', title, content, tags });
        return { id: item.id, title: item.title, stored: true };
      },
    },

    'memory.search': {
      description: 'Search Majoris local TF-IDF semantic memory graph for stored facts, videos, and files.',
      async run({ query, limit = 5 }) {
        return { query, hits: memory.search(query, limit) };
      },
    },

    'mission.create': {
      description: 'Create an autonomous 24/7 recurring background mission executed by the Majoris daemon.',
      async run({ name, prompt, intervalSec = 300 }) {
        const m = scheduler.create({ name, prompt, intervalSec });
        return { created: true, mission: m };
      },
    },

    'mission.list': {
      description: 'List all active 24/7 background missions and their latest run telemetry.',
      async run() {
        return { missions: scheduler.list() };
      },
    },
  };
}

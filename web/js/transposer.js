// MAJORIS 2.0 — Universal Multimodal Transposer (YouTube, GitHub, arXiv, Research, Code, CSV, JSON, Images, Vision, Docs).
// Works seamlessly connected to the Local Daemon AND standalone in any Desktop, Android, or iPhone PWA.

export function extractYouTubeId(url) {
  const m = String(url || '').match(
    /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/
  );
  return m ? m[1] : null;
}

export function extractGitHubRepo(url) {
  const m = String(url || '').match(/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i);
  return m ? { owner: m[1], repo: m[2].replace(/\.git$/, '') } : null;
}

export function extractArxivId(url) {
  const m = String(url || '').match(/arxiv\.org\/(?:abs|pdf)\/([0-9]{4}\.[0-9]{4,5}(?:v\d+)?)/i);
  return m ? m[1] : null;
}

function topKeywords(text, limit = 8) {
  const stop = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'have', 'http', 'https', 'les', 'des', 'une', 'dans', 'pour', 'avec', 'what', 'when', 'where', 'which', 'their', 'about']);
  const counts = new Map();
  for (const w of String(text || '').toLowerCase().replace(/[^a-z0-9_]+/g, ' ').split(/\s+/)) {
    if (w.length < 3 || stop.has(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([word, count]) => ({ word, count }));
}

export async function transposeUrl(url, { daemonBase = null, daemonToken = '' } = {}) {
  // 1. Local Daemon full CORS-free extraction (YouTube captions/chapters, GitHub, arXiv, arbitrary HTML)
  if (daemonBase) {
    try {
      const headers = {
        'Content-Type': 'application/json',
        ...(daemonToken ? { Authorization: `Bearer ${daemonToken}` } : {}),
      };
      const res = await fetch(`${daemonBase}/api/transpose`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ url }),
        signal: AbortSignal.timeout(9000),
      });
      if (res.ok) {
        const d = await res.json();
        return {
          ...d,
          source: 'local-daemon',
          keywords: d.keywords?.length ? d.keywords : topKeywords(`${d.title || ''} ${d.description || ''} ${d.transcript || ''} ${d.excerpt || ''}`),
        };
      }
    } catch { /* fall back gracefully */ }
  }

  // 2. Browser-native YouTube Transposition via official oEmbed
  const ytId = extractYouTubeId(url);
  if (ytId) {
    let title = `YouTube Video (${ytId})`;
    let author = 'YouTube Creator';
    let thumbnail = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
    try {
      const res = await fetch(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${ytId}&format=json`);
      if (res.ok) {
        const j = await res.json();
        title = j.title || title;
        author = j.author_name || author;
        thumbnail = j.thumbnail_url || thumbnail;
      }
    } catch { /* offline fallback */ }

    return {
      kind: 'youtube',
      source: 'browser-oembed',
      ytId,
      url,
      title,
      author,
      thumbnail,
      chapters: [],
      description: `Live spatial YouTube projection (${ytId}) by ${author}. Connect your local Majoris 2.0 daemon for automatic caption and chapter extraction.`,
      transcript: '',
      wordCount: title.split(/\s+/).length,
      keywords: topKeywords(`${title} ${author}`),
    };
  }

  // 3. Browser-native GitHub Repository X-Ray
  const gh = extractGitHubRepo(url);
  if (gh) {
    try {
      const res = await fetch(`https://api.github.com/repos/${gh.owner}/${gh.repo}`);
      if (res.ok) {
        const r = await res.json();
        const summary = `${r.full_name}: ${r.description || 'No description'}. Language: ${r.language || 'Multi'}, Stars: ${r.stargazers_count}, Forks: ${r.forks_count}, Issues: ${r.open_issues_count}.`;
        return {
          kind: 'github',
          source: 'github-api',
          url,
          title: r.full_name,
          author: gh.owner,
          description: r.description || '',
          stats: {
            stars: r.stargazers_count,
            forks: r.forks_count,
            issues: r.open_issues_count,
            language: r.language || 'Multi',
          },
          topics: r.topics || [],
          excerpt: summary,
          wordCount: summary.split(/\s+/).length,
          keywords: topKeywords(`${r.name} ${r.description} ${(r.topics || []).join(' ')}`),
        };
      }
    } catch { /* fallback below */ }
  }

  // 4. arXiv Paper fallback in browser
  const arxivId = extractArxivId(url);
  if (arxivId) {
    return {
      kind: 'arxiv',
      arxivId,
      url,
      title: `arXiv:${arxivId}`,
      author: 'arXiv Preprint',
      stats: { stars: 'Preprint', forks: '—', language: 'arXiv', issues: arxivId },
      excerpt: `Indexed scientific paper arXiv:${arxivId}. Link the local Majoris 2.0 daemon for full abstract, author list, and PDF metadata extraction.`,
      keywords: [{ word: 'arxiv', count: 1 }, { word: arxivId, count: 1 }],
    };
  }

  // 5. Generic Web URL fallback
  return {
    kind: 'web',
    source: 'browser',
    url,
    title: url.replace(/^https?:\/\//, '').slice(0, 64),
    excerpt: `Indexed URL reference: ${url}. Start the local Majoris 2.0 daemon for full CORS-free extraction and scheduled monitoring.`,
    wordCount: 16,
    keywords: topKeywords(url),
  };
}

export async function analyzeImageCanvas(dataUrl, { title = 'Visual Frame', kind = 'image', bytes = 0 } = {}) {
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = reject;
    el.src = dataUrl;
  });

  const c = document.createElement('canvas');
  c.width = 48; c.height = 48;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, 48, 48);
  const data = ctx.getImageData(0, 0, 48, 48).data;
  const buckets = new Map();
  let lumSum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    lumSum += 0.299 * r + 0.587 * g + 0.114 * b;
    const key = `${(r >> 5) << 5},${(g >> 5) << 5},${(b >> 5) << 5}`;
    buckets.set(key, (buckets.get(key) || 0) + 1);
  }
  const palette = [...buckets.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([rgb]) => {
      const [r, g, b] = rgb.split(',').map(Number);
      return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    });
  const meanLum = Math.round(lumSum / (48 * 48));

  return {
    kind,
    title,
    bytes,
    width: img.naturalWidth,
    height: img.naturalHeight,
    meanLuminance: meanLum,
    palette,
    dataUrl,
    excerpt: `${title} (${img.naturalWidth}×${img.naturalHeight}px, luminance ${meanLum}/255, dominant palette: ${palette.join(', ')}).`,
    keywords: palette.map((hex) => ({ word: hex, count: 1 })),
  };
}

export async function captureVisionFrame(source = 'screen') {
  const stream = source === 'camera'
    ? await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false })
    : await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });

  try {
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await new Promise((r) => setTimeout(r, 220));
    const maxW = 960;
    const scale = Math.min(1, maxW / Math.max(1, video.videoWidth));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    return await analyzeImageCanvas(dataUrl, {
      title: source === 'camera' ? 'Live Camera Frame' : 'Live Screen Capture',
      kind: 'vision',
      bytes: Math.round((dataUrl.length * 3) / 4),
    });
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

export async function transposeFile(file) {
  const name = file.name || 'untitled';
  const ext = name.split('.').pop()?.toLowerCase() || '';

  if (file.type.startsWith('image/')) {
    const dataUrl = await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.readAsDataURL(file);
    });
    return analyzeImageCanvas(dataUrl, { title: name, kind: 'image', bytes: file.size });
  }

  if (file.type.startsWith('video/')) {
    const mediaUrl = URL.createObjectURL(file);
    return {
      kind: 'video',
      title: name,
      bytes: file.size,
      mime: file.type,
      mediaUrl,
      excerpt: `Local video file "${name}" (${(file.size / (1024 * 1024)).toFixed(2)} MB, ${file.type}). Playing inside spatial X-Ray projection — ask Majoris or capture a frame to inspect visually.`,
      keywords: [{ word: ext || 'video', count: 1 }, { word: `${(file.size / 1e6).toFixed(1)}MB`, count: 1 }],
    };
  }

  if (file.type.startsWith('audio/')) {
    const mediaUrl = URL.createObjectURL(file);
    return {
      kind: 'audio',
      title: name,
      bytes: file.size,
      mime: file.type,
      mediaUrl,
      excerpt: `Local audio file "${name}" (${(file.size / (1024 * 1024)).toFixed(2)} MB, ${file.type}). Ready in spatial player.`,
      keywords: [{ word: ext || 'audio', count: 1 }, { word: `${(file.size / 1e6).toFixed(1)}MB`, count: 1 }],
    };
  }

  const text = await file.text();
  const lines = text.split('\n');
  const words = text.split(/\s+/).filter(Boolean);

  if (ext === 'csv') {
    const nonEmpty = lines.filter((l) => l.trim());
    const header = nonEmpty[0]?.split(',').map((h) => h.trim()) || [];
    const rows = nonEmpty.slice(1).map((l) => l.split(',').map((v) => v.trim()));
    // Compute quick numerical column profiling
    const colStats = [];
    header.slice(0, 6).forEach((col, ci) => {
      const nums = rows.map((r) => Number(r[ci])).filter((n) => Number.isFinite(n));
      if (nums.length >= Math.max(2, rows.length * 0.6)) {
        const min = Math.min(...nums), max = Math.max(...nums);
        const avg = (nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2);
        colStats.push(`${col}: min=${min}, max=${max}, avg=${avg}`);
      }
    });
    return {
      kind: 'csv',
      title: name,
      bytes: file.size,
      rows: rows.length,
      columns: header,
      excerpt: (colStats.length ? `NUMERIC PROFILE:\n${colStats.join('\n')}\n\nSAMPLE:\n` : '') + text.slice(0, 1600),
      wordCount: words.length,
      keywords: header.slice(0, 8).map((word) => ({ word, count: rows.length })),
    };
  }

  if (ext === 'json') {
    let keys = [];
    let structure = 'JSON document';
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        structure = `JSON Array (${parsed.length} items)`;
        if (parsed[0] && typeof parsed[0] === 'object') keys = Object.keys(parsed[0]).slice(0, 10);
      } else if (parsed && typeof parsed === 'object') {
        keys = Object.keys(parsed).slice(0, 12);
        structure = `JSON Object (${keys.length} top keys)`;
      }
    } catch { structure = 'Malformed JSON'; }
    return {
      kind: 'json',
      title: name,
      bytes: file.size,
      lines: lines.length,
      structure,
      keys,
      excerpt: text.slice(0, 2000),
      wordCount: words.length,
      keywords: keys.map((word) => ({ word, count: 1 })),
    };
  }

  const symbols = [];
  for (const m of text.matchAll(/(?:function|class|def|fn|struct|interface|export\s+const)\s+([A-Za-z_][A-Za-z0-9_]*)/g)) {
    if (symbols.length < 18) symbols.push(m[1]);
  }
  return {
    kind: symbols.length ? 'code' : 'document',
    title: name,
    bytes: file.size,
    lines: lines.length,
    wordCount: words.length,
    symbols,
    excerpt: text.slice(0, 2200),
    keywords: topKeywords(text),
  };
}

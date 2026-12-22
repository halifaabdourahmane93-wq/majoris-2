// MAJORIS 2.0 — Universal Multimodal Transposer (YouTube, GitHub, Web URLs, Code, CSV, JSON, Images, Docs).
// Works seamlessly BOTH connected to the Local Daemon AND 100% standalone in any browser / iPhone / Android PWA!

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

function topKeywords(text, limit = 8) {
  const stop = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'have', 'http', 'https', 'les', 'des', 'une', 'dans', 'pour', 'avec']);
  const counts = new Map();
  for (const w of String(text || '').toLowerCase().replace(/[^a-z0-9_]+/g, ' ').split(/\s+/)) {
    if (w.length < 3 || stop.has(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([word, count]) => ({ word, count }));
}

export async function transposeUrl(url, { daemonBase = null } = {}) {
  // 1. If connected to Majoris local daemon, get full server-side extraction (captions, chapters, arbitrary CORS-free web fetch!)
  if (daemonBase) {
    try {
      const res = await fetch(`${daemonBase}/api/transpose`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
        signal: AbortSignal.timeout(9000),
      });
      if (res.ok) {
        const d = await res.json();
        return { ...d, source: 'local-daemon', keywords: topKeywords(`${d.title || ''} ${d.description || ''} ${d.transcript || ''} ${d.excerpt || ''}`) };
      }
    } catch { /* gracefully fall back to browser-native transposition */ }
  }

  // 2. Browser-native YouTube Transposition via official oEmbed + interactive embed + X-Ray metadata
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
      description: `Live holographic YouTube projection (${ytId}) by ${author}. Connect your local Majoris 2.0 daemon for automatic full caption & chapter extraction, or paste notes/transcript directly onto the X-Ray layer.`,
      transcript: '',
      wordCount: title.split(/\s+/).length,
      keywords: topKeywords(`${title} ${author}`),
    };
  }

  // 3. Browser-native GitHub Repository X-Ray via public REST API!
  const gh = extractGitHubRepo(url);
  if (gh) {
    try {
      const res = await fetch(`https://api.github.com/repos/${gh.owner}/${gh.repo}`);
      if (res.ok) {
        const r = await res.json();
        const summary = `${r.full_name}: ${r.description || 'No description'}. Language: ${r.language || 'multi'}, Stars: ${r.stargazers_count}, Forks: ${r.forks_count}, Open issues: ${r.open_issues_count}. Topics: ${(r.topics || []).join(', ')}.`;
        return {
          kind: 'github',
          source: 'github-api',
          url,
          title: r.full_name,
          description: r.description || '',
          stats: {
            stars: r.stargazers_count,
            forks: r.forks_count,
            issues: r.open_issues_count,
            language: r.language || 'Unknown',
            license: r.license?.spdx_id || 'None',
            sizeKB: r.size,
          },
          topics: r.topics || [],
          excerpt: summary,
          wordCount: summary.split(/\s+/).length,
          keywords: topKeywords(`${r.name} ${r.description} ${(r.topics || []).join(' ')}`),
        };
      }
    } catch { /* fallback below */ }
  }

  // 4. Generic Web / URL fallback
  return {
    kind: 'web',
    source: 'browser',
    url,
    title: url.replace(/^https?:\/\//, '').slice(0, 64),
    excerpt: `Indexed URL reference: ${url}. Start the local Majoris 2.0 daemon (npx majoris start) for unrestricted full-HTML scraping & live monitoring.`,
    wordCount: 16,
    keywords: topKeywords(url),
  };
}

export async function transposeFile(file) {
  const name = file.name || 'untitled';
  const ext = name.split('.').pop()?.toLowerCase() || '';

  // Image transposition: live holographic preview + real canvas RGB palette & luminance X-Ray!
  if (file.type.startsWith('image/')) {
    const dataUrl = await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.readAsDataURL(file);
    });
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
      const qr = (r >> 5) << 5, qg = (g >> 5) << 5, qb = (b >> 5) << 5;
      const key = `${qr},${qg},${qb}`;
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
      kind: 'image',
      title: name,
      bytes: file.size,
      mime: file.type,
      width: img.naturalWidth,
      height: img.naturalHeight,
      meanLuminance: meanLum,
      palette,
      dataUrl,
      excerpt: `Image ${name} (${img.naturalWidth}×${img.naturalHeight}px, ${(file.size / 1024).toFixed(1)} KB, mean luminance ${meanLum}/255, dominant palette: ${palette.join(', ')}).`,
      keywords: palette.map((hex) => ({ word: hex, count: 1 })),
    };
  }

  // Text / Code / JSON / CSV transposition
  const text = await file.text();
  const lines = text.split('\n');
  const words = text.split(/\s+/).filter(Boolean);

  if (ext === 'csv') {
    const header = lines[0]?.split(',').map((h) => h.trim()) || [];
    const rowCount = Math.max(0, lines.filter((l) => l.trim()).length - 1);
    return {
      kind: 'csv',
      title: name,
      bytes: file.size,
      rows: rowCount,
      columns: header,
      excerpt: text.slice(0, 1800),
      wordCount: words.length,
      keywords: header.slice(0, 8).map((word) => ({ word, count: rowCount })),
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

  // Code intelligence extraction (JS/TS/Py/Rust/Go/C/HTML/CSS)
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

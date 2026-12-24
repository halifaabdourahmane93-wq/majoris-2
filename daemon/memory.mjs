// MAJORIS 2.0 — Hybrid Local RAG Memory Graph (BM25 + Optional Vector RRF, Chunking, Folder Indexing, Atomic Persistence).
// Zero external dependencies; Node.js 22+ built-in modules only.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const STOPWORDS = new Set([
  // English stopwords
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'has', 'had', 'are', 'was', 'were',
  'what', 'about', 'your', 'you', 'into', 'onto', 'over', 'under', 'can', 'could', 'would', 'should',
  'will', 'been', 'being', 'they', 'them', 'their', 'there', 'here', 'where', 'when', 'which', 'who',
  'whom', 'why', 'how', 'not', 'but', 'all', 'any', 'some', 'our', 'its',
  // French stopwords (accent-folded)
  'les', 'des', 'une', 'dans', 'pour', 'avec', 'que', 'qui', 'quoi', 'sur', 'sous', 'par', 'pas',
  'plus', 'est', 'sont', 'etait', 'mais', 'tout', 'tous', 'toute', 'toutes', 'nous', 'vous', 'ils',
  'elles', 'cette', 'cet', 'ces', 'son', 'ses', 'leur', 'leurs', 'comme', 'sans', 'chez', 'entre',
  'aussi', 'bien', 'tres', 'aux',
]);

const DEFAULT_INDEX_EXTENSIONS = [
  '.md', '.txt', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.py', '.rs', '.go',
  '.java', '.c', '.h', '.cpp', '.hpp', '.css', '.html', '.yml', '.yaml', '.toml', '.sh', '.sql',
  '.csv', '.xml',
];

const SKIP_INDEX_DIRS = new Set([
  '.git', 'node_modules', '.agents', 'dist', 'build', '.next', '.venv', 'venv',
  '__pycache__', 'coverage', '.cache', '.majoris-tmp',
]);

const TRACKING_PARAMS = new Set(['fbclid', 'gclid', 'si', 'ref', 'mc_cid', 'mc_eid', 'igshid']);

export function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function tokenize(text) {
  return normalizeText(text)
    .replace(/[^a-z0-9_+#-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

export function chunkText(text, { chunkSize = 600, overlap = 100, threshold = 800 } = {}) {
  const str = String(text || '').trim();
  const size = Math.max(80, Number(chunkSize) || 600);
  const ov = Math.max(0, Math.min(Math.floor(size / 2), Number(overlap) || 100));
  const thresh = Math.max(size, Number(threshold) || 800);

  if (str.length <= thresh) return [];

  const chunks = [];
  let start = 0;

  while (start < str.length) {
    if (str.length - start <= size) {
      const tail = str.slice(start).trim();
      if (tail) chunks.push(tail);
      break;
    }

    let end = start + size;
    const minBreak = start + Math.floor(size * 0.6);
    const windowSlice = str.slice(minBreak, end);

    let snapOffset = -1;
    const paraIdx = windowSlice.lastIndexOf('\n\n');
    if (paraIdx !== -1) {
      snapOffset = paraIdx + 2;
    } else {
      const nlIdx = windowSlice.lastIndexOf('\n');
      if (nlIdx !== -1) {
        snapOffset = nlIdx + 1;
      } else {
        const sentMatch = Math.max(
          windowSlice.lastIndexOf('. '),
          windowSlice.lastIndexOf('! '),
          windowSlice.lastIndexOf('? ')
        );
        if (sentMatch !== -1) {
          snapOffset = sentMatch + 2;
        } else {
          const spIdx = windowSlice.lastIndexOf(' ');
          if (spIdx !== -1) snapOffset = spIdx + 1;
        }
      }
    }

    if (snapOffset > 0) {
      end = minBreak + snapOffset;
    }

    const piece = str.slice(start, end).trim();
    if (piece) chunks.push(piece);

    let nextStart = Math.max(start + 1, end - ov);
    if (nextStart < str.length && nextStart > start) {
      const spaceAhead = str.indexOf(' ', nextStart);
      if (
        spaceAhead !== -1 &&
        spaceAhead - nextStart <= 20 &&
        end - (spaceAhead + 1) >= Math.floor(ov * 0.5) &&
        spaceAhead + 1 > start &&
        spaceAhead + 1 < end
      ) {
        nextStart = spaceAhead + 1;
      }
    }
    start = nextStart;
  }

  return chunks;
}

export function canonicalizeUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    u.hash = '';
    const kept = [];
    for (const [k, v] of u.searchParams.entries()) {
      const low = k.toLowerCase();
      if (low.startsWith('utm_') || TRACKING_PARAMS.has(low)) continue;
      kept.push([k, v]);
    }
    kept.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
    u.search = '';
    for (const [k, v] of kept) u.searchParams.append(k, v);
    if (u.pathname.length > 1) {
      u.pathname = u.pathname.replace(/\/+$/, '') || '/';
    }
    return u.toString();
  } catch {
    return '';
  }
}

export function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length === 0 || vecA.length !== vecB.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    const a = Number(vecA[i]);
    const b = Number(vecB[i]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  if (normA <= 0 || normB <= 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function computeTermFreq(text) {
  const tokens = tokenize(text);
  const tf = {};
  for (const t of tokens) tf[t] = (tf[t] || 0) + 1;
  return { tf, tokenCount: tokens.length };
}

function computeContentHash(content) {
  const norm = String(content || '').trim().replace(/\s+/g, ' ');
  return crypto.createHash('sha256').update(norm, 'utf8').digest('hex').slice(0, 16);
}

function normalizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  const seen = new Set();
  const out = [];
  for (const t of tags) {
    const s = String(t || '').trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function isValidEmbedding(vec) {
  return Array.isArray(vec) && vec.length > 0 && vec.every((n) => typeof n === 'number' && Number.isFinite(n));
}

function isBinaryBuffer(buf) {
  const sampleLen = Math.min(buf.length, 8192);
  if (sampleLen === 0) return false;
  let ctrl = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = buf[i];
    if (b === 0x00) return true;
    if (b < 9 || (b > 13 && b < 32)) ctrl += 1;
  }
  return ctrl / sampleLen > 0.3;
}

function toPublicItem(item) {
  if (!item) return null;
  const { tf: _tf, embedding: _emb, ...rest } = item;
  return { ...rest, tags: [...(rest.tags || [])], metadata: { ...(rest.metadata || {}) } };
}

export class MemoryGraph {
  constructor(dataDir = undefined, opts = {}) {
    let target = dataDir;
    let cfg = opts && typeof opts === 'object' ? { ...opts } : {};

    if (dataDir !== null && typeof dataDir === 'object') {
      cfg = { ...dataDir, ...cfg };
      target = cfg.filePath !== undefined ? cfg.filePath : cfg.dataDir;
    }

    if (target === null || target === '' || target === false || cfg.filePath === null || cfg.filePath === '') {
      this.dataDir = null;
      this.filePath = null;
    } else if (target === undefined) {
      this.dataDir = path.join(os.homedir(), '.majoris');
      this.filePath = path.join(this.dataDir, 'memory.json');
    } else {
      const str = String(target).trim();
      const isJsonFile =
        str.toLowerCase().endsWith('.json') ||
        (fs.existsSync(str) && fs.statSync(str).isFile());
      if (isJsonFile) {
        this.filePath = path.resolve(str);
        this.dataDir = path.dirname(this.filePath);
      } else {
        this.dataDir = path.resolve(str);
        this.filePath = path.join(this.dataDir, 'memory.json');
      }
    }

    this.embedFn = typeof cfg.embedFn === 'function' ? cfg.embedFn : null;
    this.maxItems = Math.max(10, Number(cfg.maxItems) || 1000);
    if (cfg.maxItems !== undefined && Number.isFinite(Number(cfg.maxItems)) && Number(cfg.maxItems) >= 1) {
      this.maxItems = Math.floor(Number(cfg.maxItems));
    }
    this.items = [];
    this._indexDirty = true;
    this._indexCache = null;
    this.load();
  }

  load() {
    if (!this.filePath) {
      this.items = [];
      this._indexDirty = true;
      return;
    }
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (Array.isArray(raw.items)) {
          this.items = raw.items.map((it) => this.#hydrateItem(it));
        }
      }
    } catch {
      this.items = [];
    }
    this._indexDirty = true;
  }

  #hydrateItem(raw) {
    const content = String(raw?.content || '');
    const title = String(raw?.title || content.slice(0, 64));
    const tags = normalizeTags(raw?.tags);
    const metadata = {
      ...(raw?.meta && typeof raw.meta === 'object' ? raw.meta : {}),
      ...(raw?.metadata && typeof raw.metadata === 'object' ? raw.metadata : {}),
    };
    const parentId = raw?.parentId ?? null;
    const isChunk = Boolean(raw?.isChunk || parentId);
    const hasChunks = Boolean(raw?.hasChunks);
    const source = raw?.source || 'user';
    const canonicalUrl = raw?.canonicalUrl || canonicalizeUrl(metadata.url || (/^https?:\/\//i.test(source) ? source : ''));
    const contentHash = raw?.contentHash || computeContentHash(content);
    let tf = raw?.tf;
    let tokenCount = raw?.tokenCount;
    if (!tf || typeof tf !== 'object' || typeof tokenCount !== 'number') {
      const computed = computeTermFreq(`${title} ${content} ${tags.join(' ')}`);
      tf = computed.tf;
      tokenCount = computed.tokenCount;
    }
    const createdAt = raw?.createdAt || new Date().toISOString();
    return {
      id: raw?.id || `mem_${crypto.randomBytes(4).toString('hex')}`,
      kind: raw?.kind || 'note',
      title,
      content,
      tags,
      source,
      pinned: Boolean(raw?.pinned),
      parentId,
      isChunk,
      hasChunks,
      chunkIndex: raw?.chunkIndex,
      chunkCount: Number(raw?.chunkCount) || 0,
      metadata,
      canonicalUrl,
      contentHash,
      tf,
      tokenCount,
      ...(isValidEmbedding(raw?.embedding) ? { embedding: raw.embedding } : {}),
      createdAt,
      updatedAt: raw?.updatedAt || createdAt,
    };
  }

  save() {
    if (!this.filePath) return;
    const tmpPath = `${this.filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const payload = JSON.stringify(
        { version: 3, updatedAt: new Date().toISOString(), items: this.items },
        null,
        2
      );
      fs.writeFileSync(tmpPath, payload, 'utf8');
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch { /* ignore */ }
    }
  }

  #syncChunksForRoot(root) {
    // Remove existing child chunks for this root
    this.items = this.items.filter((x) => x.parentId !== root.id);
    if (root.isChunk || root.parentId != null || root.content.length <= 800) {
      root.hasChunks = false;
      root.chunkCount = 0;
      return;
    }
    const chunks = chunkText(root.content, { chunkSize: 600, overlap: 100, threshold: 800 });
    if (chunks.length === 0) {
      root.hasChunks = false;
      root.chunkCount = 0;
      return;
    }
    root.hasChunks = true;
    root.chunkCount = chunks.length;
    for (let i = 0; i < chunks.length; i++) {
      const chunkStr = chunks[i];
      const { tf, tokenCount } = computeTermFreq(`${root.title} ${chunkStr} ${root.tags.join(' ')}`);
      this.items.push({
        id: `mem_${crypto.randomBytes(4).toString('hex')}`,
        kind: root.kind,
        title: root.title,
        content: chunkStr,
        tags: [...root.tags],
        source: root.source,
        pinned: root.pinned,
        parentId: root.id,
        isChunk: true,
        hasChunks: false,
        chunkIndex: i,
        chunkCount: chunks.length,
        metadata: { ...root.metadata, chunkIndex: i, chunkCount: chunks.length },
        canonicalUrl: '',
        contentHash: computeContentHash(chunkStr),
        tf,
        tokenCount,
        createdAt: root.createdAt,
        updatedAt: root.updatedAt,
      });
    }
  }

  #pruneIfNeeded() {
    let rootCount = 0;
    for (const it of this.items) {
      if (!it.isChunk) rootCount += 1;
    }
    while (rootCount > this.maxItems) {
      let victimIdx = -1;
      for (let i = this.items.length - 1; i >= 0; i--) {
        if (!this.items[i].isChunk && !this.items[i].pinned) {
          victimIdx = i;
          break;
        }
      }
      if (victimIdx === -1) break; // All remaining root items are pinned
      const victimId = this.items[victimIdx].id;
      this.items = this.items.filter((x) => x.id !== victimId && x.parentId !== victimId);
      rootCount -= 1;
    }
  }

  add({
    title = '',
    content = '',
    kind = 'note',
    tags = [],
    source = 'user',
    pinned = false,
    parentId = null,
    metadata = {},
    meta = null,
    embedding = null,
    _deferSave = false,
  } = {}) {
    const contentStr = String(content || '');
    const mergedMeta = {
      ...(meta && typeof meta === 'object' ? meta : {}),
      ...(metadata && typeof metadata === 'object' ? metadata : {}),
    };
    const normTags = normalizeTags(tags);
    const contentHash = computeContentHash(contentStr);
    const canonicalUrl = canonicalizeUrl(
      mergedMeta.url || (typeof source === 'string' && /^https?:\/\//i.test(source) ? source : '')
    );
    const nowIso = new Date().toISOString();

    if (parentId == null) {
      const existingIdx = this.items.findIndex(
        (x) =>
          !x.isChunk &&
          ((canonicalUrl && x.canonicalUrl === canonicalUrl) ||
            (contentStr.length > 0 && x.contentHash === contentHash))
      );

      if (existingIdx !== -1) {
        const existing = this.items[existingIdx];
        const contentChanged = contentStr.length > 0 && existing.content !== contentStr;
        const titleChanged = Boolean(title) && existing.title !== title;

        existing.tags = normalizeTags([...existing.tags, ...normTags]);
        existing.metadata = { ...existing.metadata, ...mergedMeta };
        existing.pinned = existing.pinned || Boolean(pinned);
        existing.updatedAt = nowIso;
        if (canonicalUrl && !existing.canonicalUrl) existing.canonicalUrl = canonicalUrl;

        if (titleChanged) existing.title = String(title);
        if (contentChanged) {
          existing.content = contentStr;
          existing.contentHash = contentHash;
        }
        if (contentChanged || titleChanged || normTags.length > 0) {
          const { tf, tokenCount } = computeTermFreq(`${existing.title} ${existing.content} ${existing.tags.join(' ')}`);
          existing.tf = tf;
          existing.tokenCount = tokenCount;
        }
        if (contentChanged || titleChanged) {
          delete existing.embedding;
          this.#syncChunksForRoot(existing);
        } else if (existing.hasChunks) {
          for (const ch of this.items) {
            if (ch.parentId === existing.id) {
              ch.tags = [...existing.tags];
              ch.pinned = existing.pinned;
              ch.updatedAt = nowIso;
            }
          }
        }
        if (isValidEmbedding(embedding)) {
          existing.embedding = embedding;
        }

        // Move refreshed root to index 0
        const currentPos = this.items.indexOf(existing);
        if (currentPos > 0) {
          this.items.splice(currentPos, 1);
          this.items.unshift(existing);
        }

        this._indexDirty = true;
        if (!_deferSave) this.save();
        return toPublicItem(existing);
      }
    }

    const finalTitle = String(title || contentStr.slice(0, 64));
    const { tf, tokenCount } = computeTermFreq(`${finalTitle} ${contentStr} ${normTags.join(' ')}`);
    const root = {
      id: `mem_${crypto.randomBytes(4).toString('hex')}`,
      kind: String(kind || 'note'),
      title: finalTitle,
      content: contentStr,
      tags: normTags,
      source: String(source || 'user'),
      pinned: Boolean(pinned),
      parentId,
      isChunk: Boolean(parentId),
      hasChunks: false,
      chunkCount: 0,
      metadata: mergedMeta,
      canonicalUrl,
      contentHash,
      tf,
      tokenCount,
      ...(isValidEmbedding(embedding) ? { embedding } : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.items.unshift(root);
    if (parentId == null && contentStr.length > 800) {
      this.#syncChunksForRoot(root);
    }

    this.#pruneIfNeeded();
    this._indexDirty = true;
    if (!_deferSave) this.save();
    return toPublicItem(root);
  }

  #ensureIndex() {
    if (!this._indexDirty && this._indexCache) return this._indexCache;
    const searchable = this.items.filter((it) => !it.hasChunks);
    const N = searchable.length;
    const df = new Map();
    let totalTokens = 0;

    for (const item of searchable) {
      totalTokens += Math.max(1, item.tokenCount || 1);
      for (const term of Object.keys(item.tf || {})) {
        df.set(term, (df.get(term) || 0) + 1);
      }
    }

    const avgdl = N > 0 ? totalTokens / N : 1;
    this._indexCache = { searchable, N, df, avgdl };
    this._indexDirty = false;
    return this._indexCache;
  }

  search(query, limitOrOpts = 6) {
    const opts =
      typeof limitOrOpts === 'number'
        ? { limit: limitOrOpts }
        : (limitOrOpts && typeof limitOrOpts === 'object' ? limitOrOpts : {});
    const limit = Math.max(1, Number(opts.limit) || 6);
    const kindsSet = Array.isArray(opts.kinds) && opts.kinds.length > 0 ? new Set(opts.kinds) : null;
    const dedupeParents = opts.dedupeParents !== false;

    const qTokens = tokenize(query);
    const { searchable, N, df, avgdl } = this.#ensureIndex();
    if (qTokens.length === 0 || N === 0) return [];

    const uniqueQ = [...new Set(qTokens)];
    const k1 = 1.5;
    const b = 0.75;
    const scored = [];

    for (const item of searchable) {
      if (kindsSet && !kindsSet.has(item.kind)) continue;

      let score = 0;
      const dl = Math.max(1, item.tokenCount || 1);

      for (const qt of uniqueQ) {
        const freq = item.tf?.[qt] || 0;
        if (freq > 0) {
          const docFreq = df.get(qt) || 0;
          // Lucene non-negative BM25 IDF (stays positive even when N = 1 or 2)
          const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
          score += idf * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + b * (dl / avgdl))));
        }
      }

      const titleFolded = normalizeText(item.title);
      const titleTokens = new Set(tokenize(item.title));
      for (const qt of uniqueQ) {
        if (titleTokens.has(qt)) score += 0.6;
        else if (titleFolded.includes(qt)) score += 0.45;
      }

      if (score > 0) {
        scored.push({ item, score });
      }
    }

    scored.sort((a, bItem) => {
      if (bItem.score !== a.score) return bItem.score - a.score;
      const pinDiff = Number(Boolean(bItem.item.pinned)) - Number(Boolean(a.item.pinned));
      if (pinDiff !== 0) return pinDiff;
      return String(bItem.item.createdAt || '').localeCompare(String(a.item.createdAt || ''));
    });

    const results = [];
    const seenParents = new Set();
    for (const entry of scored) {
      const parentKey = entry.item.parentId || entry.item.id;
      if (dedupeParents) {
        if (seenParents.has(parentKey)) continue;
        seenParents.add(parentKey);
      }
      results.push({
        ...toPublicItem(entry.item),
        score: Number(entry.score.toFixed(4)),
      });
      if (results.length >= limit) break;
    }

    return results;
  }

  async hybridSearch(query, { limit = 6, kinds = null, embedFn = null } = {}) {
    const q = String(query || '').trim();
    if (!q) return [];
    const cap = Math.max(1, Number(limit) || 6);
    const kindsSet = Array.isArray(kinds) && kinds.length > 0 ? new Set(kinds) : null;

    const bm25Hits = this.search(q, { limit: Math.max(cap * 4, 24), kinds, dedupeParents: true });
    const activeEmbedFn = typeof embedFn === 'function' ? embedFn : this.embedFn;
    if (!activeEmbedFn) {
      return bm25Hits.slice(0, cap);
    }

    let qVec = null;
    try {
      qVec = await activeEmbedFn(q);
    } catch {
      return bm25Hits.slice(0, cap);
    }
    if (!isValidEmbedding(qVec)) {
      return bm25Hits.slice(0, cap);
    }

    const { searchable } = this.#ensureIndex();
    let updatedEmbeddings = false;
    for (const item of searchable) {
      if (kindsSet && !kindsSet.has(item.kind)) continue;
      if (!isValidEmbedding(item.embedding)) {
        try {
          const vec = await activeEmbedFn(`${item.title}\n${item.content}`.slice(0, 2000));
          if (isValidEmbedding(vec)) {
            item.embedding = vec;
            updatedEmbeddings = true;
          }
        } catch {
          // Skip individual embedding failure cleanly
        }
      }
    }
    if (updatedEmbeddings) {
      this.save();
    }

    const vecScored = [];
    for (const item of searchable) {
      if (kindsSet && !kindsSet.has(item.kind)) continue;
      if (!isValidEmbedding(item.embedding) || item.embedding.length !== qVec.length) continue;
      const cos = cosineSimilarity(qVec, item.embedding);
      if (cos > 0) {
        vecScored.push({ item, cos });
      }
    }
    vecScored.sort((a, b) => b.cos - a.cos);

    const vecHits = [];
    const seenVecParents = new Set();
    for (const entry of vecScored) {
      const parentKey = entry.item.parentId || entry.item.id;
      if (seenVecParents.has(parentKey)) continue;
      seenVecParents.add(parentKey);
      vecHits.push({
        ...toPublicItem(entry.item),
        vectorScore: Number(entry.cos.toFixed(6)),
      });
      if (vecHits.length >= Math.max(cap * 4, 24)) break;
    }

    if (vecHits.length === 0) {
      return bm25Hits.slice(0, cap);
    }

    const K = 60;
    const merged = new Map();

    for (let i = 0; i < bm25Hits.length; i++) {
      const hit = bm25Hits[i];
      const key = hit.parentId || hit.id;
      const entry = merged.get(key) || { item: hit, rrf: 0, bm25Score: 0, vectorScore: 0, hasBm25: false, hasVec: false };
      entry.rrf += 1 / (K + i + 1);
      entry.bm25Score = hit.score;
      entry.hasBm25 = true;
      entry.item = hit;
      merged.set(key, entry);
    }

    for (let i = 0; i < vecHits.length; i++) {
      const hit = vecHits[i];
      const key = hit.parentId || hit.id;
      const entry = merged.get(key) || { item: hit, rrf: 0, bm25Score: 0, vectorScore: 0, hasBm25: false, hasVec: false };
      entry.rrf += 1 / (K + i + 1);
      entry.vectorScore = hit.vectorScore;
      entry.hasVec = true;
      if (!entry.hasBm25) entry.item = hit;
      merged.set(key, entry);
    }

    return [...merged.values()]
      .sort((a, b) => {
        if (b.rrf !== a.rrf) return b.rrf - a.rrf;
        if (b.bm25Score !== a.bm25Score) return b.bm25Score - a.bm25Score;
        return b.vectorScore - a.vectorScore;
      })
      .slice(0, cap)
      .map((entry) => ({
        ...entry.item,
        score: Number(entry.rrf.toFixed(6)),
        bm25Score: entry.bm25Score,
        vectorScore: entry.vectorScore,
        matchType: entry.hasBm25 && entry.hasVec ? 'hybrid' : entry.hasVec ? 'vector' : 'bm25',
      }));
  }

  async indexFolder(dirPath, { maxFiles = 200, maxFileBytes = 131072, extensions = DEFAULT_INDEX_EXTENSIONS } = {}) {
    if (!dirPath || typeof dirPath !== 'string') {
      throw new Error('dirPath is required for indexFolder.');
    }
    const root = fs.realpathSync(path.resolve(dirPath));
    const rootStat = fs.statSync(root);
    if (!rootStat.isDirectory()) {
      throw new Error(`Path is not a directory: ${dirPath}`);
    }

    const fileCap = Math.max(1, Number(maxFiles) || 200);
    const byteCap = Math.max(128, Number(maxFileBytes) || 131072);
    const extSet = new Set(
      (Array.isArray(extensions) && extensions.length > 0 ? extensions : DEFAULT_INDEX_EXTENSIONS).map((e) => {
        const s = String(e || '').trim().toLowerCase();
        return s.startsWith('.') ? s : `.${s}`;
      })
    );

    const existingByPath = new Map();
    for (const it of this.items) {
      if (!it.isChunk && it.metadata?.filePath) {
        existingByPath.set(it.metadata.filePath, it);
      }
    }

    const visitedDirs = new Set([root]);
    const queue = [root];
    let indexedFiles = 0;
    let chunksCreated = 0;
    let skipped = 0;
    let processedCandidates = 0;

    const isInsideRoot = (candidate) => {
      const rel = path.relative(root, candidate);
      return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !rel.startsWith('../'));
    };

    while (queue.length > 0) {
      const currDir = queue.shift();
      let entries;
      try {
        entries = fs.readdirSync(currDir, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const dirent of entries) {
        if (processedCandidates >= fileCap) {
          if (dirent.isFile()) skipped += 1;
          else if (dirent.isDirectory() && !SKIP_INDEX_DIRS.has(dirent.name)) {
            const full = path.join(currDir, dirent.name);
            try {
              const realFull = fs.realpathSync(full);
              if (isInsideRoot(realFull) && !visitedDirs.has(realFull)) {
                visitedDirs.add(realFull);
                queue.push(realFull);
              }
            } catch { /* ignore */ }
          }
          continue;
        }
        const full = path.join(currDir, dirent.name);

        let realFull;
        let st;
        try {
          realFull = fs.realpathSync(full);
          if (!isInsideRoot(realFull)) {
            skipped += 1;
            continue;
          }
          st = fs.statSync(realFull);
        } catch {
          skipped += 1;
          continue;
        }

        if (st.isDirectory()) {
          if (SKIP_INDEX_DIRS.has(dirent.name)) {
            continue;
          }
          if (!visitedDirs.has(realFull)) {
            visitedDirs.add(realFull);
            queue.push(realFull);
          }
          continue;
        }

        if (!st.isFile()) continue;

        const ext = path.extname(dirent.name).toLowerCase();
        if (!extSet.has(ext) || st.size === 0 || st.size > byteCap) {
          skipped += 1;
          continue;
        }

        const existing = existingByPath.get(realFull);
        if (existing && existing.metadata?.mtimeMs === st.mtimeMs && existing.metadata?.size === st.size) {
          skipped += 1;
          continue;
        }

        let buf;
        try {
          buf = fs.readFileSync(realFull);
        } catch {
          skipped += 1;
          continue;
        }

        if (isBinaryBuffer(buf)) {
          skipped += 1;
          continue;
        }

        const content = buf.toString('utf8');
        const relPath = path.relative(root, realFull).split(path.sep).join('/');
        processedCandidates += 1;

        if (existing) {
          const updated = this.update(
            existing.id,
            {
              title: relPath,
              content,
              metadata: { ...existing.metadata, filePath: realFull, relPath, rootDir: root, mtimeMs: st.mtimeMs, size: st.size },
            },
            { _deferSave: true }
          );
          indexedFiles += 1;
          chunksCreated += Math.max(1, updated?.chunkCount || 0);
        } else {
          const created = this.add({
            kind: 'workspace',
            title: relPath,
            content,
            tags: ['workspace', ext.slice(1) || 'file'],
            source: 'index_folder',
            metadata: { filePath: realFull, relPath, rootDir: root, mtimeMs: st.mtimeMs, size: st.size },
            _deferSave: true,
          });
          indexedFiles += 1;
          chunksCreated += Math.max(1, created?.chunkCount || 0);
        }
      }
    }

    if (indexedFiles > 0) {
      this.save();
    }

    return { root, indexedFiles, chunksCreated, skipped };
  }

  get(id) {
    const found = this.items.find((x) => x.id === id);
    return found ? toPublicItem(found) : null;
  }

  update(id, patch = {}, { _deferSave = false } = {}) {
    const item = this.items.find((x) => x.id === id);
    if (!item) return null;

    const p = patch && typeof patch === 'object' ? patch : {};
    let reindexNeeded = false;
    let contentChanged = false;

    if (p.title !== undefined) {
      item.title = String(p.title);
      reindexNeeded = true;
    }
    if (p.content !== undefined) {
      const nextContent = String(p.content);
      if (nextContent !== item.content) {
        item.content = nextContent;
        item.contentHash = computeContentHash(nextContent);
        contentChanged = true;
        reindexNeeded = true;
      }
    }
    if (p.kind !== undefined) {
      item.kind = String(p.kind);
    }
    if (p.tags !== undefined) {
      item.tags = normalizeTags(p.tags);
      reindexNeeded = true;
    }
    if (p.source !== undefined) {
      item.source = String(p.source);
    }
    if (p.pinned !== undefined) {
      item.pinned = Boolean(p.pinned);
    }
    if (p.meta !== undefined || p.metadata !== undefined) {
      item.metadata = {
        ...item.metadata,
        ...(p.meta && typeof p.meta === 'object' ? p.meta : {}),
        ...(p.metadata && typeof p.metadata === 'object' ? p.metadata : {}),
      };
      const nextUrl = canonicalizeUrl(item.metadata.url || '');
      if (nextUrl) item.canonicalUrl = nextUrl;
    }

    item.updatedAt = new Date().toISOString();

    if (reindexNeeded) {
      const { tf, tokenCount } = computeTermFreq(`${item.title} ${item.content} ${item.tags.join(' ')}`);
      item.tf = tf;
      item.tokenCount = tokenCount;
      delete item.embedding;
    }

    if (!item.isChunk) {
      if (contentChanged) {
        this.#syncChunksForRoot(item);
      } else if (item.hasChunks) {
        for (const ch of this.items) {
          if (ch.parentId === item.id) {
            ch.title = item.title;
            ch.kind = item.kind;
            ch.tags = [...item.tags];
            ch.pinned = item.pinned;
            ch.updatedAt = item.updatedAt;
            if (reindexNeeded) {
              const ctf = computeTermFreq(`${ch.title} ${ch.content} ${ch.tags.join(' ')}`);
              ch.tf = ctf.tf;
              ch.tokenCount = ctf.tokenCount;
              delete ch.embedding;
            }
          }
        }
      }
    }

    this._indexDirty = true;
    if (!_deferSave) this.save();
    return toPublicItem(item);
  }

  delete(id) {
    const before = this.items.length;
    this.items = this.items.filter((x) => x.id !== id && x.parentId !== id);
    const removed = this.items.length !== before;
    if (removed) {
      this._indexDirty = true;
      this.save();
    }
    return removed;
  }

  remove(id) {
    return this.delete(id);
  }

  list(limitOrOpts = {}) {
    const opts =
      typeof limitOrOpts === 'number'
        ? { limit: limitOrOpts }
        : (limitOrOpts && typeof limitOrOpts === 'object' ? limitOrOpts : {});
    const limit = Math.max(1, Number(opts.limit) || 50);
    const kind = opts.kind || null;
    const includeChunks = Boolean(opts.includeChunks || kind === 'chunk');
    const pinnedOnly = Boolean(opts.pinnedOnly);

    const out = [];
    for (const it of this.items) {
      if (!includeChunks && it.isChunk) continue;
      if (kind && kind !== 'chunk' && it.kind !== kind) continue;
      if (kind === 'chunk' && !it.isChunk) continue;
      if (pinnedOnly && !it.pinned) continue;
      out.push(toPublicItem(it));
      if (out.length >= limit) break;
    }
    return out;
  }

  graph({ limit = 32 } = {}) {
    const cap = Math.max(1, Number(limit) || 32);
    const roots = this.items.filter((x) => !x.isChunk).slice(0, cap);
    const nodes = roots.map(({ id, kind, title, tags, pinned, chunkCount, createdAt }) => ({
      id,
      kind,
      title,
      tags: [...(tags || [])],
      pinned: Boolean(pinned),
      chunkCount: chunkCount || 0,
      createdAt,
    }));

    // Build root-level document frequency map for TF-IDF lexical similarity
    const rootDf = new Map();
    const totalRoots = Math.max(1, roots.length);
    for (const r of roots) {
      for (const term of Object.keys(r.tf || {})) {
        rootDf.set(term, (rootDf.get(term) || 0) + 1);
      }
    }

    const tfidfCache = roots.map((r) => {
      const vec = new Map();
      let normSq = 0;
      for (const [term, freq] of Object.entries(r.tf || {})) {
        const df = rootDf.get(term) || 1;
        const idf = Math.log(1 + totalRoots / df);
        const w = (1 + Math.log(freq)) * idf;
        vec.set(term, w);
        normSq += w * w;
      }
      return { vec, norm: Math.sqrt(normSq) };
    });

    const edges = [];
    const seenPairs = new Set();

    for (let i = 0; i < roots.length; i++) {
      const a = roots[i];
      const aTags = new Set(a.tags || []);
      const aVec = tfidfCache[i];

      for (let j = i + 1; j < roots.length; j++) {
        const b = roots[j];
        const pairKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        const sharedTags = (b.tags || []).filter((t) => aTags.has(t));
        const sameKind = a.kind === b.kind;

        let semSim = 0;
        if (isValidEmbedding(a.embedding) && isValidEmbedding(b.embedding) && a.embedding.length === b.embedding.length) {
          semSim = cosineSimilarity(a.embedding, b.embedding);
        }

        let lexSim = 0;
        let topTerm = '';
        let topTermScore = 0;
        const bVec = tfidfCache[j];
        if (aVec.norm > 0 && bVec.norm > 0) {
          let dot = 0;
          for (const [term, wa] of aVec.vec.entries()) {
            const wb = bVec.vec.get(term);
            if (wb) {
              const prod = wa * wb;
              dot += prod;
              if (prod > topTermScore) {
                topTermScore = prod;
                topTerm = term;
              }
            }
          }
          lexSim = dot / (aVec.norm * bVec.norm);
        }

        const hasStructural = sharedTags.length > 0 || sameKind;
        const hasSem = semSim >= 0.35;
        const hasLex = lexSim >= 0.15;

        if (!hasStructural && !hasSem && !hasLex) continue;

        let type = 'kind';
        if (hasStructural && (hasSem || hasLex)) type = 'hybrid';
        else if (hasSem) type = 'semantic';
        else if (hasLex) type = 'lexical';
        else if (sharedTags.length > 0) type = 'tag';

        const weight = Number(
          (
            sharedTags.length +
            (sameKind ? 0.35 : 0) +
            (hasSem ? semSim * 2 : 0) +
            (hasLex ? lexSim * 1.5 : 0)
          ).toFixed(4)
        );
        const label = sharedTags[0] || topTerm || (hasSem ? 'semantic' : a.kind);

        edges.push({
          source: a.id,
          target: b.id,
          weight,
          type,
          label,
          ...(hasLex ? { lexicalSim: Number(lexSim.toFixed(4)) } : {}),
          ...(hasSem ? { semanticSim: Number(semSim.toFixed(4)) } : {}),
        });
      }
    }

    edges.sort((x, y) => y.weight - x.weight);
    const maxEdges = Math.max(60, cap * 3);
    const trimmedEdges = edges.slice(0, maxEdges);

    return {
      nodeCount: nodes.length,
      edgeCount: trimmedEdges.length,
      nodes,
      edges: trimmedEdges,
    };
  }
}

// MAJORIS 2.0 — Persistent Local TF-IDF Semantic Memory Graph (zero dependencies).
// Stores facts, transposed YouTube videos, files, web pages, and conversation traces
// on local disk (~/.majoris/memory.json) with sub-millisecond bilingual EN/FR retrieval.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'are', 'was', 'were', 'what', 'about', 'your',
  'les', 'des', 'une', 'dans', 'pour', 'avec', 'que', 'qui', 'sur', 'pas', 'plus', 'est', 'sont', 'mais', 'tout',
]);

export function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_+#-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

export class MemoryGraph {
  constructor(filePath = null) {
    this.filePath = filePath ?? path.join(os.homedir(), '.majoris', 'memory.json');
    this.items = [];
    this.load();
  }

  load() {
    try {
      if (this.filePath && fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (Array.isArray(raw.items)) this.items = raw.items;
      }
    } catch {
      this.items = [];
    }
  }

  save() {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify({ version: 2, updatedAt: new Date().toISOString(), items: this.items }, null, 2));
    } catch {
      // Non-fatal in read-only sandboxes
    }
  }

  add({ kind = 'note', title = '', content = '', tags = [], meta = {} }) {
    const tokens = tokenize(`${title} ${content} ${tags.join(' ')}`);
    const tf = {};
    for (const t of tokens) tf[t] = (tf[t] || 0) + 1;

    const item = {
      id: `mem_${crypto.randomBytes(4).toString('hex')}`,
      kind,
      title: title || content.slice(0, 64),
      content,
      tags,
      meta,
      tf,
      tokenCount: tokens.length,
      createdAt: new Date().toISOString(),
    };
    this.items.unshift(item);
    if (this.items.length > 1000) this.items.length = 1000;
    this.save();
    return item;
  }

  search(query, limit = 5) {
    const qTokens = tokenize(query);
    if (!qTokens.length || !this.items.length) return this.items.slice(0, limit);

    const N = this.items.length;
    const df = {};
    for (const item of this.items) {
      for (const term of Object.keys(item.tf || {})) df[term] = (df[term] || 0) + 1;
    }

    const scored = this.items.map((item) => {
      let score = 0;
      const denom = Math.max(1, item.tokenCount || 1);
      for (const qt of qTokens) {
        const freq = item.tf?.[qt] || 0;
        if (freq > 0) {
          const idf = Math.log(1 + N / (1 + (df[qt] || 0)));
          score += (freq / denom) * idf;
        }
      }
      // Title match bonus
      const titleLow = (item.title || '').toLowerCase();
      for (const qt of qTokens) if (titleLow.includes(qt)) score += 0.45;
      return { item, score };
    });

    return scored
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((x) => ({ ...x.item, score: Number(x.score.toFixed(4)) }));
  }

  list(limit = 30) {
    return this.items.slice(0, limit).map(({ tf, ...rest }) => rest);
  }

  remove(id) {
    const before = this.items.length;
    this.items = this.items.filter((x) => x.id !== id);
    if (this.items.length !== before) this.save();
    return this.items.length !== before;
  }
}

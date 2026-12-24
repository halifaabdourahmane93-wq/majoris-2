// MAJORIS 2.0 — Milestone M4 Unit Test Suite (Zero External Dependencies, Node.js 22+).
// Covers: web/js/transposer.js, web/js/spatialHud.js, web/js/qr.js, and Hard Constraints HC-01..HC-07.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import * as Transposer from '../web/js/transposer.js';
import * as Spatial from '../web/js/spatialHud.js';
import { encodeQrMatrix, renderQrSvg } from '../web/js/qr.js';

// ============================================================================
// Minimal Zero-Dependency Node.js 22 DOM Stub
// ============================================================================

function parseSimpleSelector(sel) {
  const s = sel.trim();
  const tagMatch = s.match(/^([a-zA-Z0-9_-]+)/);
  const tag = tagMatch ? tagMatch[1].toUpperCase() : null;
  const idMatch = s.match(/#([a-zA-Z0-9_-]+)/);
  const id = idMatch ? idMatch[1] : null;
  const classes = [...s.matchAll(/\.([a-zA-Z0-9_-]+)/g)].map((m) => m[1]);
  const attrs = [...s.matchAll(/\[([a-zA-Z0-9_-]+)(?:=["']?([^"'\]]+)["']?)?\]/g)].map((m) => ({
    name: m[1],
    val: m[2] ?? null,
  }));
  return { tag, id, classes, attrs };
}

function elementMatchesSingle(el, singleSel) {
  const { tag, id, classes, attrs } = parseSimpleSelector(singleSel);
  if (tag && el.tagName !== tag) return false;
  if (id && el.id !== id) return false;
  for (const c of classes) {
    if (!el.classList.contains(c)) return false;
  }
  for (const a of attrs) {
    const actual = el.getAttribute(a.name);
    if (actual === null) return false;
    if (a.val !== null && actual !== a.val) return false;
  }
  return true;
}

function elementMatches(el, selector) {
  const parts = selector.split(',').map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    const tokens = part.split(/\s+/).filter(Boolean);
    if (tokens.length === 1) {
      if (elementMatchesSingle(el, tokens[0])) return true;
    } else if (tokens.length > 1) {
      if (!elementMatchesSingle(el, tokens[tokens.length - 1])) continue;
      let cur = el.parentNode;
      let ti = tokens.length - 2;
      while (cur && ti >= 0) {
        if (elementMatchesSingle(cur, tokens[ti])) ti--;
        cur = cur.parentNode;
      }
      if (ti < 0) return true;
    }
  }
  return false;
}

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.children = [];
    this.attributes = new Map();
    this.style = {
      opacity: '',
      clipPath: '',
      pointerEvents: '',
      transform: '',
      inlineSize: '',
      blockSize: '',
      zIndex: '',
      backgroundColor: '',
    };
    this._classes = new Set();
    this._listeners = new Map();
    this._textContent = '';
    this._innerHTML = '';
    this.value = '';
    this.min = '';
    this.max = '';
    this.type = '';
    this.placeholder = '';
    this.open = false;
    this.src = '';
    this.href = '';
    this.alt = '';
    this.title = '';
    this.target = '';
    this.rel = '';
    this.videoWidth = 0;
    this.videoHeight = 0;
    this.paused = false;

    const self = this;
    this.classList = {
      add(...cls) {
        for (const c of cls) if (c) self._classes.add(c);
      },
      remove(...cls) {
        for (const c of cls) self._classes.delete(c);
      },
      contains(c) {
        return self._classes.has(c);
      },
      toggle(c, force) {
        if (force === undefined) {
          if (self._classes.has(c)) { self._classes.delete(c); return false; }
          self._classes.add(c);
          return true;
        }
        if (force) self._classes.add(c);
        else self._classes.delete(c);
        return Boolean(force);
      },
    };

    this.dataset = new Proxy(
      {},
      {
        get(_t, prop) {
          const attr = 'data-' + String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
          return self.attributes.get(attr);
        },
        set(_t, prop, val) {
          const attr = 'data-' + String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
          self.attributes.set(attr, String(val));
          return true;
        },
      }
    );

    if (this.tagName === 'IFRAME') {
      this.postedMessages = [];
      this.contentWindow = {
        postMessage: (msg, targetOrigin) => {
          this.postedMessages.push({ msg, targetOrigin });
        },
      };
    }

    if (this.tagName === 'CANVAS') {
      this.width = 0;
      this.height = 0;
      this.getContext = () => ({
        drawImage: () => {},
      });
      this.toDataURL = () => 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    }
  }

  get id() {
    return this.attributes.get('id') || '';
  }
  set id(v) {
    this.attributes.set('id', String(v));
  }

  get className() {
    return [...this._classes].join(' ');
  }
  set className(v) {
    this._classes = new Set(String(v || '').split(/\s+/).filter(Boolean));
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this.children.map((c) => c.textContent).join('');
  }
  set textContent(v) {
    this.children = [];
    this._textContent = String(v ?? '');
  }

  get innerHTML() {
    return this._innerHTML;
  }
  set innerHTML(v) {
    this._innerHTML = String(v ?? '');
  }

  get firstChild() {
    return this.children[0] || null;
  }

  setAttribute(name, val) {
    const key = String(name);
    this.attributes.set(key, String(val));
    if (key === 'class') this.className = val;
  }
  getAttribute(name) {
    const k = String(name);
    if (this.attributes.has(k)) return this.attributes.get(k);
    return null;
  }
  removeAttribute(name) {
    this.attributes.delete(String(name));
  }

  append(...nodes) {
    for (const n of nodes) {
      if (n && typeof n === 'object') {
        n.parentNode = this;
        this.children.push(n);
      }
    }
  }
  appendChild(node) {
    this.append(node);
    return node;
  }
  insertBefore(node, ref) {
    node.parentNode = this;
    const idx = this.children.indexOf(ref);
    if (idx >= 0) this.children.splice(idx, 0, node);
    else this.children.push(node);
    return node;
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }

  pause() {
    this.paused = true;
  }

  matches(selector) {
    return elementMatches(this, selector);
  }
  closest(selector) {
    let cur = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelectorAll(selector) {
    const results = [];
    const walk = (node) => {
      for (const ch of node.children) {
        if (ch.matches(selector)) results.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return results;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  addEventListener(type, fn, opts) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
    if (opts && typeof opts === 'object' && opts.signal) {
      opts.signal.addEventListener?.('abort', () => this.removeEventListener(type, fn));
    }
  }
  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }
  dispatchEvent(event) {
    const ev = typeof event === 'string' ? { type: event } : { ...event };
    ev.target = ev.target || this;
    ev.preventDefault = ev.preventDefault || (() => { ev.defaultPrevented = true; });
    const set = this._listeners.get(ev.type);
    if (set) {
      for (const fn of [...set]) fn(ev);
    }
    return !ev.defaultPrevented;
  }
  click() {
    return this.dispatchEvent({ type: 'click', target: this });
  }
}

function createMockDocument({ innerWidth = 1440, innerHeight = 900 } = {}) {
  const winListeners = new Map();
  const mockWindow = {
    innerWidth,
    innerHeight,
    matchMedia: () => ({ matches: false }),
    addEventListener(type, fn, opts) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
      if (opts && typeof opts === 'object' && opts.signal) {
        opts.signal.addEventListener?.('abort', () => this.removeEventListener(type, fn));
      }
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(ev) {
      const set = winListeners.get(ev.type);
      if (set) for (const fn of [...set]) fn(ev);
    },
  };

  const doc = {
    defaultView: mockWindow,
    createElement(tag) {
      return new MockElement(tag, doc);
    },
    getElementById(id) {
      return doc.body.querySelector(`#${id}`);
    },
  };
  doc.head = new MockElement('head', doc);
  doc.body = new MockElement('body', doc);
  const existingLink = doc.createElement('link');
  existingLink.setAttribute('rel', 'stylesheet');
  doc.head.append(existingLink);

  const stage = doc.createElement('div');
  stage.id = 'spatial-stage';
  stage.className = 'spatial-stage';
  doc.body.append(stage);

  return { doc, stage, mockWindow };
}

// ============================================================================
// Suite 1: web/js/transposer.js Exports & Pure Parsers
// ============================================================================

test('Suite 1.1: transposer.js exposes all required contract & backward-compat exports', () => {
  const required = [
    'transposeInput',
    'transposeFile',
    'transposeClipboardEvent',
    'parseCSV',
    'analyzeCodeStructure',
    'compactArtifactForContext',
    // Legacy & helper exports
    'transposeUrl',
    'extractYouTubeId',
    'extractGitHubRepo',
    'extractArxivId',
    'analyzeImageCanvas',
    'captureVisionFrame',
    'captureVideoFrame',
    'parseJpegExif',
    'parseJsonStructure',
    'parseMarkdownOutline',
    'parseArxivAtomXml',
    'extractPdfTextFallback',
    'normalizeArtifact',
  ];
  for (const name of required) {
    assert.equal(typeof Transposer[name], 'function', `Expected export ${name} to be a function`);
  }
});

test('Suite 1.2: parseCSV handles RFC-4180 quotes, escaped "", multiline fields, CRLF, EU semicolon decimals, TSV, and empty input', () => {
  const rfc = 'name,quote,note,val\r\n"Doe, Jane","Say ""Hi""","Line1\nLine2",42\r\n"Smith, Bob","OK","Single",58\r\n';
  const r1 = Transposer.parseCSV(rfc);
  assert.equal(r1.delimiter, ',');
  assert.equal(r1.rowCount, 2);
  assert.equal(r1.colCount, 4);
  assert.deepEqual(r1.rows[0], ['Doe, Jane', 'Say "Hi"', 'Line1\nLine2', '42']);
  assert.equal(r1.columns[3].type, 'number');
  assert.equal(r1.columns[3].min, 42);
  assert.equal(r1.columns[3].max, 58);
  assert.equal(r1.columns[3].mean, 50);

  // EU/FR semicolon CSV with decimal commas & null tokens
  const eu = 'Ville;Temp;Note\nParis;18,5;OK\nLyon;21,5;\nNice;20,0;NA';
  const r2 = Transposer.parseCSV(eu);
  assert.equal(r2.delimiter, ';');
  assert.equal(r2.rowCount, 3);
  assert.equal(r2.columns[1].type, 'number');
  assert.equal(r2.columns[1].min, 18.5);
  assert.equal(r2.columns[1].max, 21.5);
  assert.equal(r2.columns[1].mean, 20);
  assert.equal(r2.columns[1].nullCount, 0);
  assert.equal(r2.columns[2].nullCount, 2);

  // TSV
  const tsv = 'id\tscore\n1\t10\n2\t20\n3\t';
  const r3 = Transposer.parseCSV(tsv);
  assert.equal(r3.delimiter, '\t');
  assert.equal(r3.columns[1].min, 10);
  assert.equal(r3.columns[1].max, 20);
  assert.equal(r3.columns[1].mean, 15);
  assert.equal(r3.columns[1].nullCount, 1);

  // Empty
  const empty = Transposer.parseCSV('   ');
  assert.equal(empty.rowCount, 0);
  assert.equal(empty.colCount, 0);
  assert.deepEqual(empty.headers, []);
  assert.deepEqual(empty.columns, []);
});

test('Suite 1.3: analyzeCodeStructure extracts multi-language symbols while ignoring comments', () => {
  const tsCode = [
    "import { x } from './a.js';",
    'export interface Config { id: string }',
    'export class Engine {',
    '  run() { return 1; }',
    '}',
    'export async function boot() {}',
    'const helper = (a) => a;',
    '// function commentedOut() {}',
    '/* class IgnoredClass {} */',
  ].join('\n');
  const ts = Transposer.analyzeCodeStructure(tsCode, 'engine.ts');
  assert.equal(ts.language, 'typescript');
  assert.equal(ts.lineCount, 9);
  assert.ok(ts.classes.includes('Config') && ts.classes.includes('Engine'));
  assert.ok(!ts.classes.includes('IgnoredClass'));
  assert.ok(ts.functions.includes('run') && ts.functions.includes('boot') && ts.functions.includes('helper'));
  assert.ok(!ts.functions.includes('commentedOut'));
  assert.deepEqual(ts.imports, ['./a.js']);
  assert.ok(ts.exports.includes('Config') && ts.exports.includes('Engine') && ts.exports.includes('boot'));

  const pyCode = [
    'import os',
    'from math import sqrt',
    "__all__ = ['compute']",
    'class Solver:',
    '    def solve(self):',
    '        pass',
    'async def compute(x):',
    '    # def fake(): pass',
    '    return sqrt(x)',
  ].join('\n');
  const py = Transposer.analyzeCodeStructure(pyCode, 'solver.py');
  assert.equal(py.language, 'python');
  assert.deepEqual(py.classes, ['Solver']);
  assert.ok(py.functions.includes('solve') && py.functions.includes('compute'));
  assert.ok(!py.functions.includes('fake'));
  assert.ok(py.imports.includes('os') && py.imports.includes('math'));
  assert.deepEqual(py.exports, ['compute']);

  const rsCode = 'use std::io;\npub struct Core {}\npub async fn start() -> i32 { 0 }';
  const rs = Transposer.analyzeCodeStructure(rsCode, 'main.rs');
  assert.equal(rs.language, 'rust');
  assert.deepEqual(rs.classes, ['Core']);
  assert.deepEqual(rs.functions, ['start']);
  assert.ok(rs.exports.includes('Core') && rs.exports.includes('start'));

  const goCode = 'package main\nimport "fmt"\ntype Server struct {}\nfunc Start() { fmt.Println("ok") }';
  const go = Transposer.analyzeCodeStructure(goCode, 'server.go');
  assert.equal(go.language, 'go');
  assert.deepEqual(go.classes, ['Server']);
  assert.deepEqual(go.functions, ['Start']);
  assert.ok(go.exports.includes('Server') && go.exports.includes('Start'));

  const cppCode = '#include <vector>\nclass Sensor {};\nint readValue(int id) { return id; }';
  const cpp = Transposer.analyzeCodeStructure(cppCode, 'sensor.cpp');
  assert.equal(cpp.language, 'cpp');
  assert.deepEqual(cpp.imports, ['vector']);
  assert.deepEqual(cpp.classes, ['Sensor']);
  assert.deepEqual(cpp.functions, ['readValue']);

  const javaCode = 'import java.util.List;\npublic class Controller {\n  public void execute() {}\n}';
  const java = Transposer.analyzeCodeStructure(javaCode, 'Controller.java');
  assert.equal(java.language, 'java');
  assert.deepEqual(java.classes, ['Controller']);
  assert.deepEqual(java.functions, ['execute']);
  assert.deepEqual(java.exports, ['Controller']);

  const shCode = '#!/usr/bin/env bash\nsource ./env.sh\nexport MAJORIS_PORT=7777\nboot_daemon() {\n  echo ok\n}';
  const sh = Transposer.analyzeCodeStructure(shCode, 'start.sh');
  assert.equal(sh.language, 'shell');
  assert.deepEqual(sh.imports, ['./env.sh']);
  assert.deepEqual(sh.functions, ['boot_daemon']);
  assert.deepEqual(sh.exports, ['MAJORIS_PORT']);
});

test('Suite 1.4: parseJsonStructure, parseMarkdownOutline, and parseJpegExif handle real & edge inputs', () => {
  // JSON
  const j = Transposer.parseJsonStructure(JSON.stringify({ meta: { version: 2 }, items: [{ id: 1 }, { id: 2 }] }));
  assert.equal(j.valid, true);
  assert.equal(j.rootType, 'object');
  assert.equal(j.depth, 3);
  assert.ok(j.keyCount >= 5);
  assert.deepEqual(j.topKeys, ['meta', 'items']);
  assert.equal(j.arrayLengths['$.items'], 2);

  const badJson = Transposer.parseJsonStructure('{ invalid json');
  assert.equal(badJson.valid, false);
  assert.ok(badJson.error.length > 0);

  // Markdown (fenced code block safe)
  const md = [
    '# Heading 1',
    'Intro text with [link](https://example.com).',
    '```python',
    '# comment inside code block must be ignored',
    'print(1)',
    '```',
    '## Heading 2',
  ].join('\n');
  const out = Transposer.parseMarkdownOutline(md);
  assert.equal(out.headings.length, 2);
  assert.equal(out.headings[0].text, 'Heading 1');
  assert.equal(out.headings[1].text, 'Heading 2');
  assert.equal(out.codeBlockCount, 1);
  assert.deepEqual(out.codeLanguages, ['python']);
  assert.equal(out.linkCount, 1);

  // Synthetic valid JPEG with APP1 Exif + little-endian TIFF IFD0 (Make=Canon, Model=EOS R5, Orientation=6)
  const tiff = new Uint8Array(96);
  const tv = new DataView(tiff.buffer);
  tiff[0] = 0x49; tiff[1] = 0x49; // 'II' little-endian
  tv.setUint16(2, 42, true);
  tv.setUint32(4, 8, true); // IFD0 offset = 8
  tv.setUint16(8, 3, true); // 3 entries
  // Entry 0: Make (0x010F), ASCII (2), count=6, offset=50
  tv.setUint16(10, 0x010f, true); tv.setUint16(12, 2, true); tv.setUint32(14, 6, true); tv.setUint32(18, 50, true);
  // Entry 1: Model (0x0110), ASCII (2), count=7, offset=60
  tv.setUint16(22, 0x0110, true); tv.setUint16(24, 2, true); tv.setUint32(26, 7, true); tv.setUint32(30, 60, true);
  // Entry 2: Orientation (0x0112), SHORT (3), count=1, value=6
  tv.setUint16(34, 0x0112, true); tv.setUint16(36, 3, true); tv.setUint32(38, 1, true); tv.setUint16(42, 6, true);
  const enc = new TextEncoder();
  tiff.set(enc.encode('Canon\0'), 50);
  tiff.set(enc.encode('EOS R5\0'), 60);

  const app1Len = 2 + 6 + tiff.length;
  const jpeg = new Uint8Array(2 + 2 + app1Len + 2);
  const jv = new DataView(jpeg.buffer);
  jpeg[0] = 0xff; jpeg[1] = 0xd8; // SOI
  jpeg[2] = 0xff; jpeg[3] = 0xe1; // APP1
  jv.setUint16(4, app1Len, false);
  jpeg.set(enc.encode('Exif\0\0'), 6);
  jpeg.set(tiff, 12);
  jpeg[jpeg.length - 2] = 0xff; jpeg[jpeg.length - 1] = 0xd9; // EOI

  const exif = Transposer.parseJpegExif(jpeg);
  assert.deepEqual(exif, {
    make: 'Canon',
    model: 'EOS R5',
    orientation: 6,
    orientationLabel: 'Rotate 90 CW',
  });
  assert.equal(Transposer.parseJpegExif(new Uint8Array([0xff, 0xd8, 0xff, 0xe1])), null);
});

// ============================================================================
// Suite 2: Multimodal Pipelines, PDF, Clipboard & compactArtifactForContext
// ============================================================================

test('Suite 2.1: YouTube ID extraction, nocookie embedUrl, daemon merge, GitHub & arXiv pipelines', async () => {
  const ytUrls = [
    'https://www.youtube.com/watch?v=TESTVIDEO01',
    'https://www.youtube.com/watch?list=PL123&v=TESTVIDEO01&t=30s',
    'https://youtu.be/TESTVIDEO01?t=10',
    'https://www.youtube.com/shorts/TESTVIDEO01',
    'https://www.youtube-nocookie.com/embed/TESTVIDEO01',
    'https://m.youtube.com/live/TESTVIDEO01',
  ];
  for (const u of ytUrls) {
    assert.equal(Transposer.extractYouTubeId(u), 'TESTVIDEO01', `Failed to parse ${u}`);
  }

  // arXiv Atom XML parser (must read <entry><title>, NOT feed <title>)
  const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <title>ArXiv Query Feed</title>
    <entry>
      <id>http://arxiv.org/abs/2401.12345v1</id>
      <published>2024-01-22T18:00:00Z</published>
      <title>Holographic Spatial Interfaces</title>
      <summary>We present a spatial HUD engine.</summary>
      <author><name>Ada Lovelace</name></author>
      <author><name>Alan Turing</name></author>
      <category term="cs.HC" />
      <link title="pdf" href="https://arxiv.org/pdf/2401.12345v1" />
    </entry>
  </feed>`;
  const ax = Transposer.parseArxivAtomXml(atomXml);
  assert.equal(ax.title, 'Holographic Spatial Interfaces');
  assert.deepEqual(ax.authors, ['Ada Lovelace', 'Alan Turing']);
  assert.equal(ax.published, '2024-01-22');
  assert.deepEqual(ax.categories, ['cs.HC']);

  // Mock fetch for YouTube daemon merge, standalone YouTube, GitHub, and arXiv OpenAlex fallback
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === 'http://127.0.0.1:7777/api/transpose') {
      return new Response(
        JSON.stringify({
          kind: 'youtube',
          ytId: 'TESTVIDEO01',
          title: 'Daemon Video Title',
          author: 'Majoris Lab',
          chapters: [{ time: '02:05', label: 'Architecture' }],
          transcript: 'Full daemon transcript on spatial computing.',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.startsWith('https://www.youtube.com/oembed')) {
      return new Response(
        JSON.stringify({ title: 'Standalone Title', author_name: 'Creator' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u === 'https://api.github.com/repos/org/demo') {
      return new Response(
        JSON.stringify({
          full_name: 'org/demo',
          description: 'Demo repository',
          default_branch: 'main',
          stargazers_count: 120,
          forks_count: 14,
          open_issues_count: 3,
          language: 'JavaScript',
          topics: ['ai', 'hud'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u === 'https://api.github.com/repos/org/demo/contents') {
      return new Response(
        JSON.stringify([{ name: 'src', path: 'src', type: 'dir' }, { name: 'README.md', path: 'README.md', type: 'file', size: 120 }]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.startsWith('https://raw.githubusercontent.com/org/demo/main/README.md')) {
      return new Response('# Demo\nFull README content here.', { status: 200 });
    }
    if (u.startsWith('https://export.arxiv.org/')) {
      throw new TypeError('CORS blocked');
    }
    if (u.startsWith('https://api.openalex.org/works/')) {
      return new Response(
        JSON.stringify({
          display_name: 'OpenAlex Fallback Paper',
          publication_date: '2024-05-01',
          cited_by_count: 42,
          authorships: [{ author: { display_name: 'Grace Hopper' } }],
          abstract_inverted_index: { Spatial: [0], reasoning: [1], rocks: [2] },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('', { status: 404 });
  };

  try {
    const ytDaemon = await Transposer.transposeInput('https://www.youtube.com/watch?v=TESTVIDEO01', {
      daemonUrl: 'http://127.0.0.1:7777',
    });
    assert.equal(ytDaemon.kind, 'youtube');
    assert.equal(ytDaemon.embedUrl, 'https://www.youtube-nocookie.com/embed/TESTVIDEO01?enablejsapi=1&rel=0');
    assert.equal(ytDaemon.chapters[0].seconds, 125);
    assert.match(ytDaemon.transcript, /spatial computing/i);

    const ytSolo = await Transposer.transposeUrl('https://youtu.be/TESTVIDEO01');
    assert.equal(ytSolo.embedUrl, 'https://www.youtube-nocookie.com/embed/TESTVIDEO01?enablejsapi=1&rel=0');
    assert.equal(ytSolo.transcript, '');
    assert.match(ytSolo.summary, /oEmbed/i);

    const gh = await Transposer.transposeInput('https://github.com/org/demo');
    assert.equal(gh.kind, 'github');
    assert.equal(gh.structuredData.github.stars, 120);
    assert.equal(gh.structuredData.github.tree.length, 2);
    assert.match(gh.extractedText, /Full README content here/);

    const arxiv = await Transposer.transposeInput('https://arxiv.org/abs/2401.12345');
    assert.equal(arxiv.kind, 'arxiv');
    assert.equal(arxiv.source, 'openalex-api');
    assert.equal(arxiv.title, 'OpenAlex Fallback Paper');
    assert.match(arxiv.extractedText, /Spatial reasoning rocks/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Suite 2.2: PDF extraction (injected PDF.js + offline fallback + encrypted), binary guard, PNG dimensions, clipboard & compactArtifactForContext', async () => {
  // 1. Injected pdfjsLoader
  let cleanedPages = 0;
  let destroyed = false;
  const mockPdfLoader = async () => ({
    getDocument: () => ({
      promise: Promise.resolve({
        numPages: 2,
        getMetadata: async () => ({ info: { Title: 'Orbital Telemetry', Author: 'MAJORIS Lab' } }),
        getPage: async (p) => ({
          getTextContent: async () => ({
            items: [{ str: `Page ${p} telemetry report`, transform: [1, 0, 0, 1, 0, 700], hasEOL: true }],
          }),
          cleanup: () => { cleanedPages++; },
        }),
        destroy: async () => { destroyed = true; },
      }),
    }),
  });
  const pdfFile = new File([new TextEncoder().encode('%PDF-1.7\n')], 'report.pdf', { type: 'application/pdf' });
  const pdfArt = await Transposer.transposeFile(pdfFile, { pdfjsLoader: mockPdfLoader });
  assert.equal(pdfArt.kind, 'pdf');
  assert.equal(pdfArt.title, 'Orbital Telemetry');
  assert.equal(pdfArt.structuredData.pdfPages.length, 2);
  assert.equal(cleanedPages, 2);
  assert.equal(destroyed, true);
  assert.ok(!pdfArt.extractedText.includes('%PDF-'));

  // 2. Pure-JS offline fallback on uncompressed synthetic PDF (NO %PDF- garbage!)
  const synthPdf = '%PDF-1.4\n1 0 obj << /Type /Pages /Count 1 >> endobj\n2 0 obj << /Title (Test Report) /Author (Ada) >> endobj\n3 0 obj stream\nBT (Hello Majoris PDF) Tj ET\nendstream endobj\n%%EOF';
  const fb = await Transposer.extractPdfTextFallback(new TextEncoder().encode(synthPdf), 'test.pdf');
  assert.equal(fb.title, 'Test Report');
  assert.equal(fb.author, 'Ada');
  assert.equal(fb.pageCount, 1);
  assert.match(fb.extractedText, /Hello Majoris PDF/);
  assert.ok(!fb.extractedText.includes('%PDF-1.4'));
  assert.ok(!fb.extractedText.includes('endobj'));

  // 2b. Encrypted PDF (PasswordException)
  const encPdf = await Transposer.transposeFile(pdfFile, {
    pdfjsLoader: async () => ({
      getDocument: () => ({
        promise: Promise.reject(Object.assign(new Error('No password given'), { name: 'PasswordException' })),
      }),
    }),
  });
  assert.equal(encPdf.kind, 'pdf');
  assert.equal(encPdf.structuredData.pdfMeta.encrypted, true);
  assert.match(encPdf.summary, /encrypted|password/i);

  // 3. Opaque compressed PDF fallback produces honest notice & zero raw binary
  const opaquePdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x00, 0xff, 0xfe])], 'opaque.pdf', { type: 'application/pdf' });
  const opaqueArt = await Transposer.transposeFile(opaquePdf, {
    pdfjsLoader: async () => { throw new Error('CDN offline'); },
  });
  assert.equal(opaqueArt.kind, 'pdf');
  assert.ok(!opaqueArt.extractedText.includes('%PDF-'));
  assert.match(opaqueArt.structuredData.pdfMeta.notice, /Offline fallback/i);

  // 4. Binary file guard
  const binFile = new File([new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x02, 0x01, 0x01])], 'firmware.bin', { type: 'application/octet-stream' });
  const binArt = await Transposer.transposeFile(binFile);
  assert.equal(binArt.kind, 'binary');
  assert.match(binArt.summary, /7F 45 4C 46/);

  // 5. PNG binary dimension sniffer + base64 dataUrl
  const pngBytes = new Uint8Array(24);
  pngBytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const pv = new DataView(pngBytes.buffer);
  pv.setUint32(16, 640, false);
  pv.setUint32(20, 480, false);
  const pngFile = new File([pngBytes], 'frame.png', { type: 'image/png' });
  const imgArt = await Transposer.transposeFile(pngFile);
  assert.equal(imgArt.kind, 'image');
  assert.equal(imgArt.width, 640);
  assert.equal(imgArt.height, 480);
  assert.ok(imgArt.dataUrl.startsWith('data:image/png;base64,'));

  // 6. Clipboard transposer (CSV text + image file + empty)
  const clipCsv = await Transposer.transposeClipboardEvent({
    files: [],
    getData: (t) => (t === 'text/plain' ? 'a,b\n1,2\n3,4' : ''),
  });
  assert.equal(clipCsv.kind, 'csv');
  assert.equal(clipCsv.structuredData.csv.rowCount, 2);

  const clipImg = await Transposer.transposeClipboardEvent({
    files: [pngFile],
    getData: () => '',
  });
  assert.equal(clipImg.kind, 'image');
  assert.equal(clipImg.source, 'clipboard');

  assert.equal(await Transposer.transposeClipboardEvent({ files: [], getData: () => '' }), null);

  // 7. compactArtifactForContext — zero silent drops & zero megabyte base64 bloat
  const bigImg = {
    ...imgArt,
    dataUrl: 'data:image/png;base64,' + 'A'.repeat(200_000),
    structuredData: {
      ...imgArt.structuredData,
      palette: [{ hex: '#00e5ff', ratio: 0.6 }],
      exif: { make: 'Canon', model: 'EOS R5', iso: 400 },
    },
  };
  const compactImg = Transposer.compactArtifactForContext(bigImg);
  assert.equal(compactImg.dataUrl, undefined);
  assert.equal(compactImg.structuredSummary.image.hasImageData, true);
  assert.equal(compactImg.structuredSummary.image.width, 640);
  assert.deepEqual(compactImg.structuredSummary.image.palette, ['#00e5ff']);
  assert.equal(compactImg.structuredSummary.image.exif.make, 'Canon');
  assert.ok(JSON.stringify(compactImg).length < 4000);

  const compactCsv = Transposer.compactArtifactForContext(clipCsv);
  assert.equal(compactCsv.structuredSummary.csv.rowCount, 2);
  assert.equal(compactCsv.structuredSummary.csv.columns[0].min, 1);
  assert.match(compactCsv.contextText, /CSV STATS/);

  const compactPdf = Transposer.compactArtifactForContext(pdfArt);
  assert.equal(compactPdf.structuredSummary.pdf.pageCount, 2);
  assert.equal(compactPdf.structuredSummary.pdf.pdfPages.length, 2);

  const codeArt = await Transposer.transposeInput('export class Core { boot() {} }');
  const compactCode = Transposer.compactArtifactForContext(codeArt);
  assert.ok(compactCode.structuredSummary.code.classes.includes('Core'));
  assert.ok(compactCode.structuredSummary.code.functions.includes('boot'));

  const compactYt = Transposer.compactArtifactForContext({
    kind: 'youtube',
    ytId: 'TESTVIDEO01',
    url: 'https://www.youtube.com/watch?v=TESTVIDEO01',
    title: 'Orbit Video',
    chapters: [{ time: '01:00', seconds: 60, label: 'Launch' }],
    transcript: 'Telemetry confirmed nominal.',
  });
  assert.equal(compactYt.url, 'https://www.youtube.com/watch?v=TESTVIDEO01');
  assert.equal(compactYt.chapters.length, 1);
  assert.match(compactYt.transcript, /Telemetry confirmed/);

  const compactGh = Transposer.compactArtifactForContext({
    kind: 'github',
    url: 'https://github.com/org/demo',
    title: 'org/demo',
    structuredData: {
      github: { fullName: 'org/demo', branch: 'main', stars: 99, forks: 12, issues: 1, language: 'JS', tree: [{ path: 'index.js' }] },
    },
  });
  assert.equal(compactGh.structuredSummary.github.stars, 99);
  assert.deepEqual(compactGh.structuredSummary.github.tree, ['index.js']);
});

// ============================================================================
// Suite 3: web/js/spatialHud.js Security Sanitizers & Pure Physics
// ============================================================================

test('Suite 3.1: esc, sanitizeUrl, and sanitizeCssColor block all XSS & URL injection vectors', () => {
  assert.equal(
    Spatial.esc('<img src=x onerror="alert(1)">\'&'),
    '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;'
  );

  const badUrls = [
    'javascript:alert(1)',
    '  JaVa\tScRiPt:alert(1)',
    'vbscript:msgbox(1)',
    'data:text/html,<script>alert(1)</script>',
    'data:image/svg+xml;base64,PHN2Zy8+',
    'blob:javascript:alert(1)',
    'file:///etc/passwd',
  ];
  for (const u of badUrls) {
    assert.equal(Spatial.sanitizeUrl(u, { allowData: true, allowBlob: true }), '', `Should reject ${u}`);
  }

  assert.equal(Spatial.sanitizeUrl('https://example.com/a'), 'https://example.com/a');
  assert.equal(Spatial.sanitizeUrl('http://127.0.0.1:7777/'), 'http://127.0.0.1:7777/');
  const realBlobUrl = URL.createObjectURL(new Blob(['x']));
  try {
    assert.equal(Spatial.sanitizeUrl(realBlobUrl, { allowBlob: true }), realBlobUrl);
  } finally {
    URL.revokeObjectURL(realBlobUrl);
  }
  assert.equal(Spatial.sanitizeUrl('blob:https://example.com/123', { allowBlob: true }), 'blob:https://example.com/123');
  assert.equal(
    Spatial.sanitizeUrl('data:image/png;base64,iVBORw0KGgo=', { allowData: true }),
    'data:image/png;base64,iVBORw0KGgo='
  );
  assert.equal(Spatial.sanitizeUrl('data:image/png;base64,iVBORw0KGgo=', { allowData: false }), '');

  assert.equal(Spatial.sanitizeCssColor('#00e5ff'), '#00e5ff');
  assert.equal(Spatial.sanitizeCssColor('rgb(0, 229, 255)'), 'rgb(0, 229, 255)');
  assert.equal(Spatial.sanitizeCssColor('red; background-image: url(javascript:alert(1))'), '');
  assert.equal(Spatial.sanitizeCssColor('rgb(999, 0, 0)'), '');
});

test('Suite 3.2: Pinch/rotate clamping, angle wraparound, inertia decay, spawn collision avoidance & peel math', () => {
  // Angle wraparound from -179 deg to +179 deg => -2 deg delta (NOT +358 deg jump!)
  const start = {
    dist: 100,
    angle: (-179 * Math.PI) / 180,
    midX: 200,
    midY: 200,
    scale: 1,
    rotation: 0,
    x: 100,
    y: 100,
  };
  const rad = (179 * Math.PI) / 180;
  const p1 = { x: 200 - 50 * Math.cos(rad), y: 200 - 50 * Math.sin(rad) };
  const p2 = { x: 200 + 50 * Math.cos(rad), y: 200 + 50 * Math.sin(rad) };
  const res = Spatial.computePinchRotate(start, p1, p2);
  assert.ok(Math.abs(res.rotation - -2) < 0.2, `Expected ~ -2 deg, got ${res.rotation}`);

  // Scale & rotation strict clamping [0.65, 1.6] and [-25, 25]
  const clampedHigh = Spatial.clampTransform({ scale: 4.2, rotation: 88 });
  assert.deepEqual(clampedHigh, { scale: 1.6, rotation: 25 });
  const clampedLow = Spatial.clampTransform({ scale: 0.1, rotation: -90 });
  assert.deepEqual(clampedLow, { scale: 0.65, rotation: -25 });

  // Flick inertia decays monotonically and clamps to viewport
  let st = { x: 120, y: 120, vx: 1.5, vy: 0.4 };
  let prevSpeed = Math.hypot(st.vx, st.vy);
  for (let i = 0; i < 10; i++) {
    st = Spatial.stepInertia(st, 16, { winW: 368, winH: 360, viewportW: 1440, viewportH: 900 });
    const speed = Math.hypot(st.vx, st.vy);
    assert.ok(speed < prevSpeed, 'Inertia velocity must decay monotonically');
    prevSpeed = speed;
  }

  // Desktop collision-aware spawn yields 3 distinct non-stacking positions
  const placed = [];
  for (let i = 0; i < 3; i++) {
    const pos = Spatial.computeSpawnPosition({
      viewportW: 1440,
      viewportH: 900,
      existingRects: placed,
      spawnIndex: i,
    });
    for (const prev of placed) {
      assert.ok(Math.hypot(pos.x - prev.x, pos.y - prev.y) >= 26, 'Windows must not stack on identical coordinates');
    }
    placed.push(pos);
  }

  // Mobile full-width docking
  const mob = Spatial.computeSpawnPosition({ viewportW: 390, viewportH: 844, spawnIndex: 0 });
  assert.equal(mob.docked, 'mobile');
  assert.equal(mob.x, 10);
  assert.equal(mob.width, 370);

  // Peel styles
  const p15 = Spatial.computePeelStyles(15, 'fade');
  assert.equal(p15.xrayOpacity, '1');
  assert.equal(p15.mediaOpacity, '0.15');
  assert.equal(p15.mediaPointerEvents, 'none');

  const p80 = Spatial.computePeelStyles(80, 'fade');
  assert.equal(p80.xrayOpacity, '1');
  assert.equal(p80.mediaOpacity, '0.8');
  assert.equal(p80.mediaPointerEvents, 'auto');

  const wipe40 = Spatial.computePeelStyles(40, 'curtain');
  assert.equal(wipe40.xrayOpacity, '1');
  assert.equal(wipe40.mediaClipPath, 'inset(0 0 60% 0)');
  assert.equal(wipe40.mediaPointerEvents, 'auto');
});

// ============================================================================
// Suite 4: SpatialHud DOM Integration, Dual-Layer X-Ray Peel & Lifecycle Hygiene
// ============================================================================

test('Suite 4.1: True Dual-Layer X-Ray Peel, YouTube postMessage seekTo, CSV sort/filter, JSON tree, PDF switcher & XSS safety', () => {
  assert.strictEqual(Spatial.SpatialStage, Spatial.SpatialHud);

  const { doc, stage } = createMockDocument({ innerWidth: 1440, innerHeight: 900 });
  const tethers = [];
  const hud = new Spatial.SpatialHud({
    stageEl: stage,
    onTetherUpdate: (t) => tethers.push(t),
  });

  // Stage boots 100% empty before spawn()
  assert.equal(stage.children.length, 0);
  // Scoped style prepended to head BEFORE existing stylesheet link, with ZERO !important
  const styleEl = doc.head.querySelector('style[data-majoris-spatial]');
  assert.ok(styleEl);
  assert.strictEqual(doc.head.firstChild, styleEl);
  assert.ok(!/!important/i.test(styleEl.textContent));

  // 1. YouTube artifact — Dual-Layer X-Ray Peel & chapter postMessage
  const ytId = hud.spawn({
    kind: 'youtube',
    ytId: 'TESTVIDEO01',
    title: 'Spatial Physics Demo',
    chapters: [
      { time: '00:00', seconds: 0, label: 'Intro' },
      { time: '02:05', seconds: 125, label: 'Deep Dive' },
    ],
  });
  const ytWin = stage.querySelector(`[data-holo-id="${ytId}"]`);
  const xrayLayer = ytWin.querySelector('.holo-xray-layer');
  const mediaLayer = ytWin.querySelector('.holo-media-layer');
  const slider = ytWin.querySelector('.holo-peel-slider');
  const modeBtn = ytWin.querySelector('.holo-peel-mode');

  assert.ok(xrayLayer && mediaLayer);
  for (const val of [15, 0, 50, 80, 100]) {
    slider.value = String(val);
    slider.dispatchEvent({ type: 'input', target: slider });
    assert.equal(ytWin.style.opacity, '', '.holo-win.style.opacity must NEVER be modified');
    assert.equal(xrayLayer.style.opacity, '1', '.holo-xray-layer.style.opacity must ALWAYS be 1');
    assert.equal(mediaLayer.style.pointerEvents, val <= 20 ? 'none' : 'auto');
  }
  // Toggle FADE -> WIPE
  modeBtn.click();
  assert.equal(modeBtn.textContent, 'WIPE');
  slider.value = '40';
  slider.dispatchEvent({ type: 'input', target: slider });
  assert.equal(mediaLayer.style.clipPath, 'inset(0 0 60% 0)');
  assert.equal(xrayLayer.style.opacity, '1');

  // Click second chapter button -> verifies postMessage seekTo(125, true)
  const chapterBtns = ytWin.querySelectorAll('.holo-chapter-btn');
  assert.equal(chapterBtns.length, 2);
  chapterBtns[1].click();
  const iframe = ytWin.querySelector('iframe');
  assert.equal(iframe.postedMessages.length, 1);
  assert.equal(iframe.postedMessages[0].targetOrigin, 'https://www.youtube-nocookie.com');
  assert.deepEqual(JSON.parse(iframe.postedMessages[0].msg), {
    event: 'command',
    func: 'seekTo',
    args: [125, true],
  });

  // 2. Interactive CSV filter & numeric sort
  const csvId = hud.spawn({
    kind: 'csv',
    title: 'metrics.csv',
    structuredData: {
      csv: {
        headers: ['Name', 'Score'],
        previewRows: [
          ['Beta', '100'],
          ['Alpha', '25'],
          ['Gamma', '50'],
        ],
        columns: [
          { name: 'Name', type: 'string', min: null, max: null, mean: null },
          { name: 'Score', type: 'number', min: 25, max: 100, mean: 58.33 },
        ],
      },
    },
  });
  const csvWin = stage.querySelector(`[data-holo-id="${csvId}"]`);
  assert.equal(csvWin.querySelector('.holo-media-layer').style.pointerEvents, 'none', 'Data-first CSV spawns peeled to 0%');
  const scoreHeader = csvWin.querySelectorAll('th')[1];
  scoreHeader.click(); // asc numeric: 25, 50, 100
  let rows = csvWin.querySelectorAll('tbody tr');
  assert.equal(rows[0].querySelectorAll('td')[1].textContent, '25');
  scoreHeader.click(); // desc numeric: 100, 50, 25
  rows = csvWin.querySelectorAll('tbody tr');
  assert.equal(rows[0].querySelectorAll('td')[1].textContent, '100');

  const searchInput = csvWin.querySelector('.holo-csv-search');
  searchInput.value = 'gamma';
  searchInput.dispatchEvent({ type: 'input', target: searchInput });
  assert.equal(csvWin.querySelectorAll('tbody tr').length, 1);

  // 3. JSON <details> tree & PDF page switcher
  const jsonId = hud.spawn({
    kind: 'json',
    title: 'config.json',
    structuredData: { json: { valid: true, rootType: 'object', tree: { a: { b: 1 }, list: [10, 20] } } },
  });
  assert.ok(stage.querySelector(`[data-holo-id="${jsonId}"]`).querySelectorAll('details').length >= 2);

  const pdfId = hud.spawn({
    kind: 'pdf',
    title: 'manual.pdf',
    structuredData: {
      pdfPages: [
        { page: 1, text: 'Alpha page one' },
        { page: 2, text: 'Beta page two' },
      ],
    },
  });
  const pdfWin = stage.querySelector(`[data-holo-id="${pdfId}"]`);
  assert.equal(pdfWin.querySelector('.holo-pdf-text').textContent, 'Alpha page one');
  pdfWin.querySelector('.holo-pdf-next').click();
  assert.equal(pdfWin.querySelector('.holo-pdf-text').textContent, 'Beta page two');

  // 4. Malicious XSS & URL payload neutralization
  const xssId = hud.spawn({
    kind: 'image" onclick="alert(1)',
    title: '<img src=x onerror=alert(1)>',
    url: 'javascript:alert(1)',
    dataUrl: 'data:text/html,<script>alert(1)</script>',
    mediaUrl: 'javascript:void(0)',
    palette: ['red; background:url(javascript:alert(1))', '#00e5ff'],
  });
  const xssWin = stage.querySelector(`[data-holo-id="${xssId}"]`);
  assert.equal(xssWin.querySelector('a.holo-ext-link'), null);
  assert.equal(xssWin.querySelector('img'), null);
  const swatchDots = xssWin.querySelectorAll('.holo-swatch-dot');
  assert.equal(swatchDots.length, 1);
  assert.equal(swatchDots[0].style.backgroundColor, '#00e5ff');
});

test('Suite 4.2: Lifecycle hygiene — URL.revokeObjectURL called once per blob on closeWindow/closeAll, window controls & frame capture', () => {
  const { stage } = createMockDocument({ innerWidth: 1440, innerHeight: 900 });
  const closed = [];
  const focused = [];
  const tethers = [];
  const captured = [];

  const hud = new Spatial.SpatialHud({
    stageEl: stage,
    onClose: (item, id) => closed.push({ item, id }),
    onFocus: (item) => focused.push(item),
    onTetherUpdate: (t) => tethers.push(t),
    onFrameCapture: (dataUrl) => captured.push(dataUrl),
  });

  const blob1 = URL.createObjectURL(new Blob(['video-bytes-1']));
  const blob2 = URL.createObjectURL(new Blob(['video-bytes-2']));
  const revoked = [];
  const origRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = (u) => {
    revoked.push(u);
    origRevoke(u);
  };

  try {
    const id1 = hud.spawn({ kind: 'video', title: 'clip1.mp4', mediaUrl: blob1 });
    const id2 = hud.spawn({ kind: 'audio', title: 'track.mp3', mediaUrl: blob2 });
    const id3 = hud.spawn({ kind: 'video', title: 'remote.mp4', mediaUrl: 'https://example.com/v.mp4' });

    // Window controls: dock, pin, minimize, maximize, reset, video frame capture
    assert.equal(hud.dockWindow(id1, 'left'), true);
    assert.equal(hud.dockWindow(id1, 'left'), true); // toggle restore
    assert.equal(hud.togglePin(id1), true);
    assert.equal(hud.toggleMinimize(id1), true);
    assert.equal(hud.toggleMaximize(id1), true);
    assert.equal(hud.resetWindowTransform(id1), true);

    const vidEl = stage.querySelector(`[data-holo-id="${id1}"] video`);
    vidEl.videoWidth = 1280;
    vidEl.videoHeight = 720;
    const frameUrl = hud.captureVideoFrame(id1);
    assert.ok(frameUrl && frameUrl.startsWith('data:image/jpeg;base64,'));
    assert.equal(captured.length, 1);

    // Close id1 -> revokes blob1 exactly once & pauses video
    hud.closeWindow(id1);
    assert.equal(vidEl.paused, true);
    assert.deepEqual(revoked, [blob1]);
    assert.equal(closed.length, 1);
    assert.equal(closed[0].id, id1);

    // Close remaining via closeAll -> revokes blob2, NEVER revokes https:// URL
    hud.closeAll();
    assert.deepEqual(revoked, [blob1, blob2]);
    assert.equal(stage.children.length, 0);
    assert.equal(hud.getActiveItem(), null);
    assert.equal(tethers[tethers.length - 1].active, false);
    assert.equal(focused[focused.length - 1], null);

    // Legacy SpatialStage dual-contract compatibility (host, arcCore, onFocusItem, onAskItem, spawnProjection)
    const legacyTethers = [];
    const asked = [];
    const legacyStage = new Spatial.SpatialStage({
      host: stage,
      arcCore: { setDragTether: (x, y, active) => legacyTethers.push({ x, y, active }) },
      onFocusItem: () => {},
      onAskItem: (item) => asked.push(item),
    });
    const legId = legacyStage.spawnProjection({ kind: 'code', title: 'legacy.js', excerpt: 'const x = 1;' }, { xrayOpen: true });
    const legWin = stage.querySelector(`[data-holo-id="${legId}"]`);
    legWin.querySelector('.holo-ask-btn').click();
    assert.equal(asked.length, 1);
    assert.equal(asked[0].title, 'legacy.js');
    assert.ok(legacyTethers.length >= 1);
    legacyStage.closeAll();
  } finally {
    URL.revokeObjectURL = origRevoke;
  }
});

// ============================================================================
// Suite 5: Independent ISO/IEC 18004 QR Decoder & GF(256) RS Syndrome Verifier
// ============================================================================

function verifyAndDecodeQr(qrResult) {
  const { version, size, ecc, mask, matrix } = qrResult;
  assert.equal(size, 4 * version + 17);
  assert.equal(matrix.length, size);
  for (const row of matrix) assert.equal(row.length, size);

  // 1. Verify all 3 finder patterns + white separators
  const checkFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const expected =
          inBox && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4))
            ? 1
            : 0;
        assert.equal(matrix[r][c], expected, `Finder mismatch at (${r},${c})`);
      }
    }
  };
  checkFinder(0, 0);
  checkFinder(0, size - 7);
  checkFinder(size - 7, 0);

  // 2. Verify timing patterns & dark module
  for (let i = 8; i <= size - 9; i++) {
    assert.equal(matrix[6][i], i % 2 === 0 ? 1 : 0, `Horizontal timing mismatch at col ${i}`);
    assert.equal(matrix[i][6], i % 2 === 0 ? 1 : 0, `Vertical timing mismatch at row ${i}`);
  }
  assert.equal(matrix[4 * version + 9][8], 1, 'Dark module must be 1');

  // 3. Read & verify BOTH copies of BCH(15,5) format info
  const fmtCoords1 = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  const fmtCoords2 = [
    [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
    [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
  ];
  let fmt1 = 0;
  let fmt2 = 0;
  for (let i = 0; i < 15; i++) {
    fmt1 = (fmt1 << 1) | matrix[fmtCoords1[i][0]][fmtCoords1[i][1]];
    fmt2 = (fmt2 << 1) | matrix[fmtCoords2[i][0]][fmtCoords2[i][1]];
  }
  assert.equal(fmt1, fmt2, 'Format info Copy 1 and Copy 2 must match identically');
  const unmaskedFmt = fmt1 ^ 0x5412;
  let fmtRem = unmaskedFmt;
  for (let i = 14; i >= 10; i--) {
    if ((fmtRem >>> i) & 1) fmtRem ^= 0x537 << (i - 10);
  }
  assert.equal(fmtRem, 0, 'Format info BCH(15,5) remainder must be 0');
  const decodedMask = (unmaskedFmt >>> 10) & 7;
  const decodedEcBits = (unmaskedFmt >>> 13) & 3;
  assert.equal(decodedMask, mask);
  assert.equal({ 1: 'L', 0: 'M', 3: 'Q', 2: 'H' }[decodedEcBits], ecc);

  // 4. Verify BCH(18,6) version info for V7..V10
  if (version >= 7) {
    let v1 = 0;
    let v2 = 0;
    for (let i = 17; i >= 0; i--) {
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      v1 = (v1 << 1) | matrix[a][b];
      v2 = (v2 << 1) | matrix[b][a];
    }
    assert.equal(v1, v2, 'Version info top-right and bottom-left must match');
    let vRem = v1;
    for (let i = 17; i >= 12; i--) {
      if ((vRem >>> i) & 1) vRem ^= 0x1f25 << (i - 12);
    }
    assert.equal(vRem, 0, 'Version info BCH(18,6) remainder must be 0');
    assert.equal(v1 >>> 12, version);
  }

  // 5. Reconstruct function-module mask and verify alignment patterns
  const ALIGN = {
    1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30],
    6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
  };
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
  const markRect = (r0, c0, r1, c1) => {
    for (let r = Math.max(0, r0); r <= Math.min(size - 1, r1); r++) {
      for (let c = Math.max(0, c0); c <= Math.min(size - 1, c1); c++) isFunc[r][c] = 1;
    }
  };
  markRect(0, 0, 8, 8);
  markRect(0, size - 8, 8, size - 1);
  markRect(size - 8, 0, size - 1, 8);
  for (let i = 0; i < size; i++) { isFunc[6][i] = 1; isFunc[i][6] = 1; }
  for (const r of ALIGN[version]) {
    for (const c of ALIGN[version]) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const expected = Math.max(Math.abs(dr), Math.abs(dc)) === 1 ? 0 : 1;
          assert.equal(matrix[r + dr][c + dc], expected, `Alignment pattern mismatch at (${r + dr},${c + dc})`);
          isFunc[r + dr][c + dc] = 1;
        }
      }
    }
  }
  if (version >= 7) {
    markRect(0, size - 11, 5, size - 9);
    markRect(size - 11, 0, size - 9, 5);
  }

  // 6. Unmask & read zigzag bitstream
  const MASKS = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];
  const rawBits = [];
  let col = size - 1;
  let upward = true;
  while (col > 0) {
    if (col === 6) col = 5;
    for (let i = 0; i < size; i++) {
      const r = upward ? size - 1 - i : i;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (!isFunc[r][c]) {
          rawBits.push(MASKS[mask](r, c) ? matrix[r][c] ^ 1 : matrix[r][c]);
        }
      }
    }
    upward = !upward;
    col -= 2;
  }

  // Pack bits into codewords
  const TABLE = {
    M: [null, [26, 10, 1, 16, 0, 0], [44, 16, 1, 28, 0, 0], [70, 26, 1, 44, 0, 0], [100, 18, 2, 32, 0, 0], [134, 24, 2, 43, 0, 0], [172, 16, 4, 27, 0, 0], [196, 18, 4, 31, 0, 0], [242, 22, 2, 38, 2, 39], [292, 22, 3, 36, 2, 37], [346, 26, 4, 43, 1, 44]],
    L: [null, [26, 7, 1, 19, 0, 0], [44, 10, 1, 34, 0, 0], [70, 15, 1, 55, 0, 0], [100, 20, 1, 80, 0, 0], [134, 26, 1, 108, 0, 0], [172, 18, 2, 68, 0, 0], [196, 20, 2, 78, 0, 0], [242, 24, 2, 97, 0, 0], [292, 30, 2, 116, 0, 0], [346, 18, 2, 68, 2, 69]],
    Q: [null, [26, 13, 1, 13, 0, 0], [44, 22, 1, 22, 0, 0], [70, 18, 2, 17, 0, 0], [100, 26, 2, 24, 0, 0], [134, 18, 2, 15, 2, 16], [172, 24, 4, 19, 0, 0], [196, 18, 2, 14, 4, 15], [242, 22, 4, 18, 2, 19], [292, 20, 4, 16, 4, 17], [346, 24, 6, 19, 2, 20]],
    H: [null, [26, 17, 1, 9, 0, 0], [44, 28, 1, 16, 0, 0], [70, 22, 2, 13, 0, 0], [100, 16, 4, 9, 0, 0], [134, 22, 2, 11, 2, 12], [172, 28, 4, 15, 0, 0], [196, 26, 4, 13, 1, 14], [242, 26, 4, 14, 2, 15], [292, 24, 4, 12, 4, 13], [346, 28, 6, 15, 2, 16]],
  };
  const [totalCw, ecLen, g1B, g1D, g2B, g2D] = TABLE[ecc][version];
  const cw = new Uint8Array(totalCw);
  for (let i = 0; i < totalCw; i++) {
    let v = 0;
    for (let k = 0; k < 8; k++) v = (v << 1) | rawBits[i * 8 + k];
    cw[i] = v;
  }

  // De-interleave blocks
  const blocks = [];
  for (let i = 0; i < g1B; i++) blocks.push({ data: new Uint8Array(g1D), ec: new Uint8Array(ecLen) });
  for (let i = 0; i < g2B; i++) blocks.push({ data: new Uint8Array(g2D), ec: new Uint8Array(ecLen) });
  let idx = 0;
  for (let colIdx = 0; colIdx < Math.max(g1D, g2D); colIdx++) {
    for (const blk of blocks) {
      if (colIdx < blk.data.length) blk.data[colIdx] = cw[idx++];
    }
  }
  for (let colIdx = 0; colIdx < ecLen; colIdx++) {
    for (const blk of blocks) blk.ec[colIdx] = cw[idx++];
  }

  // 7. GF(256) Reed-Solomon syndrome check for EVERY block (must be identically 0!)
  const exp = new Uint8Array(512);
  const log = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) {
    exp[i] = x;
    log[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) exp[i] = exp[i - 255];
  const mul = (a, b) => (a === 0 || b === 0 ? 0 : exp[log[a] + log[b]]);

  for (let bi = 0; bi < blocks.length; bi++) {
    const poly = new Uint8Array(blocks[bi].data.length + blocks[bi].ec.length);
    poly.set(blocks[bi].data, 0);
    poly.set(blocks[bi].ec, blocks[bi].data.length);
    for (let rootIdx = 0; rootIdx < ecLen; rootIdx++) {
      const root = exp[rootIdx];
      let evalVal = 0;
      for (let p = 0; p < poly.length; p++) {
        evalVal = mul(evalVal, root) ^ poly[p];
      }
      assert.equal(evalVal, 0, `RS syndrome non-zero for V${version}-${ecc} block ${bi} root ${rootIdx}`);
    }
  }

  // 8. Reassemble data bitstream & decode Byte-mode UTF-8 payload
  const dataBits = [];
  for (const blk of blocks) {
    for (const b of blk.data) {
      for (let k = 7; k >= 0; k--) dataBits.push((b >>> k) & 1);
    }
  }
  let bp = 0;
  const readBits = (n) => {
    let val = 0;
    for (let i = 0; i < n; i++) val = (val << 1) | dataBits[bp++];
    return val;
  };
  assert.equal(readBits(4), 0b0100, 'Expected Byte mode indicator 0100');
  const charCount = readBits(version >= 10 ? 16 : 8);
  const decodedBytes = new Uint8Array(charCount);
  for (let i = 0; i < charCount; i++) decodedBytes[i] = readBits(8);
  return new TextDecoder().decode(decodedBytes);
}

test('Suite 5: qr.js produces mathematically valid ISO/IEC 18004 V1-V10 matrices with zero RS syndrome and exact UTF-8 round-trip', () => {
  const lanPairingUrl =
    'https://halifaabdourahmane93-wq.github.io/majoris-2/#pair=' +
    encodeURIComponent('http://192.168.1.42:7777') +
    '&token=a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718';

  const cases = [
    { text: 'MAJORIS', ecc: 'M', expectVer: 1 },
    { text: 'MAJORIS 2.0 — café', ecc: 'M', expectVer: 2 },
    { text: 'A'.repeat(42), ecc: 'M', expectVer: 3 },
    { text: 'B'.repeat(62), ecc: 'M', expectVer: 4 },
    { text: 'C'.repeat(84), ecc: 'M', expectVer: 5 },
    { text: 'D'.repeat(106), ecc: 'M', expectVer: 6 },
    { text: 'E'.repeat(118), ecc: 'M', expectVer: 7 }, // Tests BCH(18,6) version info
    { text: lanPairingUrl, ecc: 'M', expectVer: 8 },  // Real LAN pairing URL + uneven multi-block
    { text: 'F'.repeat(175), ecc: 'M', expectVer: 9 },
    { text: 'G'.repeat(210), ecc: 'M', expectVer: 10 }, // Tests V10 16-bit byte count indicator!
    { text: 'H'.repeat(271), ecc: 'L', expectVer: 10 },
    { text: 'I'.repeat(151), ecc: 'Q', expectVer: 10 },
    { text: 'J'.repeat(119), ecc: 'H', expectVer: 10 },
  ];

  for (const tc of cases) {
    const qr = encodeQrMatrix(tc.text, { ecc: tc.ecc });
    assert.equal(qr.version, tc.expectVer, `Expected V${tc.expectVer}-${tc.ecc} for length ${tc.text.length}`);
    const decoded = verifyAndDecodeQr(qr);
    assert.equal(decoded, tc.text, `Round-trip decode failed for V${tc.expectVer}-${tc.ecc}`);
  }
});

// ============================================================================
// Suite 6: qr.js SVG Rendering, XSS Sanitization & Error Handling
// ============================================================================

test('Suite 6: renderQrSvg generates clean sanitized SVG and throws RangeError on invalid/oversize inputs', () => {
  const svg = renderQrSvg('https://halifaabdourahmane93-wq.github.io/majoris-2/#pair=http%3A%2F%2F192.168.1.5%3A7777', {
    size: 200,
    fg: '#00e5ff',
    bg: '#01070f',
    title: 'LAN Pairing QR',
  });
  assert.ok(svg.startsWith('<svg '));
  assert.ok(svg.endsWith('</svg>'));
  assert.match(svg, /role="img"/);
  assert.match(svg, /width="200" height="200"/);
  assert.match(svg, /<title>LAN Pairing QR<\/title>/);
  assert.match(svg, /<path fill="#00e5ff" d="M/);

  // XSS neutralization on fg, bg, and title
  const xssSvg = renderQrSvg('MAJORIS', {
    fg: 'red" onload="alert(1)',
    bg: 'url(javascript:alert(1))',
    title: '<script>alert(1)</script>',
  });
  assert.ok(!xssSvg.includes('onload='));
  assert.ok(!xssSvg.includes('javascript:'));
  assert.ok(!xssSvg.includes('<script>'));
  assert.match(xssSvg, /fill="#00e5ff"/);
  assert.match(xssSvg, /fill="#01070f"/);

  // Error handling
  assert.throws(() => encodeQrMatrix(''), RangeError);
  assert.throws(() => encodeQrMatrix(null), RangeError);
  assert.throws(() => encodeQrMatrix('hello', { ecc: 'Z' }), RangeError);
  assert.throws(() => encodeQrMatrix('X'.repeat(214), { ecc: 'M' }), RangeError);
  assert.throws(() => encodeQrMatrix('X'.repeat(272), { ecc: 'L' }), RangeError);
});

// ============================================================================
// Suite 7: Hard-Constraint Static Lints (HC-01..HC-04, HC-07)
// ============================================================================

test('Suite 7: M4 files pass all hard constraints (zero legacy terms, zero hardcoded YT IDs, zero emojis, zero eval/Function, zero !important)', () => {
  // Dynamically construct forbidden legacy patterns so this test contains ZERO forbidden literals
  const legacyPatterns = [
    new RegExp(['j', 'a', 'r', 'v', 'i', 's'].join('[.\\s_-]*'), 'i'),
    new RegExp(['i', 'r', 'o', 'n'].join('') + '[\\s_-]+' + ['m', 'a', 'n'].join(''), 'i'),
    new RegExp('\\b' + ['s', 't', 'a', 'r', 'k'].join('') + '\\b', 'i'),
  ];
  const forbiddenDemoId = new RegExp(['z', 'j', 'k', 'B', 'M', 'F', 'h', 'N', 'j', '_', 'g'].join(''));
  const decorativeEmojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

  const files = ['web/js/transposer.js', 'web/js/spatialHud.js', 'web/js/qr.js'];
  for (const rel of files) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    for (const re of legacyPatterns) {
      assert.ok(!re.test(content), `Forbidden legacy term matched in ${rel}`);
    }
    assert.ok(!forbiddenDemoId.test(content), `Hardcoded demo YouTube ID found in ${rel}`);
    assert.ok(!decorativeEmojiRe.test(content), `Decorative OS emoji found in ${rel}`);
    assert.ok(!/\bnew\s+Function\b|\beval\s*\(/.test(content), `Unsafe eval/Function found in ${rel}`);
    assert.ok(!/!important/i.test(content), `Forbidden !important found in ${rel}`);
  }

  // Ensure test file itself also contains zero forbidden legacy literals, demo IDs, or emojis
  const selfContent = fs.readFileSync(path.resolve('tests/m4-spatial-transposer.test.mjs'), 'utf8');
  for (const re of legacyPatterns) {
    assert.ok(!re.test(selfContent), 'Forbidden legacy term matched in tests/m4-spatial-transposer.test.mjs');
  }
  assert.ok(!forbiddenDemoId.test(selfContent), 'Hardcoded demo YouTube ID found in tests/m4-spatial-transposer.test.mjs');
  assert.ok(!decorativeEmojiRe.test(selfContent), 'Decorative OS emoji found in tests/m4-spatial-transposer.test.mjs');
});

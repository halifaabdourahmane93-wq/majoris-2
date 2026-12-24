import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/**
 * Clearly synthetic 11-character YouTube placeholder ID used ONLY in E2E fixtures.
 * Never embeds any real YouTube video ID.
 */
export const SYNTHETIC_YOUTUBE_ID = 'TESTVIDEO01';
export const SYNTHETIC_YOUTUBE_URL = `https://www.youtube.com/watch?v=${SYNTHETIC_YOUTUBE_ID}`;

/**
 * Regex matching any hardcoded 11-character YouTube video ID in URLs.
 */
export const HARDCODED_YT_URL_RE =
  /(?:youtube\.com\/(?:watch\?[^\s"'`<>]*v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/g;

/**
 * Regex matching clearly synthetic YouTube IDs allowed exclusively in test fixtures.
 */
export const SYNTHETIC_YT_ID_ALLOW_RE = /^(TEST|MOCK|FAKE|SYNTH|PLACEHOLDER)/i;

/**
 * Dynamically build case-insensitive forbidden legacy string regexes using split
 * character arrays so zero literal forbidden tokens appear anywhere in test source.
 *
 * @returns {Array<{ id: string, re: RegExp }>}
 */
export function buildForbiddenLegacyPatterns() {
  const sep = '[\\s._-]*';
  const p1 = new RegExp(['j', 'a', 'r', 'v', 'i', 's'].join(sep), 'i');
  const p2 = new RegExp(
    ['i', 'r', 'o', 'n'].join('') + '[\\s._-]+' + ['m', 'a', 'n'].join(''),
    'i',
  );
  const p3 = new RegExp('\\b' + ['s', 't', 'a', 'r', 'k'].join('') + '\\b', 'i');
  return [
    { id: 'legacy-ai-name', re: p1 },
    { id: 'legacy-hero-title', re: p2 },
    { id: 'legacy-surname', re: p3 },
  ];
}

// ---------------------------------------------------------------------------
// IEEE CRC-32 (zero-dep, used for valid PNG & ZIP/DOCX generation)
// ---------------------------------------------------------------------------
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

// ---------------------------------------------------------------------------
// Pure JS PDF 1.4 Generator (exact byte-offset xref table)
// ---------------------------------------------------------------------------
function escapePdfString(str) {
  return String(str).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

export function buildMinimalPdf(
  lines = [
    'MAJORIS 2.0 Spatial Telemetry Report',
    'Status: Operational Quantum Metric 42',
    'MAJORIS PDF SENTINEL 2026',
  ],
) {
  const textOps = lines
    .map((line, i) => `BT /F1 12 Tf 72 ${720 - i * 20} Td (${escapePdfString(line)}) Tj ET`)
    .join('\n');
  const streamBuf = Buffer.from(textOps + '\n', 'utf8');

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${streamBuf.length} >>\nstream\n${textOps}\n\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  const header = Buffer.from('%PDF-1.4\n', 'utf8');
  const parts = [header];
  const offsets = [0];
  let cursor = header.length;

  for (const objStr of objects) {
    offsets.push(cursor);
    const b = Buffer.from(objStr, 'utf8');
    parts.push(b);
    cursor += b.length;
  }

  const xrefStart = cursor;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer =
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n` +
    `startxref\n${xrefStart}\n%%EOF\n`;

  parts.push(Buffer.from(xrefLines.join('') + trailer, 'utf8'));
  return Buffer.concat(parts);
}

export function buildCorruptPdf() {
  return Buffer.concat([
    Buffer.from('%PDF-1.7\n1 0 obj\n<< /Broken ', 'utf8'),
    Buffer.from([0xff, 0xfe, 0x00, 0x01, 0x02, 0x89]),
    Buffer.from('\nTRUNCATED_CORRUPT_STREAM', 'utf8'),
  ]);
}

// ---------------------------------------------------------------------------
// Pure JS Spec-Compliant PNG Generator (RGBA)
// ---------------------------------------------------------------------------
function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

export function buildMinimalPng({
  width = 8,
  height = 8,
  rgba = [0, 229, 255, 255],
} = {}) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // non-interlaced

  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // filter type None
    for (let x = 0; x < width; x++) {
      const px = rowOff + 1 + x * 4;
      raw[px] = rgba[0];
      raw[px + 1] = rgba[1];
      raw[px + 2] = rgba[2];
      raw[px + 3] = rgba[3];
    }
  }

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function toPngDataUrl(opts = {}) {
  return `data:image/png;base64,${buildMinimalPng(opts).toString('base64')}`;
}

// ---------------------------------------------------------------------------
// Pure JS Valid 16-bit PCM RIFF/WAVE Audio Generator
// ---------------------------------------------------------------------------
export function buildMinimalWav({
  durationSec = 0.2,
  sampleRate = 16000,
  freqHz = 440,
} = {}) {
  const numSamples = Math.max(64, Math.floor(sampleRate * durationSec));
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM fmt chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * 14000);
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  return buf;
}

// ---------------------------------------------------------------------------
// Pure JS Valid ZIP / DOCX Generator (deflateRaw + IEEE CRC32)
// ---------------------------------------------------------------------------
function xmlEscape(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data, compress = true } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const compBuf = compress ? zlib.deflateRawSync(rawBuf) : rawBuf;
    const method = compress ? 8 : 0;
    const crc = crc32(rawBuf);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    localParts.push(local, nameBuf, compBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compBuf.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);

    centralParts.push(central, nameBuf);
    offset += local.length + nameBuf.length + compBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

export function buildMinimalDocx(
  paragraphs = [
    'MAJORIS 2.0 Autonomous Architecture',
    'Verified DOCX extraction payload 9001.',
    'MAJORIS DOCX SENTINEL 2026',
  ],
) {
  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';

  const rels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  const bodyXml = paragraphs
    .map((p) => `<w:p><w:r><w:t>${xmlEscape(p)}</w:t></w:r></w:p>`)
    .join('');

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${bodyXml}</w:body></w:document>`;

  return buildZip([
    { name: '[Content_Types].xml', data: contentTypes, compress: true },
    { name: '_rels/.rels', data: rels, compress: true },
    { name: 'word/document.xml', data: documentXml, compress: true },
  ]);
}

export function buildCorruptDocx() {
  return Buffer.from('PK\x03\x04CORRUPT_ZIP_ARCHIVE_TRUNCATED', 'latin1');
}

// ---------------------------------------------------------------------------
// Structured Text, Code, Markdown, XSS & Bilingual Speech Fixtures
// ---------------------------------------------------------------------------
export const SAMPLE_CSV_COMMA = [
  'name,region,revenue,notes',
  '"Alpha, Core","Paris, FR",1250.5,"Quoted ""value"", ok"',
  '"Beta, Grid","London, UK",2400.0,"Clean row"',
  '"Gamma, Flux","Tokyo, JP",1850.25,"Final row"',
].join('\n');

export const SAMPLE_CSV_SEMICOLON = [
  'Noeud;Région;Charge_CPU;Statut',
  'alpha;Île-de-France;34.5;Opérationnel',
  "beta;Côte-d'Azur;61.2;Surveillance",
].join('\n');

export const SAMPLE_TSV = [
  'node\tregion\tlatency_ms',
  'n1\teu-west\t11.4',
  'n2\tus-east\t24.8',
  'n3\tap-east\t38.2',
].join('\n');

export const MALFORMED_CSV = '"unclosed,quote\na,b,c,d,e\n"still,broken';

export const SAMPLE_NESTED_JSON = JSON.stringify(
  {
    service: 'MAJORIS 2.0',
    healthy: true,
    version: '2.2.0',
    telemetry: {
      fps: 60,
      thresholds: { cpu: 85, memory: 90, disk: 92 },
    },
    nodes: [
      { id: 'n1', region: 'paris', latencyMs: 12.4, active: true },
      { id: 'n2', region: 'london', latencyMs: 8.9, active: true },
      { id: 'n3', region: 'tokyo', latencyMs: null, active: false },
    ],
  },
  null,
  2,
);

export const MALFORMED_JSON = '{"service":"majoris","nodes":[1,2,';

export const SAMPLE_JS_CODE = `import crypto from 'node:crypto';

export const VERSION = '2.2.0';

export class TelemetryCollector {
  constructor(limit = 900) {
    this.limit = limit;
  }

  stabilize(temp) {
    return Math.min(temp, this.limit);
  }
}

export async function computeDigest(input) {
  return crypto.createHash('sha256').update(String(input)).digest('hex');
}
`;

export const SAMPLE_MARKDOWN = `# Majoris Telemetry Guide

## Overview
Zero-dependency local autonomous operating system.

- Electric cyan HUD
- Hybrid BM25 + Vector RAG
- Glass-Box Policy Engine
`;

export const RICH_MARKDOWN_WITH_XSS = [
  '# Majoris Heading One',
  '## Subheading Two',
  '### Subheading Three',
  '',
  '1. First ordered item',
  '2. Second ordered item',
  '',
  '- Unordered alpha',
  '- Unordered beta',
  '',
  '> Glass-Box verified quote',
  '',
  '---',
  '',
  '| Metric | Value |',
  '|---|---|',
  '| FPS | 60 |',
  '',
  'Inline math `a * b * c` stays literal.',
  '',
  '```js',
  'const flux = 2 * 3;',
  '```',
  '',
  '<script>window.__mdXss = 1;</script>',
  '<img src=x onerror="window.__mdXss = 2">',
  '[bad](javascript:window.__mdXss=3)',
].join('\n');

export const XSS_PAYLOADS = [
  '<script>window.__xss=1</script>',
  '<img src=x onerror="window.__xss=2">',
  '[trap](javascript:window.__xss=3)',
  '" onerror="window.__xss=4" data-x="',
];

export const BILINGUAL_SPEECH_TEXTS = {
  enLong: [
    'MAJORIS 2.0 operates at 3.14 GHz with Dr. Vance inside the U.S. telemetry laboratory.',
    'All spatial projections remain user-driven with zero unauthorized background media.',
    'Autonomous missions execute continuously with exponential backoff and atomic persistence.',
    'Hybrid retrieval combines accent-folded BM25 with cosine similarity via reciprocal rank fusion.',
    'The Glass-Box policy engine enforces workspace jails, SSRF blocks, and secret scrubbing.',
    'Multi-provider routing supports Ollama, OpenAI-compatible servers, Anthropic, and Gemini.',
    'Bidirectional MCP bridges local OS tools over both Streamable HTTP and standard I/O.',
    'Neural voice synthesis runs off the main thread in a dedicated Web Worker with Cache API storage.',
    'Web Audio playback uses synchronous gesture unlock and clean barge-in cancellation.',
    'See full documentation at https://example.invalid/docs with **bold** inline `fn()` notes.',
    '```js\nconst alpha = 42;\n```',
    'Every diagnostic metric stays honest in both Local Daemon Mode and Standalone Static PWA Mode.',
    'FINAL_SENTENCE_OMEGA_99.',
  ].join(' '),
  frLong: [
    "MAJORIS 2.0 fonctionne à 3,14 GHz avec le Dr. Laurent dans le laboratoire d'analyse à Paris.",
    "Toutes les projections spatiales restent déclenchées par l'utilisateur sans média caché.",
    'Les missions autonomes travaillent en continu avec reprise sur erreur et journalisation atomique.',
    'La mémoire hybride associe la recherche BM25 sans accents et la similarité vectorielle.',
    'Le moteur de politique Glass-Box applique la prison de répertoire et la protection SSRF.',
    'Le routeur universel prend en charge Ollama, OpenAI, Anthropic et Gemini en temps réel.',
    'Le protocole MCP bidirectionnel relie les outils locaux sur HTTP et entrée-sortie standard.',
    'La synthèse vocale neuronale tourne hors du fil principal dans un Web Worker dédié.',
    'La lecture audio utilise Web Audio avec déverrouillage au geste et interruption instantanée.',
    'Consultez https://example.invalid/fr pour le guide **complet** avec `sync()` et code.',
    '```js\nconst beta = 84;\n```',
    'Chaque indicateur reste transparent en mode démon local comme en mode PWA autonome.',
    'DERNIERE_PHRASE_OMEGA_99.',
  ].join(' '),
};

/**
 * Materialize all binary & text fixtures into an isolated directory for
 * Playwright file upload and daemon filesystem/RAG tests.
 *
 * @param {string} dir Target directory (created if missing)
 * @returns {Record<string, string>} Map of fixture keys to absolute file paths
 */
export function writeFixturesToDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const files = {
    pdf: path.join(dir, 'brief.pdf'),
    corruptPdf: path.join(dir, 'corrupt.pdf'),
    csv: path.join(dir, 'metrics.csv'),
    csvFr: path.join(dir, 'regions-fr.csv'),
    tsv: path.join(dir, 'latency.tsv'),
    brokenCsv: path.join(dir, 'broken.csv'),
    json: path.join(dir, 'telemetry.json'),
    brokenJson: path.join(dir, 'broken.json'),
    js: path.join(dir, 'collector.js'),
    png: path.join(dir, 'cyan-marker.png'),
    docx: path.join(dir, 'architecture.docx'),
    corruptDocx: path.join(dir, 'corrupt.docx'),
    md: path.join(dir, 'notes.md'),
  };

  fs.writeFileSync(files.pdf, buildMinimalPdf());
  fs.writeFileSync(files.corruptPdf, buildCorruptPdf());
  fs.writeFileSync(files.csv, SAMPLE_CSV_COMMA, 'utf8');
  fs.writeFileSync(files.csvFr, SAMPLE_CSV_SEMICOLON, 'utf8');
  fs.writeFileSync(files.tsv, SAMPLE_TSV, 'utf8');
  fs.writeFileSync(files.brokenCsv, MALFORMED_CSV, 'utf8');
  fs.writeFileSync(files.json, SAMPLE_NESTED_JSON, 'utf8');
  fs.writeFileSync(files.brokenJson, MALFORMED_JSON, 'utf8');
  fs.writeFileSync(files.js, SAMPLE_JS_CODE, 'utf8');
  fs.writeFileSync(files.png, buildMinimalPng({ width: 16, height: 16, rgba: [0, 229, 255, 255] }));
  fs.writeFileSync(files.docx, buildMinimalDocx());
  fs.writeFileSync(files.corruptDocx, buildCorruptDocx());
  fs.writeFileSync(files.md, SAMPLE_MARKDOWN, 'utf8');

  return files;
}

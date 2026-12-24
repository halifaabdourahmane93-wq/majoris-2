// MAJORIS 2.0 — M5 Verification Suite: Streaming Markdown, XSS Safety, Icons, PWA & HUD Hygiene.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { renderMarkdown, escapeHtml } from '../web/js/main.js';

function readPngSize(filePath) {
  const buf = fs.readFileSync(filePath);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(buf.subarray(0, 8).equals(sig), `${filePath} invalid PNG signature`);
  assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe('M5: Streaming-Safe Markdown & XSS Protection', () => {
  test('renders H1-H3, ordered/unordered lists, blockquote, hr, table, literal inline code & Copy button', () => {
    const md = [
      '# Title One',
      '## Title Two',
      '### Title Three',
      '',
      '1. First',
      '2. Second',
      '',
      '- Alpha',
      '- Beta',
      '',
      '> Quoted insight',
      '',
      '---',
      '',
      '| Metric | Value |',
      '|---|---|',
      '| FPS | 60 |',
      '',
      'Literal `a * b * c` code.',
      '',
      '```js',
      'const x = 42;',
      '```',
    ].join('\n');

    const html = renderMarkdown(md);
    assert.ok(html.includes('<h1>Title One</h1>'));
    assert.ok(html.includes('<h2>Title Two</h2>'));
    assert.ok(html.includes('<h3>Title Three</h3>'));
    assert.ok(html.includes('<ol><li>First</li><li>Second</li></ol>'));
    assert.ok(html.includes('<ul><li>Alpha</li><li>Beta</li></ul>'));
    assert.ok(html.includes('<blockquote>Quoted insight</blockquote>'));
    assert.ok(html.includes('<hr>'));
    assert.ok(html.includes('<table><thead><tr><th>Metric</th><th>Value</th></tr></thead>'));
    assert.ok(html.includes('<code>a * b * c</code>'), 'inline code must stay literal');
    assert.ok(!html.includes('<em> b </em>'), 'must not italicize asterisks inside inline code');
    assert.ok(html.includes('data-copy-code="1"'), 'fenced code block must include Copy button');
  });

  test('neutralizes script, img onerror, and javascript: links', () => {
    const xss = '<script>window.__mdXss=1</script>\n<img src=x onerror="window.__mdXss=2">\n[bad](javascript:window.__mdXss=3)';
    const html = renderMarkdown(xss);
    assert.ok(!/<script/i.test(html));
    assert.ok(!/<img\b/i.test(html));
    assert.ok(!/href="javascript:/i.test(html));
    assert.ok(escapeHtml('<>"\'&').includes('&lt;&gt;'));
  });
});

describe('M5: PWA Icons, Manifest, Service Worker & HUD Hygiene', () => {
  test('raster PNG icons exist with exact valid dimensions', () => {
    assert.deepEqual(readPngSize('web/icons/apple-touch-icon.png'), { width: 180, height: 180 });
    assert.deepEqual(readPngSize('web/icons/icon-192.png'), { width: 192, height: 192 });
    assert.deepEqual(readPngSize('web/icons/icon-512.png'), { width: 512, height: 512 });
    assert.deepEqual(readPngSize('web/icons/icon-maskable-512.png'), { width: 512, height: 512 });
  });

  test('manifest.webmanifest & sw.js satisfy v5.0 PWA contract', () => {
    const manifest = JSON.parse(fs.readFileSync('manifest.webmanifest', 'utf8'));
    assert.ok(manifest.id);
    assert.ok(manifest.shortcuts?.length >= 2);
    assert.ok(manifest.share_target?.action);
    assert.ok(manifest.icons.some((i) => i.sizes === '192x192' && i.type === 'image/png'));
    assert.ok(manifest.icons.some((i) => i.purpose === 'maskable' && i.type === 'image/png'));

    const sw = fs.readFileSync('sw.js', 'utf8');
    assert.ok(sw.includes('majoris-2-v5.0'));
    assert.ok(sw.includes("url.origin !== self.location.origin"));
    assert.ok(sw.includes('onnx'));
  });

  test('index.html, majoris.css, arcCore.js & main.js pass hard constraints', () => {
    const html = fs.readFileSync('index.html', 'utf8');
    const css = fs.readFileSync('web/css/majoris.css', 'utf8');
    const arc = fs.readFileSync('web/js/arcCore.js', 'utf8');
    const main = fs.readFileSync('web/js/main.js', 'utf8');

    assert.ok(!/maximum-scale=1/i.test(html), 'must not lock zoom with maximum-scale=1');
    assert.ok(html.includes('apple-touch-icon.png'));
    assert.ok(html.includes('<textarea id="cmd-input"'));
    assert.ok(html.includes('id="active-artifact-chip"'));
    assert.ok(html.includes('id="audio-blocked-banner"'));
    assert.ok(html.includes('id="mixed-content-banner"'));
    assert.ok(html.includes('id="pair-qr-box"'));
    assert.ok(html.includes('id="btn-purge-local"'));
    assert.ok(!css.includes('--jade'), 'no --jade neon-green leak in CSS');
    assert.ok(!html.includes('--jade'), 'no --jade neon-green leak in HTML');
    assert.ok(!arc.includes('46, 242, 165'), 'no neon-green RGB leak in arcCore.js');

    const emojiRe = /[\u26A1\u25C9\u2713\u25A0]/;
    assert.ok(!emojiRe.test(html), 'zero OS color emojis in index.html');
    assert.ok(!emojiRe.test(main), 'zero OS color emojis in main.js');

    const forbidden = new RegExp([
      ['j', 'a', 'r', 'v', 'i', 's'].join('\\.?'),
      ['i', 'r', 'o', 'n'].join('') + '\\s*' + ['m', 'a', 'n'].join(''),
      ['s', 't', 'a', 'r', 'k'].join(''),
    ].join('|'), 'i');
    for (const [name, content] of [['index.html', html], ['majoris.css', css], ['arcCore.js', arc], ['main.js', main]]) {
      assert.ok(!forbidden.test(content), `forbidden legacy term in ${name}`);
    }
    assert.ok(fs.existsSync(path.resolve('web/js/main.js')));
  });
});

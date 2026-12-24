// MAJORIS 2.0 — Server-Side QR Code Wrapper & 6-Digit LAN Pairing Manager.
// Reuses the zero-dependency ISO/IEC 18004 encoder from web/js/qr.js.

import crypto from 'node:crypto';
import { encodeQrMatrix, renderQrSvg } from '../web/js/qr.js';

export { encodeQrMatrix, renderQrSvg };

export function renderQrAscii(text, { quietZone = 2 } = {}) {
  const { matrix, size } = encodeQrMatrix(text, { ecc: 'M' });
  const qz = Math.max(0, Math.min(4, Math.floor(quietZone)));
  const total = size + qz * 2;
  const isDark = (r, c) => {
    const mr = r - qz;
    const mc = c - qz;
    if (mr < 0 || mc < 0 || mr >= size || mc >= size) return false;
    return Array.isArray(matrix[mr]) ? Boolean(matrix[mr][mc]) : Boolean(matrix[mr * size + mc]);
  };

  const lines = [];
  for (let r = 0; r < total; r += 2) {
    let rowStr = '';
    for (let c = 0; c < total; c++) {
      const top = isDark(r, c);
      const bot = r + 1 < total ? isDark(r + 1, c) : false;
      if (top && bot) rowStr += '█';
      else if (top) rowStr += '▀';
      else if (bot) rowStr += '▄';
      else rowStr += ' ';
    }
    lines.push(rowStr);
  }
  return lines.join('\n');
}

export class PairingManager {
  constructor({ ttlMs = 10 * 60 * 1000 } = {}) {
    this.ttlMs = ttlMs;
    this._current = null;
  }

  #generatePin() {
    return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  }

  issue({ baseUrl = '', hostUrls = [], token = '', ttlMs = this.ttlMs } = {}) {
    const pin = this.#generatePin();
    const expiresAt = Date.now() + Math.max(30_000, ttlMs);
    const urls = [...new Set([baseUrl, ...hostUrls].filter(Boolean))];
    const primaryUrl = urls[0] || '';
    const pairFragment = primaryUrl
      ? `#pair=${encodeURIComponent(primaryUrl)}${token ? `&token=${encodeURIComponent(token)}` : ''}&pin=${pin}`
      : `#pin=${pin}`;
    const pwaBase = 'https://halifaabdourahmane93-wq.github.io/majoris-2/';
    const localPairUrl = primaryUrl ? `${primaryUrl}/${pairFragment}` : '';
    const pwaPairUrl = primaryUrl ? `${pwaBase}${pairFragment}` : '';

    let svg = '';
    try {
      const qrTarget = localPairUrl || pwaPairUrl || `MAJORIS:${pin}`;
      svg = renderQrSvg(qrTarget, { size: 192, fg: '#00e5ff', bg: '#01070f', title: 'MAJORIS 2.0 LAN Pairing QR' });
    } catch {
      svg = '';
    }

    this._current = {
      pin,
      expiresAt,
      primaryUrl,
      urls,
      localPairUrl,
      pwaPairUrl,
      svg,
    };

    return this.getPublicState({ includeTokenHint: Boolean(token) });
  }

  getCurrent({ baseUrl = '', hostUrls = [], token = '' } = {}) {
    if (!this._current || Date.now() > this._current.expiresAt) {
      return this.issue({ baseUrl, hostUrls, token });
    }
    return this.getPublicState({ includeTokenHint: Boolean(token) });
  }

  getPublicState({ includeTokenHint = false } = {}) {
    if (!this._current) return null;
    return {
      pin: this._current.pin,
      expiresAt: this._current.expiresAt,
      expiresInSec: Math.max(0, Math.round((this._current.expiresAt - Date.now()) / 1000)),
      primaryUrl: this._current.primaryUrl,
      urls: this._current.urls,
      localPairUrl: this._current.localPairUrl,
      pwaPairUrl: this._current.pwaPairUrl,
      svg: this._current.svg,
      tokenRequired: includeTokenHint,
    };
  }

  verify(pin) {
    if (!this._current || Date.now() > this._current.expiresAt) return false;
    const provided = Buffer.from(String(pin || '').trim(), 'utf8');
    const expected = Buffer.from(String(this._current.pin), 'utf8');
    if (provided.length !== expected.length || provided.length === 0) return false;
    return crypto.timingSafeEqual(provided, expected);
  }
}

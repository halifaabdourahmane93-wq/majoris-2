// MAJORIS 2.0 — Pure Zero-Dependency ISO/IEC 18004 QR Code Encoder & SVG Renderer.
// Supports Byte mode (UTF-8), Versions 1..10, Error Correction Levels L / M / Q / H,
// GF(256) Reed-Solomon ECC, multi-block interleaving, BCH(15,5) format info,
// BCH(18,6) version info (V7..V10), full 8-mask ISO 4-rule penalty scoring,
// and XSS-safe run-length <path> inline SVG rendering.

const EC_FORMAT_BITS = Object.freeze({ L: 0b01, M: 0b00, Q: 0b11, H: 0b10 });
const REMAINDER_BITS = Object.freeze([0, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0]);

const ALIGNMENT_CENTERS = Object.freeze({
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
});

// ISO/IEC 18004 Table 9: [totalCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data]
const EC_TABLE = Object.freeze({
  M: [
    null,
    [26, 10, 1, 16, 0, 0],
    [44, 16, 1, 28, 0, 0],
    [70, 26, 1, 44, 0, 0],
    [100, 18, 2, 32, 0, 0],
    [134, 24, 2, 43, 0, 0],
    [172, 16, 4, 27, 0, 0],
    [196, 18, 4, 31, 0, 0],
    [242, 22, 2, 38, 2, 39],
    [292, 22, 3, 36, 2, 37],
    [346, 26, 4, 43, 1, 44],
  ],
  L: [
    null,
    [26, 7, 1, 19, 0, 0],
    [44, 10, 1, 34, 0, 0],
    [70, 15, 1, 55, 0, 0],
    [100, 20, 1, 80, 0, 0],
    [134, 26, 1, 108, 0, 0],
    [172, 18, 2, 68, 0, 0],
    [196, 20, 2, 78, 0, 0],
    [242, 24, 2, 97, 0, 0],
    [292, 30, 2, 116, 0, 0],
    [346, 18, 2, 68, 2, 69],
  ],
  Q: [
    null,
    [26, 13, 1, 13, 0, 0],
    [44, 22, 1, 22, 0, 0],
    [70, 18, 2, 17, 0, 0],
    [100, 26, 2, 24, 0, 0],
    [134, 18, 2, 15, 2, 16],
    [172, 24, 4, 19, 0, 0],
    [196, 18, 2, 14, 4, 15],
    [242, 22, 4, 18, 2, 19],
    [292, 20, 4, 16, 4, 17],
    [346, 24, 6, 19, 2, 20],
  ],
  H: [
    null,
    [26, 17, 1, 9, 0, 0],
    [44, 28, 1, 16, 0, 0],
    [70, 22, 2, 13, 0, 0],
    [100, 16, 4, 9, 0, 0],
    [134, 22, 2, 11, 2, 12],
    [172, 28, 4, 15, 0, 0],
    [196, 26, 4, 13, 1, 14],
    [242, 26, 4, 14, 2, 15],
    [292, 24, 4, 12, 4, 13],
    [346, 28, 6, 15, 2, 16],
  ],
});

// GF(256) tables using ISO/IEC 18004 primitive polynomial 0x11D (x^8 + x^4 + x^3 + x^2 + 1)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
}

const RS_GEN_CACHE = new Map();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function getRsGenerator(ecCount) {
  let poly = RS_GEN_CACHE.get(ecCount);
  if (poly) return poly;
  poly = new Uint8Array([1]);
  for (let i = 0; i < ecCount; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  RS_GEN_CACHE.set(ecCount, poly);
  return poly;
}

function rsComputeRemainder(data, ecCount) {
  const gen = getRsGenerator(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecCount - 1; j++) {
      rem[j] = rem[j + 1];
    }
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function byteCapacity(version, ecc) {
  const entry = EC_TABLE[ecc][version];
  const totalData = entry[2] * entry[3] + entry[4] * entry[5];
  const headerOverheadBytes = version >= 10 ? 3 : 2;
  return totalData - headerOverheadBytes;
}

function selectVersion(byteLength, ecc) {
  for (let v = 1; v <= 10; v++) {
    if (byteLength <= byteCapacity(v, ecc)) return v;
  }
  const maxCap = byteCapacity(10, ecc);
  throw new RangeError(
    `QR payload (${byteLength} bytes) exceeds Version 10-${ecc} capacity (${maxCap} bytes)`
  );
}

function buildDataCodewords(bytes, version, totalDataCodewords) {
  const bits = [];
  const pushBits = (val, count) => {
    for (let i = count - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Mode indicator: Byte mode (0b0100)
  pushBits(0b0100, 4);
  // Character count indicator: 8 bits for V1..V9, 16 bits for V10+
  pushBits(bytes.length, version >= 10 ? 16 : 8);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  const totalDataBits = totalDataCodewords * 8;
  const termLen = Math.min(4, totalDataBits - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = new Uint8Array(totalDataCodewords);
  const byteCount = bits.length / 8;
  for (let i = 0; i < byteCount; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) {
      b = (b << 1) | bits[i * 8 + k];
    }
    codewords[i] = b;
  }

  let padToggle = 0;
  for (let i = byteCount; i < totalDataCodewords; i++) {
    codewords[i] = padToggle === 0 ? 0xec : 0x11;
    padToggle ^= 1;
  }
  return codewords;
}

function buildFinalBitStream(dataCodewords, version, ecc) {
  const [, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data] = EC_TABLE[ecc][version];
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;

  for (let i = 0; i < g1Blocks; i++) {
    const blk = dataCodewords.subarray(offset, offset + g1Data);
    offset += g1Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeRemainder(blk, ecPerBlock));
  }
  for (let i = 0; i < g2Blocks; i++) {
    const blk = dataCodewords.subarray(offset, offset + g2Data);
    offset += g2Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeRemainder(blk, ecPerBlock));
  }

  const maxDataLen = Math.max(g1Data, g2Data);
  const interleaved = [];
  for (let col = 0; col < maxDataLen; col++) {
    for (let b = 0; b < dataBlocks.length; b++) {
      if (col < dataBlocks[b].length) interleaved.push(dataBlocks[b][col]);
    }
  }
  for (let col = 0; col < ecPerBlock; col++) {
    for (let b = 0; b < ecBlocks.length; b++) {
      interleaved.push(ecBlocks[b][col]);
    }
  }

  const remBits = REMAINDER_BITS[version] || 0;
  const bits = new Uint8Array(interleaved.length * 8 + remBits);
  let idx = 0;
  for (let i = 0; i < interleaved.length; i++) {
    const val = interleaved[i];
    for (let bit = 7; bit >= 0; bit--) {
      bits[idx++] = (val >>> bit) & 1;
    }
  }
  return bits;
}

function computeFormatBits(ecc, mask) {
  const data5 = (EC_FORMAT_BITS[ecc] << 3) | (mask & 7);
  let rem = data5 << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data5 << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

function placeFinder(matrix, isFunc, size, row0, col0) {
  for (let dr = -1; dr <= 7; dr++) {
    const r = row0 + dr;
    if (r < 0 || r >= size) continue;
    for (let dc = -1; dc <= 7; dc++) {
      const c = col0 + dc;
      if (c < 0 || c >= size) continue;
      const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      const isDark =
        inBox &&
        (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
      matrix[r][c] = isDark ? 1 : 0;
      isFunc[r][c] = 1;
    }
  }
}

function placeAlignment(matrix, isFunc, centerR, centerC) {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      matrix[centerR + dr][centerC + dc] = dist === 1 ? 0 : 1;
      isFunc[centerR + dr][centerC + dc] = 1;
    }
  }
}

function reserveFormatAreas(isFunc, size) {
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }
  }
  for (let i = 0; i < 7; i++) isFunc[size - 1 - i][8] = 1;
  for (let i = 0; i < 8; i++) isFunc[8][size - 8 + i] = 1;
}

function writeFormatInfo(matrix, size, formatBits) {
  const bit = (k) => (formatBits >>> k) & 1;
  // Copy 1 (around top-left finder)
  matrix[8][0] = bit(14);
  matrix[8][1] = bit(13);
  matrix[8][2] = bit(12);
  matrix[8][3] = bit(11);
  matrix[8][4] = bit(10);
  matrix[8][5] = bit(9);
  matrix[8][7] = bit(8);
  matrix[8][8] = bit(7);
  matrix[7][8] = bit(6);
  matrix[5][8] = bit(5);
  matrix[4][8] = bit(4);
  matrix[3][8] = bit(3);
  matrix[2][8] = bit(2);
  matrix[1][8] = bit(1);
  matrix[0][8] = bit(0);

  // Copy 2 (bottom-left vertical + top-right horizontal)
  for (let i = 0; i < 7; i++) {
    matrix[size - 1 - i][8] = bit(14 - i);
  }
  for (let i = 0; i < 8; i++) {
    matrix[8][size - 8 + i] = bit(7 - i);
  }
}

function placeVersionInfo(matrix, isFunc, size, version) {
  if (version < 7) return;
  const vBits = computeVersionBits(version);
  for (let i = 0; i < 18; i++) {
    const bit = (vBits >>> i) & 1;
    const a = Math.floor(i / 3);
    const b = size - 11 + (i % 3);
    matrix[a][b] = bit;
    isFunc[a][b] = 1;
    matrix[b][a] = bit;
    isFunc[b][a] = 1;
  }
}

function placeDataBits(matrix, isFunc, size, bits) {
  let col = size - 1;
  let upward = true;
  let bitIdx = 0;
  while (col > 0) {
    if (col === 6) col = 5;
    for (let i = 0; i < size; i++) {
      const r = upward ? size - 1 - i : i;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (!isFunc[r][c]) {
          matrix[r][c] = bitIdx < bits.length ? bits[bitIdx++] : 0;
        }
      }
    }
    upward = !upward;
    col -= 2;
  }
}

const MASK_PREDICATES = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function scorePenalty(matrix, size) {
  let penalty = 0;

  // Rule N1: consecutive same-color runs >= 5 in rows and columns
  for (let r = 0; r < size; r++) {
    const row = matrix[r];
    let runColor = row[0];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (row[c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = row[c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  for (let c = 0; c < size; c++) {
    let runColor = matrix[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (matrix[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = matrix[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // Rule N2: 2x2 uniform blocks
  for (let r = 0; r < size - 1; r++) {
    const rowA = matrix[r];
    const rowB = matrix[r + 1];
    for (let c = 0; c < size - 1; c++) {
      const v = rowA[c];
      if (v === rowA[c + 1] && v === rowB[c] && v === rowB[c + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule N3: finder-like 1:1:3:1:1 patterns with 4 light modules on either side
  const matchesN3 = (get, start) => {
    const b0 = get(start);
    const b1 = get(start + 1);
    const b2 = get(start + 2);
    const b3 = get(start + 3);
    const b4 = get(start + 4);
    const b5 = get(start + 5);
    const b6 = get(start + 6);
    const b7 = get(start + 7);
    const b8 = get(start + 8);
    const b9 = get(start + 9);
    const b10 = get(start + 10);
    const patA =
      b0 === 1 && b1 === 0 && b2 === 1 && b3 === 1 && b4 === 1 && b5 === 0 &&
      b6 === 1 && b7 === 0 && b8 === 0 && b9 === 0 && b10 === 0;
    const patB =
      b0 === 0 && b1 === 0 && b2 === 0 && b3 === 0 && b4 === 1 && b5 === 0 &&
      b6 === 1 && b7 === 1 && b8 === 1 && b9 === 0 && b10 === 1;
    return patA || patB;
  };

  for (let r = 0; r < size; r++) {
    const row = matrix[r];
    const getRow = (i) => row[i];
    for (let c = 0; c <= size - 11; c++) {
      if (matchesN3(getRow, c)) penalty += 40;
    }
  }
  for (let c = 0; c < size; c++) {
    const getCol = (i) => matrix[i][c];
    for (let r = 0; r <= size - 11; r++) {
      if (matchesN3(getCol, r)) penalty += 40;
    }
  }

  // Rule N4: balance of dark vs light modules
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    const row = matrix[r];
    for (let c = 0; c < size; c++) {
      darkCount += row[c];
    }
  }
  const total = size * size;
  const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
  penalty += k * 10;

  return penalty;
}

function sanitizeSvgColor(value, fallback) {
  const s = String(value ?? '').trim();
  if (/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s)) return s;
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/.test(s)) {
    return s;
  }
  if (s === 'transparent' || s === 'none' || s === 'currentColor') return s;
  return fallback;
}

function escXml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

export function encodeQrMatrix(text, { ecc = 'M' } = {}) {
  if (typeof text !== 'string' || text.length === 0) {
    throw new RangeError('QR input text must be a non-empty string');
  }
  const level = String(ecc || 'M').toUpperCase();
  if (!Object.prototype.hasOwnProperty.call(EC_TABLE, level)) {
    throw new RangeError(`Unsupported QR error correction level: ${ecc}`);
  }

  const bytes = new TextEncoder().encode(text);
  const version = selectVersion(bytes.length, level);
  const size = 4 * version + 17;
  const [, , g1Blocks, g1Data, g2Blocks, g2Data] = EC_TABLE[level][version];
  const totalData = g1Blocks * g1Data + g2Blocks * g2Data;

  const dataCodewords = buildDataCodewords(bytes, version, totalData);
  const bitStream = buildFinalBitStream(dataCodewords, version, level);

  const baseMatrix = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  // 1. Finder patterns + separators
  placeFinder(baseMatrix, isFunc, size, 0, 0);
  placeFinder(baseMatrix, isFunc, size, 0, size - 7);
  placeFinder(baseMatrix, isFunc, size, size - 7, 0);

  // 2. Timing patterns
  for (let i = 8; i <= size - 9; i++) {
    const dark = i % 2 === 0 ? 1 : 0;
    baseMatrix[6][i] = dark;
    isFunc[6][i] = 1;
    baseMatrix[i][6] = dark;
    isFunc[i][6] = 1;
  }

  // 3. Alignment patterns (V2..V10)
  const centers = ALIGNMENT_CENTERS[version];
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      const r = centers[i];
      const c = centers[j];
      const overlapsFinder =
        (r === 6 && c === 6) ||
        (r === 6 && c === size - 7) ||
        (r === size - 7 && c === 6);
      if (!overlapsFinder) {
        placeAlignment(baseMatrix, isFunc, r, c);
      }
    }
  }

  // 4. Dark module
  baseMatrix[4 * version + 9][8] = 1;
  isFunc[4 * version + 9][8] = 1;

  // 5. Reserve format areas and write version info (V7..V10)
  reserveFormatAreas(isFunc, size);
  placeVersionInfo(baseMatrix, isFunc, size, version);

  // 6. Place interleaved data + EC + remainder bits
  placeDataBits(baseMatrix, isFunc, size, bitStream);

  // 7. Evaluate all 8 masks with BCH(15,5) format info and pick lowest penalty
  let bestMask = 0;
  let bestPenalty = Infinity;
  let bestMatrix = null;

  for (let mask = 0; mask < 8; mask++) {
    const pred = MASK_PREDICATES[mask];
    const candidate = Array.from({ length: size }, (_, r) => {
      const src = baseMatrix[r];
      const fnRow = isFunc[r];
      const dst = new Uint8Array(size);
      for (let c = 0; c < size; c++) {
        dst[c] = !fnRow[c] && pred(r, c) ? src[c] ^ 1 : src[c];
      }
      return dst;
    });
    writeFormatInfo(candidate, size, computeFormatBits(level, mask));
    const penalty = scorePenalty(candidate, size);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
      bestMatrix = candidate;
    }
  }

  return {
    version,
    size,
    ecc: level,
    mask: bestMask,
    matrix: bestMatrix,
  };
}

export function renderQrSvg(
  text,
  {
    size = 180,
    fg = '#00e5ff',
    bg = '#01070f',
    quietZone = 4,
    ecc = 'M',
    title = 'QR Code',
  } = {}
) {
  if (typeof text !== 'string' || text.length === 0) return '';
  const encoded = encodeQrMatrix(text, { ecc });
  const rawSize = Number(size);
  const safeSize = Math.max(32, Math.min(2048, Math.round(Number.isFinite(rawSize) && rawSize > 0 ? rawSize : 180)));
  const rawQz = Number(quietZone);
  const qz = Math.max(0, Math.min(16, Math.round(Number.isFinite(rawQz) ? rawQz : 4)));
  const safeFg = sanitizeSvgColor(fg, '#00e5ff');
  const safeBg = sanitizeSvgColor(bg, '#01070f');
  const safeTitle = escXml(String(title || 'QR Code').slice(0, 120));

  const vb = encoded.size + qz * 2;
  const segments = [];
  for (let r = 0; r < encoded.size; r++) {
    const row = encoded.matrix[r];
    let c = 0;
    while (c < encoded.size) {
      if (row[c] === 1) {
        const start = c;
        while (c < encoded.size && row[c] === 1) c++;
        const runLen = c - start;
        segments.push(`M${start + qz} ${r + qz}h${runLen}v1h-${runLen}z`);
      } else {
        c++;
      }
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vb} ${vb}" ` +
    `width="${safeSize}" height="${safeSize}" role="img" aria-label="${safeTitle}" ` +
    `shape-rendering="crispEdges" data-qr-version="${encoded.version}" ` +
    `data-qr-ecc="${encoded.ecc}" data-qr-mask="${encoded.mask}">` +
    `<title>${safeTitle}</title>` +
    `<rect width="${vb}" height="${vb}" fill="${safeBg}"/>` +
    `<path fill="${safeFg}" d="${segments.join('')}"/>` +
    `</svg>`
  );
}

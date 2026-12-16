// Minimal QR code encoder: byte mode, error correction level M, versions 1–10.
// Works in the browser (window.ShrimpQR) and in Node (require).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ShrimpQR = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Level M: [EC codewords per block, [[block count, data codewords per block], ...]]
  const EC_M = [null,
    [10, [[1, 16]]], [16, [[1, 28]]], [26, [[1, 44]]], [18, [[2, 32]]], [24, [[2, 43]]],
    [16, [[4, 27]]], [18, [[4, 31]]], [22, [[2, 38], [2, 39]]], [22, [[3, 36], [2, 37]]],
    [26, [[4, 43], [1, 44]]],
  ];
  const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

  function gfMul(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  }

  function rsDivisor(degree) {
    const result = new Array(degree).fill(0);
    result[degree - 1] = 1;
    let r = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < degree; j++) {
        result[j] = gfMul(result[j], r);
        if (j + 1 < degree) result[j] ^= result[j + 1];
      }
      r = gfMul(r, 0x02);
    }
    return result;
  }

  function rsRemainder(data, divisor) {
    const result = divisor.map(() => 0);
    for (const b of data) {
      const factor = b ^ result.shift();
      result.push(0);
      divisor.forEach((coef, i) => { result[i] ^= gfMul(coef, factor); });
    }
    return result;
  }

  function utf8(text) {
    if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(text));
    return Array.from(Buffer.from(text, 'utf8'));
  }

  const MASKS = [
    (x, y) => (x + y) % 2 === 0,
    (x, y) => y % 2 === 0,
    (x) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];

  function encode(text) {
    const data = utf8(text);
    let ver = 0;
    let capacity = 0;
    for (let v = 1; v <= 10; v++) {
      const [, groups] = EC_M[v];
      capacity = groups.reduce((s, [n, len]) => s + n * len, 0);
      if (4 + (v < 10 ? 8 : 16) + data.length * 8 <= capacity * 8) { ver = v; break; }
    }
    if (!ver) throw new Error('Text too long for QR');

    // Bit stream: mode, length, bytes, terminator, padding.
    const bits = [];
    const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    push(0b0100, 4);
    push(data.length, ver < 10 ? 8 : 16);
    data.forEach((b) => push(b, 8));
    push(0, Math.min(4, capacity * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    for (let pad = 0xec; bits.length < capacity * 8; pad ^= 0xec ^ 0x11) push(pad, 8);
    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      codewords.push(b);
    }

    // Split into blocks, add error correction, interleave.
    const [ecLen, groups] = EC_M[ver];
    const divisor = rsDivisor(ecLen);
    const blocks = [];
    let k = 0;
    for (const [n, len] of groups) {
      for (let i = 0; i < n; i++) {
        const d = codewords.slice(k, k + len);
        k += len;
        blocks.push({ d, e: rsRemainder(d, divisor) });
      }
    }
    const stream = [];
    const maxD = Math.max(...blocks.map((b) => b.d.length));
    for (let i = 0; i < maxD; i++) for (const b of blocks) if (i < b.d.length) stream.push(b.d[i]);
    for (let i = 0; i < ecLen; i++) for (const b of blocks) stream.push(b.e[i]);

    // Matrix with function patterns.
    const size = ver * 4 + 17;
    const grid = () => Array.from({ length: size }, () => new Array(size).fill(false));
    const m = grid();
    const fn = grid();
    const set = (x, y, dark) => { m[y][x] = dark; fn[y][x] = true; };

    for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= size || y >= size) continue;
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          set(x, y, dist !== 2 && dist !== 4);
        }
      }
    }
    const al = ALIGN[ver];
    for (let i = 0; i < al.length; i++) {
      for (let j = 0; j < al.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) continue;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) set(al[i] + dx, al[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }

    const drawFormat = (mat, mask) => {
      const d = (0b00 << 3) | mask; // level M = 00
      let rem = d;
      for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      const f = ((d << 10) | rem) ^ 0x5412;
      const bit = (i) => ((f >>> i) & 1) === 1;
      const put = (x, y, v) => { mat[y][x] = v; fn[y][x] = true; };
      for (let i = 0; i <= 5; i++) put(8, i, bit(i));
      put(8, 7, bit(6));
      put(8, 8, bit(7));
      put(7, 8, bit(8));
      for (let i = 9; i < 15; i++) put(14 - i, 8, bit(i));
      for (let i = 0; i < 8; i++) put(size - 1 - i, 8, bit(i));
      for (let i = 8; i < 15; i++) put(8, size - 15 + i, bit(i));
      put(8, size - 8, true);
    };
    drawFormat(m, 0); // reserve format area

    if (ver >= 7) {
      let rem = ver;
      for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      const v = (ver << 12) | rem;
      for (let i = 0; i < 18; i++) {
        const dark = ((v >>> i) & 1) === 1;
        const a = size - 11 + (i % 3), b = Math.floor(i / 3);
        set(a, b, dark);
        set(b, a, dark);
      }
    }

    // Zigzag data placement.
    let bi = 0;
    const total = stream.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (!fn[y][x] && bi < total) {
            m[y][x] = ((stream[bi >>> 3] >>> (7 - (bi & 7))) & 1) === 1;
            bi++;
          }
        }
      }
    }

    // Pick the mask with the lowest penalty.
    let best = null;
    let bestScore = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      const t = m.map((row) => row.slice());
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[mask](x, y)) t[y][x] = !t[y][x];
      drawFormat(t, mask);
      const score = penalty(t, size);
      if (score < bestScore) { bestScore = score; best = t; }
    }
    return { size, modules: best, version: ver };
  }

  function penalty(m, size) {
    let score = 0;
    let dark = 0;
    const finder = [1, 0, 1, 1, 1, 0, 1];
    const line = (get) => {
      let run = 1;
      for (let i = 1; i <= size; i++) {
        if (i < size && get(i) === get(i - 1)) { run++; continue; }
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
      for (let i = 0; i + 7 <= size; i++) {
        let match = true;
        for (let j = 0; j < 7 && match; j++) match = (get(i + j) ? 1 : 0) === finder[j];
        if (!match) continue;
        const lightBefore = [1, 2, 3, 4].every((d) => i - d < 0 || !get(i - d));
        const lightAfter = [0, 1, 2, 3].every((d) => i + 7 + d >= size || !get(i + 7 + d));
        if (lightBefore || lightAfter) score += 40;
      }
    };
    for (let y = 0; y < size; y++) line((x) => m[y][x]);
    for (let x = 0; x < size; x++) line((y) => m[y][x]);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (m[y][x]) dark++;
        if (x < size - 1 && y < size - 1) {
          const c = m[y][x];
          if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) score += 3;
        }
      }
    }
    const total = size * size;
    score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
    return score;
  }

  return { encode };
});

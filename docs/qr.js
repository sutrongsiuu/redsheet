'use strict';
// 아이폰 앱 주소를 QR 코드로 그린다. 100글자쯤까지의 짧은 주소만 다룬다(버전 1~5, 오류 보정 L).
const QR = (() => {
  const SIZE = [0, 26, 44, 70, 100, 134], // 버전마다 전체 칸 수(바이트)와 오류 보정 칸 수
    FIX = [0, 7, 10, 15, 20, 26];
  const EXP = [],
    LOG = [];
  for (let i = 0, x = 1; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x = x << 1 > 255 ? (x << 1) ^ 285 : x << 1;
  }
  const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);
  const fix = (data, n) => {
    let g = [1];
    for (let i = 0; i < n; i++) {
      const h = [...g, 0];
      g.forEach((c, j) => (h[j + 1] ^= mul(c, EXP[i])));
      g = h;
    }
    const r = [...data, ...Array(n).fill(0)];
    for (let i = 0; i < data.length; i++) {
      const c = r[i];
      if (c) g.forEach((v, j) => (r[i + j] ^= mul(v, c)));
    }
    return r.slice(data.length);
  };
  const MASK = [
    (y, x) => (y + x) % 2,
    (y) => y % 2,
    (_, x) => x % 3,
    (y, x) => (y + x) % 3,
    (y, x) => ((y >> 1) + Math.floor(x / 3)) % 2,
    (y, x) => ((y * x) % 2) + ((y * x) % 3),
    (y, x) => (((y * x) % 2) + ((y * x) % 3)) % 2,
    (y, x) => (((y + x) % 2) + ((y * x) % 3)) % 2,
  ];
  const make = (text) => {
    const b = [...new TextEncoder().encode(text)],
      v = [1, 2, 3, 4, 5].find((v) => b.length + 2 <= SIZE[v] - FIX[v]);
    if (!v) return null;
    const n = 17 + 4 * v,
      bits = [];
    const add = (x, k) => {
      while (k--) bits.push((x >> k) & 1);
    };
    add(4, 4);
    add(b.length, 8);
    b.forEach((x) => add(x, 8));
    const cap = (SIZE[v] - FIX[v]) * 8;
    add(0, Math.min(4, cap - bits.length));
    while (bits.length % 8) bits.push(0);
    for (let p = 236; bits.length < cap; p ^= 253) add(p, 8);
    const data = [];
    for (let i = 0; i < cap; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    const all = [...data, ...fix(data, FIX[v])].flatMap((x) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (x >> i) & 1));

    const g = Array.from({ length: n }, () => Array(n).fill(null)); // 정해진 무늬. null은 내용이 들어갈 칸
    const eye = (y, x) => {
      for (let i = -1; i < 8; i++)
        for (let j = -1; j < 8; j++) {
          if (!(y + i in g) || x + j < 0 || x + j >= n) continue;
          const d = Math.max(Math.abs(i - 3), Math.abs(j - 3));
          g[y + i][x + j] = +(d !== 2 && d < 4);
        }
    };
    eye(0, 0);
    eye(0, n - 7);
    eye(n - 7, 0);
    if (v > 1)
      for (let i = -2; i < 3; i++) for (let j = -2; j < 3; j++) g[n - 7 + i][n - 7 + j] = +(Math.max(Math.abs(i), Math.abs(j)) !== 1);
    for (let i = 8; i < n - 8; i++) g[6][i] = g[i][6] = +(i % 2 === 0);
    const info = (m) => {
      let r = (8 | m) << 10;
      for (let i = 14; i >= 10; i--) if ((r >> i) & 1) r ^= 1335 << (i - 10);
      const f = (((8 | m) << 10) | r) ^ 21522,
        bit = (i) => (f >> i) & 1;
      for (let i = 0; i < 15; i++) {
        g[i < 6 ? i : i < 8 ? i + 1 : n - 15 + i][8] = bit(i);
        g[8][i < 8 ? n - 1 - i : i < 9 ? 7 : 14 - i] = bit(i);
      }
      g[n - 8][8] = 1;
    };
    info(0);
    const draw = (m) => {
      info(m);
      const o = g.map((r) => [...r]);
      let k = 0;
      for (let x = n - 1, up = true; x > 0; x -= 2, up = !up) {
        if (x === 6) x--;
        for (let i = 0; i < n; i++)
          for (const c of [x, x - 1]) {
            const y = up ? n - 1 - i : i;
            if (g[y][c] === null) o[y][c] = (all[k++] || 0) ^ +!MASK[m](y, c);
          }
      }
      return o;
    };
    // 같은 색이 뭉친 곳이 가장 적은 무늬를 고른다
    const cost = (o) => {
      let s = 0;
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
          const c = o[y][x];
          if (y && x && o[y - 1][x] === c && o[y][x - 1] === c && o[y - 1][x - 1] === c) s += 3;
          for (const l of [[0, 1], [1, 0]]) if ([1, 2, 3, 4].every((i) => o[y + l[0] * i]?.[x + l[1] * i] === c)) s += 3;
        }
      return s;
    };
    return MASK.map((_, m) => draw(m)).reduce((a, o) => (a && cost(a) <= cost(o) ? a : o), null);
  };
  const svg = (text) => {
    const o = make(text);
    if (!o) return '';
    const d = o.flatMap((r, y) => r.map((c, x) => (c ? `M${x + 3} ${y + 3}h1v1h-1z` : ''))).join(''),
      n = o.length + 6;
    return `<svg viewBox="0 0 ${n} ${n}" role="img" aria-label="QR 코드" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${n}v${n}H0z"/><path fill="#000" d="${d}"/></svg>`;
  };
  return { make, svg };
})();
if (typeof module === 'object') module.exports = QR;

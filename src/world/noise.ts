import { DataArrayTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, RepeatWrapping } from 'three';

/** Ruído de valor periódico com várias oitavas em [0,1]. */
function fbm(n: number, seed: number, base: number, oct: number): Float32Array {
  const out = new Float32Array(n * n);
  let s = seed,
    amp = 1,
    tot = 0;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  for (let o = 0, f = base; o < oct; o++, f *= 2, amp *= 0.55) {
    const g = Float32Array.from({ length: f * f }, rnd);
    tot += amp;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const u = (x / n) * f,
          v = (y / n) * f,
          i = Math.floor(u),
          j = Math.floor(v);
        let a = u - i,
          b = v - j;
        a = a * a * (3 - 2 * a);
        b = b * b * (3 - 2 * b);
        const i1 = (i + 1) % f,
          j1 = (j + 1) % f;
        out[y * n + x] +=
          amp * ((g[j * f + i] * (1 - a) + g[j * f + i1] * a) * (1 - b) + (g[j1 * f + i] * (1 - a) + g[j1 * f + i1] * a) * b);
      }
  }
  for (let i = 0; i < out.length; i++) out[i] /= tot;
  return out;
}

/** RG = normal de ondas/relevo fino, B = ruído médio, A = ruído fino. Ladrilhável. */
export function detailTexture(n = 256): DataTexture {
  const w = fbm(n, 11, 8, 5),
    m = fbm(n, 77, 4, 6),
    f = fbm(n, 991, 32, 3),
    d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = y * n + x,
        r = y * n + ((x + 1) % n),
        u = ((y + 1) % n) * n + x,
        c = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
      d[i * 4] = c(128 + (w[i] - w[r]) * 1400);
      d[i * 4 + 1] = c(128 + (w[i] - w[u]) * 1400);
      d[i * 4 + 2] = c(128 + (m[i] - 0.5) * 520);
      d[i * 4 + 3] = c(128 + (f[i] - 0.5) * 420);
    }
  const t = new DataTexture(d, n, n, RGBAFormat);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Quatro tufos de nuvem em 2x2, como montes de bolhas vistos de frente. RG = normal, B = espessura, A = opacidade. */
export function puffTexture(n = 192): DataTexture {
  const N = n * 2,
    d = new Uint8Array(N * N * 4),
    f = fbm(n, 4242, 6, 5);
  let s = 90210;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  for (let k = 0; k < 4; k++) {
    const h = new Float32Array(n * n),
      balls: [number, number, number, number][] = [[0, 0, 0.5, 0]];
    for (let i = 0; i < 46; i++) {
      const a = rnd() * 6.283,
        r = 0.2 + 0.42 * Math.sqrt(rnd());
      balls.push([Math.cos(a) * r, Math.sin(a) * r, 0.09 + rnd() * 0.17, 0.42 * (1 - r)]);
    }
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const i = y * n + x,
          w = (f[i] - 0.5) * 0.2,
          u = (x / (n - 1)) * 2 - 1 + w,
          v = (y / (n - 1)) * 2 - 1 + (f[(i + 977) % (n * n)] - 0.5) * 0.2;
        let m = 0;
        for (const [bx, by, r, z] of balls) {
          const q = r * r - (u - bx) ** 2 - (v - by) ** 2;
          if (q > 0) {
            const t = z + Math.sqrt(q);
            if (t > m) m = t;
          }
        }
        h[i] = m > 0 ? m + (f[i] - 0.5) * 0.16 : 0;
      }
    const at = (x: number, y: number) => h[Math.max(0, Math.min(n - 1, y)) * n + Math.max(0, Math.min(n - 1, x))],
      ox = (k & 1) * n,
      oy = (k >> 1) * n;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const gx = ((at(x + 3, y) - at(x - 3, y)) * n) / 12,
          gy = ((at(x, y + 3) - at(x, y - 3)) * n) / 12,
          l = 1 / Math.hypot(gx, gy, 1.9),
          o = ((oy + y) * N + ox + x) * 4,
          i = y * n + x,
          e = Math.max(0, 1 - Math.hypot((x / (n - 1)) * 2 - 1, (y / (n - 1)) * 2 - 1));
        let a = 0;
        for (let b = -2; b <= 2; b += 2) for (let c = -2; c <= 2; c += 2) a += at(x + b, y + c);
        a = Math.max(0, Math.min(1, (a / 9 - 0.05) * 1.9 + (f[i] - 0.5) * 0.7)) * Math.min(1, e * 7);
        d[o] = 128 - gx * l * 127;
        d[o + 1] = 128 - gy * l * 127;
        d[o + 2] = Math.min(255, h[i] * 300);
        d[o + 3] = a * a * (3 - 2 * a) * 255;
      }
  }
  const t = new DataTexture(d, N, N, RGBAFormat);
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Camadas do solo visto de perto: 0 grama, 1 areia e neve, 2 rocha, 3 terra. RG = normal, B = brilho (média 0,5), A = altura. Ladrilhável. */
export function groundTexture(n = 256): DataArrayTexture {
  const d = new Uint8Array(n * n * 4 * 4),
    H = new Float32Array(n * n),
    T = Math.PI * 2;
  const fine = fbm(n, 313, 32, 3),
    mid = fbm(n, 1723, 8, 5),
    big = fbm(n, 5501, 4, 6);
  const at = (a: Float32Array, x: number, y: number) => a[(((y % n) + n) % n) * n + (((x % n) + n) % n)];
  const LAYERS: { h: (x: number, y: number, i: number) => number; bump: number; tone: number }[] = [
    // grama: tufos curtos, com o ruído fino esticado para parecer folha
    { h: (x, y, i) => 0.55 * at(fine, x, y >> 1) + 0.25 * at(fine, y, x >> 1) + 0.4 * mid[i], bump: 5, tone: 2.1 },
    // areia: marcas de vento onduladas
    {
      h: (x, y, i) => 0.5 + 0.2 * Math.sin(T * ((y / n) * 14 + (big[i] - 0.5) * 5)) * (0.5 + mid[i]) + 0.25 * (fine[i] - 0.5),
      bump: 4,
      tone: 0.8,
    },
    // rocha: cristas e fendas
    {
      h: (_x, _y, i) => 1 - Math.abs(big[i] * 2 - 1) * 2.4 - Math.max(0, 0.06 - Math.abs(mid[i] - 0.5)) * 6 + (fine[i] - 0.5) * 0.35,
      bump: 6,
      tone: 1.1,
    },
    // terra: granulada, com pedras soltas
    { h: (_x, _y, i) => 0.5 * mid[i] + 0.35 * fine[i] + 0.5 * Math.max(0, fine[i] - 0.66) * 4, bump: 5, tone: 1.5 },
  ];
  LAYERS.forEach((l, k) => {
    let m = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) m += H[y * n + x] = l.h(x, y, y * n + x);
    m /= n * n;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const i = y * n + x,
          o = (k * n * n + i) * 4,
          c = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
        d[o] = c(0.5 + (H[i] - at(H, x + 1, y)) * l.bump * 0.5);
        d[o + 1] = c(0.5 + (H[i] - at(H, x, y + 1)) * l.bump * 0.5);
        d[o + 2] = c(0.5 + (H[i] - m) * l.tone * 0.5);
        d[o + 3] = c(0.5 + (H[i] - m));
      }
  });
  const t = new DataArrayTexture(d, n, n, 4);
  t.format = RGBAFormat;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 2;
  t.needsUpdate = true;
  return t;
}

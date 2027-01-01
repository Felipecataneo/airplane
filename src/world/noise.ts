import { DataArrayTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, RepeatWrapping } from 'three';

/** Ruído de valor periódico com várias oitavas em [0,1]. */
function fbm(n: number, seed: number, base: number, oct: number): Float32Array {
  const out = new Float32Array(n * n); let s = seed, amp = 1, tot = 0;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let o = 0, f = base; o < oct; o++, f *= 2, amp *= 0.55) {
    const g = Float32Array.from({ length: f * f }, rnd); tot += amp;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const u = x / n * f, v = y / n * f, i = Math.floor(u), j = Math.floor(v); let a = u - i, b = v - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b);
      const i1 = (i + 1) % f, j1 = (j + 1) % f;
      out[y * n + x] += amp * ((g[j * f + i] * (1 - a) + g[j * f + i1] * a) * (1 - b) + (g[j1 * f + i] * (1 - a) + g[j1 * f + i1] * a) * b);
    }
  }
  for (let i = 0; i < out.length; i++) out[i] /= tot;
  return out;
}

/** RG = normal de ondas/relevo fino, B = ruído médio, A = ruído fino. Ladrilhável. */
export function detailTexture(n = 256): DataTexture {
  const w = fbm(n, 11, 8, 5), m = fbm(n, 77, 4, 6), f = fbm(n, 991, 32, 3), d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, r = y * n + (x + 1) % n, u = ((y + 1) % n) * n + x, c = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    d[i * 4] = c(128 + (w[i] - w[r]) * 1400); d[i * 4 + 1] = c(128 + (w[i] - w[u]) * 1400);
    d[i * 4 + 2] = c(128 + (m[i] - 0.5) * 520); d[i * 4 + 3] = c(128 + (f[i] - 0.5) * 420);
  }
  const t = new DataTexture(d, n, n, RGBAFormat);
  t.wrapS = t.wrapT = RepeatWrapping; t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

/** Tufo de nuvem: alfa suave com bordas irregulares. */
export function puffTexture(n = 128): DataTexture {
  const f = fbm(n, 4242, 4, 5), d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x / (n - 1) * 2 - 1, v = y / (n - 1) * 2 - 1, r = Math.hypot(u, v), i = y * n + x;
    const e = Math.max(0, 1 - r), a = Math.max(0, Math.min(1, (e * 1.75 + (f[i] - 0.5) * 1.5 * (1 - e * 0.5) - 0.28) * 1.35)) * Math.min(1, e * 6);
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = Math.round(f[i] * 255); d[i * 4 + 3] = Math.round(a * a * (3 - 2 * a) * 255);
  }
  const t = new DataTexture(d, n, n, RGBAFormat); t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

/** Camadas do solo visto de perto: 0 grama, 1 areia e neve, 2 rocha, 3 terra. RG = normal, B = brilho (média 0,5), A = altura. Ladrilhável. */
export function groundTexture(n = 256): DataArrayTexture {
  const d = new Uint8Array(n * n * 4 * 4), H = new Float32Array(n * n), T = Math.PI * 2;
  const fine = fbm(n, 313, 32, 3), mid = fbm(n, 1723, 8, 5), big = fbm(n, 5501, 4, 6);
  const at = (a: Float32Array, x: number, y: number) => a[((y % n + n) % n) * n + ((x % n + n) % n)];
  const LAYERS: { h: (x: number, y: number, i: number) => number; bump: number; tone: number }[] = [
    // grama: tufos curtos, com o ruído fino esticado para parecer folha
    { h: (x, y, i) => 0.55 * at(fine, x, y >> 1) + 0.25 * at(fine, y, x >> 1) + 0.4 * mid[i], bump: 5, tone: 2.1 },
    // areia: marcas de vento onduladas
    { h: (x, y, i) => 0.5 + 0.2 * Math.sin(T * (y / n * 14 + (big[i] - 0.5) * 5)) * (0.5 + mid[i]) + 0.25 * (fine[i] - 0.5), bump: 4, tone: 0.8 },
    // rocha: cristas e fendas
    { h: (_x, _y, i) => 1 - Math.abs(big[i] * 2 - 1) * 2.4 - Math.max(0, 0.06 - Math.abs(mid[i] - 0.5)) * 6 + (fine[i] - 0.5) * 0.35, bump: 6, tone: 1.1 },
    // terra: granulada, com pedras soltas
    { h: (_x, _y, i) => 0.5 * mid[i] + 0.35 * fine[i] + 0.5 * Math.max(0, fine[i] - 0.66) * 4, bump: 5, tone: 1.5 },
  ];
  LAYERS.forEach((l, k) => {
    let m = 0; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) m += H[y * n + x] = l.h(x, y, y * n + x); m /= n * n;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, o = (k * n * n + i) * 4, c = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
      d[o] = c(0.5 + (H[i] - at(H, x + 1, y)) * l.bump * 0.5); d[o + 1] = c(0.5 + (H[i] - at(H, x, y + 1)) * l.bump * 0.5); d[o + 2] = c(0.5 + (H[i] - m) * l.tone * 0.5); d[o + 3] = c(0.5 + (H[i] - m));
    }
  });
  const t = new DataArrayTexture(d, n, n, 4); t.format = RGBAFormat; t.wrapS = t.wrapT = RepeatWrapping; t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

// Pinta, por código, retratos de árvores: 4 variantes vistas de 5 alturas (de frente até de cima).
// Cada árvore do cenário vira dois triângulos com um desses retratos; a normal por pixel deixa a luz do jogo fazer o resto.
// Canais: RG = normal (direita e cima do retrato), B = claridade (folha exposta ou no miolo; < 0,25 é tronco), A = recorte.
import type { TreeKind } from './scenes.ts';

export const VARIANTS = 4,
  VIEWS = 5,
  /** metade do lado do retrato, em alturas de árvore */ REACH = 0.62;
export interface Atlas {
  /** do maior para o menor */
  levels: { data: Uint8Array; width: number; height: number }[];
  /** parte do retrato realmente pintada, do centro para a borda (0 a 1): largura, e altura em cada vista */
  wide: number;
  tall: number[];
}
type V3 = [number, number, number];
interface Leaf {
  p: V3;
  n: V3;
  r: number;
  b: number;
}

const unit = (v: V3): V3 => {
  const l = Math.hypot(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
function random(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function trunk(out: Leaf[], rnd: () => number, top: number, r: number, lean: number) {
  for (let i = 0; i < 260; i++) {
    const t = i / 260,
      a = rnd() * 6.283,
      w = r * (1 - 0.55 * t);
    out.push({
      p: [lean * t * t + Math.cos(a) * w, top * t, Math.sin(a) * w],
      n: [Math.cos(a), 0, Math.sin(a)],
      r: 0.012,
      b: 0.1 + 0.1 * rnd(),
    });
  }
}

/** copa de tufos sobre galhos; flat achata, low desce a copa até o chão */
function broad(rnd: () => number, low: boolean): Leaf[] {
  const out: Leaf[] = [],
    cy = low ? 0.42 : 0.58,
    rx = (low ? 0.4 : 0.34) + rnd() * 0.08,
    ry = (low ? 0.36 : 0.32) + rnd() * 0.06,
    blobs: { c: V3; r: number }[] = [{ c: [0, cy, 0], r: 0.2 }];
  if (!low) trunk(out, rnd, cy, 0.019, (rnd() - 0.5) * 0.08);
  for (let i = 0; i < 34; i++) {
    const y = rnd() * 1.7 - 0.7,
      a = i * 2.4 + rnd(),
      k = Math.sqrt(Math.max(0, 1 - Math.min(1, y * y))) * (0.62 + 0.3 * rnd());
    blobs.push({ c: [Math.cos(a) * k * rx, cy + y * ry * 0.78, Math.sin(a) * k * rx], r: 0.085 + 0.07 * rnd() });
  }
  for (const b of blobs)
    for (let i = 0; i < 330; i++) {
      const d = unit([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]),
        q = b.r * (0.72 + 0.38 * rnd()),
        p: V3 = [b.c[0] + d[0] * q, b.c[1] + d[1] * q * 0.85, b.c[2] + d[2] * q];
      if (p[1] < 0.015) continue;
      const h: V3 = [p[0] / rx, (p[1] - cy) / ry, p[2] / rx],
        hull = Math.min(1, Math.hypot(...h)),
        u = unit(h);
      out.push({
        p,
        n: unit([
          d[0] * 0.75 + u[0] * 0.6 + (rnd() - 0.5) * 0.5,
          d[1] * 0.75 + u[1] * 0.6 + (rnd() - 0.5) * 0.5,
          d[2] * 0.75 + u[2] * 0.6 + (rnd() - 0.5) * 0.5,
        ]),
        r: 0.0085 + 0.006 * rnd(),
        b: Math.min(1, (0.34 + 0.5 * hull * hull) * (0.84 + 0.16 * d[1]) * (0.85 + 0.35 * rnd()) + 0.1),
      });
    }
  return out;
}

/** andares de galhos caídos, com falhas */
function conifer(rnd: () => number): Leaf[] {
  const out: Leaf[] = [],
    wide = 0.155 + rnd() * 0.06,
    whorls = 21 + Math.floor(rnd() * 6);
  trunk(out, rnd, 0.8, 0.014, 0);
  for (let w = 0; w < whorls; w++) {
    const t = w / whorls,
      y = 0.07 + 0.9 * t,
      len = wide * Math.pow(1 - t, 0.82) * (0.85 + 0.3 * rnd()) + 0.012,
      n = Math.max(4, Math.round(11 * (1 - t * 0.6)));
    for (let j = 0; j < n; j++) {
      const a = (j / n) * 6.283 + w * 1.9 + rnd() * 0.5,
        l = len * (0.72 + 0.45 * rnd()),
        dx = Math.cos(a),
        dz = Math.sin(a),
        drop = 0.3 + 0.35 * rnd();
      for (let i = 0; i < 46; i++) {
        const s = Math.sqrt((i + rnd()) / 46),
          side = (rnd() - 0.5) * 0.42 * l * (1.15 - s),
          p: V3 = [dx * l * s - dz * side, y - l * s * drop - rnd() * 0.014, dz * l * s + dx * side];
        if (p[1] < 0.01) continue;
        out.push({
          p,
          n: unit([dx * 0.75 + (rnd() - 0.5) * 0.5, 0.62 + (rnd() - 0.5) * 0.4, dz * 0.75 + (rnd() - 0.5) * 0.5]),
          r: 0.0055 + 0.0045 * rnd(),
          b: Math.min(1, (0.3 + 0.55 * s) * (0.82 + 0.36 * rnd()) + 0.06),
        });
      }
    }
  }
  return out;
}

/** estipe e folhas arqueadas, como carnaúba e buriti */
function palm(rnd: () => number): Leaf[] {
  const out: Leaf[] = [],
    lean = (rnd() - 0.5) * 0.1,
    top = 0.74;
  trunk(out, rnd, top, 0.012, lean);
  for (let j = 0; j < 23; j++) {
    const a = j * 2.4 + rnd() * 0.4,
      up = 0.95 - (j / 23) * 1.35,
      dx = Math.cos(a),
      dz = Math.sin(a),
      l = 0.25 + 0.07 * rnd();
    for (let i = 0; i < 46; i++) {
      const s = (i + 0.5) / 46,
        y = top + l * (up * s - 0.62 * s * s),
        r = l * s * (1 - 0.22 * Math.abs(up)),
        w = 0.055 * Math.sin(Math.min(1, s * 1.25 + 0.12) * Math.PI * 0.86);
      for (let k = -4; k <= 4; k++) {
        const o = (k / 4) * w;
        out.push({
          p: [lean + dx * r - dz * o, y - Math.abs(o) * 0.55, dz * r + dx * o],
          n: unit([dx * 0.35 - dz * k * 0.1, 0.85, dz * 0.35 + dx * k * 0.1]),
          r: 0.0062,
          b: Math.min(1, 0.4 + 0.35 * s + 0.2 * rnd() - (up < -0.15 ? 0.1 : 0)),
        });
      }
    }
  }
  return out;
}

export function treeAtlas(kind: TreeKind, palms: boolean, n = 256): Atlas {
  const W = n * VIEWS,
    H = n * VARIANTS,
    data = new Uint8Array(W * H * 4),
    z = new Float32Array(n * n);
  for (let v = 0; v < VARIANTS; v++) {
    const rnd = random(7919 * (v + 1) + kind.length),
      leaves = kind === 'conifer' ? conifer(rnd) : palms && v === VARIANTS - 1 ? palm(rnd) : broad(rnd, kind === 'shrub');
    for (let e = 0; e < VIEWS; e++) {
      const el = ((e / (VIEWS - 1)) * Math.PI) / 2,
        s = Math.sin(el),
        c = Math.cos(el),
        k = n / 2 / REACH;
      z.fill(-9);
      for (const f of leaves) {
        const y = f.p[1] - 0.5,
          px = n / 2 + f.p[0] * k,
          py = n / 2 - (y * c - f.p[2] * s) * k,
          d = y * s + f.p[2] * c,
          r = Math.max(0.75, f.r * k),
          nx = f.n[0],
          ny = f.n[1] * c - f.n[2] * s,
          back = f.n[1] * s + f.n[2] * c < 0 ? -1 : 1; // folha vista por trás ilumina como a da frente
        for (let j = Math.max(1, Math.floor(py - r)); j <= Math.min(n - 2, py + r); j++)
          for (let i = Math.max(1, Math.floor(px - r)); i <= Math.min(n - 2, px + r); i++) {
            if ((i + 0.5 - px) ** 2 + (j + 0.5 - py) ** 2 > r * r || d <= z[j * n + i]) continue;
            z[j * n + i] = d;
            const o = ((v * n + j) * W + e * n + i) * 4;
            data[o] = 128 + nx * back * 127;
            data[o + 1] = 128 + ny * back * 127;
            data[o + 2] = f.b * 255;
            data[o + 3] = 255;
          }
      }
    }
  }
  let wide = 0;
  const tall = new Array<number>(VIEWS).fill(0);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (!data[(y * W + x) * 4 + 3]) continue;
      const e = Math.floor(x / n);
      wide = Math.max(wide, Math.abs((x % n) + 0.5 - n / 2) / (n / 2));
      tall[e] = Math.max(tall[e], Math.abs((y % n) + 0.5 - n / 2) / (n / 2));
    }
  const pad = (v: number) => Math.min(1, v + 0.04);
  return { levels: mips(data, W, H, n), wide: pad(wide), tall: tall.map(pad) };
}

/** Reduz pesando pela opacidade e devolve a cada nível a área coberta do original: sem isso a mata rareia de longe. */
function mips(data: Uint8Array, width: number, height: number, tile: number) {
  const out = [{ data, width, height }];
  const cover = (d: Uint8Array, gain: number) => {
    let c = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] * gain >= 128) c++;
    return c / (d.length / 4);
  };
  const want = cover(data, 1);
  for (let t = tile; t > 8; t /= 2) {
    const a = out[out.length - 1],
      w = a.width / 2,
      h = a.height / 2,
      d = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let r = 0,
          g = 0,
          b = 0,
          s = 0;
        for (let k = 0; k < 4; k++) {
          const i = ((y * 2 + (k >> 1)) * a.width + x * 2 + (k & 1)) * 4,
            q = a.data[i + 3];
          r += a.data[i] * q;
          g += a.data[i + 1] * q;
          b += a.data[i + 2] * q;
          s += q;
        }
        const o = (y * w + x) * 4;
        d[o] = s ? r / s : 128;
        d[o + 1] = s ? g / s : 128;
        d[o + 2] = s ? b / s : 128;
        d[o + 3] = s / 4;
      }
    out.push({ data: d, width: w, height: h });
  }
  for (const l of out.slice(1)) {
    let lo = 0.5,
      hi = 8;
    for (let i = 0; i < 12; i++) {
      const m = (lo + hi) / 2;
      if (cover(l.data, m) < want) lo = m;
      else hi = m;
    }
    for (let i = 3; i < l.data.length; i += 4) l.data[i] = Math.min(255, l.data[i] * hi);
  }
  return out;
}

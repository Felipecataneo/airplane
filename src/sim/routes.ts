import type { AircraftId } from './specs.ts';

// Rotas do tráfego aéreo: geometria pura, sem three, para poder testar contra o relevo real.
export type RouteDef = { who: AircraftId; /** ala: segundo avião em formação */ wing?: number } & (
  | { /** circuito fechado (x, z) */ loop: [number, number][]; /** folga mínima sobre o relevo, m */ clear: number }
  | { /** aerovia reta: passa por x, z com rumo em graus */ line: [number, number, number]; alt: number }
);
export interface RoutePoint {
  x: number;
  y: number;
  z: number;
  hdg: number;
  pitch: number;
  bank: number;
}

/** Velocidade verdadeira de cada tipo em rota, m/s. */
export const ROUTE_V: Record<AircraftId, number> = { c172: 58, a29: 118, e195: 232, gripen: 240, f22: 250 };
/** Meia extensão das aerovias: o avião some e reaparece longe da vista. */
export const LINE_HALF = 90_000;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a)),
  STEP = 50;

export class Route {
  readonly def: RouteDef;
  readonly v: number;
  readonly len: number;
  private readonly p: RoutePoint[] = [];
  constructor(def: RouteDef, terrain: (x: number, z: number) => number) {
    this.def = def;
    this.v = ROUTE_V[def.who];
    if ('line' in def) {
      this.len = LINE_HALF * 2;
      return;
    }
    // Catmull-Rom fechada, reamostrada a passo constante
    const c = def.loop,
      n = c.length,
      raw: [number, number][] = [];
    for (let i = 0; i < n; i++)
      for (let k = 0; k < 64; k++) {
        const t = k / 64,
          q = [c[(i + n - 1) % n], c[i], c[(i + 1) % n], c[(i + 2) % n]];
        raw.push(
          [0, 1].map(
            a =>
              0.5 *
              (2 * q[1][a] +
                (q[2][a] - q[0][a]) * t +
                (2 * q[0][a] - 5 * q[1][a] + 4 * q[2][a] - q[3][a]) * t * t +
                (3 * q[1][a] - q[0][a] - 3 * q[2][a] + q[3][a]) * t ** 3),
          ) as [number, number],
        );
      }
    // reamostra, alarga as curvas para o raio que o avião consegue fazer, reamostra de novo
    const mean = (v: number[], w: number) =>
      v.map((_, i) => {
        let s = 0;
        for (let k = -w; k <= w; k++) s += v[(i + k + v.length * 4) % v.length];
        return s / (2 * w + 1);
      });
    const even = (q: [number, number][]) => {
      const cum = [0];
      q.forEach((a, i) => {
        const b = q[(i + 1) % q.length];
        cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]));
      });
      const L = cum[q.length],
        N = Math.round(L / STEP),
        xs: number[] = [],
        zs: number[] = [];
      for (let i = 0, j = 0; i < N; i++) {
        const s = (i * L) / N;
        while (cum[j + 1] < s) j++;
        const a = q[j],
          b = q[(j + 1) % q.length],
          t = (s - cum[j]) / (cum[j + 1] - cum[j] || 1);
        xs.push(a[0] + (b[0] - a[0]) * t);
        zs.push(a[1] + (b[1] - a[1]) * t);
      }
      return { xs, zs, L, N };
    };
    const first = even(raw),
      R = Math.max(4, Math.round((1.3 * this.v ** 2) / 9.81 / STEP)),
      sx = mean(mean(first.xs, R), R),
      sz = mean(mean(first.zs, R), R),
      { xs, zs, L, N } = even(sx.map((x, i) => [x, sz[i]])),
      at = (i: number) => ((i % N) + N) % N;
    this.len = L;
    // altura: o ponto mais alto do corredor em volta, subindo no máximo 5,5%, mais a folga
    const top = xs.map((x, i) => {
      const dx = xs[at(i + 1)] - x,
        dz = zs[at(i + 1)] - zs[i],
        l = Math.hypot(dx, dz);
      return Math.max(...[-400, -200, 0, 200, 400].map(s => terrain(x - (dz / l) * s, zs[i] + (dx / l) * s)));
    });
    const W = Math.round(1000 / STEP),
      slope = 0.055 * STEP,
      hi = top.map((_, i) => {
        let m = -1e9;
        for (let k = -(N >> 1); k <= N >> 1; k++) m = Math.max(m, top[at(i + k)] - Math.max(0, Math.abs(k) - W) * slope);
        return m;
      }),
      ys = mean(hi, W >> 1).map(y => y + def.clear);
    const hd = xs.map((_, i) => Math.atan2(xs[at(i + 1)] - xs[at(i - 1)], -(zs[at(i + 1)] - zs[at(i - 1)]))),
      turn = mean(
        hd.map((_, i) => (wrap(hd[at(i + 2)] - hd[at(i - 2)]) * N) / (4 * L)),
        6,
      );
    for (let i = 0; i < N; i++)
      this.p.push({
        x: xs[i],
        y: ys[i],
        z: zs[i],
        hdg: hd[i],
        pitch: Math.atan2((ys[at(i + 1)] - ys[at(i - 1)]) * N, 2 * L),
        bank: Math.atan((this.v ** 2 * turn[i]) / 9.81),
      });
  }
  at(s: number): RoutePoint {
    const d = this.def,
      L = this.len,
      u = ((s % L) + L) % L;
    if ('line' in d) {
      const h = (d.line[2] * Math.PI) / 180,
        k = u - LINE_HALF;
      return { x: d.line[0] + Math.sin(h) * k, y: d.alt, z: d.line[1] - Math.cos(h) * k, hdg: h, pitch: 0.02, bank: 0 };
    }
    const N = this.p.length,
      f = (u / L) * N,
      i = Math.floor(f) % N,
      t = f - Math.floor(f),
      a = this.p[i],
      b = this.p[(i + 1) % N],
      m = (k: 'x' | 'y' | 'z' | 'pitch' | 'bank') => a[k] + (b[k] - a[k]) * t;
    return { x: m('x'), y: m('y'), z: m('z'), hdg: a.hdg + wrap(b.hdg - a.hdg) * t, pitch: m('pitch'), bank: m('bank') };
  }
}

/** Passagem mais próxima supondo os dois em linha reta: tempo (s) e distância (m). Posição e velocidade relativas. */
export function closest(p: { x: number; y: number; z: number }, v: { x: number; y: number; z: number }): { t: number; d: number } {
  const vv = v.x * v.x + v.y * v.y + v.z * v.z,
    t = vv < 1e-6 ? 0 : Math.max(0, -(p.x * v.x + p.y * v.y + p.z * v.z) / vv);
  return { t, d: Math.hypot(p.x + v.x * t, p.y + v.y * t, p.z + v.z * t) };
}

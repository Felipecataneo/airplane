import {
  Texture,
  SRGBColorSpace,
  LinearMipmapLinearFilter,
  DataTexture,
  RedFormat,
  FloatType,
  NearestFilter,
  RGBAFormat,
  LinearFilter,
  NoColorSpace,
} from 'three';
import type { RunwayDef, SceneDef } from './scenes.ts';

export interface Runway extends RunwayDef {
  len: number;
  dx: number;
  dz: number;
  ha: number;
  hb: number;
}
interface LayerMeta {
  size: number;
  hn: number;
  scale: number;
  offset: number;
}
/** pátios, táxis e ruas em volta dos aeroportos (tools/bake/ground.py) */
export interface GroundPlan {
  windows: [number, number, number][];
  taxi: number[][];
}
export interface Meta {
  layers: { inner: LayerMeta; outer?: LayerMeta };
  buildings?: number;
}
export const RUNWAY_RAISE = 0.12;

export async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const b = new Uint8Array(buf);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf; // servidor já descomprimiu
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

class Layer {
  h: Float32Array;
  readonly n: number;
  readonly size: number;
  constructor(h: Float32Array, n: number, size: number) {
    this.h = h;
    this.n = n;
    this.size = size;
  }
  sample(x: number, z: number): number {
    const n = this.n,
      u = Math.min(Math.max((x / this.size + 0.5) * (n - 1), 0), n - 1.001),
      v = Math.min(Math.max((z / this.size + 0.5) * (n - 1), 0), n - 1.001);
    const i = u | 0,
      j = v | 0,
      a = u - i,
      b = v - j,
      k = j * n + i,
      h = this.h;
    return (h[k] * (1 - a) + h[k + 1] * a) * (1 - b) + (h[k + n] * (1 - a) + h[k + n + 1] * a) * b;
  }
  texture(): DataTexture {
    const t = new DataTexture(this.h as Float32Array<ArrayBuffer>, this.n, this.n, RedFormat, FloatType);
    t.minFilter = t.magFilter = NearestFilter;
    t.needsUpdate = true;
    return t;
  }
  normals(): DataTexture {
    const n = this.n,
      h = this.h,
      s = this.size / (n - 1),
      d = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const i = y * n + x,
          dx = (h[y * n + Math.min(x + 1, n - 1)] - h[y * n + Math.max(x - 1, 0)]) / (2 * s),
          dz = (h[Math.min(y + 1, n - 1) * n + x] - h[Math.max(y - 1, 0) * n + x]) / (2 * s),
          l = 1 / Math.sqrt(dx * dx + dz * dz + 1);
        d[i * 4] = 128 - dx * l * 127;
        d[i * 4 + 1] = 128 - dz * l * 127;
        d[i * 4 + 3] = 255;
      }
    const t = new DataTexture(d, n, n, RGBAFormat);
    t.colorSpace = NoColorSpace;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  }
}

/** Relevo, água e pistas de um cenário, sem textura nenhuma: os testes voam aqui também. */
export class Relief {
  readonly def: SceneDef;
  readonly inner: Layer;
  readonly outer: Layer | null;
  readonly runways: Runway[];
  /** preenchido pelo módulo de prédios */
  obstacleAt: ((x: number, z: number) => number) | null = null;
  /** água na imagem, 0 a 255, com u e v de 0 a 1 */
  private readonly waterAt: (u: number, v: number) => number;

  constructor(def: SceneDef, meta: Meta, inner: Float32Array, outer: Float32Array | null, waterAt: (u: number, v: number) => number) {
    this.def = def;
    this.waterAt = waterAt;
    this.inner = new Layer(inner, meta.layers.inner.hn, meta.layers.inner.size);
    this.outer = outer && meta.layers.outer ? new Layer(outer, meta.layers.outer.hn, meta.layers.outer.size) : null;

    // mar plano em 0
    const n = this.inner.n,
      h = this.inner.h;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const i = y * n + x;
        if (h[i] < 4 && this.waterAt(x / (n - 1), y / (n - 1)) > 100) h[i] = 0;
        else if (def.sea && h[i] < 0.6) h[i] = 0.6;
      }

    this.runways = def.runways.map(r => {
      const len = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]);
      return {
        ...r,
        len,
        dx: (r.b[0] - r.a[0]) / len,
        dz: (r.b[1] - r.a[1]) / len,
        ha: Math.max(this.median(r.a), 2.5),
        hb: Math.max(this.median(r.b), 2.5),
      };
    });
    this.flattenRunways();
  }

  private median(p: [number, number]) {
    const v: number[] = [];
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) v.push(this.inner.sample(p[0] + i * 15, p[1] + j * 15));
    return v.sort((a, b) => a - b)[12];
  }

  private flattenRunways() {
    const { n, size, h } = this.inner,
      s = size / (n - 1);
    for (const r of this.runways) {
      const R = 260,
        x0 = Math.min(r.a[0], r.b[0]) - R,
        x1 = Math.max(r.a[0], r.b[0]) + R,
        z0 = Math.min(r.a[1], r.b[1]) - R,
        z1 = Math.max(r.a[1], r.b[1]) + R;
      const I = (v: number) => Math.max(0, Math.min(n - 1, Math.round((v + size / 2) / s)));
      for (let j = I(z0); j <= I(z1); j++)
        for (let i = I(x0); i <= I(x1); i++) {
          const px = i * s - size / 2 - r.a[0],
            pz = j * s - size / 2 - r.a[1],
            t = px * r.dx + pz * r.dz,
            c = Math.abs(px * -r.dz + pz * r.dx);
          const d = Math.max(c - r.width / 2 - 45, -t - 70, t - r.len - 70, 0),
            k = j * n + i;
          if (d > 160 || (this.def.sea && h[k] === 0 && d > 0)) continue;
          const w = 1 - Math.min(1, d / 160),
            want = r.ha + (r.hb - r.ha) * Math.min(1, Math.max(0, t / r.len));
          h[k] += (want - h[k]) * w * w * (3 - 2 * w);
        }
    }
  }

  runwayAt(x: number, z: number, margin = 0): Runway | null {
    for (const r of this.runways) {
      const px = x - r.a[0],
        pz = z - r.a[1],
        t = px * r.dx + pz * r.dz;
      if (t > -margin && t < r.len + margin && Math.abs(px * -r.dz + pz * r.dx) < r.width / 2 + margin) return r;
    }
    return null;
  }
  /** Altura só do terreno (mesma mistura do vertex shader). */
  terrain(x: number, z: number): number {
    const hs = this.inner.size / 2,
      e = Math.max(Math.abs(x), Math.abs(z));
    const w = Math.min(1, Math.max(0, (hs - e) / 900));
    let o = this.def.farHeight;
    if (this.outer && w < 1) {
      const ow = Math.min(1, Math.max(0, (this.outer.size / 2 - e) / 5000));
      o += (this.outer.sample(x, z) - o) * ow;
    }
    return w > 0 ? o + (this.inner.sample(x, z) - o) * w : o;
  }
  height = (x: number, z: number): number => {
    const r = this.runwayAt(x, z);
    if (r) {
      const t = ((x - r.a[0]) * r.dx + (z - r.a[1]) * r.dz) / r.len;
      return r.ha + (r.hb - r.ha) * t + RUNWAY_RAISE;
    }
    return this.terrain(x, z);
  };
  isWater = (x: number, z: number): boolean => {
    const s = this.inner.size;
    if (Math.abs(x) > s / 2 || Math.abs(z) > s / 2) return this.def.sea && this.terrain(x, z) < 0.5;
    return this.waterAt(x / s + 0.5, z / s + 0.5) > 150 && !this.runwayAt(x, z, 25);
  };
  obstacle = (x: number, z: number): number => (this.obstacleAt ? this.obstacleAt(x, z) : -Infinity);
}

function pixels(b: ImageBitmap, n: number) {
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(b, 0, 0, n, n);
  return { c, d: g.getImageData(0, 0, n, n).data };
}

export class SceneData extends Relief {
  readonly meta: Meta;
  readonly tex: { inner: Texture; outer: Texture | null; water: Texture; waterOuter: Texture | null; ground: Texture; lights: Texture };
  readonly ground: GroundPlan;
  readonly buildingsRaw: ArrayBuffer | null;
  readonly color: Uint8ClampedArray;
  readonly colorN: number;
  readonly thumb: HTMLCanvasElement;
  readonly thumbOuter: HTMLCanvasElement | null;

  constructor(
    def: SceneDef,
    meta: Meta,
    inner: Float32Array,
    outer: Float32Array | null,
    img: {
      inner: ImageBitmap;
      outer: ImageBitmap | null;
      water: ImageBitmap;
      waterOuter: ImageBitmap | null;
      ground: ImageBitmap;
      lights: ImageBitmap;
    },
    ground: GroundPlan,
    buildings: ArrayBuffer | null,
  ) {
    const wn = 1024,
      water = pixels(img.water, wn).d;
    super(
      def,
      meta,
      inner,
      outer,
      (u, v) => water[(Math.min(wn - 1, Math.max(0, (v * wn) | 0)) * wn + Math.min(wn - 1, Math.max(0, (u * wn) | 0))) * 4],
    );
    this.ground = ground;
    this.meta = meta;
    this.buildingsRaw = buildings;
    const mk = (b: ImageBitmap, srgb: boolean) => {
      const t = new Texture(b as unknown as HTMLImageElement);
      t.flipY = false;
      t.minFilter = LinearMipmapLinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = srgb ? 8 : 2;
      if (srgb) t.colorSpace = SRGBColorSpace;
      t.needsUpdate = true;
      return t;
    };
    this.tex = {
      inner: mk(img.inner, true),
      outer: img.outer && mk(img.outer, true),
      water: mk(img.water, false),
      waterOuter: img.waterOuter && mk(img.waterOuter, false),
      ground: mk(img.ground, false),
      lights: mk(img.lights, false),
    };
    this.tex.ground.anisotropy = 4;
    // mapa clareado uma vez só (ctx.filter não existe no Safari)
    const bright = (c: HTMLCanvasElement) => {
      const g = c.getContext('2d')!,
        d = g.getImageData(0, 0, c.width, c.height),
        k = def.sea ? 1.6 : 0.95;
      for (let i = 0; i < d.data.length; i += 4) {
        d.data[i] *= k;
        d.data[i + 1] *= k;
        d.data[i + 2] *= k;
      }
      const o = document.createElement('canvas');
      o.width = c.width;
      o.height = c.height;
      o.getContext('2d')!.putImageData(d, 0, 0);
      return o;
    };
    const col = pixels(img.inner, 1024);
    this.color = col.d;
    this.colorN = 1024;
    this.thumb = bright(col.c);
    this.thumbOuter = img.outer && bright(pixels(img.outer, 512).c);
  }
  /** Cor média (0..255) da imagem no ponto. */
  colorAt(x: number, z: number): [number, number, number] {
    const n = this.colorN,
      s = this.inner.size,
      i = Math.min(n - 1, Math.max(0, ((x / s + 0.5) * n) | 0)),
      j = Math.min(n - 1, Math.max(0, ((z / s + 0.5) * n) | 0)),
      k = (j * n + i) * 4;
    return [this.color[k], this.color[k + 1], this.color[k + 2]];
  }

  dispose() {
    Object.values(this.tex).forEach(t => {
      if (t) {
        (t.image as ImageBitmap).close?.();
        t.dispose();
      }
    });
  }
}

export function decode(buf: ArrayBuffer, m: LayerMeta): Float32Array {
  const n = m.hn,
    c = n * n,
    b = new Uint8Array(buf),
    out = new Float32Array(c);
  for (let y = 0, i = 0; y < n; y++) {
    let v = 0;
    for (let x = 0; x < n; x++, i++) {
      v = (v + (b[i] | (b[i + c] << 8))) & 0xffff;
      out[i] = v * m.scale + m.offset;
    }
  }
  return out;
}

export async function loadScene(def: SceneDef, maxTex: number, onProgress: (f: number) => void): Promise<SceneData> {
  const base = `${import.meta.env.BASE_URL}scenes/${def.id}/`;
  const get = async (f: string) => {
    const r = await fetch(base + f);
    if (!r.ok) throw new Error(`Falha ao baixar ${f} (${r.status})`);
    return r;
  };
  const meta: Meta = await (await get('meta.json')).json();
  const parts: [string, number][] = [
    ['inner.webp', 50],
    ['inner.hgt', 15],
    ['water.webp', 2],
    ['ground.webp', 1],
    ['ground.json', 1],
    ['lights.webp', 1],
  ];
  if (meta.layers.outer) parts.push(['outer.webp', 12], ['outer.hgt', 10], ['water-outer.webp', 1]);
  if (meta.buildings) parts.push(['buildings.bin', 30]);
  const total = parts.reduce((a, p) => a + p[1], 0);
  let done = 0;
  const files = Object.fromEntries(
    await Promise.all(
      parts.map(async ([f, w]) => {
        const r = await get(f);
        const v = f.endsWith('.webp')
          ? await createImageBitmap(await r.blob(), {
              colorSpaceConversion: 'none',
              premultiplyAlpha: 'none',
              ...(f === 'inner.webp' && maxTex < 4096 && meta.layers.inner.size > 30000
                ? { resizeWidth: 2048, resizeHeight: 2048, resizeQuality: 'high' as const }
                : {}),
            })
          : await gunzip(await r.arrayBuffer());
        done += w;
        onProgress(done / total);
        return [f, v];
      }),
    ),
  ) as Record<string, never>;
  return new SceneData(
    def,
    meta,
    decode(files['inner.hgt'], meta.layers.inner),
    meta.layers.outer ? decode(files['outer.hgt'], meta.layers.outer) : null,
    {
      inner: files['inner.webp'],
      outer: files['outer.webp'] ?? null,
      water: files['water.webp'],
      waterOuter: files['water-outer.webp'] ?? null,
      ground: files['ground.webp'],
      lights: files['lights.webp'],
    },
    JSON.parse(new TextDecoder().decode(files['ground.json'])) as GroundPlan,
    files['buildings.bin'] ?? null,
  );
}

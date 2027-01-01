import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  type Material,
  NoColorSpace,
  Object3D,
  Quaternion,
  RepeatWrapping,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three';
import { withAtmosphere } from '../world/atmosphere.ts';

// Ferramentas de modelagem. Corpo: x direita, y cima, z para trás; origem no centro de gravidade.
export interface Ring {
  z: number;
  y: number;
  w: number;
  h: number;
  hb?: number;
  n?: number;
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const cr = (a: number, b: number, c: number, d: number, t: number) =>
  0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

/** Casco por seções (superelipses) com interpolação suave. uv: x = comprimento (nariz 0), y = volta (topo 0, direita .25, base .5). */
export function loft(rings: Ring[], seg = 28, sub = 5, capEnd = true): BufferGeometry {
  const R: Required<Ring>[] = [],
    f = (r: Ring) => ({ hb: r.h, n: 2, ...r });
  const rs = rings.map(f),
    k = (i: number) => rs[Math.max(0, Math.min(rs.length - 1, i))];
  for (let i = 0; i < rs.length - 1; i++)
    for (let j = 0; j < sub; j++) {
      const t = j / sub,
        [a, b, c, d] = [k(i - 1), k(i), k(i + 1), k(i + 2)],
        g = (q: keyof Required<Ring>) => cr(a[q], b[q], c[q], d[q], t);
      R.push({
        z: lerp(b.z, c.z, t),
        y: g('y'),
        w: Math.max(0.002, g('w')),
        h: Math.max(0.002, g('h')),
        hb: Math.max(0.002, g('hb')),
        n: lerp(b.n, c.n, t),
      });
    }
  R.push(rs[rs.length - 1]);
  const p: number[] = [],
    uv: number[] = [],
    ix: number[] = [],
    z0 = R[0].z,
    L = R[R.length - 1].z - z0,
    N = seg + 1;
  for (const r of R)
    for (let s = 0; s <= seg; s++) {
      const a = (s / seg) * Math.PI * 2,
        sn = Math.sin(a),
        cs = Math.cos(a),
        e = 2 / r.n;
      p.push(Math.sign(sn) * Math.pow(Math.abs(sn), e) * r.w, r.y + Math.sign(cs) * Math.pow(Math.abs(cs), e) * (cs > 0 ? r.h : r.hb), r.z);
      uv.push((r.z - z0) / L, s / seg);
    }
  for (let i = 0; i < R.length - 1; i++)
    for (let s = 0; s < seg; s++) {
      const a = i * N + s,
        b = a + 1,
        c = a + N,
        d = c + 1;
      ix.push(a, c, b, b, c, d);
    }
  for (const e of capEnd ? [0, R.length - 1] : []) {
    const r = R[e],
      c = p.length / 3;
    p.push(0, r.y, r.z);
    uv.push(e ? 1 : 0, 0.5);
    for (let s = 0; s < seg; s++) {
      const a = e * N + s;
      if (e) ix.push(a + 1, a, c);
      else ix.push(a, a + 1, c);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(ix);
  g.computeVertexNormals();
  const n = g.getAttribute('normal'); // costura da textura
  for (let i = 0; i < R.length; i++) {
    const a = i * N,
      b = a + seg,
      v = new Vector3(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
    n.setXYZ(a, v.x, v.y, v.z);
    n.setXYZ(b, v.x, v.y, v.z);
  }
  return g;
}

/** Seção de asa: p = bordo de ataque, c = corda, t = espessura relativa. */
export interface Sec {
  p: [number, number, number];
  c: number;
  t: number;
  tw?: number;
}
const naca = (x: number, t: number) => 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);

/** Trecho de asa entre duas ou mais seções, da fração de corda c0 até c1. vert = deriva vertical. */
export function foil(secs: Sec[], c0 = 0, c1 = 1, vert = false, camber = 0.02): BufferGeometry {
  const M = 11,
    xs = Array.from({ length: M }, (_, i) => {
      const u = i / (M - 1);
      return c0 + (c1 - c0) * (c0 === 0 ? 1 - Math.cos((u * Math.PI) / 2) : u);
    });
  const prof = [
      ...xs.map(x => [x, 1]),
      ...xs
        .slice()
        .reverse()
        .map(x => [x, -1]),
    ],
    K = prof.length,
    p: number[] = [],
    uv: number[] = [],
    ix: number[] = [];
  const put = (s: Sec, x: number, side: number) => {
    const y = ((vert ? 0 : camber * 4 * x * (1 - x)) + side * naca(x, s.t)) * s.c,
      z = x * s.c,
      tw = s.tw ?? 0;
    if (vert) p.push(s.p[0] - y, s.p[1], s.p[2] + z);
    else p.push(s.p[0], s.p[1] + y - Math.sin(tw) * (z - s.c * 0.3), s.p[2] + z);
  };
  secs.forEach((s, i) =>
    prof.forEach(([x, sd]) => {
      put(s, x, sd);
      uv.push(i / (secs.length - 1), x);
    }),
  );
  const flip = vert ? secs[1].p[1] < secs[0].p[1] : secs[1].p[0] < secs[0].p[0],
    tri = (a: number, b: number, c: number) => (flip ? ix.push(a, c, b) : ix.push(a, b, c));
  for (let i = 0; i < secs.length - 1; i++)
    for (let j = 0; j < K; j++) {
      const a = i * K + j,
        b = i * K + ((j + 1) % K),
        c = a + K,
        d = b + K;
      tri(a, b, c);
      tri(b, d, c);
    }
  for (const e of [0, secs.length - 1]) {
    const o = p.length / 3;
    prof.forEach(([x, sd]) => {
      put(secs[e], x, sd);
      uv.push(e ? 1 : 0, x);
    });
    for (let j = 1; j < K - 1; j++) e ? tri(o, o + j, o + j + 1) : tri(o, o + j + 1, o + j);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(ix);
  return crease(g);
}

/** Normais suaves, mas com quina onde o ângulo passa de ~40°. */
function crease(g: BufferGeometry): BufferGeometry {
  const n = g.toNonIndexed(),
    p = n.getAttribute('position'),
    c = p.count,
    fn: Vector3[] = [],
    map = new Map<string, number[]>(),
    a = new Vector3(),
    b = new Vector3(),
    d = new Vector3();
  for (let i = 0; i < c; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1).sub(a);
    d.fromBufferAttribute(p, i + 2).sub(a);
    const f = new Vector3().crossVectors(b, d);
    fn.push(f);
  }
  const key = (i: number) => `${Math.round(p.getX(i) * 2000)},${Math.round(p.getY(i) * 2000)},${Math.round(p.getZ(i) * 2000)}`;
  for (let i = 0; i < c; i++) {
    const k = key(i),
      l = map.get(k);
    if (l) l.push(i);
    else map.set(k, [i]);
  }
  const out = new Float32Array(c * 3);
  for (let i = 0; i < c; i++) {
    const f = fn[(i / 3) | 0],
      u = f.clone().normalize(),
      s = new Vector3();
    for (const j of map.get(key(i))!) {
      const h = fn[(j / 3) | 0];
      if (h.lengthSq() > 1e-16 && u.dot(d.copy(h).normalize()) > 0.72) s.add(h);
    }
    if (s.lengthSq() < 1e-18) s.copy(u);
    s.normalize();
    out.set([s.x, s.y, s.z], i * 3);
  }
  n.setAttribute('normal', new BufferAttribute(out, 3));
  return n;
}

export const mirror = (s: Sec[]): Sec[] => s.map(q => ({ ...q, p: [-q.p[0], q.p[1], q.p[2]] }));
/** interpola uma seção em uma fração da envergadura de um par */
export const mid = (a: Sec, b: Sec, t: number): Sec => ({
  p: [lerp(a.p[0], b.p[0], t), lerp(a.p[1], b.p[1], t), lerp(a.p[2], b.p[2], t)],
  c: lerp(a.c, b.c, t),
  t: lerp(a.t, b.t, t),
  tw: lerp(a.tw ?? 0, b.tw ?? 0, t),
});

/** Superfície móvel articulada na linha de dobradiça (fração hx da corda). */
export class Hinged {
  readonly pivot = new Group();
  private readonly axis = new Vector3();
  private readonly base = new Vector3();
  constructor(secs: [Sec, Sec], hx: number, mat: Material, vert = false, end = 1) {
    const h = (s: Sec) => new Vector3(s.p[0], s.p[1], s.p[2] + s.c * hx),
      a = h(secs[0]),
      b = h(secs[1]);
    const g = foil(secs, hx + 0.004, end, vert);
    g.translate(-a.x, -a.y, -a.z);
    const m = new Mesh(g, mat);
    m.castShadow = m.receiveShadow = true;
    this.pivot.add(m);
    this.pivot.position.copy(a);
    this.base.copy(a);
    this.axis.copy(b).sub(a).normalize();
    if (vert ? this.axis.y < 0 : this.axis.x < 0) this.axis.negate();
  }
  /** ângulo + = bordo de fuga para baixo (ou para a direita, na deriva) */
  set(angle: number, aft = 0) {
    this.pivot.quaternion.setFromAxisAngle(this.axis, angle);
    this.pivot.position.set(this.base.x, this.base.y - Math.abs(aft) * 0.25, this.base.z + aft);
  }
}

// ---------- materiais ----------
export const paint = (color: number | string, o: { rough?: number; metal?: number; map?: CanvasTexture; rmap?: CanvasTexture } = {}) =>
  withAtmosphere(
    new MeshStandardMaterial({
      color,
      roughness: o.rough ?? 0.34,
      metalness: o.metal ?? 0.05,
      map: o.map ?? null,
      roughnessMap: o.rmap ?? null,
      envMapIntensity: 0.9,
    }),
  );
export const metal = (color = 0x9a9da0, rough = 0.35) => paint(color, { rough, metal: 0.85 });
export const rubber = () => paint(0x17181a, { rough: 0.9 });
export const glass = (tint = 0x9fb6bd, op = 0.26) => {
  const m = withAtmosphere(
    new MeshPhysicalMaterial({
      color: tint,
      roughness: 0.03,
      metalness: 0,
      transparent: true,
      opacity: op,
      side: DoubleSide,
      envMapIntensity: 1.6,
      depthWrite: false,
    }),
  );
  return m;
};

/** Pintura de fuselagem: canvas com x = comprimento, y = volta. Vidros também escrevem no mapa de rugosidade. */
export class Skin {
  readonly c: CanvasRenderingContext2D;
  readonly r: CanvasRenderingContext2D;
  readonly W: number;
  readonly H: number;
  private readonly z0: number;
  private readonly L: number;
  constructor(z0: number, z1: number, W: number, H: number, base: string) {
    const mk = () => {
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      return c.getContext('2d')!;
    };
    this.c = mk();
    this.r = mk();
    this.W = W;
    this.H = H;
    this.z0 = z0;
    this.L = z1 - z0;
    this.c.fillStyle = base;
    this.c.fillRect(0, 0, W, H);
    this.r.fillStyle = 'rgb(0,90,0)';
    this.r.fillRect(0, 0, W, H);
  }
  X = (z: number) => ((z - this.z0) / this.L) * this.W;
  /** ângulo em graus a partir do topo; lado: 1 direita, -1 esquerda */
  Y = (deg: number, side: 1 | -1) => (side > 0 ? deg / 360 : 1 - deg / 360) * this.H;
  poly(pts: [number, number][], fill: string, isGlass = false, sides: (1 | -1)[] = [1, -1]) {
    for (const s of sides)
      for (const g of isGlass ? [this.c, this.r] : [this.c]) {
        g.beginPath();
        pts.forEach(([z, a], i) => (i ? g.lineTo : g.moveTo).call(g, this.X(z), this.Y(a, s)));
        g.closePath();
        g.fillStyle = g === this.r ? 'rgb(0,8,0)' : fill;
        g.fill();
        if (isGlass && g === this.c) {
          g.strokeStyle = 'rgba(20,20,22,.9)';
          g.lineWidth = 2;
          g.stroke();
        }
      }
  }
  /** faixa suave definida por curva ângulo(z), de cima (a0) até baixo (a1) */
  band(z0: number, z1: number, a0: (t: number) => number, a1: (t: number) => number, fill: string) {
    const n = 40,
      p: [number, number][] = [];
    for (let i = 0; i <= n; i++) p.push([lerp(z0, z1, i / n), a0(i / n)]);
    for (let i = n; i >= 0; i--) p.push([lerp(z0, z1, i / n), a1(i / n)]);
    this.poly(p, fill);
  }
  text(s: string, z: number, deg: number, size: number, fill: string, circ: number, font = '700') {
    for (const sd of [1, -1] as const) {
      const g = this.c;
      g.save();
      g.translate(this.X(z), this.Y(deg, sd));
      g.scale((sd > 0 ? -1 : 1) * (this.W / this.L), (sd > 0 ? 1 : -1) * (this.H / circ));
      g.font = `${font} ${size * 100}px "B612", sans-serif`;
      g.scale(0.01, 0.01);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = fill;
      g.fillText(s, 0, 0);
      g.restore();
    }
  }
  line(pts: [number, number][], col = 'rgba(30,34,40,.28)', w = 1.3) {
    for (const s of [1, -1] as const) {
      const g = this.c;
      g.beginPath();
      pts.forEach(([z, a], i) => (i ? g.lineTo : g.moveTo).call(g, this.X(z), this.Y(a, s)));
      g.strokeStyle = col;
      g.lineWidth = w;
      g.stroke();
    }
  }
  material(rough = 1): MeshStandardMaterial {
    const t = new CanvasTexture(this.c.canvas),
      r = new CanvasTexture(this.r.canvas);
    t.flipY = r.flipY = false;
    t.colorSpace = SRGBColorSpace;
    r.colorSpace = NoColorSpace;
    t.anisotropy = 8;
    t.wrapT = r.wrapT = RepeatWrapping;
    return paint(0xffffff, { map: t, rmap: r, rough });
  }
}

// ---------- peças ----------
export const mesh = (g: BufferGeometry, m: Material, parent?: Object3D, x = 0, y = 0, z = 0) => {
  const o = new Mesh(g, m);
  o.position.set(x, y, z);
  o.castShadow = o.receiveShadow = true;
  parent?.add(o);
  return o;
};
export function rod(a: [number, number, number], b: [number, number, number], r: number, m: Material, parent: Object3D, flat = 1) {
  const A = new Vector3(...a),
    B = new Vector3(...b),
    g = new CylinderGeometry(r, r, A.distanceTo(B), 10);
  const o = mesh(g, m, parent);
  g.scale(1, 1, flat);
  o.position.copy(A).add(B).multiplyScalar(0.5);
  o.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), B.sub(A).normalize());
  return o;
}

export interface Leg {
  update(gear: number, strut: number, spin: number, steer: number): void;
  root: Group;
}
/** Perna de trem: contato = ponto de toque do pneu (igual ao da física); recolhe girando em torno da fixação. */
export function leg(
  parent: Object3D,
  contact: [number, number, number],
  top: [number, number, number],
  r: number,
  w: number,
  wheels: number,
  axis: 'x' | 'z',
  ang: number,
  leg: Material,
  tire: Material,
  hub: Material,
): Leg {
  const root = new Group();
  root.position.set(...top);
  parent.add(root);
  const sl = new Group();
  root.add(sl);
  const cx = contact[0] - top[0],
    cy = contact[1] - top[1] + r,
    cz = contact[2] - top[2];
  rod([0, 0, 0], [cx * 0.55, cy * 0.55, cz * 0.55], r * 0.24, leg, root);
  rod([cx * 0.4, cy * 0.4, cz * 0.4], [cx, cy, cz], r * 0.15, hub, sl);
  rod([0, cy * 0.1, axis === 'x' ? -r * 1.5 : 0], [cx * 0.5, cy * 0.55, cz * 0.5], r * 0.09, leg, root);
  const st = new Group();
  st.position.set(cx, cy, cz);
  sl.add(st);
  const sp: Object3D[] = [];
  for (let i = 0; i < wheels; i++) {
    const g = new Group(),
      x = wheels === 1 ? 0 : (i - 0.5) * w * 2.3;
    g.position.x = x;
    st.add(g);
    sp.push(g);
    const t = new TorusGeometry(r - w * 0.5, w * 0.5, 10, 22);
    t.rotateY(Math.PI / 2);
    t.scale(1.15, 1, 1);
    mesh(t, tire, g);
    const h = new CylinderGeometry(r * 0.62, r * 0.62, w * 0.8, 16);
    h.rotateZ(Math.PI / 2);
    mesh(h, hub, g);
  }
  if (wheels > 1) rod([-w * 1.2, 0, 0], [w * 1.2, 0, 0], r * 0.14, hub, st);
  const q = new Quaternion(),
    ax = axis === 'x' ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1);
  return {
    root,
    update(gear, strut, spin, steer) {
      root.visible = gear > 0.02;
      root.quaternion.copy(q.setFromAxisAngle(ax, (1 - gear) * ang));
      sl.position.y = Math.min(strut, r);
      st.rotation.y = -steer;
      for (const s of sp) s.rotation.x = -spin / r;
    },
  };
}

/** Hélice: pás torcidas visíveis em baixa rotação e disco borrado em alta. */
export function propeller(
  parent: Object3D,
  z: number,
  R: number,
  blades: number,
  chord: number,
  blade: Material,
  tip: string,
  spinner: Material,
  sr: number,
  sl: number,
) {
  const g = new Group();
  g.position.z = z;
  parent.add(g);
  const b = new Group();
  g.add(b);
  for (let i = 0; i < blades; i++) {
    const pr = new BufferGeometry(),
      p: number[] = [],
      ix: number[] = [],
      n = 10;
    for (let k = 0; k <= n; k++) {
      const t = k / n,
        rr = lerp(sr * 0.8, R, t),
        c = chord * Math.sin(Math.PI * (0.18 + 0.74 * t)) * (t > 0.95 ? 0.7 : 1),
        a = lerp(1.0, 0.3, Math.sqrt(t));
      for (const [u, h] of [
        [-0.5, 0],
        [0, 0.07],
        [0.5, 0],
        [0, -0.03],
      ]) {
        const x = u * c,
          y = h * c;
        p.push(x * Math.cos(a) - y * Math.sin(a), rr, -(x * Math.sin(a) + y * Math.cos(a)));
      }
    }
    for (let k = 0; k < n; k++)
      for (let j = 0; j < 4; j++) {
        const a = k * 4 + j,
          c = k * 4 + ((j + 1) % 4);
        ix.push(a, c, a + 4, c, c + 4, a + 4);
      }
    pr.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
    pr.setIndex(ix);
    pr.computeVertexNormals();
    const m = mesh(pr, blade, b);
    m.rotation.z = (i / blades) * Math.PI * 2;
  }
  const sp = new LatheGeometry(
    Array.from({ length: 9 }, (_, i) => new Vector2(sr * Math.sqrt(1 - (i / 8) ** 2) + 0.001, (i / 8) * sl)),
    24,
  );
  sp.rotateX(-Math.PI / 2);
  mesh(sp, spinner, g, 0, 0, 0.02);
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d')!,
    gr = x.createRadialGradient(128, 128, 10, 128, 128, 127);
  gr.addColorStop(0, 'rgba(30,30,34,.5)');
  gr.addColorStop(0.5, 'rgba(40,40,44,.2)');
  gr.addColorStop(0.93, 'rgba(60,60,64,.13)');
  gr.addColorStop(0.94, tip);
  gr.addColorStop(0.985, tip);
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = gr;
  x.fillRect(0, 0, 256, 256);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  const dm = new MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, side: DoubleSide, opacity: 0.8 }),
    disc = new Mesh(new CircleGeometry(R, 40), dm);
  disc.userData.noShadow = true;
  disc.userData.outside = true;
  g.add(disc);
  return {
    group: g,
    /** visto de dentro, o disco quase some */ inside: false,
    update(rpm: number, dt: number) {
      const w = (rpm / 60) * Math.PI * 2,
        f = Math.min(1, Math.max(0, (rpm - 250) / 500));
      g.rotation.z -= Math.min(w * dt, 1.1 + 0.37);
      b.visible = f < 0.999;
      disc.visible = f > 0;
      dm.opacity = f * (this.inside ? 0.22 : 0.85);
    },
  };
}

/** Nacele de turbofan com bordo de entrada metálico, fan e cone de escape. */
export function turbofan(parent: Object3D, x: number, y: number, z0: number, z1: number, R: number, cowl: Material, lip: Material) {
  const g = new Group();
  g.position.set(x, y, 0);
  parent.add(g);
  const L = z1 - z0,
    P = (a: [number, number][], m: Material) => {
      const l = new LatheGeometry(
        a.map(([r, z]) => new Vector2(r * R, z * L)),
        36,
      );
      l.rotateX(Math.PI / 2);
      l.translate(0, 0, z0);
      const o = mesh(l, m, g);
      (o.material as MeshStandardMaterial).side = DoubleSide;
      return o;
    };
  P(
    [
      [0.83, 0.05],
      [0.84, 0.015],
      [0.88, 0],
      [0.93, 0.012],
      [0.965, 0.05],
    ],
    lip,
  );
  P(
    [
      [0.965, 0.05],
      [1, 0.16],
      [1, 0.4],
      [0.95, 0.65],
      [0.8, 0.88],
      [0.76, 0.88],
      [0.8, 0.6],
    ],
    cowl,
  );
  P(
    [
      [0.83, 0.05],
      [0.82, 0.12],
      [0.84, 0.22],
    ],
    paint(0x55595e, { rough: 0.5, metal: 0.4 }),
  );
  P(
    [
      [0.55, 0.7],
      [0.52, 0.95],
      [0.4, 1.0],
      [0.38, 0.9],
    ],
    metal(0x6d6862, 0.45),
  );
  P(
    [
      [0.3, 0.88],
      [0.2, 1.06],
      [0.02, 1.16],
    ],
    metal(0x5d5a56, 0.5),
  );
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const q = c.getContext('2d')!;
  q.fillStyle = '#0b0c0e';
  q.fillRect(0, 0, 256, 256);
  q.translate(128, 128);
  for (let i = 0; i < 18; i++) {
    q.rotate(Math.PI / 9);
    q.beginPath();
    q.moveTo(0, 0);
    q.quadraticCurveTo(70, -6, 124, 20);
    q.lineTo(127, -6);
    q.quadraticCurveTo(70, -26, 0, 0);
    const gr = q.createLinearGradient(0, -20, 0, 20);
    gr.addColorStop(0, '#767c84');
    gr.addColorStop(1, '#24272b');
    q.fillStyle = gr;
    q.fill();
  }
  q.beginPath();
  q.arc(0, 0, 34, 0, 7);
  q.fillStyle = '#2d3034';
  q.fill();
  q.beginPath();
  q.arc(12, -10, 7, 0, 7);
  q.fillStyle = '#d9dcdf';
  q.fill();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  const f = mesh(new CircleGeometry(R * 0.84, 36), paint(0xffffff, { map: t, rough: 0.4, metal: 0.4 }), g, 0, 0, z0 + L * 0.2);
  f.rotation.y = Math.PI;
  f.castShadow = false;
  return {
    update(n: number, dt: number) {
      f.rotation.z += Math.min(0.9, (3 + n * 40) * dt);
    },
  };
}

let glow: CanvasTexture | null = null;
export function beacon(parent: Object3D, p: [number, number, number], color: number, size: number): Sprite {
  if (!glow) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!,
      r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, '#fff');
    r.addColorStop(0.18, 'rgba(255,255,255,.75)');
    r.addColorStop(0.45, 'rgba(255,255,255,.12)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
    glow = new CanvasTexture(c);
  }
  const s = new Sprite(
    new SpriteMaterial({ map: glow, color: new Color(color), blending: AdditiveBlending, depthWrite: false, transparent: true }),
  );
  s.scale.setScalar(size);
  s.position.set(...p);
  parent.add(s);
  return s;
}

export function pilot(parent: Object3D, x: number, y: number, z: number, helmet: number, s = 1) {
  const g = new Group();
  g.userData.pilot = true;
  g.position.set(x, y, z);
  g.scale.setScalar(s);
  parent.add(g);
  mesh(
    loft(
      [
        { z: -0.13, y: 0, w: 0.09, h: 0.1 },
        { z: -0.06, y: 0, w: 0.14, h: 0.15 },
        { z: 0.06, y: 0, w: 0.14, h: 0.15 },
        { z: 0.14, y: 0, w: 0.08, h: 0.09 },
      ],
      14,
      3,
    ),
    paint(helmet, { rough: 0.25 }),
    g,
  );
  mesh(
    loft(
      [
        { z: -0.15, y: -0.01, w: 0.06, h: 0.04 },
        { z: -0.12, y: -0.01, w: 0.12, h: 0.06 },
        { z: -0.06, y: -0.01, w: 0.145, h: 0.07 },
      ],
      12,
      2,
    ),
    paint(0x08090b, { rough: 0.08 }),
    g,
  );
  mesh(
    loft(
      [
        { z: -0.14, y: -0.42, w: 0.2, h: 0.2 },
        { z: 0.14, y: -0.42, w: 0.22, h: 0.24 },
      ],
      12,
      2,
    ),
    paint(0x3c4433, { rough: 0.9 }),
    g,
  );
  return g;
}
export function seat(parent: Object3D, y: number, z: number, h = 0.95, w = 0.42) {
  const g = new CylinderGeometry(w * 0.5, w * 0.5, h, 4);
  g.rotateY(Math.PI / 4);
  g.scale(1, 1, 0.45);
  const m = mesh(g, paint(0x202326, { rough: 0.85 }), parent, 0, y, z);
  m.rotation.x = 0.25;
}

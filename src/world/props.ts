import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Object3D,
  type PerspectiveCamera,
  Points,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { atmo, ATMO_GLSL, withAtmosphere } from './atmosphere.ts';
import { RUNWAY_RAISE, type Runway, type SceneData } from './data.ts';

// ---------- pistas ----------
class Quads {
  p: number[] = [];
  c: number[] = [];
  uv: number[] = [];
  i: number[] = [];
  private readonly r: Runway;
  constructor(r: Runway) {
    this.r = r;
  }
  /** retângulo em coordenadas da pista: t ao longo, s lateral */
  rect(t0: number, t1: number, s0: number, s1: number, y: number, col: [number, number, number], seg = 1) {
    if ((t1 - t0) * (s1 - s0) < 0) [s0, s1] = [s1, s0]; // mantém a face para cima
    const { r } = this,
      b = this.p.length / 3;
    for (let k = 0; k <= seg; k++)
      for (const s of [s0, s1]) {
        const t = t0 + ((t1 - t0) * k) / seg;
        this.p.push(r.a[0] + r.dx * t - r.dz * s, r.ha + (r.hb - r.ha) * (t / r.len) + RUNWAY_RAISE + y, r.a[1] + r.dz * t + r.dx * s);
        this.c.push(...col);
        this.uv.push(s, t);
      }
    for (let k = 0; k < seg; k++) {
      const a = b + k * 2;
      this.i.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
  }
  geometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.p), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.c), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute(
      'normal',
      new BufferAttribute(
        new Float32Array(this.p.length).map((_, i) => (i % 3 === 1 ? 1 : 0)),
        3,
      ),
    );
    g.setIndex(this.i);
    return g;
  }
}

function digits(text: string): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const num = text.slice(0, 2),
    l = text[2];
  g.font = '700 104px "B612 Mono", monospace';
  g.save();
  g.translate(64, l ? 176 : 128);
  g.scale(0.88, 1.45);
  g.fillText(num, 0, 0);
  g.restore();
  if (l) {
    g.save();
    g.translate(64, 50);
    g.scale(0.9, 1);
    g.fillText(l, 0, 0);
    g.restore();
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export class Airports {
  readonly group = new Group();
  private readonly papi: {
    m: Mesh<SphereGeometry, ShaderMaterial>;
    x: number;
    y: number;
    z: number;
    ang: number;
    dx: number;
    dz: number;
  }[] = [];
  constructor(data: SceneData, noise: { value: unknown }) {
    const surf = withAtmosphere(
      new MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.92,
        metalness: 0,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -8,
        side: DoubleSide,
        envMapIntensity: 0.5,
      }),
    );
    const base = surf.onBeforeCompile; // asfalto com desgaste e marcas de borracha
    surf.onBeforeCompile = (sh, r) => {
      base.call(surf, sh, r);
      sh.uniforms.tD = noise as never;
      sh.vertexShader = sh.vertexShader.replace('void main() {', 'varying vec2 vRw;\nvoid main() { vRw = uv;');
      sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'varying vec2 vRw; uniform sampler2D tD;\nvoid main() {').replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float g1 = texture2D(tD, vRw / 7.0).a, g2 = texture2D(tD, vec2(vRw.x / 12.0, vRw.y / 160.0)).b; diffuseColor.rgb *= 0.72 + 0.3 * g1 + 0.3 * g2;`,
      );
    };
    const marks = withAtmosphere(
      new MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.8,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -16,
        side: DoubleSide,
        envMapIntensity: 0.5,
      }),
    );
    const W: [number, number, number] = [0.78, 0.78, 0.74],
      lights: number[] = [],
      lc: number[] = [];
    for (const r of data.runways) {
      const h = r.width / 2,
        a = r.asphalt,
        q = new Quads(r),
        m = new Quads(r);
      q.rect(-55, r.len + 55, -h - 6, h + 6, -0.03, [a * 0.62, a * 0.6, a * 0.56], 40);
      q.rect(0, r.len, -h, h, 0, [a * 0.72, a * 0.72, a * 0.74], 40);
      const K: [number, number, number] = [a * 0.34, a * 0.34, a * 0.35];
      for (const e of [0, 1])
        for (const s of [-1, 1]) {
          const o = e ? (t: number) => r.len - t : (t: number) => t;
          for (let k = 0; k < 5; k++) {
            const w = 1.6 + k * 0.5;
            q.rect(
              o(240 + k * 45),
              o(560 - k * 30),
              s * 4.6 - w / 2,
              s * 4.6 + w / 2,
              0.004 + k * 0.001,
              K.map(v => v + (a * 0.72 - v) * (0.65 - k * 0.13)) as never,
            );
          }
        }
      for (const s of [-1, 1]) m.rect(0, r.len, s * (h - 1.4), s * (h - 0.5), 0.02, W, 40);
      for (let t = 100; t < r.len - 110; t += 50) m.rect(t, t + 30, -0.45, 0.45, 0.02, W);
      for (const e of [0, 1]) {
        const o = e ? (t: number) => r.len - t : (t: number) => t,
          nb = r.width >= 45 ? 6 : r.width >= 38 ? 5 : 4;
        for (let k = 0; k < nb; k++) for (const s of [-1, 1]) m.rect(o(6), o(36), s * (2 + k * 3.4), s * (3.8 + k * 3.4), 0.02, W);
        m.rect(o(0), o(1.8), -h + 1, h - 1, 0.02, W);
        const ap = r.len > 2400 ? 400 : 300;
        for (const s of [-1, 1]) m.rect(o(ap), o(ap + 45), s * 5, s * 11, 0.02, W);
        if (r.len > 2400)
          for (const t of [150, 550, 700])
            for (const s of [-1, 1])
              for (let k = 0; k < (t === 150 ? 3 : t === 550 ? 2 : 1); k++)
                m.rect(o(t), o(t + 22), s * (9 + k * 3), s * (10.8 + k * 3), 0.02, W);
        const n = new Mesh(
          new BufferGeometry(),
          withAtmosphere(
            new MeshStandardMaterial({
              map: digits(e ? r.idB : r.idA),
              transparent: true,
              roughness: 0.8,
              polygonOffset: true,
              polygonOffsetFactor: -4,
              polygonOffsetUnits: -16,
              side: DoubleSide,
              color: 0xd8d8d0,
            }),
          ),
        );
        const g = new Quads(r);
        g.rect(o(42), o(66), e ? 5.5 : -5.5, e ? -5.5 : 5.5, 0.025, [1, 1, 1]);
        n.geometry = g.geometry();
        n.geometry.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2));
        n.renderOrder = 2;
        this.group.add(n);
        // PAPI à esquerda de quem chega
        for (let k = 0; k < 4; k++) {
          const t = o(ap + 20),
            s = (e ? 1 : -1) * (h + 15 + k * 9),
            x = r.a[0] + r.dx * t - r.dz * s,
            z = r.a[1] + r.dz * t + r.dx * s,
            y = r.ha + (r.hb - r.ha) * (t / r.len) + 1;
          const pm = new Mesh(
            new SphereGeometry(0.5, 8, 6),
            new ShaderMaterial({
              uniforms: { c: { value: new Color() }, s: { value: 1 } },
              vertexShader: 'uniform float s; void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position * s, 1.0); }',
              fragmentShader: 'uniform vec3 c; void main() { gl_FragColor = vec4(c, 1.0); }',
            }),
          );
          pm.position.set(x, y, z);
          this.group.add(pm);
          this.papi.push({ m: pm, x, y, z, ang: [3.5, 3.17, 2.83, 2.5][k], dx: e ? -r.dx : r.dx, dz: e ? -r.dz : r.dz });
        }
      }
      const P = (t: number, s: number, c: number[]) => {
        lights.push(r.a[0] + r.dx * t - r.dz * s, r.ha + ((r.hb - r.ha) * t) / r.len + 0.6, r.a[1] + r.dz * t + r.dx * s);
        lc.push(...c);
      };
      for (let t = 0; t <= r.len; t += 60) for (const s of [-1, 1]) P(t, s * (h + 2), [1, 0.9, 0.7]);
      for (let k = -5; k <= 5; k++) {
        P(-2, (k * h) / 5, [0.2, 1, 0.45]);
        P(r.len + 2, (k * h) / 5, [0.2, 1, 0.45]);
      }
      const s = new Mesh(q.geometry(), surf),
        mk = new Mesh(m.geometry(), marks);
      s.renderOrder = 1;
      mk.renderOrder = 2;
      s.receiveShadow = false;
      this.group.add(s, mk);
    }
    this.taxiways(data, lights, lc);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(lights), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(lc), 3));
    this.group.add(
      new Points(
        g,
        new ShaderMaterial({
          transparent: true,
          depthWrite: false,
          uniforms: { ...atmo },
          vertexShader: `uniform float uNight, uPx; attribute vec3 color; varying vec3 vC; varying float vA;
      void main() { vC = color; vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; float d = -p.z; bool taxi = color.b > color.r * 2.0 && color.g < 0.5;
        gl_PointSize = uPx * clamp(900.0 / d, taxi ? 1.2 : mix(1.6, 3.2, uNight), taxi ? 5.0 : mix(7.0, 9.0, uNight)); vA = clamp(1.0 - d / (taxi ? 1800.0 : 9000.0 + 9000.0 * uNight), 0.0, 1.0) * (taxi ? 0.7 : 1.0); }`,
          fragmentShader: `varying vec3 vC; varying float vA; ${ATMO_GLSL} void main() { float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vC * 1.4, smoothstep(1.0, 0.2, d) * vA * mix(0.9, vC.b > vC.r * 2.0 && vC.g < 0.5 ? 0.0 : 0.45, smoothstep(0.1, 0.5, uSunDir.y) * (1.0 - uNight))); }`,
        }),
      ),
    );
    if (data.def.hangars) this.hangars(data);
  }

  /** Linha amarela no eixo das pistas de táxi e luzes azuis nas bordas. */
  private taxiways(data: SceneData, lights: number[], lc: number[]) {
    const p: number[] = [],
      ix: number[] = [];
    for (const l of data.ground.taxi)
      for (let i = 0; i + 3 < l.length; i += 2) {
        const [ax, az, bx, bz] = [l[i], l[i + 1], l[i + 2], l[i + 3]],
          L = Math.hypot(bx - ax, bz - az),
          n = Math.ceil(L / 8);
        if (L < 0.5) continue;
        const ux = (bx - ax) / L,
          uz = (bz - az) / L;
        for (let k = 0; k < n; k++) {
          const P = (t: number, s: number) => {
              const x = ax + ux * t - uz * s,
                z = az + uz * t + ux * s;
              return [x, data.terrain(x, z) + 0.06, z];
            },
            t0 = (L * k) / n,
            t1 = (L * (k + 1)) / n + 0.05,
            m = P((t0 + t1) / 2, 0);
          if (data.runwayAt(m[0], m[2], 1)) continue;
          const b = p.length / 3;
          p.push(...P(t0, -0.14), ...P(t0, 0.14), ...P(t1, -0.14), ...P(t1, 0.14));
          ix.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
          if (k % 5 === 2 || (n < 3 && !k))
            for (const s of [-8.5, 8.5]) {
              const q = P(t0, s);
              if (!data.runwayAt(q[0], q[2], 4)) {
                lights.push(q[0], q[1] + 0.35, q[2]);
                lc.push(0.1, 0.28, 1);
              }
            }
        }
      }
    if (!ix.length) return;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
    g.setAttribute(
      'normal',
      new BufferAttribute(
        new Float32Array(p.length).map((_, i) => (i % 3 === 1 ? 1 : 0)),
        3,
      ),
    );
    g.setIndex(ix);
    const m = new Mesh(
      g,
      withAtmosphere(
        new MeshStandardMaterial({
          color: 0xd9a514,
          roughness: 0.8,
          polygonOffset: true,
          polygonOffsetFactor: -3,
          polygonOffsetUnits: -12,
          side: DoubleSide,
          envMapIntensity: 0.5,
        }),
      ),
    );
    m.renderOrder = 1;
    this.group.add(m);
  }

  private hangars(data: SceneData) {
    const H = data.def.hangars!,
      r = data.runways[H.runway],
      wall: BufferGeometry[] = [],
      roof: BufferGeometry[] = [];
    const place = (g: BufferGeometry, t: number, s: number, dy = 0) => {
      const x = r.a[0] + r.dx * t - r.dz * s * H.side,
        z = r.a[1] + r.dz * t + r.dx * s * H.side;
      g.rotateY(-Math.atan2(r.dz, r.dx));
      g.translate(x, data.terrain(x, z) + dy, z);
      return g;
    };
    for (let i = 0; i < H.count; i++) {
      const t = r.len * H.along + i * 52,
        s = r.width / 2 + 165;
      wall.push(place(new BoxGeometry(40, 10, 32).toNonIndexed(), t, s, 4));
      const c = new CylinderGeometry(20.4, 20.4, 33, 20, 1, false, -Math.PI / 2, Math.PI).toNonIndexed();
      c.rotateX(-Math.PI / 2);
      c.scale(1, 0.32, 1);
      roof.push(place(c, t, s, 9));
    }
    const t = r.len * H.along - 60,
      s = r.width / 2 + 150;
    wall.push(place(new CylinderGeometry(3, 3.6, 22, 12).toNonIndexed(), t, s, 10));
    roof.push(place(new CylinderGeometry(5.4, 4.2, 4.5, 8).toNonIndexed(), t, s, 23));
    const add = (g: BufferGeometry[], c: number, ro: number) =>
      this.group.add(
        new Mesh(
          mergeGeometries(g)!,
          withAtmosphere(new MeshStandardMaterial({ color: c, roughness: ro, metalness: 0.1, side: DoubleSide })),
        ),
      );
    add(wall, 0xc9c6bc, 0.8);
    add(roof, 0x6f7f86, 0.5);
  }

  update(cam: PerspectiveCamera) {
    for (const p of this.papi) {
      const dx = cam.position.x - p.x,
        dz = cam.position.z - p.z,
        d = Math.hypot(dx, dz),
        front = dx * p.dx + dz * p.dz < 0,
        el = (Math.atan2(cam.position.y - p.y, d) * 180) / Math.PI;
      p.m.visible = front && d < 9000;
      p.m.material.uniforms.s.value = Math.max(1, d / 420);
      if (el > p.ang) p.m.material.uniforms.c.value.setRGB(1, 1, 1);
      else p.m.material.uniforms.c.value.setRGB(1, 0.06, 0.04);
    }
  }
}

// ---------- marcos do Rio ----------
export function rioLandmarks(data: SceneData): Group {
  const g = new Group(),
    stone = withAtmosphere(new MeshStandardMaterial({ color: 0xcfcabd, roughness: 0.85 })),
    conc = withAtmosphere(new MeshStandardMaterial({ color: 0xb9b5ab, roughness: 0.9 }));
  // Cristo Redentor: 30 m sobre pedestal de 8 m, voltado para leste
  const parts: BufferGeometry[] = [],
    add = (b: BufferGeometry, x: number, y: number, z: number, rz = 0) => {
      b.rotateZ(rz);
      b.translate(x, y, z);
      parts.push(b.index ? b.toNonIndexed() : b);
    };
  add(new BoxGeometry(9, 9, 9), 0, 4, 0);
  add(new CylinderGeometry(1.9, 3.3, 18, 14), 0, 17, 0);
  add(new CylinderGeometry(2.5, 2.1, 7, 14), 0, 28.5, 0);
  for (const s of [-1, 1]) {
    const a = new CylinderGeometry(0.75, 1.75, 12, 10);
    add(a, s * 8.3, 30, 0, (-s * Math.PI) / 2);
    add(new BoxGeometry(2.6, 0.9, 1.3), s * 13.6, 30, 0);
  }
  add(new CylinderGeometry(0.9, 1.1, 1.6, 10), 0, 32.8, 0);
  add(new SphereGeometry(1.75, 14, 10), 0, 35.1, 0);
  const c = new Mesh(mergeGeometries(parts)!, stone);
  const top = Math.max(data.terrain(-119.9, 5748.4), 700);
  c.position.set(-119.9, top, 5748.4);
  c.rotation.y = Math.PI / 2;
  g.add(c);
  // Ponte Rio–Niterói, traçado medido na imagem de satélite
  const pts = [
      [560, -3120],
      [700, -3265],
      [950, -3440],
      [1200, -3540],
      [1450, -3575],
      [1800, -3553],
      [3000, -3425],
      [4600, -3250],
      [5600, -3130],
      [6600, -3025],
      [8000, -2870],
      [8700, -2790],
      [9050, -2720],
      [9300, -2600],
      [9600, -2400],
    ],
    deck: BufferGeometry[] = [],
    pil: BufferGeometry[] = [];
  const H = (x: number) => 14 + 52 * Math.exp(-(((x - 5750) / 900) ** 2)) * 1.05,
    v = new Vector3(),
    X = new Vector3(1, 0, 0),
    q = new Quaternion(),
    M = new Matrix4();
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i],
      [bx, bz] = pts[i + 1],
      L = Math.hypot(bx - ax, bz - az),
      k = Math.max(1, Math.round(L / 75));
    for (let j = 0; j < k; j++) {
      const t0 = j / k,
        t1 = (j + 1) / k,
        x0 = ax + (bx - ax) * t0,
        x1 = ax + (bx - ax) * t1,
        z0 = az + (bz - az) * t0,
        z1 = az + (bz - az) * t1,
        y0 = H(x0),
        y1 = H(x1);
      v.set(x1 - x0, y1 - y0, z1 - z0);
      const l = v.length();
      q.setFromUnitVectors(X, v.normalize());
      const main = Math.abs(x0 - 5750) < 420,
        b = new BoxGeometry(l + 1, main ? 7 : 4, 26).toNonIndexed();
      M.compose(new Vector3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), q, new Vector3(1, 1, 1));
      b.applyMatrix4(M);
      deck.push(b);
      if (main && j % 3 && Math.abs(x0 - 5750) < 300) continue;
      const gy = data.terrain(x0, z0) - 4;
      for (const s of [-1, 1]) {
        const p = new BoxGeometry(4, y0 - gy, 5).toNonIndexed();
        p.translate(x0, (y0 + gy) / 2, z0 + s * 7);
        pil.push(p);
      }
    }
  }
  g.add(new Mesh(mergeGeometries(deck)!, conc), new Mesh(mergeGeometries(pil)!, conc));
  return g;
}

// ---------- árvores ----------
/** Árvores em volta da câmera, só onde a foto de satélite mostra vegetação. */
export class Trees {
  readonly mesh: InstancedMesh;
  private readonly data: SceneData;
  private last = new Vector3(1e9, 0, 0);
  private readonly max: number;
  private readonly o = new Object3D();
  private readonly c = new Color();
  constructor(data: SceneData, max: number) {
    this.data = data;
    this.max = max;
    const k = data.def.treeKind,
      parts: BufferGeometry[] = [];
    if (k === 'conifer') {
      for (const [y, r, h] of [
        [0.42, 0.24, 0.62],
        [0.72, 0.16, 0.5],
      ]) {
        const c = new ConeGeometry(r, h, 6, 1, true).toNonIndexed();
        c.translate(0, y, 0);
        parts.push(c);
      }
    } else {
      const a = new IcosahedronGeometry(0.42, 1);
      a.scale(1, k === 'shrub' ? 0.8 : 0.72, 1);
      a.translate(0, k === 'shrub' ? 0.35 : 0.55, 0);
      parts.push(a.index ? a.toNonIndexed() : a);
      if (k === 'broad') {
        const t = new CylinderGeometry(0.03, 0.045, 0.5, 5).toNonIndexed();
        t.translate(0, 0.25, 0);
        parts.push(t);
      }
    }
    const g = mergeGeometries(parts)!;
    g.computeVertexNormals();
    this.mesh = new InstancedMesh(g, withAtmosphere(new MeshLambertMaterial({ color: 0xffffff })), max);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.setColorAt(0, this.c);
  }
  update(cam: PerspectiveCamera) {
    const p = cam.position,
      agl = p.y - this.data.terrain(p.x, p.z),
      R = 1500;
    if (agl > 1400) {
      this.mesh.count = 0;
      this.last.set(1e9, 0, 0);
      return;
    }
    if (Math.hypot(p.x - this.last.x, p.z - this.last.z) < 90) return;
    this.last.copy(p);
    const d = this.data,
      [maxL, minG, dens] = d.def.trees,
      kind = d.def.treeKind,
      step = Math.sqrt((Math.PI * R * R * dens) / this.max) * 1.0,
      S = Math.max(13, step),
      i0 = Math.floor((p.x - R) / S),
      j0 = Math.floor((p.z - R) / S),
      nn = Math.ceil((2 * R) / S);
    let n = 0;
    for (let j = j0; j < j0 + nn && n < this.max; j++)
      for (let i = i0; i < i0 + nn && n < this.max; i++) {
        const r = Math.abs(Math.sin(i * 127.1 + j * 311.7) * 43758.5453) % 1,
          r2 = (r * 977.3) % 1,
          r3 = (r * 3571.7) % 1;
        const x = (i + r) * S,
          z = (j + r2) * S,
          dd = Math.hypot(x - p.x, z - p.z);
        if (dd > R || r3 > dens) continue;
        const [cr, cg, cb] = d.colorAt(x, z),
          L = (cr * 0.3 + cg * 0.55 + cb * 0.15) / 255;
        if (L > maxL * 2.6 || L < 0.03 || cg < minG * Math.max(cr, cb)) continue;
        if (d.isWater(x, z) || d.runwayAt(x, z, 130)) continue;
        const h = (kind === 'conifer' ? 17 : kind === 'broad' ? 11 : 5.5) * (0.65 + r2 * 0.7),
          f = Math.min(1, (R - dd) / 350);
        this.o.position.set(x, d.terrain(x, z) - 0.4, z);
        this.o.rotation.y = r * 6.28;
        this.o.scale.set(h * (0.9 + r3 * 0.3), h * f, h * (0.9 + r3 * 0.3));
        this.o.updateMatrix();
        this.mesh.setMatrixAt(n, this.o.matrix);
        this.c.setRGB(cr / 255, cg / 255, cb / 255, SRGBColorSpace).multiplyScalar(2.1 + r * 1.1);
        this.mesh.setColorAt(n, this.c);
        n++;
      }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }
  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as MeshLambertMaterial).dispose();
    this.mesh.dispose();
  }
}

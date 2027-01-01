import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Euler,
  Group,
  Mesh,
  MeshBasicMaterial,
  type MeshStandardMaterial,
  type Object3D,
  type Sprite,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildAircraft } from '../aircraft/models.ts';
import { beacon, paint } from '../aircraft/kit.ts';
import { Flight } from '../sim/flight.ts';
import { closest, LINE_HALF, Route } from '../sim/routes.ts';
import { SPECS, type AircraftId } from '../sim/specs.ts';
import { withAtmosphere } from './atmosphere.ts';
import type { SceneData } from './data.ts';

export interface Contact {
  name: string;
  x: number;
  y: number;
  z: number;
  hdg: number;
  dist: number;
  alert: boolean;
}
const NAME: Record<AircraftId, string> = { c172: 'Cessna', a29: 'A-29', e195: 'E195', gripen: 'Gripen', f22: 'F-22' };

const strip = (g: BufferGeometry) => {
  const q = g.index ? g.toNonIndexed() : g.clone();
  for (const k of Object.keys(q.attributes)) if (!['position', 'normal', 'uv'].includes(k)) q.deleteAttribute(k);
  if (!q.getAttribute('uv')) q.setAttribute('uv', new BufferAttribute(new Float32Array(q.getAttribute('position').count * 2), 2));
  return q;
};
const tint = (g: BufferGeometry, c: Color) => {
  const n = g.getAttribute('position').count,
    a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new BufferAttribute(a, 3));
  return g;
};

/** O mesmo modelo do jogador, parado em voo de cruzeiro e fundido em poucas malhas: de ~100 chamadas de desenho para 2 ou 3. */
function bakeModel(id: AircraftId): { g: BufferGeometry; m: MeshStandardMaterial | MeshBasicMaterial }[] {
  const s = SPECS[id],
    f = new Flight(s, { height: () => 0, isWater: () => false, obstacle: () => -Infinity }),
    model = buildAircraft(id);
  f.pos.y = 2000;
  f.gearDown = s.gearFixed;
  f.trimAt(s.cruise, 0);
  f.propRpm = 2000;
  f.n1 = 0.6;
  model.update(f, 0.01);
  model.root.updateMatrixWorld(true);
  const plain: BufferGeometry[] = [],
    out: { g: BufferGeometry; m: MeshStandardMaterial | MeshBasicMaterial }[] = [],
    dark = new Color(0x10161a);
  const walk = (o: Object3D) => {
    if (!o.visible || o.userData.pilot) return;
    const q = o as Mesh;
    if (q.isMesh) {
      const mat = q.material as MeshStandardMaterial,
        g = strip(q.geometry).applyMatrix4(q.matrixWorld);
      if (mat.map && mat.transparent)
        out.push({
          g,
          m: new MeshBasicMaterial({ map: mat.map, transparent: true, depthWrite: false, side: DoubleSide, opacity: mat.opacity }),
        });
      else if (mat.map) {
        // pintura em resolução menor: de longe não se nota, e poupa memória do celular
        const c = mat.map.image as HTMLCanvasElement,
          k = document.createElement('canvas');
        k.width = Math.min(1024, c.width);
        k.height = Math.min(512, c.height);
        k.getContext('2d')!.drawImage(c, 0, 0, k.width, k.height);
        const t = new CanvasTexture(k);
        t.colorSpace = SRGBColorSpace;
        t.flipY = mat.map.flipY;
        t.wrapS = mat.map.wrapS;
        t.wrapT = mat.map.wrapT;
        t.anisotropy = 4;
        out.push({ g, m: paint(0xffffff, { map: t, rough: 0.4 }) });
        mat.map.dispose();
        mat.roughnessMap?.dispose();
      } else if (!(mat.transparent && mat.opacity < 0.9 && !('roughness' in mat))) plain.push(tint(g, mat.transparent ? dark : mat.color));
      q.geometry.dispose();
      mat.dispose();
    }
    o.children.forEach(walk);
  };
  walk(model.root);
  const m = paint(0xffffff, { rough: 0.45, metal: 0.1 });
  m.vertexColors = true;
  m.side = DoubleSide;
  out.push({ g: mergeGeometries(plain)!, m });
  return out;
}

/** Silhueta de ~100 triângulos para longe. */
function farModel(id: AircraftId): BufferGeometry {
  const s = SPECS[id],
    L = s.length,
    r = id === 'e195' ? 1.55 : id === 'c172' ? 0.6 : 0.75,
    y = id === 'c172' ? 0.75 : id === 'e195' ? -0.6 : -0.1,
    body = new CylinderGeometry(r, r, L * 0.66, 8).rotateX(Math.PI / 2),
    nose = new ConeGeometry(r, L * 0.12, 8).rotateX(-Math.PI / 2).translate(0, 0, -L * 0.39),
    tail = new ConeGeometry(r, L * 0.24, 8).rotateX(Math.PI / 2).translate(0, 0, L * 0.45);
  const wing = (span: number, c: number, sweep: number, py: number, pz: number) => {
      const g = new BoxGeometry(span, c * 0.1, c, 2, 1, 1),
        p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const k = Math.abs(p.getX(i)) / (span / 2);
        p.setZ(i, p.getZ(i) * (1 - 0.55 * k) + sweep * k + pz);
        p.setY(i, p.getY(i) + py);
      }
      return g;
    },
    jet = s.engine.kind !== 'prop';
  return mergeGeometries(
    [
      body,
      nose,
      tail,
      wing(s.b, s.c * 1.25, jet ? s.b * 0.2 : 0, y, 0),
      wing(s.b * 0.34, s.c * 0.6, jet ? 1.5 : 0, r * 0.4, L * 0.43),
      new BoxGeometry(0.2, L * 0.16, s.c * 0.9).translate(0, r + L * 0.06, L * 0.43),
    ].map(strip),
  )!;
}

/** Trilha de condensação: fita que se alarga e some atrás do avião. */
function contrail(): Mesh {
  const p: number[] = [],
    c: number[] = [],
    ix: number[] = [],
    N = 14,
    W = 5;
  for (const up of [0, 1])
    for (let i = 0; i <= N; i++) {
      const t = i / N,
        z = 45 + t * t * 11000,
        h = 6 + t * 90,
        a = 0.95 * Math.min(1, i / 1.5) * (1 - t) ** 1.4;
      for (let k = 0; k < W; k++) {
        const u = (k / (W - 1)) * 2 - 1;
        p.push(up ? 0 : u * h, up ? u * h * 0.55 : 0, z);
        c.push(1, 1, 1, Math.abs(u) === 1 ? 0 : a * (1 - u * u * 0.5));
      }
    }
  for (const up of [0, 1])
    for (let i = 0; i < N; i++)
      for (let k = 0; k < W - 1; k++) {
        const a = (up * (N + 1) + i) * W + k;
        ix.push(a, a + 1, a + W, a + 1, a + W + 1, a + W);
      }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(c), 4));
  g.setIndex(ix);
  return new Mesh(
    g,
    withAtmosphere(
      new MeshBasicMaterial({
        color: new Color(1.5, 1.5, 1.5),
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
      }),
    ),
  );
}

interface Plane {
  id: AircraftId;
  route: Route;
  s: number;
  side: number;
  back: number;
  root: Group;
  near: Group;
  far: Mesh;
  strobe: Sprite;
  size: number;
  pos: Vector3;
  vel: Vector3;
}

export class Traffic {
  readonly group = new Group();
  contacts: Contact[] = [];
  private readonly planes: Plane[] = [];
  private t = 0;
  private alarm = 0;
  constructor(data: SceneData) {
    const near = new Map<AircraftId, ReturnType<typeof bakeModel>>(),
      far = new Map<AircraftId, BufferGeometry>(),
      grey = paint(0xd5dadd, { rough: 0.5 });
    data.def.traffic.forEach((def, i) => {
      const id = def.who,
        route = new Route(def, data.terrain.bind(data));
      if (!near.has(id)) {
        near.set(id, bakeModel(id));
        far.set(id, farModel(id));
      }
      // aerovias começam a caminho do centro, para cruzar o céu logo nos primeiros minutos
      const s0 = 'line' in def ? LINE_HALF - 16_000 - i * 5000 : route.len * ((i * 0.37 + 0.2) % 1);
      for (let k = 0; k <= (def.wing ?? 0); k++) {
        const root = new Group(),
          nr = new Group(),
          fr = new Mesh(far.get(id)!, grey),
          size = SPECS[id].length;
        for (const q of near.get(id)!) nr.add(new Mesh(q.g, q.m));
        root.add(nr, fr);
        root.rotation.order = 'YXZ';
        if ('alt' in def && def.alt > 8000) root.add(contrail());
        this.group.add(root);
        this.planes.push({
          id,
          route,
          s: s0,
          side: k * 28,
          back: k * 24,
          root,
          near: nr,
          far: fr,
          strobe: beacon(root, [0, size * 0.1, 0], 0xffffff, size * 0.5),
          size,
          pos: new Vector3(),
          vel: new Vector3(),
        });
      }
    });
    this.move(0);
  }

  private move(dt: number) {
    for (const p of this.planes) {
      p.s += p.route.v * dt;
      const q = p.route.at(p.s - p.back),
        c = Math.cos(q.hdg),
        s = Math.sin(q.hdg),
        v = p.route.v;
      p.pos.set(q.x + c * p.side, q.y - p.side * 0.12, q.z + s * p.side);
      p.vel.set(s * Math.cos(q.pitch) * v, Math.sin(q.pitch) * v, -c * Math.cos(q.pitch) * v);
      p.root.position.copy(p.pos);
      p.root.setRotationFromEuler(new Euler(q.pitch + 0.03, -q.hdg, -q.bank, 'YXZ'));
    }
  }

  /** Nova partida: o relógio do tráfego continua, mas ninguém começa em cima do jogador. */
  clear(p: Vector3) {
    for (const q of this.planes)
      for (let n = 0; n < 40 && q.pos.distanceTo(p) < 2500; n++) {
        for (const w of this.planes) if (w.route === q.route) w.s += 1000;
        this.move(0);
      }
    this.contacts = [];
    this.alarm = 0;
  }

  update(dt: number, f: Flight, cam: Vector3) {
    this.t += dt;
    this.move(dt);
    const out: Contact[] = [],
      rel = new Vector3(),
      rv = new Vector3();
    for (const p of this.planes) {
      const dc = p.pos.distanceTo(cam),
        d = p.pos.distanceTo(f.pos),
        near = dc < 90 * p.size;
      p.near.visible = near;
      p.far.visible = !near && dc < 1500 * p.size;
      const w = this.t % 1.2;
      p.strobe.visible = dc < 9000 && (w < 0.06 || (w > 0.16 && w < 0.22));
      p.strobe.scale.setScalar(Math.max(p.size * 0.5, dc * 0.006));
      if (d > 15_000) continue;
      const k = closest(rel.copy(p.pos).sub(f.pos), rv.copy(p.vel).sub(f.vel));
      if (dt && d < (p.size + f.s.length) * 0.42 && !f.onGround)
        f.crash(`Colisão com ${NAME[p.id] === 'Cessna' ? 'um' : 'o'} ${NAME[p.id]}`);
      out.push({
        name: NAME[p.id],
        x: p.pos.x,
        y: p.pos.y,
        z: p.pos.z,
        hdg: Math.atan2(p.vel.x, -p.vel.z),
        dist: d, // lado a lado, na mesma velocidade, é formatura e não risco
        alert: !f.onGround && rv.length() > 12 && k.t > 0 && k.t < 25 && k.d < 220,
      });
    }
    this.contacts = out.sort((a, b) => a.dist - b.dist);
    this.alarm = out.some(c => c.alert) ? 1.5 : Math.max(0, this.alarm - dt);
  }
  get alert() {
    return this.alarm > 0;
  }

  dispose() {
    this.group.traverse(o => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      const q = m.material as MeshStandardMaterial;
      q.map?.dispose();
      q.dispose();
    });
  }
}

import {
  BoxGeometry,
  type BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  CylinderGeometry,
  Group,
  LatheGeometry,
  type Material,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  ShaderMaterial,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Flight } from '../sim/flight.ts';
import { ATMO_GLSL, atmo } from '../world/atmosphere.ts';
import { mesh, metal, paint, rod } from './kit.ts';

// Cabine do Cessna 172. Os mostradores são desenhados uma vez num atlas; só ponteiros e cartões se movem, sem redesenhar textura por quadro.
const KT = 1.94384,
  FT = 3.28084,
  DEG = 180 / Math.PI,
  RAD = Math.PI / 180;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Posição do piloto e inclinação de repouso da cabeça: horizonte acima, seis instrumentos abaixo. */
export const C172_EYE: [number, number, number] = [-0.25, 0.64, -0.05];
export const C172_TILT = -11 * RAD;

const PANEL_Z = -0.72,
  R = 0.065,
  PITCH = 0.146,
  CX = -0.25,
  ROW1 = 0.392,
  ROW2 = ROW1 - PITCH;

// ---------- escalas: valor -> graus a partir do topo, sentido horário ----------
export const asiDeg = (kt: number) => (kt < 40 ? kt * 0.75 : 30 + (Math.min(kt, 205) - 40) * 1.95);
export const vsiDeg = (fpm: number) => -90 + clamp(fpm / 2000, -1, 1) * 170;
export const tachDeg = (rpm: number) => -120 + (clamp(rpm, 0, 3500) / 3500) * 240;

// ---------- atlas ----------
const CELL = 340,
  GRID = 3;
type Face = 'asi' | 'alt' | 'vsi' | 'card' | 'turn' | 'tach' | 'flap';
const FACES: Face[] = ['asi', 'alt', 'vsi', 'card', 'turn', 'tach', 'flap'];
const WHITE = '#f2f2ec';

function atlas(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = CELL * GRID;
  const g = c.getContext('2d')!;
  FACES.forEach((f, i) => {
    g.save();
    g.translate(((i % GRID) + 0.5) * CELL, (Math.floor(i / GRID) + 0.5) * CELL);
    g.scale(CELL / 2, CELL / 2); // daqui em diante, raio 1
    g.fillStyle = '#0d0e10';
    g.fillRect(-1, -1, 2, 2);
    draw[f](g);
    g.restore();
  });
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
type G = CanvasRenderingContext2D;
const polar = (deg: number, r: number): [number, number] => [Math.sin(deg * RAD) * r, -Math.cos(deg * RAD) * r];
function tick(g: G, deg: number, r0: number, r1: number, w: number, col = WHITE) {
  g.strokeStyle = col;
  g.lineWidth = w;
  g.beginPath();
  g.moveTo(...polar(deg, r0));
  g.lineTo(...polar(deg, r1));
  g.stroke();
}
function arc(g: G, a: number, b: number, r: number, w: number, col: string) {
  g.strokeStyle = col;
  g.lineWidth = w;
  g.beginPath();
  g.arc(0, 0, r, (a - 90) * RAD, (b - 90) * RAD);
  g.stroke();
}
function text(g: G, s: string, x: number, y: number, size: number, col = WHITE, rot = 0) {
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  g.scale(size / 100, size / 100);
  g.font = '700 100px "B612", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = col;
  g.fillText(s, 0, 6);
  g.restore();
}
const draw: Record<Face, (g: G) => void> = {
  asi(g) {
    arc(g, asiDeg(50), asiDeg(129), 0.9, 0.09, '#2fb457');
    arc(g, asiDeg(129), asiDeg(163), 0.9, 0.09, '#f2c230');
    arc(g, asiDeg(44), asiDeg(85), 0.81, 0.07, WHITE);
    for (let v = 40; v <= 200; v += 10) {
      tick(g, asiDeg(v), v % 20 ? 0.86 : 0.8, 0.96, 0.025);
      if (v % 20 === 0) text(g, String(v), ...polar(asiDeg(v), 0.6), 0.23);
    }
    tick(g, asiDeg(163), 0.74, 0.97, 0.05, '#ff3b30');
    text(g, 'KNOTS', 0, -0.3, 0.13);
  },
  alt(g) {
    for (let i = 0; i < 50; i++) tick(g, i * 7.2, i % 5 ? 0.88 : 0.8, 0.96, i % 5 ? 0.018 : 0.035);
    for (let i = 0; i < 10; i++) text(g, String(i), ...polar(i * 36, 0.64), 0.27);
    text(g, 'ALT', 0, -0.36, 0.13);
    text(g, '100 FEET', 0, 0.34, 0.1);
  },
  vsi(g) {
    for (let v = -2000; v <= 2000; v += 100) tick(g, vsiDeg(v), v % 500 ? 0.88 : 0.8, 0.96, v % 500 ? 0.018 : 0.035);
    for (const v of [0, 500, 1000, 1500, 2000])
      for (const s of v && v < 2000 ? [1, -1] : [1]) text(g, String(v / 100), ...polar(vsiDeg(v * s), 0.63), 0.22);
    text(g, 'UP', -0.5, -0.24, 0.12);
    text(g, 'DN', -0.5, 0.24, 0.12);
    text(g, '100 FT/MIN', 0.05, 0.3, 0.1);
  },
  card(g) {
    for (let d = 0; d < 360; d += 5) tick(g, d, d % 10 ? 0.86 : 0.78, 0.95, d % 10 ? 0.018 : 0.03);
    for (let d = 0; d < 360; d += 30)
      text(
        g,
        ({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' } as Record<number, string>)[d] ?? String(d / 10),
        ...polar(d, 0.63),
        d % 90 ? 0.2 : 0.27,
        d % 90 ? WHITE : '#ffd06a',
        d * RAD,
      );
  },
  turn(g) {
    for (const d of [90, 270, 110, 250]) tick(g, d, 0.8, 0.97, 0.06);
    text(g, 'L', -0.72, 0.5, 0.18);
    text(g, 'R', 0.72, 0.5, 0.18);
    text(g, '2 MIN', 0, 0.78, 0.12);
    g.fillStyle = '#e9e7dc';
    g.beginPath();
    g.roundRect(-0.46, 0.38, 0.92, 0.2, 0.1);
    g.fill();
    g.fillStyle = '#0d0e10';
    for (const x of [-0.13, 0.11]) g.fillRect(x, 0.38, 0.02, 0.2);
  },
  tach(g) {
    arc(g, tachDeg(2100), tachDeg(2700), 0.9, 0.09, '#2fb457');
    for (let v = 0; v <= 3500; v += 100) tick(g, tachDeg(v), v % 500 ? 0.87 : 0.8, 0.96, v % 500 ? 0.018 : 0.035);
    for (let v = 0; v <= 3500; v += 500) text(g, String(v / 100), ...polar(tachDeg(v), 0.62), 0.22);
    tick(g, tachDeg(2700), 0.76, 0.97, 0.05, '#ff3b30');
    text(g, 'RPM', 0, 0.42, 0.16);
    text(g, '×100', 0, 0.62, 0.12);
  },
  flap(g) {
    text(g, 'FLAPS', 0, -0.84, 0.2);
    for (let i = 0; i < 4; i++) {
      const y = -0.52 + i * 0.42;
      g.fillStyle = WHITE;
      g.fillRect(-0.02, y - 0.02, 0.28, 0.04);
      text(g, `${i * 10}`, 0.55, y, 0.26);
    }
  },
};
function cellUv(g: BufferGeometry, f: Face) {
  const i = FACES.indexOf(f),
    u = g.getAttribute('uv'),
    x = i % GRID,
    y = GRID - 1 - Math.floor(i / GRID);
  for (let k = 0; k < u.count; k++) u.setXY(k, (x + u.getX(k)) / GRID, (y + u.getY(k)) / GRID);
  return g;
}

/** Horizonte artificial: desenhado no shader a partir de inclinação e arfagem. */
function horizon(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { ...atmo, uBank: { value: 0 }, uPitch: { value: 0 }, uGlowIn: { value: 0 } },
    vertexShader:
      'varying vec2 vQ; void main() { vQ = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `varying vec2 vQ; uniform float uBank, uPitch, uGlowIn; ${ATMO_GLSL}
      float box(vec2 p, vec2 c, vec2 h) { vec2 d = abs(p - c) - h; float e = max(d.x, d.y), w = fwidth(e); return 1.0 - smoothstep(-w, w, e); }
      void main() {
        float c = cos(uBank), s = sin(uBank), w = fwidth(vQ.y) * 1.2, r = length(vQ);
        vec2 q = vec2(c * vQ.x + s * vQ.y, -s * vQ.x + c * vQ.y);
        float K = 0.0215, y = q.y + uPitch * K;            // K: raio por grau
        vec3 col = mix(vec3(0.20, 0.115, 0.055), vec3(0.10, 0.30, 0.62), smoothstep(-w, w, y));
        float ln = 1.0 - smoothstep(0.012, 0.012 + w, abs(y));
        for (int i = 1; i <= 4; i++) { float d = float(i) * 5.0 * K, h = i == 2 || i == 4 ? 0.24 : 0.12; ln = max(ln, (1.0 - smoothstep(0.008, 0.008 + w, abs(abs(y) - d))) * step(abs(q.x), h)); }
        ln *= step(r, 0.76); col = mix(col, vec3(0.88), ln);
        // escala de inclinação gira com a esfera; o triângulo laranja é fixo
        float a = degrees(atan(q.x, q.y)), rim = smoothstep(0.78 - w, 0.78, r); col = mix(col, col * 0.75, rim);
        float tk = 0.0; float M[9]; M[0] = 0.0; M[1] = 10.0; M[2] = -10.0; M[3] = 20.0; M[4] = -20.0; M[5] = 30.0; M[6] = -30.0; M[7] = 60.0; M[8] = -60.0;
        for (int i = 0; i < 9; i++) tk = max(tk, (1.0 - smoothstep(1.0, 2.2, abs(a - M[i]))) * step(i == 0 || i > 4 ? 0.79 : 0.87, r)); col = mix(col, vec3(0.9), tk);
        float tri = step(abs(vQ.x), (0.80 - vQ.y) * -0.55 + 0.085) * step(vQ.y, 0.80) * step(0.66, vQ.y); col = mix(col, vec3(1.0, 0.42, 0.05), tri * step(abs(vQ.x), (vQ.y - 0.64) * 0.5));
        float me = max(max(box(vQ, vec2(-0.4, 0.0), vec2(0.2, 0.022)), box(vQ, vec2(0.4, 0.0), vec2(0.2, 0.022))), 1.0 - smoothstep(0.035, 0.035 + w, r)); col = mix(col, vec3(1.0, 0.42, 0.05), me);
        gl_FragColor = vec4(col * (uAmbient * 1.15 + uGlowIn), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** Ponteiro plano apontando para cima: comprimento, largura na base e na ponta, cauda. */
function needle(len: number, w0: number, w1: number, tail = 0.15): BufferGeometry {
  const s = new Shape(
    [
      [-w0, -tail],
      [w0, -tail],
      [w0, len * 0.72],
      [w1, len],
      [-w1, len],
      [-w0, len * 0.72],
    ].map(([x, y]) => new Vector2(x * R, y * R)),
  );
  return new ShapeGeometry(s);
}

export interface Cockpit {
  group: Group;
  update(f: Flight, dt: number, night: number): void;
}

export function c172Cockpit(): Cockpit {
  const group = new Group(),
    tex = atlas();
  const dark = paint(0x2b2d30, { rough: 0.95 }),
    plastic = paint(0x857d70, { rough: 0.85 }),
    trim = paint(0xb5ad9c, { rough: 0.9 }),
    liner = paint(0xd6d2c6, { rough: 0.95 }),
    chrome = metal(0x9fa3a7, 0.35),
    black = paint(0x0b0c0d, { rough: 0.5 });
  const face = new MeshStandardMaterial({
    map: tex,
    emissiveMap: tex,
    emissive: 0xffffff,
    emissiveIntensity: 0.1,
    roughness: 0.55,
    envMapIntensity: 0.9,
  });
  const white = new MeshStandardMaterial({ color: 0xf4f4ee, emissive: 0xf4f4ee, emissiveIntensity: 0.1, roughness: 0.6 }),
    orange = new MeshStandardMaterial({ color: 0xff7a1a, emissive: 0xff7a1a, emissiveIntensity: 0.15, roughness: 0.6 });
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: Material, rx = 0, ry = 0, rz = 0) => {
    const o = mesh(new BoxGeometry(w, h, d), m, group, x, y, z);
    o.rotation.set(rx, ry, rz);
    return o;
  };

  // ---- estrutura ----
  box(1.08, 0.6, 0.03, 0, 0.19, PANEL_Z - 0.017, plastic);
  box(1.1, 0.02, 0.2, 0, 0.492, PANEL_Z - 0.07, dark, 0.05); // aba antirreflexo
  box(0.3, 0.3, 0.16, 0.02, -0.25, PANEL_Z + 0.02, plastic);
  box(1.1, 0.03, 2.2, 0, -0.55, 0.3, dark);
  for (const s of [-1, 1]) {
    const x = s * 0.535;
    box(0.03, 0.9, 1.32, x, -0.1, -0.2, trim);
    box(0.05, 0.05, 0.5, x - s * 0.03, 0.2, -0.05, dark); // porta e apoio de braço
    box(0.03, 0.92, 1.3, x, -0.1, 1.12, trim);
    box(0.04, 0.035, 2.5, x, 0.36, 0.45, plastic); // peitoril
    rod([x, 0.36, -0.82], [s * 0.5, 0.87, -0.42], 0.017, liner, group, 1.5); // coluna do para-brisa
    box(0.035, 0.56, 0.075, s * 0.522, 0.6, 0.47, liner);
    box(0.035, 0.56, 0.1, s * 0.51, 0.6, 1.36, liner);
    box(0.06, 0.05, 2.1, s * 0.5, 0.865, 0.6, liner);
    box(0.24, 0.05, 0.3, s * 0.25, 0.835, -0.25, dark, 0.5); // quebra-sol
  }
  box(1.06, 0.03, 2.2, 0, 0.885, 0.62, liner);
  box(1.04, 0.05, 0.06, 0, 0.872, -0.43, liner);
  box(1.1, 1.4, 0.03, 0, 0.16, 1.7, liner);
  for (const s of [-1, 1]) {
    box(0.44, 0.1, 0.44, s * 0.25, -0.28, 0.1, dark);
    if (s > 0) box(0.42, 0.62, 0.1, 0.25, 0.02, 0.36, dark, 0.15);
  }
  fuse(group);

  // ---- mostradores ----
  const at: [Face | 'ai', number, number][] = [
    ['asi', CX - PITCH, ROW1],
    ['ai', CX, ROW1],
    ['alt', CX + PITCH, ROW1],
    ['turn', CX - PITCH, ROW2],
    ['card', CX, ROW2],
    ['vsi', CX + PITCH, ROW2],
    ['tach', CX + PITCH * 2, ROW2],
  ];
  const rings: BufferGeometry[] = [],
    faces: BufferGeometry[] = [],
    ringG = new LatheGeometry(
      [
        [R, 0.002],
        [R * 1.005, 0.007],
        [R * 1.07, 0.007],
        [R * 1.1, 0],
      ].map(([x, y]) => new Vector2(x, y)),
      40,
    ).rotateX(Math.PI / 2);
  for (const [f, x, y] of at) {
    rings.push(ringG.clone().translate(x, y, PANEL_Z));
    if (f !== 'ai' && f !== 'card') faces.push(cellUv(new CircleGeometry(R, 40), f).translate(x, y, PANEL_Z + 0.001));
  }
  const FX = CX + PITCH * 2,
    FY = ROW1;
  faces.push(cellUv(new CircleGeometry(R * 1.28, 4, Math.PI / 4), 'flap').translate(FX, FY, PANEL_Z + 0.001));
  fixUvSquare(faces.at(-1)!, FX, FY, R * 0.905);
  mesh(mergeGeometries(rings)!, black, group);
  mesh(mergeGeometries(faces)!, face, group).castShadow = false;
  const ai = horizon();
  mesh(new CircleGeometry(R, 40), ai, group, CX, ROW1, PANEL_Z + 0.001).castShadow = false;
  const card = mesh(cellUv(new CircleGeometry(R, 40), 'card'), face, group, CX, ROW2, PANEL_Z + 0.001);
  card.castShadow = false;

  const hand = (g: BufferGeometry, x: number, y: number, lift = 0.003, m: Material = white) => {
    const o = mesh(g, m, group, x, y, PANEL_Z + lift);
    o.castShadow = false;
    return o;
  };
  const asi = hand(needle(0.82, 0.05, 0.012), CX - PITCH, ROW1),
    vsi = hand(needle(0.8, 0.045, 0.012), CX + PITCH, ROW2),
    tach = hand(needle(0.8, 0.045, 0.012), FX, ROW2);
  const a3 = hand(needle(0.9, 0.018, 0.05, 0), CX + PITCH, ROW1, 0.0025),
    a2 = hand(needle(0.5, 0.075, 0.015, 0.1), CX + PITCH, ROW1, 0.003),
    a1 = hand(needle(0.84, 0.04, 0.012), CX + PITCH, ROW1, 0.0035);
  const fl = hand(
    new ShapeGeometry(new Shape([new Vector2(-0.3, -0.07), new Vector2(0, 0), new Vector2(-0.3, 0.07)].map(v => v.multiplyScalar(R)))),
    FX - R * 0.02,
    FY,
    0.003,
    orange,
  );
  for (const [, x, y] of at) if (y !== ROW1 || x !== CX) hand(new CircleGeometry(R * 0.09, 14), x, y, 0.004, black);
  // avião fixo do giro direcional e aviãozinho do coordenador de curva
  hand(
    mergeGeometries(
      [
        needle(0.3, 0.03, 0.02, 0.26),
        new BoxGeometry(R * 0.44, R * 0.05, 0.0004).toNonIndexed(),
        new BoxGeometry(R * 0.2, R * 0.04, 0.0004).translate(0, -R * 0.24, 0).toNonIndexed(),
      ].map(g => (g.index ? g.toNonIndexed() : g)),
    )!,
    CX,
    ROW2,
    0.004,
    orange,
  );
  hand(
    new ShapeGeometry(new Shape([new Vector2(-0.07, 1), new Vector2(0.07, 1), new Vector2(0, 0.84)].map(v => v.multiplyScalar(R)))),
    CX,
    ROW2,
    0.004,
    orange,
  );
  const turn = hand(
    mergeGeometries([
      new BoxGeometry(R * 1.4, R * 0.07, 0.0004),
      new BoxGeometry(R * 0.06, R * 0.34, 0.0004).translate(0, R * 0.16, 0),
      new CylinderGeometry(R * 0.12, R * 0.12, 0.0004, 14).rotateX(Math.PI / 2),
    ])!,
    CX - PITCH,
    ROW2,
  );
  const ball = hand(new CircleGeometry(R * 0.085, 16), CX - PITCH, ROW2 - R * 0.48, 0.003, black);

  // ---- GPS: direção e velocidade sobre o solo, tempo de voo ----
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 168;
  const gp = cv.getContext('2d')!,
    gt = new CanvasTexture(cv);
  gt.colorSpace = SRGBColorSpace;
  const GX = 0.21;
  box(0.215, 0.15, 0.02, GX, ROW1 - 0.008, PANEL_Z + 0.004, black);
  const scr = mesh(
    new BoxGeometry(0.185, 0.121, 0.002),
    new MeshStandardMaterial({ color: 0, map: gt, emissiveMap: gt, emissive: 0xffffff, emissiveIntensity: 0.75, roughness: 0.25 }),
    group,
    GX,
    ROW1 - 0.008,
    PANEL_Z + 0.015,
  );
  scr.castShadow = false;
  const gps = (f: Flight) => {
    const gs = Math.hypot(f.vel.x, f.vel.z) * KT,
      trk = gs > 3 ? (Math.atan2(f.vel.x, -f.vel.z) * DEG + 360) % 360 : (f.heading * DEG + 360) % 360,
      s = Math.floor(f.time);
    gp.fillStyle = '#07131a';
    gp.fillRect(0, 0, 256, 168);
    gp.textBaseline = 'alphabetic';
    [
      ['GS', `${Math.round(gs)}`, 'kt'],
      ['TRK', String(Math.round(trk) % 360).padStart(3, '0'), '°'],
      ['ALT', `${Math.round((f.pos.y * FT) / 10) * 10}`, 'ft'],
      ['ETE', `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, ''],
    ].forEach(([a, b, c], i) => {
      const x = 12 + (i % 2) * 124,
        y = 24 + Math.floor(i / 2) * 82;
      gp.fillStyle = '#7fb6c9';
      gp.font = '400 20px "B612 Mono", monospace';
      gp.textAlign = 'left';
      gp.fillText(a === 'ETE' ? 'VOO' : a, x, y);
      gp.fillStyle = '#62f0a0';
      gp.font = '700 38px "B612 Mono", monospace';
      gp.fillText(b, x, y + 40);
      gp.fillStyle = '#7fb6c9';
      gp.font = '400 16px "B612 Mono", monospace';
      gp.textAlign = 'right';
      gp.fillText(c, x + 112, y);
    });
    gt.needsUpdate = true;
  };

  // ---- bússola no alto do painel ----
  const cc = document.createElement('canvas');
  cc.width = 1024;
  cc.height = 96;
  const q = cc.getContext('2d')!;
  q.fillStyle = '#101113';
  q.fillRect(0, 0, 1024, 96);
  q.fillStyle = WHITE;
  q.textAlign = 'center';
  q.textBaseline = 'middle';
  for (let d = 0; d < 360; d += 10) {
    const x = (d / 360) * 1024;
    q.fillRect(x - 1.5, d % 30 ? 70 : 60, 3, 96);
    if (d % 30 === 0)
      for (const k of [0, 1024]) {
        q.font = '700 46px "B612", sans-serif';
        q.fillText(({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' } as Record<number, string>)[d] ?? String(d / 10), x + k, 32);
      }
  }
  const ct = new CanvasTexture(cc);
  ct.colorSpace = SRGBColorSpace;
  ct.wrapS = RepeatWrapping;
  ct.repeat.x = 0.22;
  box(0.1, 0.07, 0.07, 0, 0.545, PANEL_Z + 0.0, black);
  const comp = mesh(
    new BoxGeometry(0.078, 0.034, 0.002),
    new MeshStandardMaterial({ map: ct, emissiveMap: ct, emissive: 0xffffff, emissiveIntensity: 0.1 }),
    group,
    0,
    0.548,
    PANEL_Z + 0.036,
  );
  box(0.0016, 0.034, 0.001, 0, 0.548, PANEL_Z + 0.038, orange);

  // ---- comandos ----
  const yokes = [-1, 1].map(s => {
    const y = new Group();
    y.position.set(s * 0.25, 0.235, PANEL_Z + 0.24);
    group.add(y);
    rod([0, 0, 0], [0, -0.1, -0.24], 0.013, black, y);
    const hub = mesh(new BoxGeometry(0.12, 0.05, 0.035), black, y);
    hub.position.z = 0.005;
    for (const k of [-1, 1]) {
      rod([k * 0.05, 0, 0.005], [k * 0.145, -0.012, 0.01], 0.013, black, y);
      rod([k * 0.145, -0.02, 0.01], [k * 0.165, 0.11, 0.02], 0.016, black, y);
      mesh(new SphereGeometry(0.0165, 10, 8), black, y, k * 0.165, 0.11, 0.02);
    }
    return y;
  });
  const knob = (x: number, m: Material) => {
    const g = new Group();
    g.position.set(x, 0.1, PANEL_Z);
    group.add(g);
    rod([0, 0, 0], [0, 0, 0.1], 0.005, chrome, g);
    const k = mesh(new CylinderGeometry(0.019, 0.016, 0.028, 18).rotateX(Math.PI / 2), m, g);
    k.position.z = 0.1;
    return g;
  };
  const thr = knob(0.0, black);
  knob(0.075, paint(0xb3201a, { rough: 0.45 })).position.z = PANEL_Z - 0.08;
  box(0.05, 0.09, 0.006, 0.15, 0.1, PANEL_Z + 0.002, black);
  const fh = box(0.03, 0.014, 0.05, 0.15, 0.13, PANEL_Z + 0.02, liner);

  group.traverse(o => {
    o.userData.noShadow = true;
  });
  let vs = 0,
    slip = 0,
    tr = 0,
    t = 1;
  return {
    group,
    update(f, dt, night) {
      const k = (r: number) => 1 - Math.exp(-dt * r),
        alt = f.pos.y * FT,
        set = (o: Mesh, deg: number) => {
          o.rotation.z = -deg * RAD;
        };
      vs += (f.vel.y * FT * 60 - vs) * k(1.4);
      slip += (clamp(f.beta * 4, -1, 1) - slip) * k(5);
      tr += ((f.r * Math.cos(f.bank) + f.p * 0.25) * DEG - tr) * k(4);
      set(asi, asiDeg(f.ias * KT));
      set(a1, (alt % 1000) * 0.36);
      set(a2, (alt % 10000) * 0.036);
      set(a3, alt * 0.0036);
      set(vsi, vsiDeg(vs));
      set(tach, tachDeg(f.propRpm));
      card.rotation.z = f.heading;
      set(turn, clamp((tr / 3) * 20, -38, 38));
      ball.position.x = CX - PITCH + slip * R * 0.36;
      fl.position.y = FY + R * 0.905 * (0.52 - f.flap * 0.42);
      ai.uniforms.uBank.value = f.bank;
      ai.uniforms.uPitch.value = clamp(f.pitch * DEG, -32, 32);
      ct.offset.x = f.heading / (2 * Math.PI) - ct.repeat.x / 2;
      for (const y of yokes) {
        y.rotation.z = -f.aileron * 1.1;
        y.position.z = PANEL_Z + 0.24 + f.elevator * 0.07;
      }
      thr.position.z = PANEL_Z + 0.03 - f.ctl.throttle * 0.1;
      fh.position.y = 0.137 - f.flapIndex * 0.022;
      const e = 0.1 + night * 0.75;
      face.emissiveIntensity = white.emissiveIntensity = (comp.material as MeshStandardMaterial).emissiveIntensity = e;
      ai.uniforms.uGlowIn.value = night * 0.6;
      (scr.material as MeshStandardMaterial).emissiveIntensity = 0.75 - night * 0.35;
      if ((t += dt) > 0.4) {
        t = 0;
        gps(f);
      }
    },
  };
}

/** Junta as peças fixas por material: de dezenas de chamadas de desenho para uma por cor. */
function fuse(g: Group) {
  const by = new Map<Material, BufferGeometry[]>();
  for (const o of [...g.children] as Mesh[]) {
    o.updateMatrix();
    const m = o.material as Material,
      l = by.get(m) ?? [];
    l.push(o.geometry.applyMatrix4(o.matrix));
    by.set(m, l);
    g.remove(o);
  }
  for (const [m, l] of by) {
    mesh(mergeGeometries(l)!, m, g);
    l.forEach(q => q.dispose());
  }
}

/** O recorte quadrado do flape usa a célula inteira, e não o círculo inscrito. */
function fixUvSquare(g: BufferGeometry, x: number, y: number, h: number) {
  const p = g.getAttribute('position'),
    u = g.getAttribute('uv'),
    i = FACES.indexOf('flap'),
    cx = i % GRID,
    cy = GRID - 1 - Math.floor(i / GRID);
  for (let k = 0; k < p.count; k++) u.setXY(k, (cx + 0.5 + (p.getX(k) - x) / h / 2) / GRID, (cy + 0.5 + (p.getY(k) - y) / h / 2) / GRID);
}

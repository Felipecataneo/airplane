import {
  AdditiveBlending,
  BoxGeometry,
  type BufferGeometry,
  CanvasTexture,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  type Sprite,
  SRGBColorSpace,
  Vector2,
} from 'three';
import type { Flight } from '../sim/flight.ts';
import type { AircraftId } from '../sim/specs.ts';
import { type Cockpit, c172Cockpit, C172_EYE, C172_TILT } from './cockpit.ts';
import {
  beacon,
  foil,
  glass,
  Hinged,
  leg,
  type Leg,
  loft,
  mesh,
  metal,
  mid,
  mirror,
  paint,
  pilot,
  propeller,
  rod,
  rubber,
  seat,
  type Sec,
  Skin,
  turbofan,
} from './kit.ts';
import { atmo } from '../world/atmosphere.ts';

export interface AircraftModel {
  root: Group;
  update(f: Flight, dt: number): void;
  eye: [number, number, number];
  size: number;
  tips: [number, number, number][]; // pontas de asa (trilhas de condensação)
  /** cabine com painel próprio: inclinação de repouso da cabeça e troca entre ver de dentro e de fora */
  cockpit?: { tilt: number; show(inside: boolean): void };
}
const D = Math.PI / 180;

/** Monta asa/empenagem simétrica: parte fixa + superfícies móveis em trechos da envergadura. */
function surfaces(
  root: Group,
  mat: ReturnType<typeof paint>,
  secs: Sec[],
  parts: { seg: number; from: number; to: number; hx: number; kind: 'flap' | 'ail' | 'elev' | 'elevon' }[],
) {
  const out: { kind: string; l: Hinged; r: Hinged }[] = [];
  for (const sd of [1, -1]) {
    const S = sd > 0 ? secs : mirror(secs);
    for (let i = 0; i < S.length - 1; i++) {
      const ps = parts.filter(p => p.seg === i).sort((a, b) => a.from - b.from);
      let t = 0;
      const a = S[i],
        b = S[i + 1];
      for (const p of ps) {
        if (p.from > t + 1e-3) mesh(foil([mid(a, b, t), mid(a, b, p.from)]), mat, root);
        mesh(foil([mid(a, b, p.from), mid(a, b, p.to)], 0, p.hx), mat, root);
        t = p.to;
      }
      if (t < 1 - 1e-3) mesh(foil([mid(a, b, t), b]), mat, root);
    }
  }
  for (const p of parts) {
    const mk = (S: Sec[]) => {
      const e = 0.004;
      const h = new Hinged([mid(S[p.seg], S[p.seg + 1], p.from + e), mid(S[p.seg], S[p.seg + 1], p.to - e)], p.hx, mat);
      root.add(h.pivot);
      return h;
    };
    out.push({ kind: p.kind, r: mk(secs), l: mk(mirror(secs)) });
  }
  return out;
}
function fin(root: Group, mat: ReturnType<typeof paint>, secs: [Sec, Sec], hx: number, from = 0.05, to = 0.95) {
  const [a, b] = secs;
  mesh(foil([a, mid(a, b, from)], 0, 1, true), mat, root);
  mesh(foil([mid(a, b, from), mid(a, b, to)], 0, hx, true), mat, root);
  mesh(foil([mid(a, b, to), b], 0, 1, true), mat, root);
  const r = new Hinged([mid(a, b, from + 0.005), mid(a, b, to - 0.005)], hx, mat, true);
  root.add(r.pivot);
  return r;
}
function lights(root: Group, tips: [number, number, number][], tail: [number, number, number], s: number) {
  beacon(root, tips[0], 0xff2a1a, s);
  beacon(root, tips[1], 0x22ff55, s);
  beacon(root, tail, 0xffffff, s * 0.8);
  const st = tips.map(t => beacon(root, [t[0], t[1], t[2] + 0.15], 0xffffff, s * 3));
  return (t: number) => {
    const p = t % 1.3,
      on = p < 0.05 || (p > 0.14 && p < 0.19);
    st.forEach((q: Sprite) => {
      q.visible = on;
    });
  };
}

function c172(): AircraftModel {
  const root = new Group(),
    sk = new Skin(-2.05, 6.0, 2048, 512, '#eef0ee');
  const red = '#a3242b',
    navy = '#1d2c4a',
    G = '#141a1e';
  sk.band(
    -2.05,
    6,
    t => 97 - t * 10,
    t => 112 - t * 16,
    red,
  );
  sk.band(
    -2.05,
    6,
    t => 115 - t * 16,
    t => 120 - t * 18,
    navy,
  );
  // para-brisa, portas, janelas laterais e traseira
  sk.poly(
    [
      [-0.98, 0],
      [-0.98, 38],
      [-0.82, 58],
      [-0.42, 62],
      [-0.36, 20],
      [-0.36, 0],
    ],
    G,
    true,
  );
  sk.poly(
    [
      [-0.34, 35],
      [-0.4, 74],
      [0.42, 75],
      [0.42, 36],
    ],
    G,
    true,
  );
  sk.poly(
    [
      [0.5, 36],
      [0.5, 75],
      [1.15, 74],
      [1.3, 42],
    ],
    G,
    true,
  );
  sk.poly(
    [
      [1.5, 0],
      [1.5, 34],
      [1.68, 40],
      [2.05, 24],
      [2.1, 0],
    ],
    G,
    true,
  );
  sk.line([
    [-0.42, 30],
    [-0.48, 128],
    [0.46, 128],
    [0.46, 30],
    [-0.42, 30],
  ]);
  sk.line([
    [-1.05, 0],
    [-1.05, 180],
  ]);
  for (const z of [2.3, 3.2, 4.1])
    sk.line(
      [
        [z, 0],
        [z, 180],
      ],
      'rgba(30,34,40,.14)',
    );
  sk.poly(
    [
      [-1.9, 120],
      [-1.9, 135],
      [-1.72, 135],
      [-1.72, 120],
    ],
    '#1c1d1f',
  );
  sk.text('PT-VOA', 3.15, 74, 0.34, navy, 2.4);
  const body = sk.material(),
    white = paint(0xeef0ee),
    dark = paint(0x222527, { rough: 0.7 }),
    al = metal(0xb9bcc0, 0.28);
  const hull = mesh(
    loft(
      [
        { z: -2.05, y: -0.06, w: 0.2, h: 0.2 },
        { z: -1.98, y: -0.07, w: 0.36, h: 0.3, hb: 0.36, n: 2.4 },
        { z: -1.6, y: -0.08, w: 0.46, h: 0.36, hb: 0.46, n: 2.6 },
        { z: -1.05, y: -0.08, w: 0.52, h: 0.42, hb: 0.5, n: 2.7 },
        { z: -0.8, y: -0.05, w: 0.54, h: 0.5, hb: 0.55, n: 2.8 },
        { z: -0.4, y: 0.02, w: 0.55, h: 0.86, hb: 0.62, n: 3 },
        { z: 0.3, y: 0.05, w: 0.55, h: 0.88, hb: 0.64, n: 3 },
        { z: 1.2, y: 0.08, w: 0.5, h: 0.82, hb: 0.6, n: 2.8 },
        { z: 1.8, y: 0.1, w: 0.42, h: 0.58, hb: 0.5, n: 2.5 },
        { z: 2.6, y: 0.13, w: 0.33, h: 0.38, hb: 0.4 },
        { z: 4.3, y: 0.17, w: 0.19, h: 0.24, hb: 0.25 },
        { z: 6, y: 0.22, w: 0.05, h: 0.12, hb: 0.12 },
      ],
      36,
      5,
    ),
    body,
    root,
  );
  const wing: Sec[] = [
    { p: [0, 0.94, -0.52], c: 1.63, t: 0.12, tw: 0.03 },
    { p: [2.65, 0.99, -0.52], c: 1.63, t: 0.12, tw: 0.03 },
    { p: [5.35, 1.05, -0.3], c: 1.14, t: 0.12 },
    { p: [5.5, 1.06, -0.16], c: 0.8, t: 0.08 },
  ];
  const ws = surfaces(root, white, wing, [
    { seg: 0, from: 0.22, to: 1, hx: 0.7, kind: 'flap' },
    { seg: 1, from: 0, to: 0.95, hx: 0.76, kind: 'ail' },
  ]);
  const stab: Sec[] = [
      { p: [0, 0.27, 4.75], c: 1.1, t: 0.09 },
      { p: [1.72, 0.27, 5.0], c: 0.78, t: 0.09 },
    ],
    es = surfaces(root, white, stab, [{ seg: 0, from: 0.1, to: 0.98, hx: 0.55, kind: 'elev' }]);
  const rd = fin(
    root,
    white,
    [
      { p: [0, 0.25, 4.25], c: 1.62, t: 0.09 },
      { p: [0, 1.5, 5.3], c: 0.78, t: 0.09 },
    ],
    0.62,
  );
  mesh(
    foil(
      [
        { p: [0, 0.3, 3.0], c: 1.7, t: 0.03 },
        { p: [0, 0.62, 4.5], c: 0.5, t: 0.03 },
      ],
      0,
      1,
      true,
    ),
    white,
    root,
  );
  for (const s of [-1, 1]) {
    rod([s * 0.52, -0.42, 0.02], [s * 2.62, 0.95, 0.12], 0.055, white, root, 2);
    mesh(
      loft(
        [
          { z: -0.1, y: 0, w: 0.03, h: 0.03 },
          { z: 0.1, y: 0, w: 0.11, h: 0.13, hb: 0.15 },
          { z: 0.45, y: 0.02, w: 0.1, h: 0.12 },
          { z: 0.85, y: 0.06, w: 0.02, h: 0.03 },
        ],
        14,
        4,
      ),
      white,
      root,
      s * 1.27,
      -1.0,
      0.02,
    );
    rod([s * 0.45, -0.55, 0.28], [s * 1.24, -1.0, 0.36], 0.05, white, root, 1.9);
  }
  mesh(
    loft(
      [
        { z: -0.32, y: 0, w: 0.03, h: 0.03 },
        { z: -0.14, y: 0, w: 0.1, h: 0.12, hb: 0.13 },
        { z: 0.2, y: 0.02, w: 0.08, h: 0.1 },
        { z: 0.5, y: 0.06, w: 0.02, h: 0.03 },
      ],
      14,
      4,
    ),
    white,
    root,
    0,
    -1.02,
    -1.35,
  );
  rod([0, -0.5, -1.3], [0, -1.02, -1.35], 0.045, al, root);
  const tire = rubber(),
    legs = [
      leg(root, [0, -1.22, -1.35], [0, -0.9, -1.35], 0.18, 0.12, 1, 'x', 0, al, tire, al),
      leg(root, [-1.27, -1.22, 0.38], [-1.27, -0.9, 0.38], 0.2, 0.14, 1, 'x', 0, al, tire, al),
      leg(root, [1.27, -1.22, 0.38], [1.27, -0.9, 0.38], 0.2, 0.14, 1, 'x', 0, al, tire, al),
    ];
  rod([0.2, -0.5, -1.35], [0.22, -0.72, -1.22], 0.04, dark, root);
  const pr = propeller(root, -2.1, 0.95, 2, 0.19, dark, 'rgba(240,240,240,.28)', al, 0.17, 0.34);
  pr.group.position.y = -0.06;
  const tips: [number, number, number][] = [
      [-5.5, 1.06, 0.1],
      [5.5, 1.06, 0.1],
    ],
    lt = lights(root, tips, [0, 0.3, 6.05], 0.35);
  // montada só quando alguém entra: o menu e o tráfego usam este mesmo modelo e não precisam dela
  let cab: Cockpit | null = null;
  const show = (inside: boolean) => {
    if (inside && !cab) root.add((cab = c172Cockpit()).group);
    if (cab) cab.group.visible = inside;
    pr.inside = inside;
    hull.castShadow = !inside;
  }; // a fuselagem é opaca: de dentro, taparia o sol das janelas
  return {
    root,
    eye: C172_EYE,
    size: 8.3,
    tips,
    cockpit: { tilt: C172_TILT, show },
    update: anim(ws, es, rd, legs, [20 * D, 23 * D, 17 * D, 30 * D], (f, dt) => {
      pr.update(f.propRpm, dt);
      lt(f.time);
      if (cab?.group.visible) cab.update(f, dt, atmo.uNight.value);
    }),
  };
}

function a29(): AircraftModel {
  const root = new Group(),
    sk = new Skin(-3.55, 7.2, 2048, 512, '#16386f');
  const W = '#eef1f2',
    Y = '#f0c21b',
    GR = '#12813f';
  sk.band(
    -3.55,
    7.2,
    t => 118 - 50 * t * t,
    () => 180,
    W,
  );
  sk.band(
    -3.55,
    7.2,
    t => 110 - 50 * t * t,
    t => 118 - 50 * t * t,
    Y,
  );
  sk.band(
    -3.55,
    7.2,
    t => 103 - 49 * t * t,
    t => 110 - 50 * t * t,
    GR,
  );
  sk.poly(
    [
      [-3.5, 0],
      [-3.5, 24],
      [-1.75, 30],
      [-1.75, 0],
    ],
    '#101418',
  );
  for (const z of [-2.2, -1.75, 2.4, 3.6, 4.8])
    sk.line([
      [z, 0],
      [z, 180],
    ]);
  sk.line([
    [-3.3, 75],
    [-2.2, 72],
  ]);
  sk.text('FUMAÇA', 3.1, 66, 0.4, W, 3.0);
  sk.text('FAB 5713', 5.35, 88, 0.2, '#16386f', 2.0);
  const body = sk.material(),
    blue = paint(0x16386f),
    dark = paint(0x1b1d1f, { rough: 0.6 }),
    al = metal(0xc3c6c8, 0.3),
    wm = paint(0x16386f),
    yel = paint(0xf0c21b);
  mesh(
    loft(
      [
        { z: -3.55, y: 0, w: 0.3, h: 0.3 },
        { z: -3.2, y: -0.03, w: 0.37, h: 0.35, hb: 0.44 },
        { z: -2.5, y: -0.04, w: 0.44, h: 0.44, hb: 0.56, n: 2.2 },
        { z: -1.6, y: -0.02, w: 0.48, h: 0.52, hb: 0.66, n: 2.3 },
        { z: 0, y: 0, w: 0.5, h: 0.56, hb: 0.72, n: 2.4 },
        { z: 1.6, y: 0.02, w: 0.47, h: 0.58, hb: 0.66, n: 2.3 },
        { z: 2.6, y: 0.06, w: 0.38, h: 0.52, hb: 0.52 },
        { z: 4.5, y: 0.14, w: 0.23, h: 0.34, hb: 0.3 },
        { z: 7.2, y: 0.24, w: 0.05, h: 0.14, hb: 0.1 },
      ],
      34,
      5,
    ),
    body,
    root,
  );
  const wing: Sec[] = [
    { p: [0, -0.5, -0.95], c: 2.42, t: 0.14, tw: 0.02 },
    { p: [3.1, -0.22, -0.62], c: 1.78, t: 0.13, tw: 0.01 },
    { p: [5.4, 0, -0.38], c: 1.16, t: 0.11 },
    { p: [5.57, 0.02, -0.2], c: 0.82, t: 0.07 },
  ];
  const ws = surfaces(root, wm, wing, [
    { seg: 0, from: 0.2, to: 1, hx: 0.72, kind: 'flap' },
    { seg: 1, from: 0, to: 0.94, hx: 0.74, kind: 'ail' },
  ]);
  const es = surfaces(
    root,
    blue,
    [
      { p: [0, 0.32, 5.35], c: 1.35, t: 0.09 },
      { p: [2.33, 0.32, 5.75], c: 0.78, t: 0.08 },
    ],
    [{ seg: 0, from: 0.12, to: 0.98, hx: 0.6, kind: 'elev' }],
  );
  const rd = fin(
    root,
    blue,
    [
      { p: [0, 0.35, 4.75], c: 2.05, t: 0.09 },
      { p: [0, 2.38, 6.15], c: 0.95, t: 0.08 },
    ],
    0.64,
  );
  mesh(
    foil(
      [
        { p: [0, 0.42, 3.0], c: 2.2, t: 0.03 },
        { p: [0, 0.95, 4.9], c: 0.6, t: 0.03 },
      ],
      0,
      1,
      true,
    ),
    blue,
    root,
  );
  for (const s of [-1, 1]) {
    const e = rod([s * 0.4, 0.08, -2.72], [s * 0.66, 0.02, -2.28], 0.1, metal(0x4b4039, 0.55), root);
    e.scale.z = 1.4;
    mesh(
      loft(
        [
          { z: -1.2, y: 0, w: 0.02, h: 0.02 },
          { z: -0.7, y: 0, w: 0.17, h: 0.17 },
          { z: 0.6, y: 0, w: 0.17, h: 0.17 },
          { z: 1.3, y: 0, w: 0.02, h: 0.02 },
        ],
        14,
        4,
      ),
      yel,
      root,
      s * 2.55,
      -0.62,
      0.1,
    );
    mesh(new BoxGeometry(0.05, 0.3, 0.7), blue, root, s * 2.55, -0.42, 0.1);
  }
  // cabine em tandem
  mesh(
    loft(
      [
        { z: -1.95, y: 0.42, w: 0.05, h: 0.03 },
        { z: -1.5, y: 0.42, w: 0.36, h: 0.42 },
        { z: -0.7, y: 0.44, w: 0.42, h: 0.68 },
        { z: 0.5, y: 0.46, w: 0.42, h: 0.72 },
        { z: 1.4, y: 0.48, w: 0.36, h: 0.55 },
        { z: 2.5, y: 0.5, w: 0.06, h: 0.06 },
      ],
      26,
      6,
      false,
    ),
    glass(0x8fa3a8, 0.3),
    root,
  ).userData.outside = true;
  for (const z of [-1.48, 0.15, 1.42]) {
    const t = z === 0.15 ? 0.72 : 0.47,
      g = new LatheGeometry([new Vector2(1, -0.02), new Vector2(1.015, 0), new Vector2(1, 0.02)], 24, 0, Math.PI * 2);
    g.rotateX(Math.PI / 2);
    g.scale(z === 0.15 ? 0.425 : 0.37, t, 1);
    mesh(g, dark, root, 0, 0.45, z);
  }
  mesh(new BoxGeometry(0.74, 0.1, 3.3), dark, root, 0, 0.5, 0);
  pilot(root, 0, 0.9, -0.62, 0xf3f4f4, 0.95);
  seat(root, 0.62, -0.32);
  pilot(root, 0, 0.97, 0.9, 0xf0c21b, 0.95);
  seat(root, 0.66, 1.2);
  const tire = rubber(),
    legs = [
      leg(root, [0, -1.62, -2.55], [0, -0.5, -2.55], 0.24, 0.17, 1, 'x', 100 * D, paint(W), tire, al),
      leg(root, [-1.88, -1.62, 0.62], [-1.95, -0.42, 0.5], 0.3, 0.2, 1, 'z', 92 * D, paint(W), tire, al),
      leg(root, [1.88, -1.62, 0.62], [1.95, -0.42, 0.5], 0.3, 0.2, 1, 'z', -92 * D, paint(W), tire, al),
    ];
  const pr = propeller(root, -3.6, 1.21, 5, 0.24, dark, 'rgba(240,194,27,.3)', yel, 0.3, 0.55);
  const tips: [number, number, number][] = [
      [-5.57, 0.03, 0.15],
      [5.57, 0.03, 0.15],
    ],
    lt = lights(root, tips, [0, 0.4, 7.25], 0.4);
  return {
    root,
    eye: [0, 0.98, -0.75],
    size: 11.4,
    tips,
    update: anim(ws, es, rd, legs, [20 * D, 22 * D, 22 * D, 40 * D], (f, dt) => {
      pr.update(f.propRpm, dt);
      lt(f.time);
    }),
  };
}

function e195(): AircraftModel {
  const root = new Group(),
    z0 = -19.4,
    z1 = 21.6,
    sk = new Skin(z0, z1, 4096, 1024, '#f3f5f6'),
    N = '#0d2b52',
    T = '#0f8a83';
  sk.band(
    z0,
    z1,
    t => 150 - 105 * Math.pow(Math.max(0, (t - 0.5) / 0.5), 1.7),
    () => 180,
    N,
  );
  sk.band(
    z0,
    z1,
    t => 145 - 108 * Math.pow(Math.max(0, (t - 0.47) / 0.53), 1.7),
    t => 150 - 105 * Math.pow(Math.max(0, (t - 0.5) / 0.5), 1.7),
    T,
  );
  for (let i = 0; i < 46; i++) {
    const z = -14.4 + i * 0.66;
    if (Math.abs(z + 14.4) < 0.1 || Math.abs(z - 15.3) < 0.2) continue;
    for (const s of [1, -1] as const)
      for (const g of [sk.c, sk.r]) {
        g.fillStyle = g === sk.r ? 'rgb(0,14,0)' : '#20272e';
        g.beginPath();
        g.ellipse(sk.X(z), sk.Y(72, s), (0.15 / 41) * 4096, 21, 0, 0, 7);
        g.fill();
      }
  }
  const door = (z: number, w: number) =>
    sk.line(
      [
        [z, 52],
        [z, 112],
        [z + w, 112],
        [z + w, 52],
        [z, 52],
      ],
      'rgba(20,30,45,.55)',
      2.2,
    );
  door(-15.5, 0.85);
  door(15.6, 0.8);
  door(-1.6, 0.5);
  door(-0.5, 0.5);
  for (const z of [-13.6, -8, -2.4, 3.4, 9, 14.2, 17.5])
    sk.line(
      [
        [z, 0],
        [z, 180],
      ],
      'rgba(30,34,40,.1)',
    );
  sk.poly(
    [
      [-18.05, 2],
      [-18.22, 40],
      [-17.9, 62],
      [-17.32, 60],
      [-17.2, 2],
    ],
    '#0d1114',
    true,
  );
  sk.poly(
    [
      [-17.78, 64],
      [-17.25, 62],
      [-16.55, 66],
      [-16.75, 84],
      [-17.6, 82],
    ],
    '#0d1114',
    true,
  );
  sk.line(
    [
      [-18.1, 20],
      [-17.2, 20],
    ],
    '#e8eaec',
    3,
  );
  sk.text('ATLÂNTICO', -7.2, 42, 1.25, N, 10);
  sk.text('E195-E2', 12.8, 96, 0.5, N, 10);
  const body = sk.material(),
    grey = paint(0xc9ced3, { rough: 0.38, metal: 0.25 }),
    navy = paint(0x0d2b52),
    white = paint(0xf3f5f6),
    al = metal(0xd2d5d8, 0.18),
    str = metal(0xa4a8ac, 0.4);
  mesh(
    loft(
      [
        { z: z0, y: -0.42, w: 0.04, h: 0.04 },
        { z: -19.1, y: -0.4, w: 0.42, h: 0.36, hb: 0.4 },
        { z: -18.3, y: -0.3, w: 0.86, h: 0.78, hb: 0.84 },
        { z: -17.2, y: -0.14, w: 1.2, h: 1.28, hb: 1.24 },
        { z: -15.6, y: -0.02, w: 1.45, h: 1.62, hb: 1.58 },
        { z: -13.8, y: 0, w: 1.51, h: 1.68, hb: 1.68 },
        { z: 0, y: 0, w: 1.51, h: 1.68, hb: 1.68 },
        { z: 11, y: 0, w: 1.51, h: 1.68, hb: 1.68 },
        { z: 14.5, y: 0.2, w: 1.34, h: 1.48, hb: 1.42 },
        { z: 18, y: 0.62, w: 0.84, h: 0.98, hb: 0.86 },
        { z: 20.6, y: 0.95, w: 0.36, h: 0.46, hb: 0.42 },
        { z: z1, y: 1.05, w: 0.14, h: 0.2, hb: 0.2 },
      ],
      44,
      5,
    ),
    body,
    root,
  );
  mesh(
    loft(
      [
        { z: -5.6, y: -1.35, w: 0.3, h: 0.2 },
        { z: -4, y: -1.35, w: 1.5, h: 0.5, hb: 0.5, n: 2.6 },
        { z: 1, y: -1.35, w: 1.72, h: 0.6, hb: 0.6, n: 2.8 },
        { z: 4, y: -1.3, w: 1.4, h: 0.5, hb: 0.48, n: 2.6 },
        { z: 6.4, y: -1.2, w: 0.2, h: 0.2 },
      ],
      28,
      5,
    ),
    navy,
    root,
  );
  const wing: Sec[] = [
    { p: [0, -1.2, -5.0], c: 7.2, t: 0.135, tw: 0.05 },
    { p: [5.4, -0.68, -2.1], c: 4.1, t: 0.115, tw: 0.03 },
    { p: [15.9, 0.42, 3.35], c: 1.7, t: 0.1 },
    { p: [17.1, 0.62, 4.45], c: 0.95, t: 0.09 },
    { p: [17.56, 0.72, 5.15], c: 0.4, t: 0.08 },
  ];
  const ws = surfaces(root, grey, wing, [
    { seg: 0, from: 0.3, to: 1, hx: 0.74, kind: 'flap' },
    { seg: 1, from: 0, to: 0.62, hx: 0.74, kind: 'flap' },
    { seg: 1, from: 0.64, to: 0.97, hx: 0.76, kind: 'ail' },
  ]);
  const es = surfaces(
    root,
    grey,
    [
      { p: [0, 0.95, 17.0], c: 3.7, t: 0.1 },
      { p: [6.1, 1.5, 20.4], c: 1.35, t: 0.09 },
    ],
    [{ seg: 0, from: 0.14, to: 0.96, hx: 0.7, kind: 'elev' }],
  );
  const rd = fin(
    root,
    navy,
    [
      { p: [0, 1.3, 13.9], c: 6.5, t: 0.1 },
      { p: [0, 7.45, 19.4], c: 2.3, t: 0.09 },
    ],
    0.7,
    0.08,
    0.95,
  );
  for (const t of [0.3, 0.55])
    mesh(
      foil(
        [
          mid({ p: [0.02, 1.3, 13.9], c: 6.5, t: 0.103 }, { p: [0.02, 7.45, 19.4], c: 2.3, t: 0.093 }, t),
          mid({ p: [0.02, 1.3, 13.9], c: 6.5, t: 0.103 }, { p: [0.02, 7.45, 19.4], c: 2.3, t: 0.093 }, t + 0.07),
        ],
        0,
        0.69,
        true,
      ),
      paint(0x0f8a83),
      root,
    );
  const fans = [-1, 1].map(s => {
    const e = turbofan(root, s * 5.0, -1.86, -6.5, -1.9, 1.1, white, al);
    mesh(
      foil(
        [
          { p: [s * 5.0, -1.05, -5.2], c: 5.4, t: 0.06 },
          { p: [s * 5.0, -0.72, -3.6], c: 4.6, t: 0.06 },
        ],
        0,
        1,
        true,
      ),
      grey,
      root,
    );
    for (const q of [3.3, 8.2, 11.4]) {
      const m = mid(wing[q > 5.4 ? 1 : 0], wing[q > 5.4 ? 2 : 1], q > 5.4 ? (q - 5.4) / 10.5 : q / 5.4);
      mesh(
        loft(
          [
            { z: -0.9, y: 0, w: 0.04, h: 0.05 },
            { z: 0, y: 0, w: 0.13, h: 0.18 },
            { z: 1.0, y: 0.04, w: 0.03, h: 0.04 },
          ],
          10,
          4,
        ),
        grey,
        root,
        s * q,
        m.p[1] - 0.18,
        m.p[2] + m.c * 0.9,
      );
    }
    return e;
  });
  const tire = rubber(),
    legs = [
      leg(root, [0, -3.45, -15.1], [0, -1.35, -15.1], 0.33, 0.24, 2, 'x', 95 * D, str, tire, al),
      leg(root, [-2.97, -3.45, 1.25], [-2.75, -1.0, 1.25], 0.52, 0.36, 2, 'z', 88 * D, str, tire, al),
      leg(root, [2.97, -3.45, 1.25], [2.75, -1.0, 1.25], 0.52, 0.36, 2, 'z', -88 * D, str, tire, al),
    ];
  const sp = [-1, 1].flatMap(s =>
    [0.1, 0.3, 0.5].map(t => {
      const a = mid(wing[1], wing[2], t),
        b = mid(wing[1], wing[2], t + 0.17),
        S: [Sec, Sec] = [a, b].map(q => ({ ...q, p: [q.p[0] * s, q.p[1] + 0.055 * q.c, q.p[2] + 0.02], t: 0.012 })) as never;
      const h = new Hinged(S, 0.56, grey, false, 0.72);
      root.add(h.pivot);
      return h;
    }),
  );
  const tips: [number, number, number][] = [
      [-17.5, 0.72, 5.3],
      [17.5, 0.72, 5.3],
    ],
    lt = lights(root, tips, [0, 1.05, 21.7], 0.9);
  return {
    root,
    eye: [-0.5, 0.75, -17.1],
    size: 41.5,
    tips,
    update: anim(
      ws,
      es,
      rd,
      legs,
      [22 * D, 24 * D, 25 * D, 37 * D],
      (f, dt) => {
        fans.forEach(e => e.update(f.n1, dt));
        sp.forEach(s => s.set(-f.airbrake * 50 * D));
        lt(f.time);
      },
      0.55,
    ),
  };
}

function gripen(): AircraftModel {
  const root = new Group(),
    z0 = -8.0,
    z1 = 5.95,
    sk = new Skin(z0, z1, 2048, 1024, '#7f8a92');
  const g = sk.c;
  g.fillStyle = '#5b666f';
  const blob = (z: number, a: number, r: number) => {
    for (const s of [1, -1] as const) {
      g.beginPath();
      for (let i = 0; i <= 20; i++) {
        const t = (i / 20) * 6.283,
          q = r * (1 + 0.28 * Math.sin(t * 3 + z) + 0.18 * Math.sin(t * 5 + a));
        g.lineTo(sk.X(z + Math.cos(t) * q), sk.Y(a, s) + Math.sin(t) * q * 90);
      }
      g.fill();
    }
  };
  blob(-3.4, 15, 1.7);
  blob(1.2, 30, 1.9);
  blob(4.6, 60, 1.1);
  blob(-6, 50, 0.6);
  sk.band(
    z0,
    z1,
    () => 128,
    () => 180,
    '#a5adb3',
  );
  sk.poly(
    [
      [-8, 0],
      [-8, 180],
      [-6.95, 180],
      [-7.1, 0],
    ],
    '#4b545b',
  );
  for (const z of [-6.9, -5.6, -2.4, -0.8, 1.1, 2.9, 4.6])
    sk.line(
      [
        [z, 0],
        [z, 180],
      ],
      'rgba(20,24,28,.35)',
    );
  for (const a of [40, 95])
    sk.line(
      [
        [-2.4, a],
        [4.6, a],
      ],
      'rgba(20,24,28,.25)',
    );
  sk.text('FAB', 2.2, 78, 0.42, '#2d353b', 4.6);
  sk.text('4100', -4.8, 96, 0.28, '#2d353b', 3.2);
  const star = (z: number, a: number, r: number) => {
    for (const s of [1, -1] as const)
      for (const [q, c] of [
        [1, '#c9a227'],
        [0.82, '#1f6b3a'],
        [0.45, '#c9a227'],
        [0.3, '#24406e'],
      ] as [number, string][]) {
        g.beginPath();
        for (let i = 0; i < 10; i++) {
          const t = (i * Math.PI) / 5 - Math.PI / 2,
            R = r * q * (i % 2 ? 0.45 : 1);
          g.lineTo(sk.X(z + Math.cos(t) * R), sk.Y(a, s) + Math.sin(t) * R * 220 * s);
        }
        g.fillStyle = c;
        g.fill();
      }
  };
  star(0.2, 78, 0.34);
  const body = sk.material(1.25),
    top = paint(0x68737c, { rough: 0.5 }),
    low = paint(0x7f8a92, { rough: 0.5 }),
    dark = paint(0x1a1c1e, { rough: 0.6 }),
    al = metal(0xb5b9bc, 0.35),
    white = paint(0xe6e8e8);
  mesh(
    loft(
      [
        { z: z0, y: -0.2, w: 0.025, h: 0.025 },
        { z: -7.4, y: -0.18, w: 0.21, h: 0.19 },
        { z: -6.3, y: -0.12, w: 0.42, h: 0.38, hb: 0.38 },
        { z: -5.1, y: -0.05, w: 0.54, h: 0.5, hb: 0.52 },
        { z: -3.7, y: 0, w: 0.64, h: 0.62, hb: 0.62 },
        { z: -2.2, y: 0, w: 0.98, h: 0.68, hb: 0.68, n: 2.5 },
        { z: 0.2, y: 0, w: 1.1, h: 0.72, hb: 0.74, n: 2.7 },
        { z: 2.6, y: 0.02, w: 0.94, h: 0.7, hb: 0.7, n: 2.4 },
        { z: 4.6, y: 0.04, w: 0.68, h: 0.64, hb: 0.64 },
        { z: z1, y: 0.05, w: 0.54, h: 0.54, hb: 0.54 },
      ],
      40,
      5,
    ),
    body,
    root,
  );
  rod([0, -0.2, -8], [0, -0.2, -8.7], 0.018, al, root);
  for (const s of [-1, 1]) {
    // tomadas de ar
    mesh(
      loft(
        [
          { z: -4.0, y: 0.02, w: 0.2, h: 0.42, hb: 0.42, n: 5 },
          { z: -3.2, y: 0.02, w: 0.27, h: 0.47, hb: 0.5, n: 5 },
          { z: -1.6, y: 0, w: 0.3, h: 0.5, hb: 0.54, n: 4 },
          { z: 0.8, y: -0.02, w: 0.16, h: 0.42, hb: 0.5, n: 3 },
        ],
        24,
        4,
        false,
      ),
      low,
      root,
      s * 0.94,
      0,
      0,
    );
    mesh(new BoxGeometry(0.35, 0.78, 0.05), paint(0x070809, { rough: 1 }), root, s * 0.94, 0.02, -3.85);
    mesh(
      loft(
        [
          { z: -1.5, y: 0, w: 0.01, h: 0.01 },
          { z: -1.3, y: 0, w: 0.062, h: 0.062 },
          { z: 1.3, y: 0, w: 0.064, h: 0.064 },
          { z: 1.5, y: 0, w: 0.06, h: 0.06 },
        ],
        12,
        3,
      ),
      white,
      root,
      s * 4.3,
      -0.13,
      4.0,
    );
    for (const [z, c] of [
      [3.2, 0.22],
      [5.2, 0.34],
    ])
      for (const v of [0, 1]) mesh(new BoxGeometry(v ? 0.02 : 0.42, v ? 0.42 : 0.02, c), white, root, s * 4.3, -0.13, z);
    mesh(
      loft(
        [
          { z: -1.9, y: 0, w: 0.01, h: 0.01 },
          { z: -1.5, y: 0, w: 0.088, h: 0.088 },
          { z: 1.7, y: 0, w: 0.09, h: 0.09 },
          { z: 1.8, y: 0, w: 0.07, h: 0.07 },
        ],
        12,
        3,
      ),
      white,
      root,
      s * 2.5,
      -0.5,
      2.3,
    );
    mesh(new BoxGeometry(0.08, 0.34, 1.6), low, root, s * 2.5, -0.27, 2.5);
    for (const v of [0, 1])
      for (const z of [1.6, 3.85]) mesh(new BoxGeometry(v ? 0.02 : 0.58, v ? 0.58 : 0.02, 0.32), white, root, s * 2.5, -0.5, z);
  }
  const wing: Sec[] = [
    { p: [0.6, -0.1, -1.5], c: 6.5, t: 0.05 },
    { p: [3.55, -0.12, 2.3], c: 2.55, t: 0.045 },
    { p: [4.22, -0.13, 3.45], c: 1.3, t: 0.04 },
  ];
  const ws = surfaces(root, top, wing, [
    { seg: 0, from: 0.16, to: 0.58, hx: 0.84, kind: 'elevon' },
    { seg: 0, from: 0.6, to: 1, hx: 0.74, kind: 'elevon' },
  ]);
  const can = [1, -1].map(s => {
    const S: [Sec, Sec] = [
      { p: [s * 0.95, 0.42, -3.35], c: 1.75, t: 0.05 },
      { p: [s * 2.45, 0.56, -1.95], c: 0.5, t: 0.04 },
    ];
    const gr = new Group();
    gr.position.set(0, 0.42, -2.4);
    const G0: BufferGeometry = foil(S);
    G0.translate(0, -0.42, 2.4);
    mesh(G0, top, gr);
    root.add(gr);
    return gr;
  });
  const rd = fin(
    root,
    top,
    [
      { p: [0, 0.55, 1.35], c: 4.4, t: 0.06 },
      { p: [0, 2.78, 4.55], c: 1.45, t: 0.05 },
    ],
    0.76,
    0.12,
    0.9,
  );
  const noz = new LatheGeometry(
    [
      [0.54, 0],
      [0.52, 0.35],
      [0.43, 0.95],
      [0.4, 0.95],
      [0.47, 0.35],
      [0.44, 0],
    ].map(q => new Vector2(q[0], q[1])),
    30,
  );
  noz.rotateX(Math.PI / 2);
  const nm = metal(0x4a4642, 0.5);
  nm.side = DoubleSide;
  mesh(noz, nm, root, 0, 0.05, 5.9);
  mesh(new CylinderGeometry(0.44, 0.44, 0.02, 24).rotateX(Math.PI / 2), paint(0x0a0908, { rough: 1 }), root, 0, 0.05, 6.0);
  const fl = [
    [0.34, 4.6, 0x3f6bff, 0.28],
    [0.26, 3.4, 0xff8a3c, 0.5],
    [0.15, 2.2, 0xffe6b8, 0.8],
  ].map(([r, l, c, o]) => {
    const q = new ConeGeometry(r, l, 18, 1, true);
    q.rotateX(Math.PI / 2);
    q.translate(0, 0, l / 2);
    const m = new Mesh(
      q,
      new MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: AdditiveBlending, depthWrite: false, side: DoubleSide }),
    );
    m.position.set(0, 0.05, 6.5);
    m.userData.noShadow = true;
    root.add(m);
    return m;
  });
  mesh(
    loft(
      [
        { z: -6.05, y: 0.28, w: 0.04, h: 0.03 },
        { z: -5.5, y: 0.3, w: 0.33, h: 0.36 },
        { z: -4.7, y: 0.36, w: 0.41, h: 0.6 },
        { z: -3.9, y: 0.42, w: 0.4, h: 0.58 },
        { z: -2.9, y: 0.48, w: 0.28, h: 0.34 },
        { z: -2.1, y: 0.5, w: 0.05, h: 0.08 },
      ],
      26,
      6,
      false,
    ),
    glass(0x8d8f78, 0.3),
    root,
  ).userData.outside = true;
  mesh(new BoxGeometry(0.6, 0.1, 2.2), dark, root, 0, 0.4, -4.3);
  pilot(root, 0, 0.72, -4.55, 0x8b9297, 0.92);
  seat(root, 0.5, -4.2, 0.95);
  mesh(new BoxGeometry(0.34, 0.2, 0.2), dark, root, 0, 0.5, -5.3);
  const tire = rubber(),
    legs = [
      leg(root, [0, -1.72, -4.6], [0, -0.45, -4.6], 0.24, 0.13, 2, 'x', 100 * D, white, tire, al),
      leg(root, [-1.3, -1.72, 0.75], [-0.85, -0.55, 0.75], 0.36, 0.22, 1, 'x', -95 * D, white, tire, al),
      leg(root, [1.3, -1.72, 0.75], [0.85, -0.55, 0.75], 0.36, 0.22, 1, 'x', -95 * D, white, tire, al),
    ];
  const tips: [number, number, number][] = [
      [-4.3, -0.1, 4.5],
      [4.3, -0.1, 4.5],
    ],
    lt = lights(root, tips, [0, 2.6, 6.0], 0.4);
  const base = anim(ws, [], rd, legs, [22 * D, 0, 22 * D, 15 * D], (f, dt) => {
    const c =
      f.elevator * 18 * D +
      (f.onGround && f.airbrake > 0.1 ? -50 * D * f.airbrake : 0) +
      Math.min(0.15, f.alpha * 0.4) * -1 * (f.onGround ? 0 : 1);
    can.forEach(q => {
      q.rotation.x += (c - q.rotation.x) * Math.min(1, dt * 10);
    });
    const ab = Math.max(0, (f.n1 - 0.9) / 0.1);
    fl.forEach((m, i) => {
      m.visible = ab > 0.01;
      const k = 0.92 + 0.12 * Math.sin(f.time * (71 + i * 23));
      m.scale.set(1, 1, ab * k);
    });
    lt(f.time);
  });
  return { root, eye: [0, 0.82, -4.75], size: 15.2, tips, update: base };
}

/** F-22: medidas tiradas de vistas públicas (18,92 × 13,56 m). z = distância do nariz − 10,2 m. */
function f22(): AircraftModel {
  const root = new Group(),
    z0 = -10.2,
    z1 = 6.7,
    sk = new Skin(z0, z1, 2048, 1024, '#7d858c'),
    g = sk.c;
  // duas tonalidades de cinza com bordas suaves, bordos e emendas mais claros
  const patch = (z: number, a: number, rz: number, ra: number) => {
    for (const s of [1, -1] as const)
      for (let k = 5; k >= 0; k--) {
        g.fillStyle = 'rgba(92,100,108,.13)';
        g.beginPath();
        for (let i = 0; i <= 28; i++) {
          const u = (i / 28) * 6.2832,
            q = (1 + k * 0.05) * (1 + 0.2 * Math.sin(u * 2 + z) + 0.1 * Math.sin(u * 5 + a));
          g.lineTo(sk.X(z + Math.cos(u) * rz * q), sk.Y(a + Math.sin(u) * ra * q, s));
        }
        g.fill();
      }
  };
  patch(-5.6, 62, 1.5, 22);
  patch(-1.2, 30, 1.9, 26);
  patch(3.6, 36, 1.8, 26);
  patch(-8.2, 30, 0.7, 30);
  sk.band(
    z0,
    z1,
    () => 112,
    () => 180,
    '#939ba1',
  );
  sk.poly(
    [
      [-10.2, 0],
      [-10.2, 180],
      [-9.15, 180],
      [-8.75, 90],
      [-9.15, 0],
    ],
    '#8d9499',
  );
  const seam = 'rgba(38,44,50,.42)';
  for (const z of [-7.9, -2.9, 0.9, 4.1])
    sk.line(
      [
        [z, 8],
        [z + 0.25, 40],
        [z, 75],
      ],
      seam,
    );
  sk.line(
    [
      [-2.6, 24],
      [5.6, 24],
    ],
    seam,
  );
  sk.line(
    [
      [-2.4, 140],
      [-2.15, 158],
      [-2.4, 176],
      [1.3, 176],
      [1.05, 158],
      [1.3, 140],
      [-2.4, 140],
    ],
    seam,
    1.8,
  ); // baias de armamento
  const body = sk.material(1.15),
    top = paint(0x757d84, { rough: 0.42, metal: 0.25 }),
    low = paint(0x8a9298, { rough: 0.45, metal: 0.2 }),
    dark = paint(0x16181a, { rough: 0.7 }),
    al = metal(0xb5b9bc, 0.35),
    white = paint(0xe6e8e8);
  // fuselagem: seção em losango no nariz (n < 2 cria a quina lateral), caixa achatada no centro
  mesh(
    loft(
      [
        { z: z0, y: -0.14, w: 0.02, h: 0.02 },
        { z: -9.5, y: -0.1, w: 0.32, h: 0.2, hb: 0.2, n: 1.5 },
        { z: -8.4, y: -0.03, w: 0.66, h: 0.42, hb: 0.38, n: 1.45 },
        { z: -7.1, y: 0.02, w: 0.92, h: 0.6, hb: 0.55, n: 1.45 },
        { z: -5.6, y: 0.04, w: 1.06, h: 0.74, hb: 0.72, n: 1.5 },
        { z: -4.2, y: 0.02, w: 1.15, h: 0.86, hb: 0.86, n: 1.7 },
        { z: -2.8, y: 0, w: 1.62, h: 0.92, hb: 0.9, n: 2.3 },
        { z: -1, y: 0, w: 2.02, h: 0.88, hb: 0.9, n: 3 },
        { z: 1.6, y: 0, w: 2.12, h: 0.8, hb: 0.84, n: 3.4 },
        { z: 4, y: 0.02, w: 2.0, h: 0.66, hb: 0.68, n: 3.8 },
        { z: 5.6, y: 0.03, w: 1.72, h: 0.5, hb: 0.52, n: 4.5 },
        { z: z1, y: 0.03, w: 1.5, h: 0.4, hb: 0.42, n: 5 },
      ],
      48,
      5,
    ),
    body,
    root,
  );
  const wing: Sec[] = [
    { p: [1.85, 0.08, -2.35], c: 7.75, t: 0.05 },
    { p: [6.55, 0.02, 1.9], c: 2.05, t: 0.04 },
    { p: [6.78, 0.02, 2.55], c: 1.1, t: 0.035 },
  ];
  const ws = surfaces(root, top, wing, [
    { seg: 0, from: 0.06, to: 0.5, hx: 0.8, kind: 'flap' },
    { seg: 0, from: 0.53, to: 0.94, hx: 0.76, kind: 'ail' },
  ]);
  const stab: [Sec, Sec] = [
      { p: [1.95, 0.02, 4.75], c: 3.9, t: 0.045 },
      { p: [4.42, 0, 6.85], c: 1.15, t: 0.035 },
    ],
    HZ = 6.6;
  const stabs: Group[] = [],
    fins: Hinged[] = [],
    flames: Mesh[] = [],
    lids: { m: Group; up: number }[] = [];
  for (const s of [1, -1]) {
    // tomada de ar em paralelogramo, com o lábio enflechado
    const duct = loft(
      [
        { z: -4.7, y: -0.1, w: 0.4, h: 0.5, hb: 0.56, n: 7 },
        { z: -3.9, y: -0.08, w: 0.46, h: 0.58, hb: 0.64, n: 7 },
        { z: -2.4, y: -0.04, w: 0.55, h: 0.72, hb: 0.76, n: 5 },
        { z: -0.6, y: 0, w: 0.5, h: 0.74, hb: 0.8, n: 4 },
        { z: 0.8, y: 0, w: 0.3, h: 0.6, hb: 0.7, n: 4 },
      ],
      28,
      4,
      false,
    );
    const lip = (q: BufferGeometry) => {
      const P = q.getAttribute('position');
      for (let i = 0; i < P.count; i++) {
        const f = Math.max(0, Math.min(1, (-2.4 - P.getZ(i)) / 2.3));
        P.setZ(i, P.getZ(i) + f * (s * P.getX(i) * 0.9 - P.getY(i) * 0.55));
      }
      q.computeVertexNormals();
      return q;
    };
    mesh(lip(duct), low, root, s * 1.5, 0, 0);
    mesh(lip(new BoxGeometry(0.76, 1.0, 0.04)).translate(0, -0.13, 0), paint(0x050607, { rough: 1 }), root, s * 1.5, 0, 0).position.z =
      -4.35;
    // extensão da raiz da asa, do lábio até o bordo de ataque
    mesh(
      foil(
        [
          { p: [s * 1.2, 0.2, -4.6], c: 7, t: 0.03 },
          { p: [s * 1.98, 0.13, -2.9], c: 5.4, t: 0.045 },
        ],
        0,
        1,
        false,
        0,
      ),
      top,
      root,
    );
    mesh(
      loft(
        [
          { z: 0.6, y: 0, w: 0.1, h: 0.2 },
          { z: 2, y: 0.02, w: 0.3, h: 0.34 },
          { z: 5, y: 0.03, w: 0.32, h: 0.31 },
          { z: 6.6, y: 0.03, w: 0.24, h: 0.2 },
          { z: 8.1, y: 0.02, w: 0.04, h: 0.05 },
        ],
        20,
        4,
      ),
      low,
      root,
      s * 1.72,
      0,
      0,
    ); // viga que sustenta a deriva e o profundor
    const S = s > 0 ? stab : (mirror(stab) as [Sec, Sec]),
      sg = new Group();
    sg.position.set(0, 0.02, HZ);
    mesh(foil(S, 0, 1, false, 0).translate(0, -0.02, -HZ), top, sg);
    root.add(sg);
    stabs.push(sg);
    const fg = new Group();
    fg.position.set(s * 1.75, 0.3, 0);
    fg.rotation.z = -s * 28 * D;
    root.add(fg);
    fins.push(
      fin(
        fg,
        top,
        [
          { p: [0, -0.1, 2.15], c: 4.55, t: 0.05 },
          { p: [0, 3.02, 3.75], c: 1.75, t: 0.045 },
        ],
        0.7,
        0.08,
        0.9,
      ),
    );
    // bocal retangular: lados fixos e duas pétalas móveis
    const x = s * 0.76,
      nm = paint(0x6a6763, { rough: 0.5, metal: 0.45 }),
      wall = (w: number, len: number) => {
        const q = new BoxGeometry(w, 0.74, len).translate(0, 0, len / 2),
          P = q.getAttribute('position');
        for (let i = 0; i < P.count; i++) if (P.getZ(i) > 0.1) P.setY(i, P.getY(i) * 0.34);
        q.computeVertexNormals();
        return q;
      };
    for (const e of [-0.66, 0.66]) mesh(wall(0.1, 1.2), nm, root, x + e, 0.03, 6.5);
    mesh(new BoxGeometry(1.25, 0.6, 0.04), paint(0x0b0a09, { rough: 1 }), root, x, 0.03, 6.62);
    for (const up of [1, -1]) {
      const q = new Group();
      q.position.set(x, 0.03 + up * 0.37, 6.55);
      const w = new BoxGeometry(1.24, 0.07, 1.25).translate(0, 0, 0.62),
        P = w.getAttribute('position');
      for (let i = 0; i < P.count; i++) if (P.getZ(i) > 1) P.setZ(i, 1.55 - Math.abs(P.getX(i)) * 0.55);
      /* serrilhado */ w.computeVertexNormals();
      mesh(w, nm, q);
      root.add(q);
      lids.push({ m: q, up });
    }
    for (const [r, l, c, o] of [
      [0.42, 5.2, 0x3f6bff, 0.26],
      [0.32, 3.8, 0xff8a3c, 0.45],
      [0.19, 2.4, 0xffe6b8, 0.8],
    ]) {
      const q = new ConeGeometry(r, l, 18, 1, true);
      q.rotateX(Math.PI / 2);
      q.translate(0, 0, l / 2);
      q.scale(1.35, 0.62, 1);
      const m = new Mesh(
        q,
        new MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: AdditiveBlending, depthWrite: false, side: DoubleSide }),
      );
      m.position.set(x, 0.03, 7.3);
      m.userData.noShadow = true;
      root.add(m);
      flames.push(m);
    }
  }
  // capota inteiriça dourada
  mesh(
    loft(
      [
        { z: -8.05, y: 0.3, w: 0.04, h: 0.03 },
        { z: -7.5, y: 0.36, w: 0.33, h: 0.3 },
        { z: -6.7, y: 0.44, w: 0.46, h: 0.56 },
        { z: -5.8, y: 0.52, w: 0.49, h: 0.66 },
        { z: -4.8, y: 0.6, w: 0.44, h: 0.5 },
        { z: -3.9, y: 0.7, w: 0.3, h: 0.22 },
        { z: -3.3, y: 0.78, w: 0.06, h: 0.05 },
      ],
      28,
      6,
      false,
    ),
    glass(0xb08a3e, 0.42),
    root,
  ).userData.outside = true;
  mesh(new BoxGeometry(0.66, 0.1, 2.6), dark, root, 0, 0.46, -6.0);
  pilot(root, 0, 0.84, -6.05, 0x5f666c, 0.95);
  seat(root, 0.62, -5.7, 1.0);
  mesh(new BoxGeometry(0.4, 0.22, 0.2), dark, root, 0, 0.58, -6.9);
  // marcas discretas, em cinza, na deriva
  const mk = (txt: string) => {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 128;
      const q = c.getContext('2d')!;
      q.fillStyle = '#4b5359';
      q.font = '700 92px "B612", sans-serif';
      q.textAlign = 'center';
      q.textBaseline = 'middle';
      q.fillText(txt, 128, 68);
      const m = new CanvasTexture(c);
      m.colorSpace = SRGBColorSpace;
      return new MeshBasicMaterial({ map: m, transparent: true, depthWrite: false, opacity: 0.85 });
    },
    tag = mk('F-22');
  for (const s of [1, -1]) {
    const fg = new Group();
    fg.position.set(s * 1.75, 0.3, 0);
    fg.rotation.z = -s * 28 * D;
    root.add(fg);
    const m = new Mesh(new PlaneGeometry(1.15, 0.58), tag);
    m.position.set(s * 0.125, 1.25, 4.15);
    m.rotation.y = (s * Math.PI) / 2;
    m.userData.noShadow = true;
    fg.add(m);
  }
  const tire = rubber(),
    legs = [
      leg(root, [0, -2.05, -4.95], [0, -0.5, -4.95], 0.29, 0.2, 1, 'x', -98 * D, white, tire, al),
      leg(root, [-1.62, -2.05, 1.05], [-1.2, -0.6, 1.05], 0.47, 0.29, 1, 'z', 88 * D, white, tire, al),
      leg(root, [1.62, -2.05, 1.05], [1.2, -0.6, 1.05], 0.47, 0.29, 1, 'z', -88 * D, white, tire, al),
    ];
  const tips: [number, number, number][] = [
      [-6.72, 0.04, 3.3],
      [6.72, 0.04, 3.3],
    ],
    lt = lights(root, tips, [0, 0.5, 6.6], 0.4);
  let pz = 0;
  const base = anim(ws, [], fins[0], legs, [22 * D, 0, 25 * D, 25 * D], (f, dt) => {
    const k = Math.min(1, dt * 12);
    fins[1].set(f.rudder * 25 * D + (f.airbrake > 0.1 ? -0.4 * f.airbrake : 0));
    if (f.airbrake > 0.1) fins[0].set(f.rudder * 25 * D + 0.4 * f.airbrake); // lemes abrem como freio
    stabs.forEach((m, i) => {
      const a = -f.elevator * 22 * D + (i ? 1 : -1) * f.aileron * 8 * D;
      m.rotation.x += (a - m.rotation.x) * k;
    });
    pz += (-f.elevator * 20 * D * (f.onGround ? 0.3 : 1) - pz) * k;
    const ab = Math.max(0, (f.n1 - 0.9) / 0.1),
      shut = 0.2 - 0.12 * ab;
    for (const l of lids) l.m.rotation.x = pz + l.up * shut;
    flames.forEach((m, i) => {
      m.visible = ab > 0.01;
      m.rotation.x = pz;
      m.scale.set(1, 1, ab * (0.92 + 0.12 * Math.sin(f.time * (71 + (i % 3) * 23) + i)));
    });
    lt(f.time);
  });
  return { root, eye: [0, 1.0, -6.35], size: 18.9, tips, update: base };
}

type Surf = { kind: string; l: Hinged; r: Hinged }[];
/** Deflexões ligadas ao estado da física. lim: aileron, profundor, leme, flape. */
function anim(
  ws: Surf,
  es: Surf,
  rd: Hinged,
  legs: Leg[],
  lim: [number, number, number, number],
  extra: (f: Flight, dt: number) => void,
  aft = 0.1,
) {
  let spin = 0;
  return (f: Flight, dt: number) => {
    const a = f.aileron * lim[0],
      e = f.elevator * lim[1],
      n = f.s.flaps.length - 1,
      fl = f.flap / n;
    for (const s of ws) {
      if (s.kind === 'flap') {
        s.l.set(fl * lim[3], fl * aft);
        s.r.set(fl * lim[3], fl * aft);
      } else if (s.kind === 'ail') {
        s.l.set(a);
        s.r.set(-a);
      } else {
        const el = -f.elevator * 20 * D,
          d = fl * lim[3] * 0.5;
        s.l.set(el + a + d);
        s.r.set(el - a + d);
      }
    }
    for (const s of es) {
      s.l.set(-e);
      s.r.set(-e);
    }
    rd.set(f.rudder * lim[2]);
    spin = (spin + f.wheelSpeed * dt) % 1000;
    const st = f.onGround ? (f.ctl.yaw * 0.5) / (1 + (f.tas / 7) ** 1.6) : 0;
    legs.forEach((l, i) => l.update(f.gear, f.strut[i], spin, i === 0 ? st : 0));
    extra(f, dt);
  };
}

export const buildAircraft = (id: AircraftId): AircraftModel => ({ c172, a29, e195, gripen, f22 })[id]();

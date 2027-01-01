import type { Gate } from './lessons.ts';
import type { Flight } from './sim/flight.ts';
import type { StartPlan, Strip } from './start.ts';
import type { TimeId } from './world/atmosphere.ts';
import type { SceneId } from './world/scenes.ts';

// Missões curtas com nota de 0 a 1000. Puro, sem three nem tela: test/missions.test.ts voa todas no relevo real.
const FPM = 196.85,
  KT = 0.514444,
  RAD = Math.PI / 180;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** 1 até `a`, caindo em linha reta até 0 em `b` */
const fade = (v: number, a: number, b: number) => 1 - clamp01((v - a) / (b - a));

export interface Mission {
  id: string;
  name: string;
  about: string;
  goal: string;
  scene: SceneId;
  time: TimeId;
  plan: Omit<StartPlan, 'assist'>;
  traffic?: boolean;
  kind: 'pouso' | 'aneis';
  /** faixa da pista, em metros a partir da cabeceira, em que o toque vale tudo */
  zone?: [number, number];
  /** segundos de voo até o motor parar */
  engineOut?: number;
  rings?: [number, number][];
  ringY?: number;
  ringR?: number;
  /** tempo que vale a nota cheia e tempo que vale zero, s */
  par?: [number, number];
}

export const MISSIONS: Mission[] = [
  {
    id: 'vento',
    name: 'Vento em Santos Dumont',
    about: 'Cessna 172. 14 nós quase de través, com rajadas, e mar nas duas cabeceiras.',
    goal: 'Vento da direita: deixe o nariz apontar para ele e siga o eixo da pista. Toque a 65 kt',
    kind: 'pouso',
    scene: 'rio',
    time: 'manha',
    plan: { aircraft: 'c172', airport: 0, weather: 'nuvens', start: 'final', wind: { speed: 14 * KT, from: 70, turb: 0.55 } },
    zone: [60, 480],
  },
  {
    id: 'ponte',
    name: 'Ponte aérea',
    about: 'E195-E2, 50 toneladas, nos 1.295 m de Santos Dumont. Passou do ponto, acabou a pista.',
    goal: 'Toque cedo, potência a zero e segure FREIO: o reverso entra junto',
    kind: 'pouso',
    scene: 'rio',
    time: 'tarde',
    plan: { aircraft: 'e195', airport: 0, weather: 'limpo', start: 'final', wind: { speed: 8 * KT, from: 10, turb: 0.1 } },
    zone: [40, 420],
  },
  {
    id: 'pane',
    name: 'Pane no mar',
    about: 'Cessna 172 perto de Noronha. O motor para, e há uma única pista ao alcance.',
    goal: 'Voo tranquilo. Fique de olho no motor',
    kind: 'pouso',
    engineOut: 4,
    scene: 'noronha',
    time: 'dia',
    plan: {
      aircraft: 'c172',
      airport: 0,
      weather: 'limpo',
      start: 'ar',
      wind: { speed: 5 * KT, from: 0, turb: 0.1 },
      from: { x: -4320, z: 1409, alt: 560, hdg: 94 * RAD, speed: 90 * KT },
    },
    zone: [40, 900],
  },
  {
    id: 'lukla',
    name: 'Lukla',
    about: 'Cessna 172 a 2.800 m. 527 m de pista em subida: um penhasco antes, uma montanha depois. Não há arremetida.',
    goal: 'Mire o começo da pista e puxe mais que o normal no fim: o chão sobe',
    kind: 'pouso',
    scene: 'himalaia',
    time: 'manha',
    plan: { aircraft: 'c172', airport: 0, weather: 'limpo', start: 'final' },
    zone: [15, 330],
  },
  {
    id: 'leknes',
    name: 'Temporal em Leknes',
    about: 'Super Tucano, 22 nós de vento e turbulência forte entre os paredões de Lofoten.',
    goal: 'Mantenha 110 kt e corrija aos poucos: a rajada passa',
    kind: 'pouso',
    scene: 'lofoten',
    time: 'tarde',
    plan: { aircraft: 'a29', airport: 0, weather: 'vento', start: 'final', wind: { speed: 22 * KT, from: -35, turb: 0.8 } },
    zone: [60, 450],
  },
  {
    id: 'canion',
    name: 'Rasante no Colorado',
    about: 'Super Tucano dentro do Grand Canyon, contra o relógio. Doze anéis seguindo o rio.',
    goal: 'Passe por dentro dos anéis. A seta azul mostra o próximo',
    kind: 'aneis',
    par: [165, 300],
    scene: 'canyon',
    time: 'manha',
    plan: { aircraft: 'a29', airport: 0, weather: 'limpo', start: 'ar', from: { x: -10250, z: -7050, alt: 1350, hdg: 155 * RAD } },
    ringY: 1180,
    ringR: 95,
    rings: [
      [-8302, -3174],
      [-7090, -2312],
      [-5625, -2021],
      [-4132, -2114],
      [-2698, -2548],
      [-1231, -2609],
      [169, -2072],
      [1654, -2015],
      [3148, -2149],
      [4633, -1976],
      [7302, -619],
      [9745, 1090],
    ],
  },
];

export interface Line {
  name: string;
  detail: string;
  pts: number;
  max: number;
}
export interface Result {
  ok: boolean;
  score: number;
  stars: 0 | 1 | 2 | 3;
  lines: Line[];
  note: string;
}
export const starsOf = (score: number): 0 | 1 | 2 | 3 => (score >= 900 ? 3 : score >= 750 ? 2 : score >= 500 ? 1 : 0);

export function ringGates(m: Mission): Gate[] {
  const r = m.rings ?? [];
  return r.map(([x, z], i) => {
    const a = r[Math.max(0, i - 1)],
      b = r[Math.min(r.length - 1, i + 1)],
      L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return { x, z, y: m.ringY!, dx: (b[0] - a[0]) / L, dz: (b[1] - a[1]) / L, r: m.ringR! };
  });
}

/** Uma missão em andamento. Só observa o voo; a única interferência é a pane, quando a missão pede. */
export class MissionRun {
  readonly def: Mission;
  readonly f: Flight;
  readonly strip: Strip;
  readonly gates: Gate[];
  t = 0;
  gate = 0;
  hits = 0;
  result: Result | null = null;
  /** aviso novo para a tela; quem mostra apaga */
  news: string | null = null;
  private seen: Flight['touchdown'] = null;
  private touches = 0;
  private first: { sink: number; along: number; lat: number; speed: number } | null = null;
  private still = 0;
  constructor(def: Mission, f: Flight, strip: Strip) {
    this.def = def;
    this.f = f;
    this.strip = strip;
    this.gates = ringGates(def);
  }

  private local() {
    const s = this.strip,
      p = this.f.pos,
      x = p.x - s.x,
      z = p.z - s.z;
    return { along: x * s.dx + z * s.dz, lat: -x * s.dz + z * s.dx };
  }

  update(dt: number) {
    const f = this.f,
      m = this.def;
    if (this.result || f.crashed) return;
    this.t += dt;
    if (m.engineOut !== undefined && this.t >= m.engineOut && !f.engineOut) {
      f.engineOut = true;
      this.news = 'O motor parou! Nariz para 65 kt e plane até a pista. Flape só quando tiver certeza de chegar';
    }
    if (m.kind === 'aneis') {
      this.rings();
      return;
    }
    if (f.touchdown && f.touchdown !== this.seen) {
      this.seen = f.touchdown;
      this.touches++;
      this.first ??= { ...this.local(), sink: f.touchdown.sink, speed: f.touchdown.speed };
    }
    this.still = f.onGround && f.touchdown && f.vel.length() < 0.6 ? this.still + dt : 0;
    if (this.still > 0.3) this.result = this.landing();
  }

  private rings() {
    const g = this.gates[this.gate],
      p = this.f.pos;
    if ((p.x - g.x) * g.dx + (p.z - g.z) * g.dz < 0) return;
    const d = Math.hypot(p.x - g.x, p.y - g.y, p.z - g.z);
    if (d < g.r * 1.1) this.hits++;
    else this.news = 'Passou por fora do anel';
    this.gate++;
    if (this.gate < this.gates.length) return;
    this.gate--;
    const n = this.gates.length,
      [a, b] = this.def.par!,
      q = this.hits / n;
    this.result = this.sum(
      [
        { name: 'Anéis', detail: `${this.hits} de ${n}`, max: 600, pts: 600 * q },
        { name: 'Tempo', detail: `${Math.round(this.t)} s`, max: 400, pts: 400 * fade(this.t, a, b) * q },
      ],
      'Cada anel perdido também tira pontos do tempo.',
    );
  }

  private landing(): Result {
    const t = this.first!,
      s = this.strip,
      end = this.local(),
      [z0, z1] = this.def.zone!,
      fpm = t.sink * FPM,
      on = (q: { along: number; lat: number }, m = 2) => q.along > -5 && q.along < s.len + 5 && Math.abs(q.lat) < s.width / 2 + m;
    const miss = Math.max(z0 - t.along, t.along - z1, 0),
      stop = on(end),
      good = on(t);
    const r = this.sum(
      [
        { name: 'Suavidade', detail: `${Math.round(fpm / 10) * 10} pés/min`, max: 350, pts: 350 * fade(fpm, 120, 620) },
        {
          name: 'Ponto de toque',
          detail: good ? `${Math.round(t.along)} m da cabeceira` : 'fora da pista',
          max: 250,
          pts: good ? 250 * fade(miss, 0, 350) : 0,
        },
        {
          name: 'Eixo da pista',
          detail: `a ${Math.abs(t.lat).toFixed(1).replace('.', ',')} m`,
          max: 200,
          pts: good ? 200 * fade(Math.abs(t.lat), 1.5, s.width / 2) : 0,
        },
        { name: 'Parada', detail: stop ? 'na pista' : 'fora da pista', max: 100, pts: stop ? 100 : 0 },
        {
          name: 'Quiques',
          detail: this.touches > 1 ? String(this.touches - 1) : 'nenhum',
          max: 100,
          pts: 100 * fade(this.touches - 1, 0, 2),
        },
      ],
      stop ? '' : 'Saiu da pista: a nota para em 300.',
    );
    return stop ? r : { ...r, score: Math.min(300, r.score), stars: 0 };
  }
  private sum(l: Line[], note: string): Result {
    const lines = l.map(q => ({ ...q, pts: Math.round(q.pts) })),
      score = lines.reduce((a, q) => a + q.pts, 0);
    return { ok: true, score, stars: starsOf(score), lines, note };
  }
}

/** Link de desafio: ?m=<missão>&p=<pontos>. Serve para provocar um amigo, não como prova: qualquer um edita o endereço. */
export const challengeUrl = (base: string, id: string, score: number) => `${base}?m=${id}&p=${score}`;
export function readChallenge(q: URLSearchParams): { mission: Mission; score: number } | null {
  const mission = MISSIONS.find(m => m.id === q.get('m')),
    p = Number(q.get('p'));
  if (!mission) return null;
  return { mission, score: Number.isFinite(p) ? Math.max(0, Math.min(1000, Math.round(p))) : 0 };
}

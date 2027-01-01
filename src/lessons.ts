import type { Flight } from './sim/flight.ts';
import type { Strip } from './start.ts';

// Escola de voo: o avião voa como sempre; o instrutor só lê os instrumentos e diz o que fazer ou corrigir.
const KT = 1.94384,
  FT = 3.28084,
  DEG = 180 / Math.PI,
  GLIDE = Math.tan((3.1 * Math.PI) / 180),
  AIM = 300;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export interface Gate {
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
  r: number;
}
export interface Words {
  pull: string;
  push: string;
  left: string;
  right: string;
  release: string;
}
export interface Hint {
  el: 'throttle' | 'stick' | 'flaps' | 'brake';
  dir?: 'up' | 'down' | 'left' | 'right';
}

export const WORDS: Record<'toque' | 'inclinar' | 'teclado' | 'controle', Words> = {
  controle: {
    pull: 'puxe o direcional esquerdo para baixo',
    push: 'empurre o direcional esquerdo para cima',
    left: 'leve o direcional para a esquerda',
    right: 'leve o direcional para a direita',
    release: 'solte o direcional',
  },
  toque: {
    pull: 'arraste o manche para baixo',
    push: 'arraste o manche para cima',
    left: 'arraste o manche para a esquerda',
    right: 'arraste o manche para a direita',
    release: 'solte o manche',
  },
  inclinar: {
    pull: 'incline a tela para você',
    push: 'incline a tela para longe',
    left: 'gire o celular para a esquerda',
    right: 'gire o celular para a direita',
    release: 'volte o celular ao centro',
  },
  teclado: {
    pull: 'use a seta para baixo',
    push: 'use a seta para cima',
    left: 'use a seta para a esquerda',
    right: 'use a seta para a direita',
    release: 'solte as setas',
  },
};
/** Formas curtas, para as correções no meio do voo. */
const SHORT: typeof WORDS = {
  controle: {
    pull: 'direcional para baixo',
    push: 'direcional para cima',
    left: 'direcional à esquerda',
    right: 'direcional à direita',
    release: 'solte o direcional',
  },
  toque: {
    pull: 'manche para baixo',
    push: 'manche para cima',
    left: 'manche à esquerda',
    right: 'manche à direita',
    release: 'solte o manche',
  },
  inclinar: {
    pull: 'tela para você',
    push: 'tela para longe',
    left: 'gire à esquerda',
    right: 'gire à direita',
    release: 'celular ao centro',
  },
  teclado: {
    pull: 'seta para baixo',
    push: 'seta para cima',
    left: 'seta para a esquerda',
    right: 'seta para a direita',
    release: 'solte as setas',
  },
};
/** No manche com eixo invertido, puxar e empurrar trocam de lado. */
export const words = (k: keyof typeof WORDS, invert: boolean): [full: Words, short: Words] =>
  [WORDS[k], SHORT[k]].map(w => (invert ? { ...w, pull: w.push, push: w.pull } : w)) as [Words, Words];

interface Step {
  id: string;
  text: (c: LessonRun) => string;
  hint?: Hint;
  done: (c: LessonRun) => boolean;
  /** segundos seguidos em que a condição precisa valer */
  hold?: number;
  coach?: (c: LessonRun) => string | null;
  enter?: (c: LessonRun) => void;
}
export interface Lesson {
  id: string;
  name: string;
  about: string;
  start: 'pista' | 'final' | 'ar';
  alt?: number;
  gates?: (s: Strip) => Gate[];
  steps: Step[];
}

const up = (s: string) => s[0].toUpperCase() + s.slice(1);
const finalGates = (s: Strip, ds: number[]): Gate[] =>
  ds.map(d => ({ x: s.x - s.dx * d, z: s.z - s.dz * d, y: s.el + (d + AIM) * GLIDE + 3, dx: s.dx, dz: s.dz, r: d > 1000 ? 45 : 32 }));

/** Subida a 75 kt. Nunca manda baixar o nariz se o avião já parou de subir: perto do chão isso derruba. */
function climbCoach(c: LessonRun): string | null {
  const w = c.w,
    k = c.kt;
  if (c.vs < 0) return `Está descendo: ${w.pull}`;
  if (k < 69)
    return c.vs > 1000
      ? `Subindo demais, vai faltar velocidade: ${w.push}, só um toque`
      : c.vs > 400 && (k < 62 || c.t > 5)
        ? `Lento: ${w.push}, só um toque`
        : c.vs <= 400 && c.t > 3
          ? 'Segure assim até a velocidade chegar'
          : null;
  return k > 84 ? `Rápido: ${w.pull}, só um toque` : c.vs < 250 ? `Suba mais: ${w.pull}, só um toque` : null;
}
/** Correções comuns a toda reta final, da mais urgente para a menos. */
function approachCoach(c: LessonRun): string | null {
  const w = c.w,
    k = c.kt,
    a = c.approach();
  if (k < 57) return `Lento, ${Math.round(k)} kt: mais potência já`;
  const side = Math.sign(a.turn),
    banked = c.bank * side;
  if (Math.abs(a.turn) > 20) return banked > 10 ? null : `Vire para a pista: ${side > 0 ? w.right : w.left}`;
  if (Math.abs(a.turn) > 4 && banked < 4) return `Fora do eixo: ${side > 0 ? w.right : w.left}, só um toque`;
  if (Math.abs(c.bank) > (Math.abs(a.turn) > 4 ? 18 : 6)) return `Nivele as asas: ${c.bank > 0 ? w.left : w.right}`;
  const tol = 9 + a.d * 0.012;
  if (a.devP > tol) return `Alto: ${w.push} de leve e solte`;
  if (a.devP < -tol) return `Baixo: ${w.pull} de leve e solte`;
  if (k > 75) return `Rápido, ${Math.round(k)} kt: menos potência`;
  if (k < 61) return 'Um pouco lento: um toque de potência';
  return null;
}
const landing: Step[] = [
  {
    id: 'final',
    text: () =>
      'Passe pelos anéis a 65 kt. Use toques curtos e solte: o avião guarda a rampa. Ao lado da pista, 2 luzes brancas e 2 vermelhas indicam a altura certa.',
    done: c => c.h < 9 && c.approach().d < 500,
    coach: approachCoach,
  },
  {
    id: 'corte',
    text: () => 'Potência a zero e olhe para o fim da pista.',
    hint: { el: 'throttle', dir: 'down' },
    done: c => c.f.ctl.throttle < 0.08 || c.f.onGround,
  },
  {
    id: 'arredonda',
    text: c => `Arredonde: ${c.w.pull} bem de leve, para quase parar de descer. Deixe a roda encostar sozinha.`,
    hint: { el: 'stick', dir: 'down' },
    done: c => c.f.onGround,
    coach: c =>
      c.h < 12 && c.vs < -350 ? 'Descendo rápido: puxe um pouco mais' : c.h > 2 && c.vs > 60 ? 'Está subindo: alivie o manche' : null,
  },
  {
    id: 'freia',
    text: () => 'Tocou. Potência a zero e segure FREIO até parar.',
    hint: { el: 'brake' },
    done: c => c.f.onGround && c.f.vel.length() < 0.8,
    coach: c => (c.f.ctl.throttle > 0.08 ? 'Ainda há potência: traga a manete para zero' : null),
  },
];

export const LESSONS: Lesson[] = [
  {
    id: 'decolar',
    name: 'Decolar e nivelar',
    about: 'Sair do chão, subir na velocidade certa e parar de subir.',
    start: 'pista',
    steps: [
      { id: 'potencia', text: () => 'Leve a manete POT até 100.', hint: { el: 'throttle', dir: 'up' }, done: c => c.f.ctl.throttle > 0.95 },
      {
        id: 'corrida',
        text: () => 'O avião corre reto sozinho. Olhe a fita da esquerda: é a velocidade, em nós (kt). Espere 55.',
        done: c => c.kt >= 55,
      },
      {
        id: 'roda',
        text: c => `55 kt: ${c.w.pull} de leve, um terço do curso. Quando o nariz subir um pouco, solte e deixe o avião sair do chão.`,
        hint: { el: 'stick', dir: 'down' },
        done: c => !c.f.onGround && c.h > 6,
        coach: c => (c.f.pitch * DEG > 11 ? `Nariz alto demais: ${c.w.release}` : null),
      },
      {
        id: 'vy',
        text: c => `${up(c.w.release)}: a subida continua igual. Motor a 100, quem controla a velocidade é o nariz. Busque 75 kt.`,
        hold: 3,
        done: c => c.kt > 69 && c.kt < 82 && c.vs > 200,
        coach: climbCoach,
      },
      {
        id: 'flape',
        text: () => 'Recolha o flape: toque em − até aparecer 0°. Ele ajuda a decolar, depois só freia.',
        hint: { el: 'flaps' },
        done: c => c.f.flapIndex === 0,
      },
      {
        id: 'sobe',
        text: () => 'Siga subindo a 75 kt até 800 pés. A altitude está na fita da direita.',
        done: c => c.ft >= 800,
        coach: climbCoach,
      },
      {
        id: 'nivela',
        text: c => `Nivele: ${c.w.push} em toques curtos até o número abaixo da altitude sumir. É a subida, em pés por minuto.`,
        hint: { el: 'stick', dir: 'up' },
        hold: 3,
        done: c => Math.abs(c.vs) < 120,
        coach: c =>
          c.t < 4 ? null : c.vs > 120 ? `Ainda sobe: ${c.w.push} mais um toque` : c.vs < -120 ? `Agora desce: ${c.w.pull} um toque` : null,
      },
      {
        id: 'cruzeiro',
        text: () => 'Nivelado, sobra motor. Reduza a manete para perto de 60.',
        hint: { el: 'throttle', dir: 'down' },
        hold: 4,
        done: c => c.f.ctl.throttle > 0.5 && c.f.ctl.throttle < 0.72 && Math.abs(c.vs) < 250,
        coach: c => (c.f.ctl.throttle < 0.5 ? 'Potência de menos: suba para 60' : null),
      },
    ],
  },
  {
    id: 'curvas',
    name: 'Curvas',
    about: 'Inclinar, manter a curva e sair dela na direção que você quer.',
    start: 'ar',
    alt: 650,
    steps: [
      {
        id: 'inclina',
        text: c =>
          `${up(c.w.right)} de leve até o avião inclinar uns 30°. No arco do centro, 30° é o primeiro traço comprido ao lado do topo.`,
        hint: { el: 'stick', dir: 'right' },
        hold: 1,
        done: c => c.bank > 18 && c.bank < 42,
        coach: c => (c.bank >= 42 ? `Inclinou demais: ${c.w.left} um pouco` : c.bank < -8 ? 'Para o outro lado' : null),
      },
      {
        id: 'mantem',
        text: c => `${up(c.w.release)}: o avião não volta sozinho, ele segue na curva. Veja a proa girar no alto da tela.`,
        done: c => c.turned > 60,
        coach: c => (c.bank < 12 ? `Saiu da curva: ${c.w.right} um pouco` : c.bank > 45 ? `Inclinou demais: ${c.w.left} um pouco` : null),
      },
      {
        id: 'sai',
        text: c => `Para sair da curva, comande o lado oposto: ${c.w.left} até nivelar as asas, e solte.`,
        hint: { el: 'stick', dir: 'left' },
        hold: 1.5,
        done: c => Math.abs(c.bank) < 6,
        coach: c => (c.bank < -6 ? `Passou do ponto: ${c.w.right} um toque` : null),
      },
      {
        id: 'proa',
        enter: c => {
          c.target = (Math.round((c.hdg - 90) / 10) * 10 + 360) % 360;
        },
        text: c =>
          `Curva à esquerda até a proa ${String(c.target).padStart(3, '0')}, a marca azul no alto. Comece a nivelar uns 10° antes.`,
        hold: 2,
        done: c => Math.abs(c.off) < 10 && Math.abs(c.bank) < 7,
        coach: c => {
          const o = c.off;
          if (c.t < 3) return null;
          if (o < -10)
            return c.bank > -10
              ? `Falta virar: ${c.w.left}`
              : o > -22
                ? `Chegando: ${c.w.right} para nivelar`
                : c.bank < -45
                  ? `Inclinou demais: ${c.w.right} um pouco`
                  : null;
          return o > 10
            ? c.bank < 8
              ? `Passou da proa: volte, ${c.w.right}`
              : null
            : Math.abs(c.bank) > 7
              ? `Na proa: ${c.bank < 0 ? c.w.right : c.w.left} para nivelar`
              : null;
        },
      },
      {
        id: 'volta',
        enter: c => {
          c.target = null;
          c.alt0 = Math.round(c.ft / 50) * 50;
          c.turned = 0;
        },
        text: c => `Uma volta completa à direita, a 30°, sem sair de ${c.alt0} pés (100 a mais ou a menos).`,
        done: c => c.turned > 330,
        coach: c =>
          c.bank < 12
            ? `Incline: ${c.w.right}`
            : c.bank > 45
              ? `Inclinou demais: ${c.w.left} um pouco`
              : c.ft < c.alt0 - 100
                ? `Perdendo altura: ${c.w.pull} de leve`
                : c.ft > c.alt0 + 100
                  ? `Ganhando altura: ${c.w.push} de leve`
                  : null,
      },
      { id: 'fim', text: c => `Nivele as asas: ${c.w.left} e solte.`, hold: 1.5, done: c => Math.abs(c.bank) < 6 },
    ],
  },
  {
    id: 'lento',
    name: 'Voo lento e estol',
    about: 'O que acontece quando falta velocidade, e como recuperar.',
    start: 'ar',
    alt: 1100,
    steps: [
      {
        id: 'reduz',
        text: () => 'Reduza a manete para perto de 25. O nariz sobe sozinho para manter a altura, e a velocidade cai. Espere 75 kt.',
        hint: { el: 'throttle', dir: 'down' },
        done: c => c.kt < 76,
        coach: c => (c.t > 6 && c.f.ctl.throttle > 0.4 ? 'Reduza mais a potência' : null),
      },
      {
        id: 'flape',
        text: () => 'Flape + até 20°. Ele dá sustentação para voar devagar, e também freia.',
        hint: { el: 'flaps' },
        done: c => c.f.flapIndex >= 2,
      },
      {
        id: 'segura',
        text: () => 'Voo lento: ponha a manete perto de 55 e segure 65 a 75 kt por alguns segundos.',
        hint: { el: 'throttle', dir: 'up' },
        hold: 4,
        done: c => c.kt > 62 && c.kt < 78,
        coach: c => (c.kt < 62 ? 'Lento: mais potência' : c.kt > 78 ? 'Rápido: menos potência' : null),
      },
      {
        id: 'limpa',
        text: () => 'Potência 100 e flape de volta a 0°, um passo de cada vez. Acelere até 85 kt.',
        hint: { el: 'flaps' },
        done: c => c.f.flapIndex === 0 && c.kt > 85,
        coach: c => (c.f.ctl.throttle < 0.9 ? 'Potência a 100' : c.vs > 250 && c.t > 6 ? `${up(c.w.push)} de leve para acelerar` : null),
      },
      {
        id: 'estola',
        text: c =>
          `Agora o estol. Potência a zero. Quando a velocidade cair, ${c.w.pull} de leve e segure até a buzina tocar abaixo de 60 kt.`,
        hint: { el: 'stick', dir: 'down' },
        done: c => c.f.stallWarning && c.kt < 62,
        coach: c => (c.f.ctl.throttle > 0.1 ? 'Potência a zero' : null),
      },
      {
        id: 'recupera',
        text: c => `Recupere: primeiro baixe o nariz (${c.w.push}), depois potência a 100. Espere 70 kt.`,
        hint: { el: 'stick', dir: 'up' },
        done: c => !c.f.stallWarning && c.kt > 70,
        coach: c => (c.vs > -100 && c.t > 2 ? `Baixe o nariz: ${c.w.push}` : c.f.ctl.throttle < 0.9 && c.t > 2 ? 'Potência a 100' : null),
      },
      {
        id: 'nivela',
        text: c => `Saia do mergulho com calma: ${c.w.pull} de leve até parar de descer.`,
        hold: 2,
        done: c => Math.abs(c.vs) < 250 && c.kt > 70,
        coach: c =>
          c.kt < 65 ? `Cuidado, lento de novo: ${c.w.push}` : c.t > 4 && c.vs > 250 ? `Está subindo: ${c.w.push} um toque` : null,
      },
    ],
  },
  {
    id: 'pouso',
    name: 'Pouso',
    about: 'Reta final pronta: manter a rampa, arredondar e parar.',
    start: 'final',
    gates: s => finalGates(s, [1900, 1300, 750, 300]),
    steps: landing,
  },
  {
    id: 'circuito',
    name: 'Circuito completo',
    about: 'Decolar, dar a volta na pista e pousar. Junta as quatro aulas.',
    start: 'pista',
    gates: s => {
      const at = (a: number, l: number, y: number, da: number, dl: number): Gate => ({
          x: s.x + s.dx * a - s.dz * l,
          z: s.z + s.dz * a + s.dx * l,
          y,
          dx: s.dx * da - s.dz * dl,
          dz: s.dz * da + s.dx * dl,
          r: 55,
        }),
        y = 900 / FT;
      return [
        at(3100, 700, y, 0, 1),
        at(2200, 1500, y, -1, 0),
        at(600, 1500, y, -1, 0),
        at(-1000, 1500, y, -1, 0),
        at(-2700, 1500, y, -1, 0),
        at(-3450, 800, y - 12, 0, -1),
        ...finalGates(s, [2200, 1500, 850, 300]),
      ];
    },
    steps: [
      {
        id: 'decola',
        text: c => `Decole: potência 100 e, a 55 kt, ${c.w.pull}.`,
        done: c => c.h > 40,
        coach: c => (c.f.onGround ? (c.f.ctl.throttle < 0.9 ? 'Potência a 100' : c.kt > 58 ? `Agora: ${c.w.pull}` : null) : null),
      },
      {
        id: 'sobe',
        text: () => 'Flape a 0° e suba a 75 kt, reto, até 900 pés.',
        done: c => c.ft > 860,
        coach: c => (c.f.flapIndex && c.h > 60 ? 'Recolha o flape' : climbCoach(c)),
      },
      {
        id: 'vento',
        text: () => 'Nivele, manete perto de 55 e siga os anéis à direita, a 900 pés e 90 kt. A seta azul mostra o próximo.',
        done: c => c.gate >= 4,
        coach: c =>
          c.ft < 780
            ? `Baixo, ${Math.round(c.ft / 10) * 10} pés: ${c.w.pull}`
            : c.ft > 1050
              ? `Alto, ${Math.round(c.ft / 10) * 10} pés: ${c.w.push}`
              : c.kt > 105
                ? 'Rápido: menos potência'
                : c.kt < 72
                  ? 'Lento: mais potência'
                  : c.gateTurn(),
      },
      {
        id: 'prepara',
        text: () => 'A pista ficou para trás, à direita. Reduza a manete para 35, flape 20° e busque 70 kt.',
        hint: { el: 'flaps' },
        done: c => c.f.flapIndex >= 2 && c.kt < 84,
        coach: c => (c.kt > 85 && c.f.ctl.throttle > 0.45 ? 'Menos potência' : c.gateTurn()),
      },
      {
        id: 'base',
        text: () => 'Curva à direita para a pista, pelos anéis, a 70 kt. Deixe descer de leve.',
        done: c => c.gate >= 6,
        coach: c => (c.kt < 60 ? 'Lento: mais potência' : c.kt > 85 ? 'Rápido: menos potência' : c.gateTurn()),
      },
      {
        id: 'flape',
        text: () => 'Alinhe com a pista. Flape 30° e 65 kt.',
        hint: { el: 'flaps' },
        done: c => c.f.flapIndex >= 3,
        coach: approachCoach,
      },
      ...landing,
    ],
  },
];

/** Uma aula em andamento. */
export class LessonRun {
  i = 0;
  t = 0;
  turned = 0;
  target: number | null = null;
  alt0 = 0;
  gate = 0;
  hits = 0;
  private readonly short: Words;
  finished = false;
  tip: string | null = null;
  readonly gates: Gate[];
  readonly def: Lesson;
  readonly strip: Strip;
  f: Flight;
  w: Words;
  private ok = 0;
  private tipAge = 0;
  private h0: number;
  private nextTip = 0;
  constructor(def: Lesson, f: Flight, strip: Strip, w: [Words, Words]) {
    this.def = def;
    this.f = f;
    this.strip = strip;
    [this.w, this.short] = w;
    this.gates = def.gates?.(strip) ?? [];
    this.h0 = f.heading;
    def.steps[0].enter?.(this);
  }

  // leituras nas unidades dos instrumentos
  get kt() {
    return this.f.ias * KT;
  }
  get ft() {
    return this.f.pos.y * FT;
  }
  get vs() {
    return this.f.vel.y * FT * 60;
  }
  get bank() {
    return this.f.bank * DEG;
  }
  get hdg() {
    return (this.f.heading * DEG + 360) % 360;
  }
  /** altura das rodas acima do chão (m) */
  get h() {
    return this.f.agl + Math.min(...this.f.s.gear.map(g => g.pos[1]));
  }
  /** graus além da proa-alvo (negativo: falta virar à esquerda) */
  get off() {
    return this.target === null ? 0 : -wrap((this.hdg - this.target) / DEG) * DEG;
  }
  get step() {
    return this.def.steps[this.i];
  }
  get text() {
    return this.step.text(this);
  }

  /** Posição em relação à rampa. devP antecipa alguns segundos do movimento; turn: graus a virar (+ direita) para interceptar o eixo da pista. */
  approach() {
    const s = this.strip,
      f = this.f,
      rx = f.pos.x - s.x,
      rz = f.pos.z - s.z,
      along = rx * s.dx + rz * s.dz,
      lat = -rx * s.dz + rz * s.dx,
      d = AIM - along;
    const vl = -f.vel.x * s.dz + f.vel.z * s.dx,
      va = f.vel.x * s.dx + f.vel.z * s.dz,
      dev = f.pos.y - 3 - (s.el + d * GLIDE);
    const turn = wrap(Math.max(-1, Math.min(1, -lat / (Math.max(d, 0) * 0.2 + 150))) - Math.atan2(vl, va)) * DEG;
    return { d, lat, dev, turn, devP: dev + (f.vel.y + va * GLIDE) * 4 };
  }
  /** Para que lado virar até o próximo anel. */
  gateTurn(): string | null {
    const g = this.gates[this.gate];
    if (!g) return null;
    const e = wrap(Math.atan2(g.x - this.f.pos.x, -(g.z - this.f.pos.z)) - this.f.heading) * DEG,
      b = this.bank;
    if (Math.abs(e) < 12) return Math.abs(b) > 14 ? `No rumo do anel: ${b > 0 ? this.w.left : this.w.right} para nivelar` : null;
    return e * b > 0 && Math.abs(b) > 10 ? null : `Vire para o anel: ${e > 0 ? this.w.right : this.w.left}`;
  }

  update(dt: number) {
    if (this.finished || this.f.crashed) return;
    this.t += dt;
    const h = this.f.heading;
    this.turned += wrap(h - this.h0) * DEG;
    this.h0 = h;
    this.passGates();
    this.ok = this.step.done(this) ? this.ok + dt : 0;
    if (this.ok > 0 && this.ok >= (this.step.hold ?? 0)) {
      this.next();
      return;
    }
    // troca de correção devagar, para dar tempo de ler; mas some logo que o erro acaba, senão o aluno corrige demais
    this.tipAge += dt;
    if ((this.nextTip -= dt) > 0) return;
    this.nextTip = 0.2;
    const full = this.w;
    this.w = this.short;
    const tip = this.t > 1.2 ? (this.step.coach?.(this) ?? null) : null;
    this.w = full;
    if (tip !== this.tip && (!this.tip || this.tipAge > (tip ? 1.6 : 0.4))) {
      this.tip = tip;
      this.tipAge = 0;
    }
  }
  private next() {
    this.ok = 0;
    this.t = 0;
    this.tip = null;
    this.turned = 0;
    if (++this.i >= this.def.steps.length) {
      this.i--;
      this.finished = true;
      return;
    }
    this.step.enter?.(this);
  }
  private passGates() {
    const g = this.gates[this.gate],
      p = this.f.pos;
    if (!g) return;
    const d = (q: Gate) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z),
      rel = (p.x - g.x) * g.dx + (p.z - g.z) * g.dz,
      n = this.gates[this.gate + 1];
    if (rel < 0) return;
    if (d(g) < g.r * 1.25) {
      this.hits++;
      this.gate++;
    } else if (d(g) < 1200 || !n || d(n) < d(g)) this.gate++; // passou por fora: segue para o próximo
  }

  /** Resumo ao terminar. */
  summary(): string {
    const f = this.f,
      td = f.touchdown;
    if (!td || !this.gates.length) return 'Repita até sair sem pensar, ou siga para a próxima.';
    const a = this.approach(),
      v = Math.round((td.sink * 196.85) / 10) * 10;
    return `Toque a ${v} pés por minuto (${v < 130 ? 'macio' : v < 300 ? 'bom' : v < 500 ? 'firme' : 'duro'}), parado a ${Math.abs(a.lat).toFixed(0)} m do eixo da pista. Anéis: ${this.hits} de ${this.gates.length}.`;
  }
}

/** O que provavelmente causou o acidente, e o que fazer diferente. */
export function advice(f: Flight): string {
  const slow = f.ias < f.vs1 * 1.12,
    why = f.crashed ?? '';
  if (f.engineOut && !why.startsWith('Trem'))
    return slow
      ? 'Sem motor, a velocidade vem do nariz: mantenha 65 kt mesmo que o chão pareça longe demais.'
      : 'Sem motor, cada curva custa altura: vire cedo para a pista e deixe o flape para o fim.';
  if (why.startsWith('Colisão')) return 'O aviso TRÁFEGO aparece uns 25 segundos antes: olhe o losango na tela e mude de altitude.';
  if (slow) return 'Faltou velocidade: devagar demais, a asa perde sustentação. Baixe o nariz e dê potência antes de tentar subir.';
  if (Math.abs(f.bank) * DEG > 55) return 'Estava muito inclinado. Nivele as asas primeiro, só depois puxe.';
  if (why.startsWith('Trem')) return 'Chegou ao chão descendo rápido. Nos últimos metros, puxe de leve até quase parar de descer.';
  if (f.vel.y < -6) return 'Descia rápido demais. De olho no número abaixo da altitude: perto do chão ele deve ser pequeno.';
  return 'Estava baixo demais para o que havia à frente. Suba antes, ou desvie cedo.';
}

// Dados físicos dos aviões. SI, ângulos em rad. Geometria e massas: fichas públicas dos fabricantes.
// Derivadas: C172 segue valores publicados; nos demais são estimativas calibradas pelos testes em test/flight.test.ts.
// Cmq inclui o amortecimento por variação do ângulo de ataque. Ordens de grandeza conferidas com o JSBSim.

export type AircraftId = 'c172' | 'a29' | 'e195' | 'gripen' | 'f22';
export type Vec3 = [number, number, number];

export interface FlapStep {
  label: string;
  deg: number;
  dCL: number;
  dCD: number;
  dAlphaStall: number;
  vmax: number;
}

export interface Engine {
  kind: 'prop' | 'turbofan' | 'afterburner';
  count: number;
  thrust: number; // N total estático ao nível do mar (sem pós-combustão)
  abThrust?: number; // N total com pós-combustão
  power?: number; // W no eixo (hélice)
  /** bocais móveis: braço até o CG (m) e deflexão máxima (rad) */
  vector?: { arm: number; max: number };
  turbo?: boolean; // turboélice: mantém potência com altitude
  spool: number; // s (constante de tempo)
  idle: number; // fração de empuxo em marcha lenta
  rpm: number;
}

export interface AircraftSpec {
  id: AircraftId;
  name: string;
  maker: string;
  role: string;
  blurb: string;
  mass: number;
  inertia: Vec3; // rolagem, arfagem, guinada
  S: number;
  b: number;
  c: number;
  length: number;
  CL0: number;
  CLa: number;
  alphaStall: number;
  CD0: number;
  K: number;
  gearCD: number;
  brakeCD: number;
  mCrit: number;
  waveCD: number;
  Cm0: number;
  Cma: number;
  Cmq: number;
  Cmde: number;
  CDb: number;
  CYb: number;
  CYdr: number;
  Clb: number;
  Clp: number;
  Clr: number;
  Clda: number;
  Cnb: number;
  Cnr: number;
  Cnda: number;
  Cndr: number;
  flaps: FlapStep[];
  engine: Engine;
  gearFixed: boolean;
  gear: { pos: Vec3; brake: boolean; steer: boolean }[]; // posição no corpo: x direita, y cima, z trás
  hull: { pos: Vec3; what: string }[];
  maxSink: number;
  gLimit: [number, number];
  fbw: boolean;
  /** corrida de decolagem ao nível do mar, m */
  run: number;
  rollRate: number;
  pitchRate: number;
  tailStrike: number;
  bankHold: number;
  vr: number;
  vref: number;
  vne: number;
  mmo: number;
  cruise: number;
  ceiling: number; // m/s, m
  seats: string;
  topSpeed: string;
}

const KT = 0.514444,
  D = Math.PI / 180;

export const SPECS: Record<AircraftId, AircraftSpec> = {
  c172: {
    id: 'c172',
    name: 'Cessna 172 Skyhawk',
    maker: 'Cessna',
    role: 'Treinamento',
    blurb: 'Lento, estável e perdoa erros. O melhor para aprender a decolar e pousar.',
    mass: 1050,
    inertia: [1285, 1824, 2666],
    S: 16.2,
    b: 11.0,
    c: 1.49,
    length: 8.28,
    CL0: 0.31,
    CLa: 5.1,
    alphaStall: 15.5 * D,
    CD0: 0.031,
    K: 0.054,
    gearCD: 0,
    brakeCD: 0,
    mCrit: 0.7,
    waveCD: 2,
    Cm0: 0.015,
    Cma: -0.89,
    Cmq: -19.5,
    Cmde: 0.4,
    CDb: 0.17,
    CYb: -0.31,
    CYdr: -0.055,
    Clb: -0.089,
    Clp: -0.47,
    Clr: 0.096,
    Clda: 0.052,
    Cnb: 0.065,
    Cnr: -0.099,
    Cnda: -0.004,
    Cndr: 0.02,
    flaps: [
      { label: '0°', deg: 0, dCL: 0, dCD: 0, dAlphaStall: 0, vmax: 999 },
      { label: '10°', deg: 10, dCL: 0.22, dCD: 0.008, dAlphaStall: -0.5 * D, vmax: 110 * KT },
      { label: '20°', deg: 20, dCL: 0.42, dCD: 0.022, dAlphaStall: -1 * D, vmax: 85 * KT },
      { label: '30°', deg: 30, dCL: 0.6, dCD: 0.045, dAlphaStall: -1.5 * D, vmax: 85 * KT },
    ],
    engine: { kind: 'prop', count: 1, thrust: 2400, power: 134000, spool: 0.45, idle: 0.05, rpm: 2700 },
    gearFixed: true,
    gear: [
      { pos: [0, -1.22, -1.35], brake: false, steer: true },
      { pos: [-1.27, -1.22, 0.38], brake: true, steer: false },
      { pos: [1.27, -1.22, 0.38], brake: true, steer: false },
    ],
    hull: [
      { pos: [0, -0.35, -2.2], what: 'nariz' },
      { pos: [0, -0.1, 5.2], what: 'cauda' },
      { pos: [-5.5, 0.95, 0], what: 'asa' },
      { pos: [5.5, 0.95, 0], what: 'asa' },
      { pos: [0, 1.5, 5.3], what: 'cauda' },
    ],
    run: 260,
    maxSink: 4,
    gLimit: [3.8, -1.5],
    fbw: false,
    rollRate: 0.9,
    pitchRate: 0.5,
    tailStrike: 12 * D,
    bankHold: 33 * D,
    vr: 55 * KT,
    vref: 65 * KT,
    vne: 163 * KT,
    mmo: 9,
    cruise: 110 * KT,
    ceiling: 4260,
    seats: '4 lugares',
    topSpeed: '230 km/h',
  },
  a29: {
    id: 'a29',
    name: 'A-29 Super Tucano',
    maker: 'Embraer',
    role: 'Ataque leve · acrobacia',
    blurb: 'Turboélice de 1.600 cv da Esquadrilha da Fumaça. Ágil, forte e acrobático.',
    mass: 3900,
    inertia: [7450, 15400, 19800],
    S: 19.4,
    b: 11.14,
    c: 1.84,
    length: 11.38,
    CL0: 0.18,
    CLa: 4.95,
    alphaStall: 16 * D,
    CD0: 0.024,
    K: 0.058,
    gearCD: 0.018,
    brakeCD: 0.05,
    mCrit: 0.62,
    waveCD: 3,
    Cm0: 0.01,
    Cma: -0.72,
    Cmq: -19,
    Cmde: 0.42,
    CDb: 0.2,
    CYb: -0.45,
    CYdr: -0.08,
    Clb: -0.07,
    Clp: -0.45,
    Clr: 0.1,
    Clda: 0.085,
    Cnb: 0.09,
    Cnr: -0.13,
    Cnda: -0.003,
    Cndr: 0.034,
    flaps: [
      { label: 'REC', deg: 0, dCL: 0, dCD: 0, dAlphaStall: 0, vmax: 999 },
      { label: 'DEC', deg: 20, dCL: 0.38, dCD: 0.02, dAlphaStall: -1 * D, vmax: 165 * KT },
      { label: 'POUSO', deg: 40, dCL: 0.68, dCD: 0.06, dAlphaStall: -2 * D, vmax: 150 * KT },
    ],
    engine: { kind: 'prop', count: 1, thrust: 17500, power: 1193000, turbo: true, spool: 0.7, idle: 0.04, rpm: 2000 },
    gearFixed: false,
    gear: [
      { pos: [0, -1.62, -2.55], brake: false, steer: true },
      { pos: [-1.88, -1.62, 0.62], brake: true, steer: false },
      { pos: [1.88, -1.62, 0.62], brake: true, steer: false },
    ],
    hull: [
      { pos: [0, -0.4, -4], what: 'nariz' },
      { pos: [0, 0.05, 6.9], what: 'cauda' },
      { pos: [-5.57, 0.05, 0], what: 'asa' },
      { pos: [5.57, 0.05, 0], what: 'asa' },
      { pos: [0, -0.75, 0.4], what: 'barriga' },
      { pos: [0, 2.35, 6.6], what: 'cauda' },
    ],
    run: 340,
    maxSink: 5,
    gLimit: [7, -3.5],
    fbw: false,
    rollRate: 2.4,
    pitchRate: 0.9,
    tailStrike: 12 * D,
    bankHold: 60 * D,
    vr: 90 * KT,
    vref: 105 * KT,
    vne: 320 * KT,
    mmo: 0.57,
    cruise: 230 * KT,
    ceiling: 10600,
    seats: '2 lugares',
    topSpeed: '590 km/h',
  },
  e195: {
    id: 'e195',
    name: 'Embraer E195-E2',
    maker: 'Embraer',
    role: 'Linha aérea',
    blurb: 'Jato de 50 toneladas. Inércia enorme: planeje cada curva e cada descida com antecedência.',
    mass: 50000,
    inertia: [946000, 2630000, 3200000],
    S: 103,
    b: 35.1,
    c: 3.4,
    length: 41.5,
    CL0: 0.25,
    CLa: 5.5,
    alphaStall: 14.5 * D,
    CD0: 0.0185,
    K: 0.039,
    gearCD: 0.018,
    brakeCD: 0.045,
    mCrit: 0.79,
    waveCD: 9,
    Cm0: 0.03,
    Cma: -1.3,
    Cmq: -36,
    Cmde: 0.62,
    CDb: 0.22,
    CYb: -0.75,
    CYdr: -0.14,
    Clb: -0.1,
    Clp: -0.46,
    Clr: 0.14,
    Clda: 0.045,
    Cnb: 0.15,
    Cnr: -0.22,
    Cnda: 0.001,
    Cndr: 0.05,
    flaps: [
      { label: '0', deg: 0, dCL: 0, dCD: 0, dAlphaStall: 0, vmax: 999 },
      { label: '1', deg: 8, dCL: 0.3, dCD: 0.008, dAlphaStall: 2 * D, vmax: 230 * KT },
      { label: '3', deg: 18, dCL: 0.6, dCD: 0.022, dAlphaStall: 2 * D, vmax: 200 * KT },
      { label: 'FULL', deg: 37, dCL: 1.0, dCD: 0.055, dAlphaStall: 1 * D, vmax: 165 * KT },
    ],
    engine: { kind: 'turbofan', count: 2, thrust: 204000, spool: 1.6, idle: 0.055, rpm: 3000 },
    gearFixed: false,
    gear: [
      { pos: [0, -3.45, -15.1], brake: false, steer: true },
      { pos: [-2.97, -3.45, 1.25], brake: true, steer: false },
      { pos: [2.97, -3.45, 1.25], brake: true, steer: false },
    ],
    hull: [
      { pos: [0, -1.0, -19], what: 'nariz' },
      { pos: [0, -0.35, 17.5], what: 'cauda' },
      { pos: [-17.5, 0.7, 4.5], what: 'asa' },
      { pos: [17.5, 0.7, 4.5], what: 'asa' },
      { pos: [-5.0, -2.9, -4], what: 'motor' },
      { pos: [5.0, -2.9, -4], what: 'motor' },
      { pos: [0, -1.75, 0], what: 'barriga' },
      { pos: [0, 7.3, 19], what: 'cauda' },
    ],
    run: 1020,
    maxSink: 4.5,
    gLimit: [2.5, -1],
    fbw: true,
    rollRate: 0.26,
    pitchRate: 0.12,
    tailStrike: 10.5 * D,
    bankHold: 33 * D,
    vr: 128 * KT,
    vref: 132 * KT,
    vne: 320 * KT,
    mmo: 0.82,
    cruise: 280 * KT,
    ceiling: 12500,
    seats: '146 lugares',
    topSpeed: '870 km/h',
  },
  gripen: {
    id: 'gripen',
    name: 'F-39E Gripen',
    maker: 'Saab',
    role: 'Caça supersônico',
    blurb: 'O caça da FAB. Pós-combustão, 9 g e Mach 1 em poucos segundos. Exige espaço.',
    mass: 10500,
    inertia: [13500, 72000, 82000],
    S: 31,
    b: 8.6,
    c: 4.4,
    length: 15.2,
    CL0: 0.04,
    CLa: 3.35,
    alphaStall: 23.5 * D,
    CD0: 0.0195,
    K: 0.13,
    gearCD: 0.022,
    brakeCD: 0.07,
    mCrit: 0.9,
    waveCD: 1.6,
    Cm0: 0,
    Cma: -0.12,
    Cmq: -4,
    Cmde: 0.32,
    CDb: 0.3,
    CYb: -0.85,
    CYdr: -0.12,
    Clb: -0.09,
    Clp: -0.26,
    Clr: 0.08,
    Clda: 0.055,
    Cnb: 0.16,
    Cnr: -0.38,
    Cnda: 0,
    Cndr: 0.06,
    flaps: [
      { label: 'AUTO', deg: 0, dCL: 0, dCD: 0, dAlphaStall: 0, vmax: 999 },
      { label: 'POUSO', deg: 22, dCL: 0.25, dCD: 0.03, dAlphaStall: 0, vmax: 250 * KT },
    ],
    engine: { kind: 'afterburner', count: 1, thrust: 64000, abThrust: 98000, spool: 0.9, idle: 0.05, rpm: 9000 },
    gearFixed: false,
    gear: [
      { pos: [0, -1.72, -4.6], brake: false, steer: true },
      { pos: [-1.3, -1.72, 0.75], brake: true, steer: false },
      { pos: [1.3, -1.72, 0.75], brake: true, steer: false },
    ],
    hull: [
      { pos: [0, -0.2, -8], what: 'nariz' },
      { pos: [0, -0.55, 6.6], what: 'cauda' },
      { pos: [-4.3, -0.15, 3.6], what: 'asa' },
      { pos: [4.3, -0.15, 3.6], what: 'asa' },
      { pos: [0, -0.95, 0], what: 'barriga' },
      { pos: [0, 2.7, 6.3], what: 'cauda' },
    ],
    run: 350,
    maxSink: 6,
    gLimit: [9, -3],
    fbw: true,
    rollRate: 3.0,
    pitchRate: 1.0,
    tailStrike: 13 * D,
    bankHold: 68 * D,
    vr: 130 * KT,
    vref: 145 * KT,
    vne: 750 * KT,
    mmo: 2.0,
    cruise: 380 * KT,
    ceiling: 16000,
    seats: '1 lugar',
    topSpeed: 'Mach 2',
  },
  f22: {
    id: 'f22',
    name: 'F-22A Raptor',
    maker: 'Lockheed Martin',
    role: 'Caça furtivo, 5ª geração',
    blurb: 'Dois motores e bocais móveis. Passa de Mach 1,5 sem pós-combustão. No modo Realista, aponta o nariz mesmo depois do estol.',
    mass: 27000,
    inertia: [86000, 287000, 345000],
    S: 78,
    b: 13.56,
    c: 5.75,
    length: 18.92,
    CL0: 0.03,
    CLa: 3.3,
    alphaStall: 28 * D,
    CD0: 0.0168,
    K: 0.135,
    gearCD: 0.02,
    brakeCD: 0.06,
    mCrit: 0.92,
    waveCD: 1.6,
    Cm0: 0,
    Cma: -0.1,
    Cmq: -4.5,
    Cmde: 0.34,
    CDb: 0.3,
    CYb: -0.9,
    CYdr: -0.14,
    Clb: -0.08,
    Clp: -0.28,
    Clr: 0.08,
    Clda: 0.05,
    Cnb: 0.17,
    Cnr: -0.4,
    Cnda: 0,
    Cndr: 0.07,
    flaps: [
      { label: 'AUTO', deg: 0, dCL: 0, dCD: 0, dAlphaStall: 0, vmax: 999 },
      { label: 'POUSO', deg: 25, dCL: 0.45, dCD: 0.05, dAlphaStall: 0, vmax: 250 * KT },
    ],
    engine: {
      kind: 'afterburner',
      count: 2,
      thrust: 232000,
      abThrust: 312000,
      spool: 0.8,
      idle: 0.04,
      rpm: 9000,
      vector: { arm: 7.4, max: 20 * D },
    },
    gearFixed: false,
    gear: [
      { pos: [0, -2.05, -4.95], brake: false, steer: true },
      { pos: [-1.62, -2.05, 1.05], brake: true, steer: false },
      { pos: [1.62, -2.05, 1.05], brake: true, steer: false },
    ],
    hull: [
      { pos: [0, -0.2, -10.1], what: 'nariz' },
      { pos: [0, -0.5, 7.4], what: 'cauda' },
      { pos: [-6.7, 0, 3.0], what: 'asa' },
      { pos: [6.7, 0, 3.0], what: 'asa' },
      { pos: [0, -0.9, 0], what: 'barriga' },
      { pos: [-3.3, 2.8, 6.2], what: 'cauda' },
      { pos: [3.3, 2.8, 6.2], what: 'cauda' },
    ],
    run: 290,
    maxSink: 6,
    gLimit: [9, -3],
    fbw: true,
    rollRate: 2.8,
    pitchRate: 0.95,
    tailStrike: 12 * D,
    bankHold: 68 * D,
    vr: 130 * KT,
    vref: 140 * KT,
    vne: 800 * KT,
    mmo: 2.25,
    cruise: 400 * KT,
    ceiling: 18000,
    seats: '1 lugar',
    topSpeed: 'Mach 2,2',
  },
};

export const AIRCRAFT_ORDER: AircraftId[] = ['c172', 'a29', 'e195', 'gripen', 'f22'];

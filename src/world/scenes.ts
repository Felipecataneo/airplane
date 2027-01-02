import type { RouteDef } from '../sim/routes.ts';

// Cenários. Coordenadas locais em metros: x = leste, z = sul, origem no centro da imagem de satélite.
export type TreeKind = 'conifer' | 'broad' | 'shrub';
export type SceneId = 'rio' | 'alps' | 'canyon' | 'noronha' | 'himalaia' | 'lencois' | 'lofoten' | 'santorini';
export interface RunwayDef {
  a: [number, number];
  b: [number, number];
  idA: string;
  idB: string;
  width: number;
  asphalt: number;
}
type Rgb = [number, number, number];
export interface SceneDef {
  id: SceneId;
  name: string;
  place: string;
  blurb: string;
  runways: RunwayDef[];
  /** pista e cabeceira de partida; land = cabeceira de pouso quando é outra; elev em m */
  airports: { name: string; icao: string; runway: number; end: 0 | 1; land?: 0 | 1; elev: number }[];
  /** solo claro é areia ou rocha, não neve */
  sand?: boolean;
  sea: boolean;
  farColor: [number, number, number];
  farHeight: number;
  seaColor: [number, number, number];
  /** jeito das casas; sem isto (Rio), caixas de cidade. pitch = inclinação do telhado (0 = laje); wood = parte com madeira em cima */
  town?: { pitch: number; wood?: number; walls: Rgb[]; roofs: Rgb[] };
  free: { x: number; z: number; alt: number; hdg: number; altHigh: number }; // início no ar (alt em m acima do mar)
  trees: [number, number, number]; // limiar: brilho máx., verde mínimo relativo, densidade
  treeKind: TreeKind;
  /** parte das árvores que é palmeira */
  palms?: number;
  latitude: number;
  traffic: RouteDef[];
}
const D = Math.PI / 180;

export const SCENES: Record<SceneId, SceneDef> = {
  rio: {
    id: 'rio',
    name: 'Rio de Janeiro',
    place: 'Brasil',
    blurb: 'Pista curta entre o Pão de Açúcar e a ponte Rio–Niterói. 330 mil prédios reais.',
    runways: [
      { a: [4850.5, 1874.9], b: [4781.2, 581.9], idA: '02R', idB: '20L', width: 42, asphalt: 0.16 },
      { a: [4765.8, 1812.3], b: [4724.1, 581.2], idA: '02L', idB: '20R', width: 30, asphalt: 0.19 },
      { a: [-4508.4, -10929.7], b: [-645.8, -11946.8], idA: '10', idB: '28', width: 45, asphalt: 0.34 },
      { a: [-5394.8, -9766.1], b: [-2829.9, -7886.4], idA: '15', idB: '33', width: 47, asphalt: 0.2 },
    ],
    airports: [
      { name: 'Santos Dumont', icao: 'SBRJ', runway: 0, end: 1, elev: 3 },
      { name: 'Galeão', icao: 'SBGL', runway: 2, end: 0, elev: 9 },
    ],
    sea: true,
    farColor: [0.07, 0.085, 0.045],
    farHeight: 0,
    seaColor: [0.008, 0.04, 0.055],
    free: { x: 9500, z: 8200, alt: 450, altHigh: 1500, hdg: -52 * D },
    trees: [0.1, 1.15, 0.75],
    treeKind: 'broad',
    palms: 0.08,
    latitude: -22.9,
    traffic: [
      {
        who: 'c172',
        loop: [
          [-8500, 9800],
          [-1500, 10200],
          [6500, 9300],
          [10500, 5500],
          [3500, 3600],
          [-4500, 6800],
        ],
        clear: 220,
      },
      {
        who: 'a29',
        loop: [
          [1500, -8500],
          [9500, -6500],
          [14500, -12500],
          [7000, -17500],
          [-3000, -15500],
        ],
        clear: 800,
        wing: 1,
      },
      { who: 'e195', line: [6000, 2000, 62], alt: 3000 },
      { who: 'e195', line: [-9000, -3000, 205], alt: 10400 },
    ],
  },
  alps: {
    id: 'alps',
    name: 'Alpes Suíços',
    place: 'Suíça',
    blurb: 'Decole de Sion, no fundo do vale, e suba até o Matterhorn a 4.478 m.',
    runways: [{ a: [-13283.7, -13238.6], b: [-11357.8, -13785.2], idA: '07', idB: '25', width: 40, asphalt: 0.2 }],
    airports: [{ name: 'Sion', icao: 'LSGS', runway: 0, end: 0, elev: 482 }],
    sea: false,
    farColor: [0.1, 0.11, 0.07],
    farHeight: 700,
    seaColor: [0.02, 0.09, 0.09],
    free: { x: 18500, z: 9000, alt: 3300, altHigh: 4700, hdg: 230 * D },
    town: {
      pitch: 0.55,
      wood: 0.5,
      walls: [
        [0.62, 0.59, 0.52],
        [0.55, 0.49, 0.38],
        [0.66, 0.65, 0.62],
        [0.5, 0.42, 0.33],
      ],
      roofs: [
        [0.11, 0.1, 0.09],
        [0.14, 0.13, 0.13],
        [0.17, 0.1, 0.06],
        [0.15, 0.12, 0.09],
      ],
    },
    trees: [0.13, 1.1, 0.95],
    treeKind: 'conifer',
    latitude: 46.1,
    traffic: [
      {
        who: 'c172',
        loop: [
          [-15500, -12000],
          [-5000, -15000],
          [3500, -17500],
          [1500, -14500],
          [-9000, -11200],
        ],
        clear: 350,
      },
      {
        who: 'a29',
        loop: [
          [6000, 5000],
          [15500, 9500],
          [17500, 15500],
          [7500, 16500],
          [-1000, 11000],
        ],
        clear: 450,
        wing: 1,
      },
      { who: 'e195', line: [0, 0, 118], alt: 9800 },
      { who: 'e195', line: [9000, -6000, 335], alt: 11000 },
    ],
  },
  canyon: {
    id: 'canyon',
    name: 'Grand Canyon',
    place: 'Arizona, EUA',
    blurb: 'Aeroporto a 2.014 m: ar rarefeito, corrida mais longa. O cânion desce 1.500 m.',
    runways: [{ a: [-2611.4, 15167.6], b: [-783.5, 13114.7], idA: '03', idB: '21', width: 46, asphalt: 0.14 }],
    airports: [{ name: 'Grand Canyon', icao: 'KGCN', runway: 0, end: 0, elev: 2014 }],
    sea: false,
    farColor: [0.3, 0.17, 0.09],
    farHeight: 1700,
    seaColor: [0.05, 0.07, 0.04],
    free: { x: -12000, z: -4500, alt: 1950, altHigh: 2600, hdg: 96 * D },
    town: {
      pitch: 0.4,
      wood: 0.3,
      walls: [
        [0.3, 0.19, 0.11],
        [0.38, 0.28, 0.19],
        [0.45, 0.38, 0.3],
        [0.25, 0.17, 0.11],
      ],
      roofs: [
        [0.11, 0.09, 0.07],
        [0.14, 0.08, 0.05],
        [0.15, 0.14, 0.12],
        [0.09, 0.11, 0.07],
      ],
    },
    trees: [0.12, 0.78, 0.35],
    treeKind: 'shrub',
    latitude: 36.1,
    traffic: [
      {
        who: 'c172',
        loop: [
          [-9000, 6500],
          [-500, 1500],
          [8500, 4500],
          [15000, 0],
          [6000, -4500],
          [-7000, -1500],
        ],
        clear: 400,
      },
      {
        who: 'a29',
        loop: [
          [-17000, -8500],
          [-7000, -14500],
          [5000, -17000],
          [10000, -11500],
          [1000, -5500],
          [-12000, -2500],
        ],
        clear: 500,
        wing: 1,
      },
      { who: 'e195', line: [0, 4000, 75], alt: 9400 },
      { who: 'e195', line: [-6000, 0, 250], alt: 10700 },
    ],
  },
  noronha: {
    id: 'noronha',
    name: 'Fernando de Noronha',
    place: 'Brasil',
    blurb: 'Uma ilha de 10 km no meio do Atlântico. Vento constante e mar por todos os lados.',
    runways: [{ a: [-1239, 431], b: [577, 566], idA: '12', idB: '30', width: 45, asphalt: 0.15 }],
    airports: [{ name: 'Fernando de Noronha', icao: 'SBFN', runway: 0, end: 0, elev: 59 }],
    sea: true,
    farColor: [0.01, 0.03, 0.06],
    farHeight: 0,
    seaColor: [0.004, 0.045, 0.085],
    free: { x: -7000, z: 1800, alt: 350, altHigh: 900, hdg: 66 * D },
    town: {
      pitch: 0.45,
      walls: [
        [0.68, 0.66, 0.6],
        [0.66, 0.52, 0.28],
        [0.35, 0.5, 0.52],
        [0.62, 0.42, 0.3],
      ],
      roofs: [
        [0.27, 0.12, 0.06],
        [0.23, 0.1, 0.05],
        [0.3, 0.15, 0.09],
        [0.2, 0.19, 0.18],
      ],
    },
    trees: [0.16, 1.1, 0.6],
    treeKind: 'broad',
    palms: 0.12,
    latitude: -3.85,
    traffic: [
      {
        who: 'c172',
        loop: [
          [-5500, 1500],
          [-1500, -3500],
          [4500, -3800],
          [6500, 500],
          [1500, 4200],
        ],
        clear: 260,
      },
      { who: 'e195', line: [3000, -5000, 38], alt: 5200 },
      { who: 'e195', line: [-4000, 3000, 215], alt: 10400 },
    ],
  },
  himalaia: {
    id: 'himalaia',
    name: 'Himalaia',
    place: 'Nepal',
    blurb: 'Lukla: 527 m de pista inclinada num penhasco a 2.800 m. O Everest fica a 38 km, subindo o vale.',
    runways: [{ a: [-9181.1, 18188.7], b: [-8725.7, 17923.1], idA: '06', idB: '24', width: 24, asphalt: 0.17 }],
    airports: [{ name: 'Lukla', icao: 'VNLK', runway: 0, end: 1, land: 0, elev: 2820 }],
    sea: false,
    farColor: [0.1, 0.085, 0.06],
    farHeight: 3600,
    seaColor: [0.03, 0.13, 0.13],
    free: { x: -10600, z: 15500, alt: 3900, altHigh: 6800, hdg: 6 * D },
    town: {
      pitch: 0.4,
      walls: [
        [0.5, 0.48, 0.44],
        [0.36, 0.32, 0.27],
        [0.6, 0.58, 0.53],
        [0.42, 0.37, 0.3],
      ],
      roofs: [
        [0.04, 0.11, 0.23],
        [0.05, 0.16, 0.11],
        [0.24, 0.07, 0.05],
        [0.2, 0.21, 0.22],
      ],
    },
    trees: [0.1, 1.06, 0.95],
    treeKind: 'conifer',
    latitude: 27.9,
    traffic: [
      {
        who: 'c172',
        loop: [
          [-11200, 19000],
          [-11000, 13500],
          [-10300, 8500],
          [-9200, 8000],
          [-9300, 13500],
          [-9700, 19500],
        ],
        clear: 300,
      },
      { who: 'e195', line: [6000, -9000, 285], alt: 10100 },
      { who: 'e195', line: [-3000, 6000, 110], alt: 10900 },
    ],
  },
  lencois: {
    id: 'lencois',
    name: 'Lençóis Maranhenses',
    place: 'Brasil',
    blurb: 'Dunas brancas com milhares de lagoas de chuva. Decole de Barreirinhas e siga para noroeste.',
    runways: [{ a: [15560, 17352], b: [17085, 17352], idA: '11', idB: '29', width: 30, asphalt: 0.2 }],
    airports: [{ name: 'Barreirinhas', icao: 'SBRR', runway: 0, end: 1, elev: 12 }],
    sand: true,
    sea: true,
    farColor: [0.05, 0.075, 0.035],
    farHeight: 5,
    seaColor: [0.015, 0.075, 0.075],
    free: { x: 13500, z: 6000, alt: 320, altHigh: 1100, hdg: 292 * D },
    town: {
      pitch: 0.42,
      walls: [
        [0.68, 0.64, 0.56],
        [0.6, 0.45, 0.3],
        [0.52, 0.6, 0.55],
        [0.66, 0.55, 0.32],
      ],
      roofs: [
        [0.29, 0.12, 0.07],
        [0.24, 0.11, 0.06],
        [0.31, 0.16, 0.1],
        [0.22, 0.12, 0.07],
      ],
    },
    trees: [0.1, 1.12, 0.55],
    treeKind: 'broad',
    palms: 0.3,
    latitude: -2.6,
    traffic: [
      {
        who: 'c172',
        loop: [
          [13500, 13500],
          [4500, 7000],
          [-7000, 1500],
          [-9500, -6500],
          [1500, -5000],
          [13000, 3500],
        ],
        clear: 300,
      },
      {
        who: 'a29',
        loop: [
          [-15000, -14000],
          [-3000, -7000],
          [9000, 1000],
          [17000, -1500],
          [15000, -9500],
          [0, -17500],
          [-12000, -20000],
        ],
        clear: 450,
        wing: 1,
      },
      { who: 'e195', line: [2000, 3000, 118], alt: 6400 },
      { who: 'e195', line: [-5000, -4000, 300], alt: 10700 },
    ],
  },
  lofoten: {
    id: 'lofoten',
    name: 'Lofoten',
    place: 'Noruega',
    blurb: 'Paredões de mil metros saindo do mar, acima do Círculo Polar. Pista de 878 m em Leknes.',
    runways: [{ a: [13011.4, -12965.5], b: [13441.2, -13731.2], idA: '02', idB: '20', width: 30, asphalt: 0.17 }],
    airports: [{ name: 'Leknes', icao: 'ENLK', runway: 0, end: 1, elev: 24 }],
    sea: true,
    farColor: [0.03, 0.05, 0.025],
    farHeight: 0,
    seaColor: [0.006, 0.035, 0.05],
    free: { x: 6500, z: -3500, alt: 650, altHigh: 1500, hdg: 232 * D },
    town: {
      pitch: 0.75,
      walls: [
        [0.3, 0.05, 0.035],
        [0.58, 0.58, 0.55],
        [0.46, 0.32, 0.11],
        [0.5, 0.52, 0.52],
      ],
      roofs: [
        [0.07, 0.08, 0.08],
        [0.12, 0.12, 0.12],
        [0.14, 0.07, 0.05],
        [0.09, 0.1, 0.09],
      ],
    },
    trees: [0.075, 1.5, 0.35],
    treeKind: 'broad',
    latitude: 68,
    traffic: [
      {
        who: 'c172',
        loop: [
          [11500, -9500],
          [4500, -1500],
          [-6000, 9500],
          [-9500, 14500],
          [-3000, 13500],
          [7000, 2000],
          [14500, -7500],
        ],
        clear: 260,
      },
      { who: 'e195', line: [5000, 5000, 32], alt: 4300 },
      { who: 'e195', line: [-6000, -2000, 200], alt: 10400 },
    ],
  },
  santorini: {
    id: 'santorini',
    name: 'Santorini',
    place: 'Grécia',
    blurb: 'Uma cratera vulcânica tomada pelo mar Egeu, com vilas brancas na borda do penhasco.',
    runways: [{ a: [4942.9, -854.9], b: [5681.3, 1213.9], idA: '15', idB: '33', width: 30, asphalt: 0.19 }],
    airports: [{ name: 'Santorini', icao: 'LGSR', runway: 0, end: 1, elev: 38 }],
    sand: true,
    sea: true,
    farColor: [0.09, 0.07, 0.05],
    farHeight: 0,
    seaColor: [0.003, 0.028, 0.075],
    free: { x: -8500, z: 6500, alt: 380, altHigh: 1100, hdg: 48 * D },
    town: {
      pitch: 0,
      walls: [
        [0.66, 0.65, 0.62],
        [0.6, 0.58, 0.54],
        [0.66, 0.66, 0.66],
        [0.52, 0.42, 0.3],
      ],
      roofs: [
        [0.46, 0.45, 0.42],
        [0.4, 0.38, 0.35],
        [0.5, 0.49, 0.47],
        [0.34, 0.29, 0.23],
      ],
    },
    trees: [0.12, 1.1, 0.2],
    treeKind: 'shrub',
    latitude: 36.4,
    traffic: [
      {
        who: 'c172',
        loop: [
          [-6500, 3500],
          [-5500, -5000],
          [-500, -8000],
          [3000, -2500],
          [1000, 4500],
        ],
        clear: 260,
      },
      { who: 'e195', line: [7000, 2000, 155], alt: 2600 },
      { who: 'e195', line: [-3000, 0, 318], alt: 10700 },
    ],
  },
};
export const SCENE_ORDER: SceneId[] = ['rio', 'noronha', 'lencois', 'alps', 'himalaia', 'lofoten', 'santorini', 'canyon'];

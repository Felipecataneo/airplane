// Cenários. Coordenadas locais em metros: x = leste, z = sul, origem no centro da imagem de satélite.
export type SceneId = 'rio' | 'alps' | 'canyon' | 'noronha';
export interface RunwayDef { a: [number, number]; b: [number, number]; idA: string; idB: string; width: number; asphalt: number }
export interface SceneDef {
  id: SceneId; name: string; place: string; blurb: string;
  runways: RunwayDef[];
  airports: { name: string; icao: string; runway: number; end: 0 | 1 }[];   // ponto de partida: pista e cabeceira
  sea: boolean; farColor: [number, number, number]; farHeight: number;
  seaColor: [number, number, number];
  hangars?: { runway: number; side: 1 | -1; along: number; count: number };
  free: { x: number; z: number; alt: number; hdg: number; altHigh: number };   // início no ar (alt em m acima do mar)
  trees: [number, number, number];   // limiar: brilho máx., verde mínimo relativo, densidade
  treeKind: 'conifer' | 'broad' | 'shrub';
  latitude: number;
}
const D = Math.PI / 180;

export const SCENES: Record<SceneId, SceneDef> = {
  rio: {
    id: 'rio', name: 'Rio de Janeiro', place: 'Brasil', blurb: 'Pista curta entre o Pão de Açúcar e a ponte Rio–Niterói. 330 mil prédios reais.',
    runways: [
      { a: [4850.5, 1874.9], b: [4781.2, 581.9], idA: '02R', idB: '20L', width: 42, asphalt: 0.16 },
      { a: [4765.8, 1812.3], b: [4724.1, 581.2], idA: '02L', idB: '20R', width: 30, asphalt: 0.19 },
      { a: [-4508.4, -10929.7], b: [-645.8, -11946.8], idA: '10', idB: '28', width: 45, asphalt: 0.34 },
      { a: [-5394.8, -9766.1], b: [-2829.9, -7886.4], idA: '15', idB: '33', width: 47, asphalt: 0.2 }],
    airports: [{ name: 'Santos Dumont', icao: 'SBRJ', runway: 0, end: 1 }, { name: 'Galeão', icao: 'SBGL', runway: 2, end: 0 }],
    sea: true, farColor: [0.07, 0.085, 0.045], farHeight: 0, seaColor: [0.008, 0.04, 0.055],
    free: { x: 9500, z: 8200, alt: 450, altHigh: 1500, hdg: -52 * D }, trees: [0.1, 1.15, 0.75], treeKind: 'broad', latitude: -22.9,
  },
  alps: {
    id: 'alps', name: 'Alpes Suíços', place: 'Suíça', blurb: 'Decole de Sion, no fundo do vale, e suba até o Matterhorn a 4.478 m.',
    runways: [{ a: [-13283.7, -13238.6], b: [-11357.8, -13785.2], idA: '07', idB: '25', width: 40, asphalt: 0.2 }],
    airports: [{ name: 'Sion', icao: 'LSGS', runway: 0, end: 0 }],
    sea: false, farColor: [0.1, 0.11, 0.07], farHeight: 700, seaColor: [0.02, 0.09, 0.09],
    hangars: { runway: 0, side: 1, along: 0.45, count: 5 },
    free: { x: 18500, z: 9000, alt: 3300, altHigh: 3500, hdg: 230 * D }, trees: [0.13, 1.1, 0.95], treeKind: 'conifer', latitude: 46.1,
  },
  canyon: {
    id: 'canyon', name: 'Grand Canyon', place: 'Arizona, EUA', blurb: 'Aeroporto a 2.014 m: ar rarefeito, corrida mais longa. O cânion desce 1.500 m.',
    runways: [{ a: [-2611.4, 15167.6], b: [-783.5, 13114.7], idA: '03', idB: '21', width: 46, asphalt: 0.14 }],
    airports: [{ name: 'Grand Canyon', icao: 'KGCN', runway: 0, end: 0 }],
    sea: false, farColor: [0.3, 0.17, 0.09], farHeight: 1700, seaColor: [0.05, 0.07, 0.04],
    hangars: { runway: 0, side: 1, along: 0.78, count: 6 },
    free: { x: -12000, z: -4500, alt: 1950, altHigh: 2600, hdg: 96 * D }, trees: [0.12, 0.78, 0.35], treeKind: 'shrub', latitude: 36.1,
  },
  noronha: {
    id: 'noronha', name: 'Fernando de Noronha', place: 'Brasil', blurb: 'Uma ilha de 10 km no meio do Atlântico. Vento constante e mar por todos os lados.',
    runways: [{ a: [-1239, 431], b: [577, 566], idA: '12', idB: '30', width: 45, asphalt: 0.15 }],
    airports: [{ name: 'Fernando de Noronha', icao: 'SBFN', runway: 0, end: 0 }],
    sea: true, farColor: [0.01, 0.03, 0.06], farHeight: 0, seaColor: [0.004, 0.045, 0.085],
    hangars: { runway: 0, side: 1, along: 0.17, count: 2 },
    free: { x: -7000, z: 1800, alt: 350, altHigh: 900, hdg: 66 * D }, trees: [0.16, 1.1, 0.6], treeKind: 'broad', latitude: -3.85,
  },
};
export const SCENE_ORDER: SceneId[] = ['rio', 'alps', 'canyon', 'noronha'];

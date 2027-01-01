import { Flight } from './sim/flight.ts';
import type { AircraftId } from './sim/specs.ts';
import type { SceneDef } from './world/scenes.ts';

export type WeatherId = 'limpo' | 'nuvens' | 'vento';
export type StartId = 'pista' | 'final' | 'ar';
/** wind em m/s */
export const WX: Record<WeatherId, { cover: number; base: number; wind: number; turb: number }> = {
  limpo: { cover: 0.12, base: 2100, wind: 0, turb: 0 },
  nuvens: { cover: 1, base: 1500, wind: 3.5, turb: 0.28 },
  vento: { cover: 1.7, base: 1250, wind: 10.5, turb: 1.1 },
};

export interface StartPlan {
  aircraft: AircraftId;
  airport: number;
  weather: WeatherId;
  start: StartId;
  assist: boolean;
  alt?: number;
  /** troca o vento do tempo escolhido: m/s, de que lado vem em relação à pista (graus, + direita) e turbulência */
  wind?: { speed: number; from: number; turb: number };
  /** ponto de partida no ar, no lugar do padrão do cenário */
  from?: { x: number; z: number; alt: number; hdg: number; speed?: number };
}
/** O que a partida precisa saber do cenário. */
export interface StartWorld {
  def: SceneDef;
  runways: { a: [number, number]; b: [number, number]; len: number; dx: number; dz: number; ha: number; hb: number }[];
  terrain(x: number, z: number): number;
}
/** Cabeceira em uso, no sentido da pista. */
export interface Strip {
  x: number;
  z: number;
  dx: number;
  dz: number;
  el: number;
  len: number;
  width: number;
}

export function stripOf(s: Pick<StartPlan, 'airport' | 'start'>, d: StartWorld): Strip & { e: 0 | 1 } {
  const ap = d.def.airports[s.airport] ?? d.def.airports[0],
    r = d.runways[ap.runway],
    e = s.start === 'pista' ? ap.end : (ap.land ?? ap.end),
    t = e ? r.b : r.a,
    k = e ? -1 : 1;
  return { x: t[0], z: t[1], dx: r.dx * k, dz: r.dz * k, el: e ? r.hb : r.ha, len: r.len, width: d.def.runways[ap.runway].width, e };
}

/** Põe o avião na pista, na reta final ou no ar. */
export function placeStart(f: Flight, s: StartPlan, d: StartWorld) {
  const t = stripOf(s, d),
    w = WX[s.weather],
    wind = s.wind?.speed ?? w.wind,
    hdg = Math.atan2(t.dx, -t.dz),
    wa = hdg + (s.wind ? (s.wind.from * Math.PI) / 180 : 0.6);
  f.assist = s.assist;
  f.weather.wind.set(-Math.sin(wa) * wind, 0, Math.cos(wa) * wind);
  f.weather.turbulence = s.wind?.turb ?? w.turb;
  if (s.start === 'pista') {
    f.setFlaps(1);
    f.flap = 1;
    const k = Math.min(30 + f.s.length * 0.6, 60);
    f.placeOnGround(t.x + t.dx * k, t.z + t.dz * k, hdg);
  } else if (s.start === 'final') {
    f.setFlaps(f.s.flaps.length - 1);
    let D = s.aircraft === 'c172' ? 2600 : s.aircraft === 'a29' ? 3600 : 5200;
    const g = (3.1 * Math.PI) / 180,
      aim = 300;
    // relevo à frente da cabeceira: encurta a final até haver folga
    const clear = (q: number) => {
      for (let k = 300; k <= q; k += 100)
        if (t.el + (k + aim) * Math.tan(g) - d.terrain(t.x - t.dx * k, t.z - t.dz * k) < 45 * Math.min(1, k / 900)) return false;
      return true;
    };
    while (D > 1500 && !clear(D)) D -= 200;
    f.pos.set(t.x - t.dx * D, t.el + (D + aim) * Math.tan(g) + 3, t.z - t.dz * D);
    f.trimAt(f.s.vref * 1.06 + wind * 0.4, hdg, -g);
  } else {
    const q = d.def.free,
      fast = f.s.cruise > 130,
      p = s.from ?? { x: q.x, z: q.z, alt: s.alt ?? (fast ? q.altHigh : q.alt), hdg: q.hdg };
    f.gearDown = f.s.gearFixed;
    f.pos.set(p.x, Math.max(p.alt, d.terrain(p.x, p.z) + 250), p.z);
    f.trimAt(s.from?.speed ?? f.s.cruise, p.hdg, 0);
  }
}

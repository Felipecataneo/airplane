import { Quaternion, Vector3 } from 'three';
import type { AircraftSpec } from './specs.ts';

export const G = 9.80665;
const DT = 1 / 200;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Atmosfera padrão ISA. */
export function isa(h: number) {
  h = clamp(h, -500, 20000);
  const T = h < 11000 ? 288.15 - 0.0065 * h : 216.65;
  const p = h < 11000 ? 101325 * Math.pow(T / 288.15, 5.25588) : 22632 * Math.exp(-(h - 11000) / 6341.6);
  return { rho: p / (287.053 * T), a: Math.sqrt(1.4 * 287.053 * T) };
}

export interface World {
  height(x: number, z: number): number;
  isWater(x: number, z: number): boolean;
  /** altura do topo de um obstáculo (prédio) em x,z ou -Infinity */
  obstacle(x: number, z: number): number;
}

export interface Controls {
  pitch: number;
  roll: number;
  yaw: number; // -1..1 (cabrar +, direita +, direita +)
  throttle: number; // 0..1
  brake: boolean;
  trim: number;
}

export interface Weather {
  wind: Vector3;
  turbulence: number;
}

const STALL_LAG = (2.2 * Math.PI) / 180;

export class Flight {
  readonly s: AircraftSpec;
  pos = new Vector3();
  vel = new Vector3();
  q = new Quaternion();
  /** taxas no corpo: p (rolagem à direita), q (nariz acima), r (nariz à direita) */
  p = 0;
  qr = 0;
  r = 0;
  ctl: Controls = { pitch: 0, roll: 0, yaw: 0, throttle: 0, brake: false, trim: 0 };
  weather: Weather = { wind: new Vector3(), turbulence: 0 };
  assist = true;

  // estado dos sistemas
  n1 = 0;
  flapIndex = 0;
  flap = 0;
  gearDown = true;
  gear = 1;
  airbrake = 0;
  parked = false;
  /** motor parado de vez */ engineOut = false;
  elevator = 0;
  aileron = 0;
  rudder = 0;
  /** momento de arfagem do trem de pouso (filtrado): a lei de comando o compensa ao rodar na decolagem */
  private gearMoment = 0;
  strut = [0, 0, 0];

  // leituras
  ias = 0;
  tas = 0;
  mach = 0;
  alpha = 0;
  beta = 0;
  nz = 1;
  onGround = false;
  agl = 0;
  thrust = 0;
  stall = 0;
  rho = 1.225;
  propRpm = 0;
  wheelSpeed = 0;
  crashed: string | null = null;
  touchdown: { sink: number; speed: number; t: number } | null = null;
  time = 0;

  /** pose para desenhar: interpolada entre os dois últimos passos. A física anda em passos de 5 ms e o quadro quase nunca cai num múltiplo exato. */
  readonly viewPos = new Vector3();
  readonly viewQ = new Quaternion();
  private readonly pos0 = new Vector3();
  private readonly q0 = new Quaternion();

  private acc = 0;
  private airborneT = 0;
  private gammaHold: number | null = null;
  private hdgHold: number | null = null;
  /** por onde passa a linha que a assistência segue no chão */
  private lineX = 0;
  private lineZ = 0;
  private neutralT = 1;
  private bankHold: number | null = null;
  private gust = [0, 0, 0, 0];
  private seed = 12345;
  private readonly world: World;

  constructor(spec: AircraftSpec, world: World) {
    this.s = spec;
    this.world = world;
    this.propRpm = spec.engine.rpm * 0.3;
  }

  // ---- orientação ----
  get heading() {
    const f = new Vector3(0, 0, -1).applyQuaternion(this.q);
    return Math.atan2(f.x, -f.z);
  }
  get pitch() {
    return Math.asin(clamp(new Vector3(0, 0, -1).applyQuaternion(this.q).y, -1, 1));
  }
  get bank() {
    const r = new Vector3(1, 0, 0).applyQuaternion(this.q),
      u = new Vector3(0, 1, 0).applyQuaternion(this.q);
    return Math.atan2(-r.y, u.y);
  }
  setAttitude(heading: number, pitch: number, bank: number) {
    const X = new Vector3(1, 0, 0),
      Y = new Vector3(0, 1, 0),
      Z = new Vector3(0, 0, 1);
    this.q
      .setFromAxisAngle(Y, -heading)
      .multiply(new Quaternion().setFromAxisAngle(X, pitch))
      .multiply(new Quaternion().setFromAxisAngle(Z, -bank));
  }

  get flapStep() {
    return this.s.flaps[this.flapIndex];
  }
  setFlaps(i: number) {
    this.flapIndex = clamp(i, 0, this.s.flaps.length - 1);
  }
  toggleGear() {
    if (!this.s.gearFixed && !this.onGround) this.gearDown = !this.gearDown;
  }

  private flapAero() {
    const f = this.s.flaps,
      i = Math.min(Math.floor(this.flap), f.length - 2),
      t = this.flap - i,
      a = f[i],
      b = f[i + 1];
    return { dCL: a.dCL + (b.dCL - a.dCL) * t, dCD: a.dCD + (b.dCD - a.dCD) * t, dA: a.dAlphaStall + (b.dAlphaStall - a.dAlphaStall) * t };
  }

  /** Empuxo (N) para uma fração de motor já estabilizada. */
  thrustAt(n: number, V: number, rho: number, mach: number): number {
    const e = this.s.engine,
      sig = rho / 1.225;
    if (e.kind === 'prop') {
      // hélice de passo ideal: limitada pelo empuxo estático a baixa velocidade e pela potência em alta
      const lapse = e.turbo ? Math.min(1, sig * 1.35) : Math.max(0, sig - (1 - sig) / 7.55);
      const P = e.power! * lapse * 0.82,
        Ts = e.thrust * Math.pow(sig, 0.35) * Math.pow(lapse, 0.6);
      const full = P / Math.pow(Math.pow(Math.max(V, 0), 3) + Math.pow(P / Ts, 3), 1 / 3);
      const k = e.idle + (1 - e.idle) * n;
      return full * k - (1 - n) * 0.012 * 0.5 * rho * V * V * this.s.S; // hélice em marcha lenta freia
    }
    if (e.kind === 'turbofan')
      return (
        e.thrust *
        (e.idle + (1 - e.idle) * n) *
        Math.pow(sig, 0.75) *
        Math.max(0.15, 1 - 1.02 * mach + 0.5 * mach * mach) *
        (n < 0.02 ? Math.max(0, 1 - mach * 2) : 1)
      );
    const dry = clamp(n / 0.88, 0, 1),
      ab = clamp((n - 0.9) / 0.1, 0, 1),
      ram = 1 - 0.1 * mach + 0.34 * mach * mach - 1.2 * Math.max(0, mach - 1.7) ** 2; // tomada fixa perde pressão acima de Mach 1,7
    return (e.thrust * (e.idle + (1 - e.idle) * dry) + (e.abThrust! - e.thrust) * ab) * Math.pow(sig, 0.72) * ram;
  }

  private clTab: { cl: number; warn: number }[] = [];
  /** Sustentação máxima na posição de flape i e o ângulo em que a buzina deve tocar (~12% acima da velocidade de estol). */
  private clMax(i: number) {
    return (this.clTab[i] ??= (() => {
      const keep = this.flap;
      this.flap = i;
      const cl = (a: number) => this.liftDrag(a, 0, 1e4).CL;
      let m = 0,
        warn = 0;
      for (let a = 0; a < 0.7; a += 0.002) m = Math.max(m, cl(a));
      while (cl(warn) < m * 0.8) warn += 0.002;
      this.flap = keep;
      return { cl: m, warn };
    })());
  }
  /** Velocidade indicada de estol a 1 g com o flape atual (m/s). */
  get vs1() {
    return Math.sqrt((2 * this.s.mass * G) / (1.225 * this.s.S * this.clMax(this.flapIndex).cl));
  }
  /** Buzina de estol (os fly-by-wire só avisam depois do estol, pois a proteção segura o ângulo antes). */
  get stallWarning() {
    return !this.onGround && (this.stall > 0.3 || (!this.s.fbw && this.alpha > this.clMax(this.flapIndex).warn));
  }

  /** CL e CD; após o estol transiciona para placa plana. alphaStall é o ângulo de sustentação máxima: a transição fica centrada um pouco depois dele. */
  private liftDrag(alpha: number, mach: number, agl: number) {
    const s = this.s,
      fl = this.flapAero(),
      as = s.alphaStall + fl.dA + STALL_LAG,
      M = 40;
    const e1 = Math.exp(clamp(-M * (alpha - as), -60, 60)),
      e2 = Math.exp(clamp(M * (alpha + as * 0.85), -60, 60));
    const sigma = (1 + e1 + e2) / ((1 + e1) * (1 + e2));
    const pg = mach < 0.95 ? 1 / Math.sqrt(1 - Math.min(mach, 0.8) ** 2 * 0.6) : 1.15;
    const lin = (s.CL0 + s.CLa * alpha) * pg + fl.dCL,
      sa = Math.sin(alpha);
    const plate = 2 * Math.sign(alpha) * sa * sa * Math.cos(alpha) + fl.dCL * 0.3;
    const CL = (1 - sigma) * lin + sigma * plate;
    const hb = agl / s.b,
      ge = hb < 1.5 ? (33 * Math.pow(Math.max(hb, 0.05), 1.5)) / (1 + 33 * Math.pow(Math.max(hb, 0.05), 1.5)) : 1;
    const wave = mach > s.mCrit ? Math.min(s.waveCD * (mach - s.mCrit) ** 2, s.engine.kind === 'afterburner' ? 0.028 : 0.3) : 0;
    const CD =
      s.CD0 +
      fl.dCD +
      s.gearCD * this.gear +
      s.brakeCD * this.airbrake +
      wave +
      (1 - sigma) * s.K * lin * lin * ge +
      sigma * (2 * sa * sa + 0.05);
    return { CL, CD, sigma };
  }

  /** Coloca o avião trimado em voo, na velocidade V e ângulo de trajetória gamma. */
  trimAt(V: number, heading: number, gamma = 0) {
    const { rho, a } = isa(this.pos.y),
      q = 0.5 * rho * V * V,
      W = this.s.mass * G,
      m = V / a;
    this.flap = this.flapIndex;
    this.gear = this.gearDown ? 1 : 0;
    this.airbrake = 0;
    let al = 0,
      T = 0;
    for (let i = 0; i < 60; i++) {
      const { CL } = this.liftDrag(al, m, 1e4);
      al = clamp(al + (W * Math.cos(gamma) - T * Math.sin(al) - CL * q * this.s.S) / (q * this.s.S * this.s.CLa), -0.2, 0.4);
      T = this.liftDrag(al, m, 1e4).CD * q * this.s.S + W * Math.sin(gamma);
    }
    let lo = 0,
      hi = 1;
    for (let i = 0; i < 30; i++) {
      const n = (lo + hi) / 2;
      if (this.thrustAt(n, V, rho, m) < T) lo = n;
      else hi = n;
    }
    this.ctl.throttle = this.n1 = hi;
    this.elevator = this.ctl.trim = clamp(-(this.s.Cm0 + this.s.Cma * al) / this.s.Cmde, -1, 1);
    this.setAttitude(heading, gamma + al, 0);
    this.vel
      .set(Math.sin(heading) * Math.cos(gamma), Math.sin(gamma), -Math.cos(heading) * Math.cos(gamma))
      .multiplyScalar(V)
      .add(this.weather.wind);
    this.agl = this.pos.y - this.world.height(this.pos.x, this.pos.z);
    this.tas = V;
    this.ias = V * Math.sqrt(rho / 1.225);
    this.alpha = al;
    this.p = this.qr = this.r = 0;
    this.gammaHold = gamma;
    this.neutralT = 1;
    this.bankHold = 0;
    this.airborneT = 10;
    this.snapView();
    return { alpha: al, throttle: hi };
  }

  /** Parado na pista. */
  placeOnGround(x: number, z: number, heading: number) {
    const g = this.s.gear,
      h = Math.min(...g.map(w => w.pos[1]));
    this.pos.set(x, this.world.height(x, z) - h - 0.1, z);
    this.vel.set(0, 0, 0);
    this.p = this.qr = this.r = 0;
    this.setAttitude(heading, 0, 0);
    this.gearDown = true;
    this.gear = 1;
    this.parked = true;
    this.onGround = true;
    this.hdgHold = null;
    this.airborneT = 0;
    this.ctl.throttle = 0;
    this.n1 = 0;
    this.ctl.trim = clamp(-(this.s.Cm0 + this.s.Cma * 0.07) / this.s.Cmde, -1, 1);
    this.snapView();
  }

  update(dt: number) {
    if (this.crashed) return;
    this.acc = Math.min(this.acc + dt, 0.1);
    while (this.acc >= DT && !this.crashed) {
      this.pos0.copy(this.pos);
      this.q0.copy(this.q);
      this.step(DT);
      this.acc -= DT;
    }
    if (this.crashed) {
      this.snapView();
      return;
    }
    const k = this.acc / DT;
    this.viewPos.lerpVectors(this.pos0, this.pos, k);
    this.viewQ.slerpQuaternions(this.q0, this.q, k);
  }
  /** Depois de um salto de posição não há de onde interpolar. */
  snapView() {
    this.pos0.copy(this.pos);
    this.q0.copy(this.q);
    this.viewPos.copy(this.pos);
    this.viewQ.copy(this.q);
  }

  private rnd() {
    this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff;
    return this.seed / 0x3fffffff - 1;
  }

  private qInv = new Quaternion();
  private vb = new Vector3();
  private F = new Vector3();
  private tmp = new Vector3();
  private rw = new Vector3();
  private om = new Vector3();
  private vp = new Vector3();
  private n = new Vector3();
  private fwd = new Vector3();
  private side = new Vector3();
  private f = new Vector3();

  step(dt: number) {
    const s = this.s,
      c = this.ctl;
    this.time += dt;
    // --- sistemas ---
    const thr = clamp(c.throttle, 0, 1);
    if (this.parked && thr > 0.12) this.parked = false;
    const fuel = this.engineOut ? 0 : thr;
    this.n1 += (fuel - this.n1) * (1 - Math.exp(-dt / (s.engine.spool * (s.engine.kind === 'turbofan' ? 1 + 1.2 * (1 - this.n1) : 1))));
    this.flap += clamp(this.flapIndex - this.flap, -dt * 0.35, dt * 0.35);
    this.gear += clamp((this.gearDown ? 1 : 0) - this.gear, -dt / 5, dt / 5);
    const wantBrake = c.brake && s.brakeCD > 0 ? 1 : 0;
    this.airbrake += clamp(wantBrake - this.airbrake, -dt * 1.5, dt * 1.5);

    // --- vento e turbulência (ruído filtrado) ---
    const tb = this.weather.turbulence,
      k = Math.sqrt(dt);
    for (let i = 0; i < 4; i++) this.gust[i] += -this.gust[i] * dt * (i === 3 ? 2.2 : 0.9) + this.rnd() * k * (i === 3 ? 0.16 : 3.2) * tb;

    const { rho, a } = isa(this.pos.y);
    this.rho = rho;
    const ground = this.world.height(this.pos.x, this.pos.z);
    this.agl = this.pos.y - ground;
    this.qInv.copy(this.q).invert();
    const shear = this.onGround ? 0.5 : clamp(0.5 + this.agl / 100, 0.5, 1);
    this.vb.copy(this.vel).addScaledVector(this.weather.wind, -shear).applyQuaternion(this.qInv);
    const gk = this.onGround ? 0.25 : 1;
    const u = -this.vb.z + this.gust[0] * gk,
      v = this.vb.x + this.gust[1] * gk,
      w = -this.vb.y + this.gust[2] * gk;
    const V = Math.sqrt(u * u + v * v + w * w),
      Vs = Math.max(V, 8);
    this.tas = V;
    this.mach = V / a;
    this.ias = Math.max(0, u) * Math.sqrt(rho / 1.225);
    this.alpha = V > 2 ? Math.atan2(w, u) : 0;
    this.beta = V > 2 ? Math.asin(clamp(v / V, -1, 1)) : 0;
    const qS = 0.5 * rho * V * V * s.S;

    // --- forças aerodinâmicas ---
    const { CL, CD: CDs, sigma } = this.liftDrag(this.alpha, this.mach, this.agl);
    const CD = CDs + s.CDb * Math.abs(this.beta);
    this.stall = sigma;
    const attached = 1 - 0.75 * sigma;
    const CY = s.CYb * this.beta + s.CYdr * this.rudder;
    const ca = Math.cos(this.alpha),
      sa = Math.sin(this.alpha);
    const fx = qS * (-CD * ca + CL * sa),
      fz = qS * (-CD * sa - CL * ca),
      fy = qS * CY;
    this.thrust = this.thrustAt(this.n1, V, rho, this.mach);
    if (this.engineOut)
      this.thrust = -(s.engine.kind === 'prop' ? 0.02 : 0.006) * qS; // hélice parada ou girando com o vento só freia
    else if (s.engine.kind === 'turbofan' && this.onGround && c.brake && thr < 0.05 && V > 25) this.thrust = -0.28 * s.engine.thrust; // reverso
    this.F.set(fy, -fz, -(fx + this.thrust));

    // --- momentos sem comando ---
    const hb = s.b / (2 * Vs),
      hc = s.c / (2 * Vs);
    const Mroll0 =
      qS *
      s.b *
      (s.Clb * this.beta * attached +
        s.Clp * this.p * hb * (1 - 1.15 * sigma) +
        s.Clr * this.r * hb +
        0.03 * sigma * Math.sin(this.time * 1.7 + 1) +
        this.gust[3] * 0.05);
    let Mpitch0 = qS * s.c * (s.Cm0 + s.Cma * this.alpha * (1 + 0.8 * sigma) + s.Cmq * this.qr * hc + this.gust[3] * 0.03);
    let Myaw0 = qS * s.b * (s.Cnb * this.beta + s.Cnr * this.r * hb + s.Cnda * this.aileron * (1 + 4 * Math.max(CL, 0)));
    // fator P, já com o leme compensado: sem isso, o modo realista exigia uns 5% de pedal o tempo todo, e não há como dosar isso em tecla ou tela
    if (s.engine.kind === 'prop') Myaw0 -= this.thrust * s.b * 0.0018 * smooth(0.02, 0.2, this.alpha + 0.06) * (V < 80 ? 1 : 80 / V);
    // esteira da hélice mantém alguma autoridade de cauda em baixa velocidade
    const wash = s.engine.kind === 'prop' ? this.thrust * 0.35 : 0;
    const nozzle = s.engine.vector ? Math.max(0, this.thrust) * Math.sin(s.engine.vector.max) * s.engine.vector.arm : 0; // bocais móveis: não dependem do ar
    const kR = qS * s.b * s.Clda * attached,
      kP = (qS + wash) * s.c * s.Cmde + nozzle,
      kY = (qS + wash) * s.b * s.Cndr;

    // --- leis de comando ---
    const ex = (x: number) => x * (0.45 + 0.55 * Math.abs(x));
    const law = this.assist || s.fbw;
    // no chão, sem pedal, segue em linha reta desde parado: esperar ganhar velocidade fixava um rumo já torto pelo vento
    if (law && this.onGround && Math.abs(c.yaw) < 0.03) {
      if (this.hdgHold === null) {
        // em velocidade, vale o rumo em que as rodas correm: depois de um pouso com vento de través o nariz vem torto
        this.hdgHold = this.vel.length() > 8 ? Math.atan2(this.vel.x, -this.vel.z) : this.heading;
        this.lineX = this.pos.x;
        this.lineZ = this.pos.z;
      }
    } else this.hdgHold = null;
    let de: number, da: number, dr: number;
    if (law && V > 12) {
      const o = this.lawRates(ex(c.pitch), ex(c.roll), c.yaw, V, CL * qS);
      const [Ir, Ip, Iy] = s.inertia,
        kw = s.id === 'e195' ? 2.2 : 4.5,
        kwr = { c172: 6, a29: 11, e195: 2.6, gripen: 16, f22: 14 }[s.id];
      da = clamp((Ir * kwr * (o.p - this.p) - Mroll0) / Math.max(kR, 1), -1, 1);
      de = clamp((Ip * kw * (o.q - this.qr) - Mpitch0 - (c.pitch > 0.02 ? this.gearMoment : 0)) / Math.max(kP, 1), -1, 1);
      dr = clamp((Iy * kw * 0.7 * (o.r - this.r) - Myaw0) / Math.max(kY, 1), -1, 1);
    } else {
      da = ex(c.roll);
      de = clamp(ex(c.pitch) + c.trim, -1, 1);
      dr = c.yaw;
      this.gammaHold = this.bankHold = null;
    }
    const rate = dt * (s.engine.kind === 'afterburner' ? 14 : 6);
    this.aileron += clamp(da - this.aileron, -rate, rate);
    this.elevator += clamp(de - this.elevator, -rate, rate);
    this.rudder += clamp(dr - this.rudder, -rate, rate);

    let Mr = Mroll0 + kR * this.aileron,
      Mp = Mpitch0 + kP * this.elevator,
      My = Myaw0 + kY * this.rudder;

    // --- corpo -> mundo, peso ---
    this.F.applyQuaternion(this.q);
    const lift = this.tmp.copy(this.F).applyQuaternion(this.qInv).y;
    this.nz = lift / (s.mass * G);
    this.F.y -= s.mass * G;

    // --- contato com o solo ---
    const near = this.agl < s.b * 0.6 + 12,
      MpAir = Mp;
    let contact = false;
    this.om.set(this.qr, -this.r, -this.p); // ω no corpo (eixos three)
    if (near) {
      const e = 3,
        hx = this.world.height(this.pos.x + e, this.pos.z),
        hz = this.world.height(this.pos.x, this.pos.z + e);
      this.n.set(ground - hx, e, ground - hz).normalize();
      let gy = 0;
      const applyAt = (r: Vector3, f: Vector3) => {
        this.F.add(f);
        const fb = this.tmp.copy(f).applyQuaternion(this.qInv);
        gy += fb.y;
        // M = r x F (corpo): x=arfagem+, y=-guinada, z=-rolagem
        Mp += r.y * fb.z - r.z * fb.y;
        My -= r.z * fb.x - r.x * fb.z;
        Mr -= r.x * fb.y - r.y * fb.x;
      };
      const rb = new Vector3();
      s.gear.forEach((g, i) => {
        if (this.gear < 0.95) {
          this.strut[i] = 0;
          return;
        }
        rb.fromArray(g.pos);
        this.rw.copy(rb).applyQuaternion(this.q).add(this.pos);
        const pen = (this.world.height(this.rw.x, this.rw.z) - this.rw.y) * this.n.y;
        if (pen <= 0) {
          this.strut[i] = Math.max(0, this.strut[i] - dt * 1.5);
          return;
        }
        if (this.world.isWater(this.rw.x, this.rw.z)) {
          this.crash('Caiu na água');
          return;
        }
        contact = true;
        this.strut[i] = pen;
        this.vp.crossVectors(this.om, rb).applyQuaternion(this.q).add(this.vel);
        const vn = this.vp.dot(this.n),
          share = g.steer ? 0.25 : 0.75;
        if (-vn > s.maxSink) {
          this.crash(`Trem de pouso colapsou: tocou a ${Math.round(-vn * 196.85)} pés/min`);
          return;
        }
        const ks = (s.mass * G * share) / 0.16,
          cs = 1.1 * Math.sqrt(ks * s.mass * share * 0.5);
        const N = clamp(ks * pen - cs * vn, 0, s.mass * G * 4);
        this.fwd.set(0, 0, -1).applyQuaternion(this.q);
        const gs = Math.abs(this.vel.dot(this.fwd));
        if (g.steer) {
          // a roda vira no máximo o que dá uma curva de 0,3 g: mais que isso levanta a asa de dentro e tomba
          const turn = (0.3 * G * Math.abs(s.gear[0].pos[2] - s.gear[1].pos[2])) / Math.max(gs * gs, 1),
            st =
              clamp((c.yaw * 0.9 * (this.assist ? 1 : 0.8)) / (1 + (gs / 7) ** 1.6), -turn, turn) +
              (this.assist ? clamp(this.lineError() - this.r * 0.25, -0.06, 0.06) : 0);
          this.fwd.applyAxisAngle(this.n, -st);
        }
        this.fwd.addScaledVector(this.n, -this.fwd.dot(this.n)).normalize();
        this.side.crossVectors(this.fwd, this.n);
        const vf = this.vp.dot(this.fwd),
          vs = this.vp.dot(this.side),
          cv = s.mass * 7 * share;
        const brk = g.brake && (c.brake || this.parked) ? 0.48 : 0;
        const ff = -clamp(cv * vf, -N * (0.018 + brk), N * (0.018 + brk)),
          fs = -clamp(cv * vs, -N * 0.75, N * 0.75);
        applyAt(rb, this.f.copy(this.n).multiplyScalar(N).addScaledVector(this.fwd, ff).addScaledVector(this.side, fs));
      });
      for (const h of s.hull) {
        if (this.crashed) return;
        rb.fromArray(h.pos);
        this.rw.copy(rb).applyQuaternion(this.q).add(this.pos);
        const top = this.world.obstacle(this.rw.x, this.rw.z);
        if (this.rw.y < top) {
          this.crash('Colidiu com um prédio');
          return;
        }
        const pen = (this.world.height(this.rw.x, this.rw.z) - this.rw.y) * this.n.y;
        if (pen <= 0) continue;
        if (this.world.isWater(this.rw.x, this.rw.z)) {
          this.crash('Caiu na água');
          return;
        }
        this.vp.crossVectors(this.om, rb).applyQuaternion(this.q).add(this.vel);
        const vn = this.vp.dot(this.n),
          sp = this.vel.length();
        if (-vn > 3.5 || (-vn > 1.2 && sp > 30 && h.what !== 'cauda' && h.what !== 'barriga') || (this.n.y < 0.8 && sp > 15)) {
          this.crash(this.n.y < 0.85 ? 'Colidiu com o terreno' : `Impacto no solo: ${h.what}`);
          return;
        }
        contact = true;
        const ks = (s.mass * G) / 0.12,
          N = clamp(ks * pen - 1.2 * Math.sqrt(ks * s.mass) * vn, 0, s.mass * G * 4);
        const vt = this.f.copy(this.vp).addScaledVector(this.n, -vn),
          l = vt.length();
        vt.multiplyScalar(l > 0.01 ? -Math.min(N * 0.4, s.mass * 5 * l) / l : 0).addScaledVector(this.n, N);
        applyAt(rb, this.f);
      }
      if (contact) this.nz = (lift + gy) / (s.mass * G);
    } else if (this.pos.y < this.world.obstacle(this.pos.x, this.pos.z)) {
      this.crash('Colidiu com um prédio');
      return;
    }
    if (this.crashed) return;
    if (contact) {
      if (this.airborneT > 1.5) this.touchdown = { sink: -this.vel.dot(this.n), speed: this.ias, t: this.time };
      this.airborneT = 0;
    } else this.airborneT += dt;
    this.gearMoment += (Mp - MpAir - this.gearMoment) * Math.min(1, dt * 12);
    this.onGround = this.airborneT < 0.25;
    this.wheelSpeed = contact ? this.vel.length() : this.wheelSpeed * (1 - dt);

    // --- integração (semi-implícita) ---
    const [Ix, Iy, Iz] = s.inertia,
      { p, qr: qq, r } = this;
    this.p += (dt * (Mr + (Iy - Iz) * qq * r)) / Ix;
    this.qr += (dt * (Mp + (Iz - Ix) * p * r)) / Iy;
    this.r += (dt * (My + (Ix - Iy) * p * qq)) / Iz;
    this.p = clamp(this.p, -7, 7);
    this.qr = clamp(this.qr, -4, 4);
    this.r = clamp(this.r, -4, 4);
    this.vel.addScaledVector(this.F, dt / s.mass);
    this.pos.addScaledVector(this.vel, dt);
    this.om.set(this.qr, -this.r, -this.p);
    const an = this.om.length() * dt;
    if (an > 1e-9) this.q.multiply(new Quaternion().setFromAxisAngle(this.om.normalize(), an)).normalize();
    this.propRpm += ((this.engineOut ? Math.min(0.35, V / 180) : 0.3 + 0.7 * this.n1) * s.engine.rpm - this.propRpm) * dt * 2;
  }

  /** quanto virar para voltar à linha seguida no chão, rad; 0 quando o piloto dirige */
  private lineError() {
    if (this.hdgHold === null) return 0;
    const h = this.hdgHold,
      off = (this.pos.x - this.lineX) * Math.cos(h) + (this.pos.z - this.lineZ) * Math.sin(h),
      e = h - clamp(off * 0.012, -0.05, 0.05) - this.heading;
    return Math.atan2(Math.sin(e), Math.cos(e));
  }

  /** Fly-by-wire / assistência: converte manche em taxas desejadas, com proteção de envelope. */
  private lawRates(sp: number, sr: number, yaw: number, V: number, lift: number) {
    const s = this.s,
      fighter = s.engine.kind === 'afterburner';
    const bank = this.bank,
      pitch = this.pitch,
      cb = Math.cos(bank),
      ct = Math.cos(pitch);
    const gamma = Math.asin(clamp(this.vel.y / Math.max(this.vel.length(), 1), -1, 1));
    const aLim = s.alphaStall + this.flapAero().dA - ((fighter ? 2.5 : 3) * Math.PI) / 180;
    // inclinação que a sustentação disponível consegue manter sem afundar
    const nAv = (0.85 * (s.CL0 + s.CLa * aLim + this.flapAero().dCL) * 0.5 * this.rho * V * V * s.S) / (s.mass * G),
      bMax = Math.min(s.bankHold, Math.acos(1 / Math.max(nAv, 1.06)));
    // rolagem
    let p = sr * s.rollRate * clamp(V / (s.vr * 1.1), 0.35, 1);
    if (Math.abs(sr) < 0.02) {
      if (this.bankHold === null)
        this.bankHold = Math.abs(bank) < (5 * Math.PI) / 180 ? 0 : this.assist || s.id === 'e195' ? clamp(bank, -bMax, bMax) : bank;
      if (this.assist && !this.onGround) this.bankHold = clamp(this.bankHold, -bMax, bMax);
      if (Math.abs(this.p) < 0.25 || Math.abs(bank) < 0.1) {
        let d = this.bankHold - bank;
        if (d > Math.PI) d -= 2 * Math.PI;
        if (d < -Math.PI) d += 2 * Math.PI;
        p = clamp(d * 1.4, -s.rollRate * 0.6, s.rollRate * 0.6);
      } else this.bankHold = null;
    } else this.bankHold = null;
    // assistida: limita a inclinação dos aviões não acrobáticos, e a de todos perto do chão
    const acro = s.gLimit[0] > 5;
    if (this.assist && !this.onGround && (!acro || this.agl < 130)) {
      const lim = acro ? bMax : Math.max(bMax, Math.min(0.9, bMax + 0.3)),
        k = s.rollRate > 1 ? 4 : 2;
      p = clamp(p, (-lim - bank) * k, (lim - bank) * k);
    }
    if (s.id === 'e195') {
      const lim = 1.1;
      p = clamp(p, (-lim - bank) * 1.2, (lim - bank) * 1.2);
    }
    if (this.onGround) p = clamp(-bank * 2, -0.3, 0.3);
    // arfagem: curva coordenada + manche + retenção de trajetória
    const W = s.mass * G,
      qPath = (lift - W * cb * ct) / (s.mass * V);
    const cl = Math.max(cb, 0.26),
      turn = cb > 0 ? (G / V) * (1 / cl - cl) * ct * Math.min(1, cb / 0.26) : 0;
    let q: number;
    if (Math.abs(sp) > 0.02) {
      const up = Math.min(s.pitchRate, ((s.gLimit[0] - 1) * G) / V),
        dn = Math.min(s.pitchRate * 0.8, ((1 - s.gLimit[1]) * G) / V);
      q = turn + (sp > 0 ? sp * up : sp * dn);
      this.gammaHold = null;
      this.neutralT = 0;
    } else if (this.onGround) {
      q = -pitch * 0.5;
      this.gammaHold = null;
      this.neutralT = 0;
    } else {
      // ao soltar o manche, espera a trajetória alcançar o nariz antes de fixá-la
      this.neutralT += DT;
      if (this.gammaHold === null && this.neutralT > 0.9) this.gammaHold = gamma;
      const want =
        turn +
        (this.gammaHold === null ? 0 : clamp((this.gammaHold - gamma) * 0.8, -0.12 * s.pitchRate, 0.2 * s.pitchRate)) *
          (Math.abs(bank) < 1.35 ? 1 : 0);
      q = this.gammaHold === null ? want : want + clamp((want - qPath) * 1.6, -0.35 * s.pitchRate, 0.5 * s.pitchRate); // adianta o ângulo de ataque
      if (fighter && Math.abs(bank) > 1.35) q = 0;
    }
    // nos caças a cauda bate antes de a asa estolar: o limite já vale nos últimos metros do pouso
    if (this.onGround || (fighter && this.gearDown && this.agl < 8 && this.vel.y < 1)) q = Math.min(q, (s.tailStrike - pitch) * 2);
    // proteção de estol e de carga; com bocais móveis, o modo realista libera o voo pós-estol
    const aMax = s.engine.vector && !this.assist && !this.onGround ? aLim + (Math.PI / 3 - aLim) * smooth(0.3, 0.9, sp) : aLim;
    q = clamp(q, qPath - 2.5 * (this.alpha + aLim * 0.6), qPath + 2.5 * (aMax - this.alpha));
    // guinada coordenada (derrapagem zero), pedal comanda derrapagem
    const r = this.onGround ? yaw * 0.25 + this.lineError() * 1.5 : (G / V) * Math.sin(bank) * ct + 1.6 * (this.beta + yaw * 0.14);
    return { p, q, r };
  }

  crash(why: string) {
    if (!this.crashed) this.crashed = why;
  }
}

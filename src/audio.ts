import type { Flight } from './sim/flight.ts';

/** Som 100% sintetizado (sem arquivos): motor, vento, pneus e alarmes reagem ao estado do voo. */
export class Sound {
  private ctx: AudioContext | null = null;
  private out!: GainNode;
  private cab!: BiquadFilterNode;
  private noise!: AudioBuffer;
  private osc: OscillatorNode[] = [];
  private n: Record<string, { g: GainNode; f?: BiquadFilterNode }> = {};
  private whine!: OscillatorNode;
  private horn!: OscillatorNode;
  private stops: AudioScheduledSourceNode[] = [];
  muted = false;
  private kind = '';
  private blades = 2;
  private lastTouch: unknown = null;
  private lastCrash = false;

  /** iOS só libera áudio dentro do toque do usuário */
  unlock() {
    if (window.AudioContext) {
      this.ctx ??= new AudioContext();
      void this.ctx.resume();
    }
  }
  start(f: Flight) {
    this.stop();
    const C = window.AudioContext;
    if (!C) return;
    this.ctx ??= new C();
    const c = this.ctx;
    void c.resume();
    if (!this.noise) {
      this.noise = c.createBuffer(1, c.sampleRate * 3, c.sampleRate);
      const d = this.noise.getChannelData(0);
      let b = 0;
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1;
        b = 0.97 * b + 0.03 * w;
        d[i] = w * 0.35 + b * 2.4;
      }
    }
    this.out = c.createGain();
    this.out.gain.value = 0;
    this.cab = c.createBiquadFilter();
    this.cab.type = 'lowpass';
    this.cab.frequency.value = 18000;
    const cp = c.createDynamicsCompressor();
    this.cab.connect(this.out).connect(cp).connect(c.destination);
    this.kind = f.s.engine.kind;
    this.blades = f.s.id === 'a29' ? 5 : 2;
    this.lastTouch = null;
    this.lastCrash = false;
    const nz = (name: string, type: BiquadFilterType, fr: number, q: number) => {
      const s = c.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      const fl = c.createBiquadFilter();
      fl.type = type;
      fl.frequency.value = fr;
      fl.Q.value = q;
      const g = c.createGain();
      g.gain.value = 0;
      s.connect(fl).connect(g).connect(this.cab);
      s.start(0, Math.random() * 2);
      this.stops.push(s);
      this.n[name] = { g, f: fl };
    };
    nz('wind', 'lowpass', 400, 0.3);
    nz('rumble', 'lowpass', 160, 0.7);
    nz('jet', 'bandpass', 700, 0.5);
    nz('tire', 'lowpass', 120, 1);
    nz('motor', 'bandpass', 480, 14);
    const eng = c.createGain(),
      lp = c.createBiquadFilter();
    eng.gain.value = 0;
    lp.type = 'lowpass';
    lp.frequency.value = 500;
    lp.connect(eng).connect(this.cab);
    this.n.eng = { g: eng, f: lp };
    this.osc = (
      [
        ['sawtooth', 0.5],
        ['square', 0.25],
        ['sawtooth', 0.35],
      ] as const
    ).map(([t, v]) => {
      const o = c.createOscillator(),
        g = c.createGain();
      o.type = t;
      g.gain.value = v;
      o.connect(g).connect(lp);
      o.start();
      this.stops.push(o);
      return o;
    });
    const one = (type: OscillatorType, name: string) => {
      const o = c.createOscillator(),
        g = c.createGain();
      o.type = type;
      g.gain.value = 0;
      o.connect(g).connect(this.cab);
      o.start();
      this.stops.push(o);
      this.n[name] = { g };
      return o;
    };
    this.whine = one('triangle', 'whine');
    this.horn = one('square', 'horn');
  }
  /** sinal curto de etapa cumprida */
  chime() {
    const c = this.ctx;
    if (!c || this.muted) return;
    [660, 990].forEach((fr, i) => {
      const o = c.createOscillator(),
        g = c.createGain(),
        t = c.currentTime + i * 0.11;
      o.frequency.value = fr;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.16, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      o.connect(g).connect(c.destination);
      o.start(t);
      o.stop(t + 0.4);
    });
  }
  stop() {
    for (const s of this.stops) {
      try {
        s.stop();
        s.disconnect();
      } catch {
        /* já parado */
      }
    }
    this.stops = [];
    this.osc = [];
    if (this.ctx && this.out) this.out.disconnect();
  }

  update(f: Flight, inside: boolean, paused: boolean) {
    const c = this.ctx;
    if (!c || !this.osc.length) return;
    const t = c.currentTime,
      S = (p: AudioParam, v: number, k = 0.06) => p.setTargetAtTime(v, t, k),
      N = this.n;
    S(this.out.gain, this.muted || paused ? 0 : 0.8, 0.08);
    S(this.cab.frequency, inside ? 1500 : 17000, 0.2);
    const q = Math.min(1.6, (f.tas / 130) ** 2),
      n = f.n1,
      dead = f.crashed ? 0 : 1,
      run = f.engineOut ? 0 : dead;
    S(N.wind.g.gain, (0.02 + q * 0.5) * (inside ? 0.8 : 0.55) * dead);
    S(N.wind.f!.frequency, 260 + f.tas * 6);
    S(N.tire.g.gain, f.onGround ? Math.min(0.5, f.tas / 90) * dead : 0);
    if (this.kind === 'prop') {
      const bp = (f.propRpm / 60) * this.blades,
        fire = this.blades === 2 ? f.propRpm / 60 : bp / 2;
      S(this.osc[0].frequency, bp);
      S(this.osc[1].frequency, fire);
      S(this.osc[2].frequency, bp * 2.01 + 1);
      S(N.eng.f!.frequency, 260 + n * 900);
      S(N.eng.g.gain, (0.1 + 0.22 * n) * run);
      S(N.rumble.g.gain, (0.12 + 0.35 * n) * run);
      S(N.jet.g.gain, this.blades === 5 ? (0.05 + n * 0.05) * run : 0);
      S(N.jet.f!.frequency, 2600);
      S(this.whine.frequency, 2100 + n * 900);
      S(N.whine.g.gain, this.blades === 5 ? 0.008 * run : 0);
    } else {
      const ab = Math.max(0, (n - 0.9) / 0.1),
        big = this.kind === 'turbofan';
      for (const o of this.osc) S(o.frequency, 40);
      S(N.eng.g.gain, 0);
      S(N.rumble.g.gain, (0.18 + n * 0.75 + ab * 1.3) * run);
      S(N.rumble.f!.frequency, 130 + n * 260 + ab * 300);
      S(N.jet.g.gain, (0.05 + n * (big ? 0.24 : 0.42) + ab * 0.3) * run);
      S(N.jet.f!.frequency, (big ? 420 : 620) + n * 900);
      S(this.whine.frequency, (big ? 700 : 1500) + n * (big ? 1700 : 3200));
      S(N.whine.g.gain, (big ? 0.03 : 0.018) * (0.5 + n * 0.5) * (1 - ab * 0.6) * run);
    }
    const mv = Math.abs(f.flap - f.flapIndex) > 0.02 || (f.gear > 0.01 && f.gear < 0.99);
    S(N.motor.g.gain, mv ? 0.5 : 0, 0.1);
    const st = f.stallWarning && !f.crashed;
    S(this.horn.frequency, 620);
    S(N.horn.g.gain, st ? 0.05 * (Math.sin(t * 40) > -0.3 ? 1 : 0) : 0, 0.01);
    if (f.touchdown && f.touchdown !== this.lastTouch) {
      this.lastTouch = f.touchdown;
      this.burst(1500, 0.28, 0.2, 'bandpass');
      this.burst(90, 0.3, Math.min(1.4, f.touchdown.sink * 0.4), 'lowpass');
    }
    if (f.crashed && !this.lastCrash) {
      this.lastCrash = true;
      this.burst(240, 2.2, 2.4, 'lowpass');
    }
  }
  private burst(fr: number, d: number, v: number, type: BiquadFilterType) {
    const c = this.ctx!,
      s = c.createBufferSource(),
      f = c.createBiquadFilter(),
      g = c.createGain();
    s.buffer = this.noise;
    f.type = type;
    f.frequency.value = fr;
    g.gain.setValueAtTime(v, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + d);
    s.connect(f).connect(g).connect(this.cab);
    s.start();
    s.stop(c.currentTime + d);
  }
}

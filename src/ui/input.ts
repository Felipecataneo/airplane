import type { Flight } from '../sim/flight.ts';

export type InputMode = 'toque' | 'inclinar';
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;

/** Manche virtual, manete, pedais, inclinação do aparelho e teclado -> comandos da aeronave. */
export class Input {
  mode: InputMode = 'toque'; invert = false;
  throttle = 0; brake = false;
  look = { yaw: 0, pitch: 0, active: false, zoom: 1 };
  onAction: (a: string) => void = () => {};
  private stick = { x: 0, y: 0, id: -1 }; private rud = { v: 0, id: -1 }; private keys = new Set<string>();
  private kx = 0; private ky = 0; private kr = 0;
  private tilt = { x: 0, y: 0, t0: null as number | null, raw: 0, ok: false };

  constructor() {
    this.drag($('#stick'), 'stick'); this.drag($('#rudder'), 'rudder'); this.drag($('#throttle'), 'throttle');
    const view = $('#view'), ptr = new Map<number, { x: number; y: number }>(); let pinch = 0;
    view.addEventListener('pointerdown', e => { ptr.set(e.pointerId, { x: e.clientX, y: e.clientY }); this.look.active = true; try { view.setPointerCapture(e.pointerId); } catch { /* ponteiro já solto */ } });
    view.addEventListener('pointermove', e => {
      const p = ptr.get(e.pointerId); if (!p) return;
      if (ptr.size === 1) { this.look.yaw -= (e.clientX - p.x) * 0.006; this.look.pitch = clamp(this.look.pitch + (e.clientY - p.y) * 0.005, -1.2, 1.35); }
      p.x = e.clientX; p.y = e.clientY;
      if (ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) this.look.zoom = clamp(this.look.zoom * (pinch / d), 0.5, 4); pinch = d; }
    });
    const up = (e: PointerEvent) => { ptr.delete(e.pointerId); pinch = 0; if (!ptr.size) this.look.active = false; }; view.addEventListener('pointerup', up); view.addEventListener('pointercancel', up);
    view.addEventListener('wheel', e => { this.look.zoom = clamp(this.look.zoom * (1 + Math.sign(e.deltaY) * 0.1), 0.5, 4); }, { passive: true });
    addEventListener('keydown', e => { if (e.repeat) return; const k = e.key.toLowerCase(); this.keys.add(k); const act: Record<string, string> = { f: 'flap+', v: 'flap-', g: 'gear', c: 'camera', p: 'pause', escape: 'pause', r: 'restart', pageup: 'trim+', pagedown: 'trim-' }; if (act[k]) this.onAction(act[k]); if (k.startsWith('arrow') || k === ' ') e.preventDefault(); });
    addEventListener('keyup', e => this.keys.delete(e.key.toLowerCase())); addEventListener('blur', () => this.keys.clear());
    document.querySelectorAll<HTMLElement>('[data-act]').forEach(b => {
      const a = b.dataset.act!;
      if (a === 'brake') { const on = (v: boolean) => (e: Event) => { e.preventDefault(); this.brake = v; b.classList.toggle('on', v); }; b.addEventListener('pointerdown', on(true)); for (const n of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(n, on(false)); }
      else b.addEventListener('click', () => this.onAction(a));
    });
    addEventListener('deviceorientation', e => this.orient(e));
  }

  reset(throttle: number) { this.throttle = throttle; this.stick.x = this.stick.y = this.rud.v = this.kx = this.ky = this.kr = 0; this.look.yaw = this.look.pitch = 0; this.look.zoom = 1; this.brake = false; this.tilt.t0 = null; this.paint(); }
  calibrate() { this.tilt.t0 = this.tilt.raw; }

  async enableTilt(): Promise<boolean> {
    const D = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> } | undefined; if (!D) return false;
    try { if (D.requestPermission && (await D.requestPermission()) !== 'granted') return false; } catch { return false; }
    return new Promise(res => { const t0 = performance.now(), h = setInterval(() => { if (this.tilt.ok || performance.now() - t0 > 700) { clearInterval(h); res(this.tilt.ok); } }, 50); });
  }
  private orient(e: DeviceOrientationEvent) {
    if (e.beta === null || e.gamma === null) return; this.tilt.ok = true;
    const b = e.beta * Math.PI / 180, g = e.gamma * Math.PI / 180, a = ((screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0) * Math.PI) / 180;
    // gravidade no referencial da tela: independe de como o aparelho está girado
    const gx = Math.cos(b) * Math.sin(g), gy = -Math.sin(b), gz = -Math.cos(b) * Math.cos(g), sx = gx * Math.cos(a) - gy * Math.sin(a), sy = gx * Math.sin(a) + gy * Math.cos(a);
    this.tilt.raw = Math.atan2(-gz, -sy); if (this.tilt.t0 === null) this.tilt.t0 = this.tilt.raw;
    const dz = (v: number) => (Math.abs(v) < 0.05 ? 0 : (v - Math.sign(v) * 0.05) / 0.95);
    this.tilt.x = dz(clamp(Math.asin(clamp(sx, -1, 1)) / 0.55, -1, 1)); this.tilt.y = dz(clamp((this.tilt.t0 - this.tilt.raw) / 0.42, -1, 1));
  }

  private drag(el: HTMLElement, kind: 'stick' | 'rudder' | 'throttle') {
    let id = -1, t0 = 0, y0 = 0;
    const set = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      if (kind === 'stick') { const R = r.width * 0.36; let x = (e.clientX - r.left - r.width / 2) / R, y = (e.clientY - r.top - r.height / 2) / R; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } this.stick.x = x; this.stick.y = y; }
      else if (kind === 'rudder') this.rud.v = clamp((e.clientX - r.left - r.width / 2) / (r.width * 0.4), -1, 1);
      else this.throttle = clamp(t0 + (y0 - e.clientY) / (r.height - 34), 0, 1);
      this.paint();
    };
    el.addEventListener('pointerdown', e => {
      e.preventDefault(); id = e.pointerId; try { el.setPointerCapture(id); } catch { /* ok */ } el.classList.add('held');
      if (kind === 'throttle') { const r = el.getBoundingClientRect(), v = clamp(1 - (e.clientY - r.top - 17) / (r.height - 34), 0, 1); if (Math.abs(v - this.throttle) > 0.16) this.throttle = v; t0 = this.throttle; y0 = e.clientY; }
      set(e);
    });
    el.addEventListener('pointermove', e => { if (e.pointerId === id) set(e); });
    const up = (e: PointerEvent) => { if (e.pointerId !== id) return; id = -1; el.classList.remove('held'); if (kind === 'stick') this.stick.x = this.stick.y = 0; if (kind === 'rudder') this.rud.v = 0; this.paint(); };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }
  private paint() {
    $('#stick i').style.transform = `translate(${this.stick.x * 66}%, ${this.stick.y * 66}%)`;
    $('#rudder i').style.transform = `translateX(${this.rud.v * 100}%)`;
    const t = $('#throttle'); t.style.setProperty('--t', String(this.throttle)); $('#throttle output').textContent = `${Math.round(this.throttle * 100)}`; t.setAttribute('aria-valuenow', String(Math.round(this.throttle * 100)));
  }

  apply(f: Flight, dt: number) {
    const k = (...n: string[]) => (n.some(x => this.keys.has(x)) ? 1 : 0), to = (v: number, t: number, r: number) => v + clamp(t - v, -dt * r, dt * r);
    this.kx = to(this.kx, k('arrowright', 'd') - k('arrowleft', 'a'), 3.2); this.ky = to(this.ky, k('arrowdown', 's') - k('arrowup', 'w'), 3.2); this.kr = to(this.kr, k('e') - k('q'), 3);
    const th = k('shift', '+', '=') - k('control', '-'); if (th) { this.throttle = clamp(this.throttle + th * dt * 0.55, 0, 1); this.paint(); }
    const tilt = this.mode === 'inclinar' && this.stick.x === 0 && this.stick.y === 0;
    let x = this.stick.x + this.kx, y = this.stick.y + this.ky; if (tilt) { x += this.tilt.x; y += this.tilt.y; }
    f.ctl.roll = clamp(x, -1, 1); f.ctl.pitch = clamp(this.invert ? -y : y, -1, 1); f.ctl.yaw = clamp(this.rud.v + this.kr, -1, 1);
    f.ctl.throttle = this.throttle; f.ctl.brake = this.brake || k('b', ' ') > 0;
  }
}

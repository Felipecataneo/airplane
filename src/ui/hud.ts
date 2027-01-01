import type { Flight } from '../sim/flight.ts';
import type { SceneData } from '../world/data.ts';

const KT = 1.94384,
  FT = 3.28084,
  DEG = 180 / Math.PI;
// Cores com o significado usado em painéis reais: verde = valor atual, ciano = referência, âmbar = atenção, vermelho = perigo
const C = { fg: '#f4f7f6', green: '#4fe38a', cyan: '#63d6ee', amber: '#ffb52e', red: '#ff5147', plate: 'rgba(14,20,24,.46)' };

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const hit = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
/** comandos na tela: nenhum rótulo do mundo pode passar por cima deles */
const SOLID = '#map, #throttle, #rudder, #sys > :not([hidden]), #stick, #top';

export class Hud {
  private solid: Box[] = [];
  private solidT = 0;
  private readonly g: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private readonly cv: HTMLCanvasElement;
  private readonly map: HTMLCanvasElement;
  private readonly mg: CanvasRenderingContext2D;
  constructor(cv: HTMLCanvasElement, map: HTMLCanvasElement) {
    this.cv = cv;
    this.g = cv.getContext('2d')!;
    this.map = map;
    this.mg = map.getContext('2d')!;
  }
  resize() {
    this.solidT = 0;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.w = innerWidth;
    this.h = innerHeight;
    this.cv.width = this.w * this.dpr;
    this.cv.height = this.h * this.dpr;
    this.map.width = this.map.height = 96 * this.dpr;
  }

  private txt(s: string, x: number, y: number, size: number, col = C.fg, al: CanvasTextAlign = 'center', w = 700) {
    const g = this.g;
    g.font = `${w} ${size}px "B612 Mono", monospace`;
    g.textAlign = al;
    g.textBaseline = 'middle';
    g.fillStyle = col;
    g.fillText(s, x, y + size * 0.06);
  }

  /** fita vertical de velocidade/altitude */
  private tape(
    x: number,
    cy: number,
    H: number,
    v: number,
    step: number,
    px: number,
    side: 1 | -1,
    major: number,
    bands: [number, number, string][],
  ) {
    const g = this.g,
      W = 54;
    g.save();
    g.fillStyle = C.plate;
    g.beginPath();
    g.roundRect(side > 0 ? x : x - W, cy - H / 2, W, H, 5);
    g.fill();
    g.clip();
    for (const [a, b, c] of bands) {
      const y0 = cy - (b - v) * px,
        y1 = cy - (a - v) * px;
      g.fillStyle = c;
      g.fillRect(side > 0 ? x : x - 4, y0, 4, y1 - y0);
    }
    g.strokeStyle = 'rgba(244,247,246,.75)';
    g.lineWidth = 1.2;
    const n0 = Math.ceil((v - H / 2 / px) / step),
      n1 = Math.floor((v + H / 2 / px) / step);
    for (let i = n0; i <= n1; i++) {
      const q = i * step;
      if (q < 0 && step < 50) continue;
      const y = cy - (q - v) * px,
        M = q % major === 0;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + side * (M ? 9 : 5), y);
      g.stroke();
      if (M && Math.abs(y - cy) > 13) this.txt(String(q), x + side * 12, y, 11, 'rgba(244,247,246,.85)', side > 0 ? 'left' : 'right', 400);
    }
    g.restore();
    g.fillStyle = '#0c1215';
    g.strokeStyle = 'rgba(244,247,246,.6)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x, cy);
    g.lineTo(x + side * 7, cy - 6);
    g.lineTo(x + side * 7, cy - 12);
    g.lineTo(x + side * (W + 5), cy - 12);
    g.lineTo(x + side * (W + 5), cy + 12);
    g.lineTo(x + side * 7, cy + 12);
    g.lineTo(x + side * 7, cy + 6);
    g.closePath();
    g.fill();
    g.stroke();
  }

  /** panel: o painel 3D já mostra tudo, fica só um resumo em números; analog: avião sem visor de cabeça erguida */
  draw(
    f: Flight,
    o: {
      cockpit: boolean;
      panel: boolean;
      analog: boolean;
      fovPx: number;
      lookYaw: number;
      lookPitch: number;
      bug?: number | null;
      mark?: { x: number; y: number; off: boolean; dist: number } | null;
      near: { name: string; dist: number; y: number; alert: boolean; at: { x: number; y: number; off: boolean } }[];
      traffic: boolean;
    },
  ) {
    const g = this.g,
      s = f.s;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.w, this.h);
    const port = this.h > this.w,
      cx = this.w / 2,
      sc = port ? 0.86 : Math.min(1.25, Math.max(0.88, this.h / 420)),
      cy = port ? this.h * 0.25 : Math.min(this.h * 0.38, 260),
      H = 128;
    const ias = f.ias * KT,
      alt = f.pos.y * FT,
      vs = f.vel.y * FT * 60,
      hdg = (f.heading * DEG + 360) % 360,
      ofs = port ? Math.min(118, this.w / 2 - 66) : Math.min(196, this.w * 0.23);
    // horizonte conforme só na cabine, olhando para a frente
    if (o.cockpit && !o.analog && Math.abs(o.lookYaw) < 0.3 && Math.abs(o.lookPitch) < 0.3)
      this.ladder(f, cx - o.lookYaw * 0, this.h / 2, o.fovPx);
    if (this.solidT-- <= 0) {
      this.solidT = 30;
      this.solid = [...document.querySelectorAll(SOLID)]
        .map(e => {
          const r = e.getBoundingClientRect();
          return { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom };
        })
        .filter(r => r.x1 > r.x0);
    }
    const hw = Math.min(118, this.w * 0.2),
      hy = port ? 78 : 22,
      zone = (x0: number, y0: number, x1: number, y1: number): Box => ({
        x0: cx + x0 * sc,
        y0: cy + y0 * sc,
        x1: cx + x1 * sc,
        y1: cy + y1 * sc,
      });
    const busy: Box[] = [...this.solid, { x0: cx - hw, y0: hy - 14, x1: cx + hw, y1: hy + 14 }];
    if (!o.panel)
      busy.push(zone(-ofs - 60, -H / 2 - 16, -ofs, H / 2 + 18), zone(ofs, -H / 2 - 16, ofs + 70, H / 2 + 18), zone(-60, -66, 60, 48));
    for (const c of o.near) this.plane(c, f, busy);
    const vs1 = f.vs1 * KT,
      vmo = Math.min(s.vne, f.flapIndex ? s.flaps[f.flapIndex].vmax : 9999) * KT;
    if (o.panel) {
      this.brief(f, cx, hy, ias, alt, vs, hdg, vs1, vmo);
      if (o.mark) this.gate(o.mark);
      this.alerts(f, cx, hy + 32, ias, vmo, o.traffic);
      return;
    }
    g.save();
    g.translate(cx, cy);
    g.scale(sc, sc);
    this.tape(-ofs, 0, H, ias, 10, ias > 260 ? 0.9 : 1.5, -1, 20, [
      [0, vs1, C.red],
      [vs1, vs1 * 1.15, C.amber],
      [vmo, 2000, C.red],
    ]);
    this.txt(
      String(Math.round(ias)).padStart(3, ' '),
      -ofs - 9,
      0,
      17,
      ias < vs1 * 1.05 && !f.onGround ? C.red : ias > vmo ? C.red : C.green,
      'right',
    );
    this.txt('kt', -ofs - 27, -H / 2 - 9, 10, C.fg, 'center', 400);
    this.tape(ofs, 0, H, alt, 100, 0.13, 1, 500, []);
    const a = Math.round(alt / 10) * 10;
    this.txt(String(a), ofs + 57, 0, a > 9999 ? 15 : 17, C.green, 'right');
    this.txt('ft', ofs + 27, -H / 2 - 9, 10, C.fg, 'center', 400);
    // vertical speed
    const vy = Math.max(-54, Math.min(54, -Math.sign(vs) * Math.sqrt(Math.abs(vs) / 4000) * 54));
    g.strokeStyle = vs < -1500 && f.agl < 300 ? C.red : C.green;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(ofs + 66, 0);
    g.lineTo(ofs + 66, vy);
    g.stroke();
    if (Math.abs(vs) > 90) this.txt(`${vs > 0 ? '+' : '−'}${Math.round(Math.abs(vs) / 50) * 50}`, ofs + 27, H / 2 + 11, 11, C.fg);
    if (f.mach > 0.45) this.txt(`M ${f.mach.toFixed(2)}`, -ofs - 27, H / 2 + 11, 11, C.fg);
    else if (Math.abs(f.nz - 1) > 0.4 || s.gLimit[0] > 5)
      this.txt(`${f.nz.toFixed(1)} g`, -ofs - 27, H / 2 + 11, 11, f.nz > s.gLimit[0] * 0.95 ? C.amber : C.fg);
    // altura sobre o chão: placa própria, logo abaixo da razão de subida
    if (f.agl < 760) {
      const y = H / 2 + 30,
        t = `${Math.max(0, Math.round((f.agl + Math.min(...s.gear.map(q => q.pos[1]))) * FT))} RA`;
      g.fillStyle = C.plate;
      g.beginPath();
      g.roundRect(ofs - 2, y - 9, 62, 18, 4);
      g.fill();
      this.txt(t, ofs + 29, y, 12, C.cyan);
    }
    if (!o.cockpit) this.att(f);
    g.restore();
    // proa
    g.save();
    g.fillStyle = C.plate;
    g.beginPath();
    g.roundRect(cx - hw, hy - 14, hw * 2, 28, 5);
    g.fill();
    g.clip();
    g.strokeStyle = 'rgba(244,247,246,.7)';
    g.lineWidth = 1.2;
    for (let d = Math.floor((hdg - 50) / 10) * 10; d < hdg + 50; d += 10) {
      const x = cx + (d - hdg) * 3.1,
        q = (d + 360) % 360,
        M = q % 30 === 0;
      g.beginPath();
      g.moveTo(x, hy + 14);
      g.lineTo(x, hy + (M ? 8 : 11));
      g.stroke();
      if (M)
        this.txt(
          ({ 0: 'N', 90: 'L', 180: 'S', 270: 'O' } as Record<number, string>)[q] ?? String(q / 10).padStart(2, '0'),
          x,
          hy - 1,
          11,
          'rgba(244,247,246,.8)',
        );
    }
    if (o.bug != null) {
      const e = ((o.bug - hdg + 540) % 360) - 180,
        x = cx + Math.max(-hw + 9, Math.min(hw - 9, e * 3.1));
      g.fillStyle = C.cyan;
      g.beginPath();
      g.moveTo(x - 8, hy - 14);
      g.lineTo(x + 8, hy - 14);
      g.lineTo(x, hy - 2);
      g.fill();
      g.fillRect(x - 1.5, hy - 14, 3, 28);
    }
    g.restore();
    if (o.mark) this.gate(o.mark);
    g.fillStyle = '#0c1215';
    g.beginPath();
    g.roundRect(cx - 20, hy - 14, 40, 20, 4);
    g.fill();
    this.txt(String(Math.round(hdg) % 360).padStart(3, '0'), cx, hy - 4, 14, C.green);
    this.alerts(f, cx, port ? hy + 34 : hy + 32, ias, vmo, o.traffic);
  }

  /** Resumo da cabine: num celular os ponteiros ficam pequenos. */
  private brief(f: Flight, cx: number, y: number, ias: number, alt: number, vs: number, hdg: number, vs1: number, vmo: number) {
    const g = this.g,
      W = 232;
    g.fillStyle = C.plate;
    g.beginPath();
    g.roundRect(cx - W / 2, y - 13, W, 26, 6);
    g.fill();
    const v = Math.round(Math.abs(vs) / 50) * 50;
    const cell = (x: number, t: string, u: string, c: string) => {
      g.font = '700 14px "B612 Mono", monospace';
      const w = g.measureText(t).width;
      this.txt(t, x, y, 14, c, 'left');
      this.txt(u, x + w + 2, y + 1, 9, C.fg, 'left', 400);
    };
    cell(cx - 108, String(Math.round(ias)).padStart(3), 'kt', (ias < vs1 * 1.05 && !f.onGround) || ias > vmo ? C.red : C.green);
    cell(cx - 52, String(Math.round(alt / 10) * 10).padStart(5), 'ft', C.green);
    cell(cx + 14, `${v ? (vs > 0 ? '+' : '−') : ' '}${v}`.padStart(5), '', C.fg);
    cell(cx + 72, String(Math.round(hdg) % 360).padStart(3, '0'), '°', C.cyan);
  }

  /** outro avião: losango, tipo, distância e diferença de altitude em centenas de pés, como no TCAS */
  private plane(
    c: { name: string; dist: number; y: number; alert: boolean; at: { x: number; y: number; off: boolean } },
    f: Flight,
    busy: Box[],
  ) {
    if (c.at.off || (c.dist < 400 && !c.alert)) return;
    const g = this.g,
      { x, y } = c.at,
      col = c.alert ? C.amber : C.fg,
      r = Math.max(9, Math.min(46, 9000 / c.dist)),
      dh = Math.round(((c.y - f.pos.y) * FT) / 100);
    // atrás de um instrumento ou comando o losango só atrapalha; o mapa continua mostrando o avião
    if (busy.some(b => hit(b, { x0: x - 4, y0: y - 4, x1: x + 4, y1: y + 4 }))) return;
    const t1 = `${c.name} ${(c.dist / 1000).toFixed(1).replace('.', ',')} km`,
      W = t1.length * 3.3,
      free = (ax: number, ay: number) => !busy.some(b => hit(b, { x0: ax - W, y0: ay - 6, x1: ax + W, y1: ay + 17 }));
    const sh = W - r,
      spot = [
        [x, y - r - 18],
        [x, y + r + 8],
        [x - sh, y - r - 18],
        [x + sh, y - r - 18],
        [x - sh, y + r + 8],
        [x + sh, y + r + 8],
        [x + r + W + 6, y - 5],
        [x - r - W - 6, y - 5],
      ].find(([a, b]) => free(a, b));
    g.globalAlpha = c.alert ? 1 : 0.85;
    g.strokeStyle = col;
    g.lineWidth = c.alert ? 2.2 : 1.3;
    g.beginPath();
    g.moveTo(x, y - r);
    g.lineTo(x + r, y);
    g.lineTo(x, y + r);
    g.lineTo(x - r, y);
    g.closePath();
    g.stroke();
    g.shadowColor = 'rgba(0,0,0,.8)';
    g.shadowBlur = 3;
    if (spot) {
      this.txt(t1, spot[0], spot[1], 10.5, col);
      this.txt(`${dh < 0 ? '−' : '+'}${String(Math.abs(dh)).padStart(2, '0')}`, spot[0], spot[1] + 11, 10.5, col);
    }
    g.shadowBlur = 0;
    g.globalAlpha = 1;
  }

  /** próximo anel: cantos em volta dele, ou seta na borda quando está fora do quadro */
  private gate(m: { x: number; y: number; off: boolean; dist: number }) {
    const g = this.g,
      t = m.dist > 950 ? `${(m.dist / 1000).toFixed(1).replace('.', ',')} km` : `${Math.round(m.dist / 10) * 10} m`;
    g.strokeStyle = g.fillStyle = C.cyan;
    g.lineWidth = 2;
    if (!m.off) {
      const r = Math.max(13, Math.min(60, 26000 / m.dist));
      for (const [a, b] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        g.beginPath();
        g.moveTo(m.x + a * r, m.y + b * (r - 6));
        g.lineTo(m.x + a * r, m.y + b * r);
        g.lineTo(m.x + a * (r - 6), m.y + b * r);
        g.stroke();
      }
      this.txt(t, m.x, m.y - r - 9, 12, C.cyan);
      return;
    }
    const s = m.x >= this.w / 2 ? 1 : -1,
      x = this.w / 2 + s * Math.min(this.w / 2 - 34, 150),
      y = this.h * 0.47;
    g.beginPath();
    g.moveTo(x + s * 13, y);
    g.lineTo(x - s * 5, y - 11);
    g.lineTo(x - s * 5, y + 11);
    g.fill();
    this.txt(t, x, y + 22, 12, C.cyan);
  }

  /** mini-horizonte: inclinação e arfagem quando a câmera é externa */
  private att(f: Flight) {
    const g = this.g,
      b = f.bank,
      p = f.pitch * DEG,
      R = 46;
    g.save();
    g.strokeStyle = 'rgba(244,247,246,.8)';
    g.lineWidth = 1.4;
    g.save();
    g.rotate(-b);
    for (const d of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
      const a = (d - 90) / DEG,
        l = d % 30 === 0 ? 8 : 4;
      g.beginPath();
      g.moveTo(Math.cos(a) * (R + 12), Math.sin(a) * (R + 12));
      g.lineTo(Math.cos(a) * (R + 12 + l), Math.sin(a) * (R + 12 + l));
      g.stroke();
    }
    g.restore();
    g.fillStyle = Math.abs(f.beta) > 0.07 && !f.onGround ? C.amber : C.fg;
    g.beginPath();
    g.moveTo(0, -R - 10);
    g.lineTo(-5, -R - 2);
    g.lineTo(5, -R - 2);
    g.fill();
    const sl = Math.max(-14, Math.min(14, f.beta * 90));
    g.fillRect(-5 + sl, -R, 10, 2.5);
    g.beginPath();
    g.arc(0, 0, R, 0, 7);
    g.clip();
    g.rotate(-b);
    g.lineWidth = 1.6;
    const y = p * 1.9;
    g.strokeStyle = 'rgba(244,247,246,.9)';
    g.beginPath();
    g.moveTo(-R, y);
    g.lineTo(-13, y);
    g.moveTo(13, y);
    g.lineTo(R, y);
    g.stroke();
    g.lineWidth = 1;
    g.globalAlpha = 0.65;
    for (const d of [-20, -10, 10, 20]) {
      const q = (p - d) * 1.9;
      g.beginPath();
      g.moveTo(-9, q);
      g.lineTo(9, q);
      g.stroke();
    }
    g.restore();
    g.strokeStyle = C.amber;
    g.lineWidth = 2.2;
    g.beginPath();
    g.moveTo(-26, 0);
    g.lineTo(-11, 0);
    g.lineTo(-6, 5);
    g.moveTo(26, 0);
    g.lineTo(11, 0);
    g.lineTo(6, 5);
    g.stroke();
  }

  private ladder(f: Flight, cx: number, cy: number, fp: number) {
    const g = this.g,
      p = f.pitch,
      W = 62;
    g.save();
    g.beginPath();
    g.rect(cx - 140, cy - this.h * 0.3, 280, this.h * 0.6);
    g.clip();
    g.translate(cx, cy);
    g.rotate(-f.bank);
    g.strokeStyle = g.fillStyle = 'rgba(79,227,138,.9)';
    g.lineWidth = 1.6;
    for (let d = -85; d <= 85; d += 5) {
      const a = d / DEG - p;
      if (Math.abs(a) > 0.5) continue;
      const y = -Math.tan(a) * fp,
        w = d === 0 ? 130 : W;
      g.setLineDash(d < 0 ? [7, 5] : []);
      g.beginPath();
      g.moveTo(-w, y);
      g.lineTo(-24, y);
      g.moveTo(24, y);
      g.lineTo(w, y);
      if (d) {
        const t = d > 0 ? 7 : -7;
        g.moveTo(-w, y);
        g.lineTo(-w, y + t);
        g.moveTo(w, y);
        g.lineTo(w, y + t);
      }
      g.stroke();
      if (d && d % 10 === 0) {
        g.setLineDash([]);
        this.txt(String(Math.abs(d)), -w - 13, y, 11, 'rgba(79,227,138,.9)');
      }
    }
    g.restore(); // vetor de trajetória
    if (f.tas > 15) {
      const x = cx + Math.tan(f.beta) * fp,
        y = cy + Math.tan(f.alpha) * fp;
      g.strokeStyle = C.green;
      g.lineWidth = 1.8;
      g.beginPath();
      g.arc(x, y, 6, 0, 7);
      g.moveTo(x - 17, y);
      g.lineTo(x - 6, y);
      g.moveTo(x + 6, y);
      g.lineTo(x + 17, y);
      g.moveTo(x, y - 6);
      g.lineTo(x, y - 13);
      g.stroke();
    }
  }

  private alerts(f: Flight, x: number, y: number, ias: number, vmo: number, traffic: boolean) {
    const a: [string, string][] = [],
      s = f.s;
    if (f.stallWarning) a.push(['ESTOL', C.red]);
    if (f.engineOut) a.push(['PANE DE MOTOR', C.red]);
    if (ias > vmo) a.push([f.flapIndex && f.s.flaps[f.flapIndex].vmax * KT < ias ? 'FLAPE: VELOCIDADE' : 'SOBREVELOCIDADE', C.red]);
    const t = -f.vel.y > 2 ? f.agl / -f.vel.y : 99;
    if (!f.onGround && t < 9 && -f.vel.y > 9) a.push(['SUBA', C.red]);
    if (traffic) a.push(['TRÁFEGO', C.amber]);
    if (!f.onGround && !f.gearDown && f.agl < 150 && f.vel.y < -1 && f.tas < s.vref * 1.5) a.push(['TREM RECOLHIDO', C.amber]);
    if (f.parked) a.push(['FREIO DE ESTACIONAMENTO', C.cyan]);
    if (f.airbrake > 0.1 && !f.onGround) a.push(['FREIO AERODINÂMICO', C.cyan]);
    a.slice(0, 2).forEach(([m, c], i) => {
      const g = this.g,
        w = m.length * 8.2 + 18;
      g.fillStyle = c === C.red && Math.sin(f.time * 12) > 0 ? C.red : 'rgba(12,18,21,.78)';
      g.beginPath();
      g.roundRect(x - w / 2, y + i * 25 - 10, w, 21, 4);
      g.fill();
      this.txt(m, x, y + i * 25, 12.5, c === C.red && Math.sin(f.time * 12) > 0 ? '#fff' : c);
    });
  }

  drawMap(f: Flight, d: SceneData, near: { x: number; z: number; hdg: number; alert: boolean }[]) {
    const g = this.mg,
      S = 96,
      r = this.dpr,
      span = Math.max(5000, Math.min(16000, 4500 + f.agl * 5 + f.tas * 18)),
      k = S / span;
    g.setTransform(r, 0, 0, r, 0, 0);
    g.clearRect(0, 0, S, S);
    g.save();
    g.beginPath();
    g.arc(48, 48, 47, 0, 7);
    g.clip();
    const fc = d.def.farColor.map(v => Math.round(Math.sqrt(v) * 255));
    g.fillStyle = `rgb(${fc.join(',')})`;
    g.fillRect(0, 0, S, S);
    g.translate(48, 48);
    g.rotate(-f.heading);
    g.scale(k, k);
    g.translate(-f.pos.x, -f.pos.z);
    const z = d.inner.size;
    if (d.thumbOuter && d.outer) {
      const q = d.outer.size;
      g.drawImage(d.thumbOuter, -q / 2, -q / 2, q, q);
    }
    g.drawImage(d.thumb, -z / 2, -z / 2, z, z);
    g.strokeStyle = C.cyan;
    g.lineWidth = 2.4 / k;
    for (const q of d.runways) {
      g.beginPath();
      g.moveTo(...q.a);
      g.lineTo(...q.b);
      g.stroke();
    }
    for (const c of near) {
      g.save();
      g.translate(c.x, c.z);
      g.rotate(c.hdg);
      g.scale(1 / k, 1 / k);
      g.fillStyle = c.alert ? C.amber : '#fff';
      g.strokeStyle = 'rgba(0,0,0,.7)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(0, -5);
      g.lineTo(3.6, 4);
      g.lineTo(-3.6, 4);
      g.closePath();
      g.fill();
      g.stroke();
      g.restore();
    }
    g.restore();
    g.fillStyle = '#fff';
    g.strokeStyle = 'rgba(0,0,0,.6)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(48, 40);
    g.lineTo(53.5, 54);
    g.lineTo(48, 51);
    g.lineTo(42.5, 54);
    g.closePath();
    g.fill();
    g.stroke();
    g.strokeStyle = 'rgba(244,247,246,.55)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(48, 48, 47, 0, 7);
    g.stroke();
  }
}

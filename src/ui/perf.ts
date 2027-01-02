import type { Game } from '../game.ts';

/** Medidor de desempenho (?debug). Serve para medir em aparelho real: toque em Copiar e cole o resultado onde quiser. */
export class Perf {
  readonly el = document.createElement('div');
  private readonly out = document.createElement('pre');
  private readonly gaps: number[] = [];
  private readonly cpu: number[] = [];
  private last = 0;
  private start = 0;
  private worst: { s: number; ms: number }[] = [];
  private painted = 0;
  private gpu = '';
  private report: Record<string, unknown> = {};

  constructor() {
    this.el.id = 'perf';
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Copiar';
    b.onclick = () =>
      navigator.clipboard?.writeText(JSON.stringify(this.report)).then(
        () => {
          b.textContent = 'Copiado';
        },
        () => {
          b.textContent = 'Sem acesso';
        },
      );
    this.el.append(this.out, b);
  }

  /** fora do voo: o próximo quadro é o primeiro, e menu ou carregamento não entram na conta */
  restart() {
    if (!this.last) return;
    this.last = 0;
    this.gaps.length = this.cpu.length = this.worst.length = 0;
  }

  frame(now: number, cpuMs: number, game: Game) {
    const gap = now - this.last,
      first = !this.last;
    this.last = now;
    if (first) {
      this.start = now;
      return;
    }
    // pausa e troca de aba não contam como quadro lento
    if (gap <= 0 || gap > 2000) return;
    this.gaps.push(gap);
    this.cpu.push(cpuMs);
    if (gap > 25)
      this.worst = [...this.worst, { s: +((now - this.start) / 1000).toFixed(1), ms: Math.round(gap) }]
        .sort((a, b) => b.ms - a.ms)
        .slice(0, 5);
    if (this.gaps.length > 1200) {
      this.gaps.shift();
      this.cpu.shift();
    }
    if (now - this.painted < 500 || this.gaps.length < 10) return;
    this.painted = now;

    const s = summary(this.gaps),
      c = summary(this.cpu),
      i = game.renderer.info;
    this.gpu ||= gpuName(game.renderer.getContext());
    this.report = {
      fps: +(1000 / s.mean).toFixed(1),
      fps1: +(1000 / s.p99).toFixed(1),
      p95: +s.p95.toFixed(1),
      cpu: +c.mean.toFixed(1),
      piores: this.worst,
      quadros: this.gaps.length,
      segundos: Math.round((now - this.start) / 1000),
      chamadas: i.render.calls,
      triangulos: i.render.triangles,
      qualidade: +game.quality.toFixed(2),
      pixelRatio: +game.frame.pr.toFixed(2),
      tela: `${innerWidth}x${innerHeight}@${devicePixelRatio}`,
      gpu: this.gpu,
      aviao: game.setup?.aircraft,
      cenario: game.setup?.scene,
      camera: game.cam,
      luz: game.setup?.time,
      tempo: game.setup?.weather,
      agente: navigator.userAgent,
    };
    const r = this.report;
    this.out.textContent = `${r.fps} fps\n1% pior: ${r.fps1}\np95 ${r.p95} ms\ncpu ${r.cpu} ms\n${r.chamadas} chamadas\n${Math.round(i.render.triangles / 1000)} mil tri.\nq ${r.qualidade} px ${r.pixelRatio}`;
  }
}

/** Média e percentis: a média esconde engasgos, o percentil 99 não. */
export function summary(v: number[]) {
  const o = [...v].sort((a, b) => a - b),
    at = (q: number) => o[Math.min(o.length - 1, Math.floor(o.length * q))];
  return { mean: v.reduce((a, b) => a + b, 0) / v.length, p95: at(0.95), p99: at(0.99) };
}

function gpuName(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  const x = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER)).slice(0, 60);
}

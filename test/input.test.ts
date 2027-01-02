// O caminho inteiro: sensor do celular -> Input -> física, com um elemento de tela de mentira.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Flight } from '../src/sim/flight.ts';
import { SPECS, type AircraftId } from '../src/sim/specs.ts';
import { groundYaw, Input } from '../src/ui/input.ts';

const on: Record<string, (e: unknown) => void> = {},
  el: unknown = {
    addEventListener() {},
    setAttribute() {},
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, toggle() {} },
    textContent: '',
  };
Object.assign(globalThis, {
  document: { querySelector: () => el, querySelectorAll: () => [] },
  addEventListener: (k: string, f: (e: unknown) => void) => (on[k] = f),
  window: globalThis,
  screen: { orientation: { angle: 0 } },
});
const world = { height: () => 0, isWater: () => false, obstacle: () => -Infinity },
  D = Math.PI / 180;

/** gira o aparelho para o lado, em graus (+ direita), em pé ou deitado */
function hold(side: number, angle: 0 | 90) {
  (screen.orientation as { angle: number }).angle = angle;
  const s = Math.sin(side * D);
  if (angle) on.deviceorientation({ beta: side, gamma: -50 });
  else on.deviceorientation({ beta: 50, gamma: Math.asin(s / Math.cos(50 * D)) / D });
}
function start(id: AircraftId, assist: boolean, wind: number, x = 0, hdg = 0) {
  const f = new Flight(SPECS[id], world),
    inp = new Input();
  f.assist = assist;
  f.weather.wind.set(wind, 0, 0);
  f.setFlaps(1);
  f.flap = 1;
  f.placeOnGround(x, 0, hdg * D);
  inp.mode = 'inclinar';
  inp.reset(1);
  return { f, inp };
}

test('girar o celular vira o avião para o mesmo lado no chão, em pé e deitado', () => {
  for (const angle of [0, 90] as const)
    for (const assist of [true, false])
      for (const dir of [1, -1]) {
        const { f, inp } = start('c172', assist, 0);
        hold(0, angle);
        for (let t = 0; t < 8; t += 0.02) {
          hold(dir * 12, angle);
          inp.apply(f, 0.02);
          f.update(0.02);
        }
        const h = Math.atan2(Math.sin(f.heading), Math.cos(f.heading)) / D;
        assert.ok(h * dir > 4, `ângulo ${angle}, assistido ${assist}, para ${dir}: rumo ${h.toFixed(1)}°`);
        assert.equal(f.crashed, null);
      }
});

test('decolagem só inclinando: realinha depois de sair torto, com vento e celular segurado de lado', () => {
  for (const id of ['c172', 'a29', 'e195', 'gripen', 'f22'] as const)
    for (const assist of [true, false])
      for (const wind of assist ? [0, 5, -5] : [0, 2, -2]) {
        const { f, inp } = start(id, assist, wind, 5, 4),
          crooked = 4,
          late: number[] = [];
        hold(crooked, 90);
        let worst = 0;
        while (f.time < 80 && f.ias < f.s.vr && !f.crashed) {
          // a mão vira conforme o ponto da pista 180 m adiante, com 0,3 s de atraso
          const aim = Math.atan2(-f.pos.x, 180) - Math.atan2(Math.sin(f.heading), Math.cos(f.heading));
          late.push(Math.max(-20, Math.min(20, (aim / D) * 2.2)));
          hold(crooked + (late.length > 15 ? late[late.length - 16] : 0), 90);
          inp.apply(f, 0.02);
          f.update(0.02);
          worst = Math.max(worst, Math.abs(f.pos.x));
        }
        const at = `${id}, ${assist ? 'assistido' : 'realista'}, vento ${wind}`;
        assert.equal(f.crashed, null, at);
        console.log(`  ${at}: pior ${worst.toFixed(1)} m, na rotação a ${f.pos.x.toFixed(1)} m do eixo`);
        // a pista mais estreita do jogo, Lukla, tem 12 m de cada lado
        assert.ok(worst < 12 && Math.abs(f.pos.x) < 5, `${at}: pior ${worst.toFixed(1)} m, fim ${f.pos.x.toFixed(1)} m`);
      }
});

test('assistência segura a linha sem ninguém tocar, com vento de través', () => {
  for (const id of ['c172', 'a29', 'e195', 'gripen', 'f22'] as const) {
    const { f, inp } = start(id, true, 5);
    hold(3, 90); // segurado um pouco torto desde o começo: vira o centro
    while (f.time < 80 && f.ias < f.s.vr) {
      inp.apply(f, 0.02);
      f.update(0.02);
    }
    assert.ok(Math.abs(f.pos.x) < 1, `${id}: ${f.pos.x.toFixed(1)} m`);
  }
});

test('manche no centro não dirige', () => {
  assert.equal(Math.abs(groundYaw(0.02)), 0);
  assert.ok(groundYaw(1) === 1 && groundYaw(-1) === -1);
});

// Os ponteiros precisam concordar com os números do resumo na tela.
import test from 'node:test';
import assert from 'node:assert/strict';
import { asiDeg, tachDeg, vsiDeg } from '../src/aircraft/cockpit.ts';
import { SPECS } from '../src/sim/specs.ts';

test('escalas dos instrumentos crescem sem saltos e cabem no mostrador', () => {
  for (const [f, a, b, step] of [
    [asiDeg, 0, 200, 1],
    [vsiDeg, -2000, 2000, 20],
    [tachDeg, 0, 3500, 20],
  ] as const) {
    for (let v = a; v < b; v += step) {
      const d = f(v + step) - f(v);
      assert.ok(d > 0 && d < 5, `${v}: salto de ${d}`);
    }
    assert.ok(f(b) - f(a) < 360);
  }
  assert.equal(vsiDeg(0), -90);
  assert.equal(vsiDeg(9000), vsiDeg(2000));
});
test('linha vermelha do velocímetro é a velocidade máxima do avião', () => {
  assert.equal(Math.round(SPECS.c172.vne * 1.94384), 163);
});

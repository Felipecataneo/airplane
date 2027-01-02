import test from 'node:test';
import assert from 'node:assert/strict';
import type { Game } from '../src/game.ts';
import { Perf } from '../src/ui/perf.ts';

test('medidor: carregamento não conta como quadro lento, travamento em voo conta', () => {
  const el = () => ({ append() {}, textContent: '', id: '', type: '' });
  Object.assign(globalThis, { document: { createElement: el }, innerWidth: 714, innerHeight: 402, devicePixelRatio: 3 });
  const game = {
    renderer: { info: { render: { calls: 1, triangles: 1 } }, getContext: () => ({ getExtension: () => null, getParameter: () => 'x' }) },
    quality: 1,
    frame: { pr: 2 },
  } as unknown as Game;
  const p = new Perf(),
    report = () => (p as unknown as { report: { fps: number; piores: { s: number; ms: number }[] } }).report;
  // página aberta há 1.300 ms quando o voo começa
  let t = 1300;
  for (let i = 0; i < 120; i++) p.frame((t += 16.67), 2, game);
  assert.deepEqual(report().piores, []);
  assert.ok(Math.abs(report().fps - 60) < 0.5, `fps ${report().fps}`);
  p.frame((t += 480), 2, game);
  for (let i = 0; i < 60; i++) p.frame((t += 16.67), 2, game);
  assert.deepEqual(report().piores, [{ s: 2.5, ms: 480 }]);
  // outro voo, depois de 900 ms de menu e carregamento
  p.restart();
  t += 900;
  for (let i = 0; i < 60; i++) p.frame((t += 16.67), 2, game);
  assert.deepEqual(report().piores, []);
});

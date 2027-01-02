import test from 'node:test';
import assert from 'node:assert/strict';
import { treeAtlas, VARIANTS, VIEWS } from '../src/world/foliage.ts';

for (const kind of ['broad', 'conifer', 'shrub'] as const)
  test(`árvores (${kind}): todo retrato pintado, margem vazia e mata que não rareia de longe`, () => {
    const n = 128,
      { levels } = treeAtlas(kind, kind === 'broad', n),
      [a] = levels,
      alpha = (x: number, y: number) => a.data[(y * a.width + x) * 4 + 3];
    assert.deepEqual([a.width, a.height], [n * VIEWS, n * VARIANTS]);
    for (let v = 0; v < VARIANTS; v++)
      for (let e = 0; e < VIEWS; e++) {
        let c = 0;
        for (let y = 0; y < n; y++)
          for (let x = 0; x < n; x++) {
            const on = alpha(e * n + x, v * n + y) > 127;
            if (on) c++;
            if (on && (x === 0 || y === 0 || x === n - 1 || y === n - 1)) assert.fail('pintura vaza para o retrato vizinho');
          }
        assert.ok(c / n / n > 0.04 && c / n / n < 0.7, `variante ${v}, vista ${e}: cobre ${((c / n / n) * 100).toFixed(1)}%`);
      }
    const cover = levels.map(l => {
      let c = 0;
      for (let i = 3; i < l.data.length; i += 4) if (l.data[i] >= 128) c++;
      return c / (l.data.length / 4);
    });
    for (const c of cover) assert.ok(Math.abs(c / cover[0] - 1) < 0.12, `cobertura por nível: ${cover.map(q => q.toFixed(3))}`);
  });

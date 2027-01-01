import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { closest, Route } from '../src/sim/routes.ts';
import { SCENE_ORDER, SCENES, type SceneId } from '../src/world/scenes.ts';

const dir = (id: string) => new URL(`../public/scenes/${id}/`, import.meta.url);
function ground(id: SceneId) {
  const d = dir(id),
    m = JSON.parse(readFileSync(new URL('meta.json', d), 'utf8'));
  const layer = (k: string) => {
    const q = m.layers[k];
    if (!q) return null;
    const n = q.hn,
      c = n * n,
      b = gunzipSync(readFileSync(new URL(`${k}.hgt`, d))),
      h = new Float32Array(c);
    for (let y = 0, i = 0; y < n; y++) {
      let v = 0;
      for (let x = 0; x < n; x++, i++) {
        v = (v + (b[i] | (b[i + c] << 8))) & 0xffff;
        h[i] = v * q.scale + q.offset;
      }
    }
    return { h, n, size: q.size as number };
  };
  const I = layer('inner')!,
    O = layer('outer'),
    s = (l: NonNullable<typeof O>, x: number, z: number) =>
      l.h[
        Math.round(Math.min(1, Math.max(0, z / l.size + 0.5)) * (l.n - 1)) * l.n +
          Math.round(Math.min(1, Math.max(0, x / l.size + 0.5)) * (l.n - 1))
      ];
  return {
    size: I.size,
    at: (x: number, z: number) => (Math.max(Math.abs(x), Math.abs(z)) < I.size / 2 ? s(I, x, z) : O ? s(O, x, z) : 0),
  };
}

for (const id of SCENE_ORDER)
  test(`cenário ${id}: arquivos, pistas, início no ar e rotas do tráfego`, () => {
    const def = SCENES[id],
      g = ground(id);
    assert.ok(existsSync(new URL('thumb.webp', dir(id))), 'miniatura');
    assert.ok(statSync(new URL('inner.webp', dir(id))).size > 20_000);
    for (const a of def.airports) {
      const r = def.runways[a.runway],
        len = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]),
        ha = g.at(...r.a),
        hb = g.at(...r.b),
        mag = ((Math.atan2(r.b[0] - r.a[0], r.a[1] - r.b[1]) * 180) / Math.PI + 360) % 360;
      console.log(
        `  ${a.name}: ${len.toFixed(0)} m, rumo ${mag.toFixed(0)}° (${r.idA}), cabeceiras a ${ha.toFixed(0)} e ${hb.toFixed(0)} m`,
      );
      assert.ok(Math.abs((ha + hb) / 2 - a.elev) < 25, `${a.name}: altitude ${ha}/${hb}, esperado ${a.elev}`);
      assert.ok(Math.abs(ha - hb) / len < 0.14, 'rampa da pista');
      assert.ok(Math.abs(((mag - +r.idA.slice(0, 2) * 10 + 540) % 360) - 180) < 30, 'número da pista');
    }
    const plan = JSON.parse(readFileSync(new URL('ground.json', dir(id)), 'utf8')) as { windows: number[][]; taxi: number[][] };
    assert.ok(statSync(new URL('ground.webp', dir(id))).size < 300_000);
    assert.ok(statSync(new URL('lights.webp', dir(id))).size < 300_000);
    for (const a of def.airports) {
      const r = def.runways[a.runway];
      assert.ok(
        plan.windows.some(([x, z, s]) => [r.a, r.b].every(p => Math.abs(p[0] - x) < s / 2 && Math.abs(p[1] - z) < s / 2)),
        `${a.name}: pista fora da janela de chão`,
      );
    }
    for (const t of plan.taxi)
      for (let i = 0; i < t.length; i += 2) assert.ok(Math.max(Math.abs(t[i]), Math.abs(t[i + 1])) < g.size / 2, 'táxi fora do cenário');
    const f = def.free;
    for (const alt of [f.alt, f.altHigh])
      for (let k = 0; k < 6000; k += 200) {
        const x = f.x + Math.sin(f.hdg) * k,
          z = f.z - Math.cos(f.hdg) * k,
          y = Math.max(alt, g.at(f.x, f.z) + 250);
        assert.ok(y - g.at(x, z) > 60, `início no ar a ${alt} m: morro a ${k} m de distância (${(y - g.at(x, z)).toFixed(0)} m de folga)`);
      }
    for (const t of def.traffic) {
      const r = new Route(t, g.at);
      let low = 1e9,
        bank = 0,
        climb = 0,
        jump = 0,
        p = r.at(0),
        top = 0;
      for (let s = 0; s < r.len; s += 40) {
        const q = r.at(s);
        low = Math.min(low, q.y - g.at(q.x, q.z));
        top = Math.max(top, q.y);
        bank = Math.max(bank, Math.abs(q.bank));
        climb = Math.max(climb, Math.abs(q.pitch));
        if (s) jump = Math.max(jump, Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z));
        p = q;
      }
      console.log(
        `  ${t.who}: folga ${low.toFixed(0)} m, teto ${top.toFixed(0)} m, inclinação ${(bank * 57.3).toFixed(0)}°, rampa ${(climb * 57.3).toFixed(1)}°`,
      );
      assert.ok(low > 150, `${t.who} passa a ${low} m do chão`);
      assert.ok(bank * 57.3 < 50, 'curva apertada demais');
      assert.ok(climb * 57.3 < 9, 'rampa íngreme demais');
      assert.ok(jump < 60, 'salto na rota');
    }
  });

test('passagem mais próxima: rota de colisão e cruzamento', () => {
  const a = closest({ x: 1000, y: 0, z: 0 }, { x: -100, y: 0, z: 0 }),
    b = closest({ x: 1000, y: 300, z: 0 }, { x: -100, y: 0, z: 0 }),
    c = closest({ x: 1000, y: 0, z: 0 }, { x: 50, y: 0, z: 0 });
  assert.deepEqual([a.t, a.d], [10, 0]);
  assert.deepEqual([b.t, b.d], [10, 300]);
  assert.deepEqual([c.t, c.d], [0, 1000]);
});

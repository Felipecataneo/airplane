// Um piloto simulado voa cada missão no relevo real, com a mesma partida e os mesmos comandos do jogo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { challengeUrl, type Mission, MISSIONS, MissionRun, readChallenge, starsOf } from '../src/missions.ts';
import { Flight } from '../src/sim/flight.ts';
import { SPECS } from '../src/sim/specs.ts';
import { placeStart, stripOf } from '../src/start.ts';
import { readBuildings } from '../src/world/buildings.ts';
import { decode, type Meta, Relief } from '../src/world/data.ts';
import { SCENE_ORDER, SCENES, type SceneId } from '../src/world/scenes.ts';

const KT = 1.94384,
  FPM = 196.85,
  cl = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v)),
  wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const cache = new Map<SceneId, Relief>();
function relief(id: SceneId): Relief {
  let r = cache.get(id);
  if (r) return r;
  const d = new URL(`../public/scenes/${id}/`, import.meta.url),
    meta = JSON.parse(readFileSync(new URL('meta.json', d), 'utf8')) as Meta,
    def = SCENES[id];
  const h = (k: 'inner' | 'outer') => {
    const b = gunzipSync(readFileSync(new URL(`${k}.hgt`, d)));
    return decode(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, meta.layers[k]!);
  };
  // sem decodificador de webp no Node, mar é o que está ao nível do mar
  const inner = h('inner'),
    n = meta.layers.inner.hn,
    water = (u: number, v: number) =>
      def.sea && inner[Math.round(cl(v, 0, 1) * (n - 1)) * n + Math.round(cl(u, 0, 1) * (n - 1))] < 0.6 ? 255 : 0;
  cache.set(id, (r = new Relief(def, meta, inner, meta.layers.outer ? h('outer') : null, water)));
  // com os prédios no caminho, como no jogo
  const b = gunzipSync(readFileSync(new URL('buildings.bin', d)));
  assert.equal(b.length, meta.buildings! * 8, `${id}: tamanho de buildings.bin`);
  readBuildings(r, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, meta.buildings!);
  return r;
}

interface Style {
  /** m antes (−) ou depois do ponto de mira */ aim?: number;
  /** altura do arredondamento, m */ flare?: number;
  /** afasta do eixo, m */ off?: number;
  /** não faz nada */ idle?: boolean;
}
function fly(m: Mission, st: Style = {}) {
  const d = relief(m.scene),
    plan = { ...m.plan, assist: true },
    f = new Flight(SPECS[m.plan.aircraft], d);
  placeStart(f, plan, d);
  const s = stripOf(plan, d),
    run = new MissionRun(m, f, s),
    k = f.ctl,
    v0 = f.s.vref,
    slope = ((d.runways.find(r => Math.abs(r.len - s.len) < 1)!.hb - s.el) / s.len) * (s.len && 1);
  const glide = Math.tan((3.1 * Math.PI) / 180);
  let thr = k.throttle,
    log = '',
    seen: string | null = null;
  const bank = (b: number) => {
    k.roll = cl((b - f.bank * 57.3) * 0.04, -1, 1);
  };
  const vs = (v: number) => {
    k.pitch = cl(((v - f.vel.y) * (f.s.mass > 20000 ? 24 : 9)) / v0 - f.qr * 1.2, -0.8, 0.8);
  };
  const speed = (v: number) => {
    thr = cl(thr + (v - f.ias) * 0.0035 - (f.ias - lastIas) * 0.25, 0, 1);
    k.throttle = cl(thr + (v - f.ias) * 0.03, 0, 1);
    lastIas = f.ias;
  };
  let lastIas = f.ias;
  const toward = (x: number, z: number, max = 30) => {
    const e = wrap(Math.atan2(x - f.pos.x, -(z - f.pos.z)) - Math.atan2(f.vel.x, -f.vel.z));
    bank(cl(e * 90, -max, max));
    return e;
  };
  for (let n = 0; n < 50 * 420 && !run.result && !f.crashed; n++) {
    if (!st.idle) {
      const x = f.pos.x - s.x,
        z = f.pos.z - s.z,
        along = x * s.dx + z * s.dz,
        lat = -x * s.dz + z * s.dx - (st.off ?? 0),
        h = f.agl - 1.2;
      if (m.kind === 'aneis') {
        const g = run.gates[run.gate],
          q = run.gates[Math.min(run.gate + 1, run.gates.length - 1)],
          D = Math.hypot(g.x - f.pos.x, g.z - f.pos.z),
          w = cl(1 - D / 450, 0, 0.5);
        toward(g.x + (q.x - g.x) * w * 0.5, g.z + (q.z - g.z) * w * 0.5, 60);
        vs(cl((g.y - f.pos.y) * 0.35, -18, 12));
        k.throttle = f.ias < 92 ? 1 : 0.45;
      } else if (f.onGround && f.touchdown) {
        k.throttle = 0;
        k.pitch = 0;
        k.roll = 0;
        k.brake = true;
        k.yaw = 0;
      } else {
        const aim = 200 + (st.aim ?? 0),
          dist = aim - along,
          fl = (st.flare ?? (f.s.mass > 20000 ? 12 : 8)) * (1 + Math.max(0, slope) * 8);
        const track = Math.atan2(f.vel.x, -f.vel.z),
          want = Math.atan2(s.dx, -s.dz) + cl(-lat * (m.engineOut ? 0.0025 : 0.006), -0.6, 0.6);
        bank(cl(wrap(want - track) * 120, -28, 28));
        if (f.engineOut) {
          const need = Math.max(1, along < 0 ? -along + 250 : 250 - along),
            ratio = need / Math.max(1, f.pos.y - s.el); // alto: flape; baixo: limpo
          if (h > 30) f.setFlaps(Math.abs(lat) > 250 ? 0 : ratio < 5 ? 3 : ratio < 6.5 ? 2 : ratio < 8 ? 1 : f.flapIndex);
          const tgt = 66 / KT;
          if (h > fl) k.pitch = cl((f.ias - tgt) * 0.05 + (f.ias - lastIas) * 4, -0.5, 0.5);
          lastIas = f.ias;
        } else {
          speed(v0 * 1.03 + (f.weather.turbulence > 1 ? 4 : 0));
          if (h > fl) vs(-f.vel.length() * glide - cl((f.pos.y - (s.el + dist * glide)) * 0.12, -3, 3));
        }
        if (h <= fl) {
          const rise = f.vel.x * s.dx + f.vel.z * s.dz;
          vs(-0.45 - Math.max(0, h) * 0.24 + rise * (along > -60 ? slope : 0));
          if (h < (f.s.mass > 20000 ? 3 : fl * 0.6)) k.throttle = thr = 0;
          bank(cl(wrap(want - track) * 60, -5, 5));
        }
      }
    }
    f.update(0.02);
    run.update(0.02);
    if (run.news && run.news !== seen) {
      seen = run.news;
      log += ` [${f.time.toFixed(0)} s: ${seen.slice(0, 24)}]`;
    }
  }
  const r = run.result;
  console.log(
    `  ${m.id}: ${r ? `${r.score} pontos, ${r.stars} estrelas | ${r.lines.map(l => `${l.name} ${l.detail} = ${l.pts}/${l.max}`).join(' | ')}` : (f.crashed ?? 'não terminou')} (${f.time.toFixed(0)} s)${log}`,
  );
  return { run, f, r };
}

for (const m of MISSIONS)
  test(`missão "${m.name}" pode ser vencida com boa nota`, () => {
    const { r, f } = fly(m);
    assert.equal(f.crashed, null);
    assert.ok(r, 'não terminou');
    assert.ok(r.score >= 700, `só ${r.score} pontos`);
    assert.equal(
      r.lines.reduce((a, l) => a + l.max, 0),
      1000,
    );
    assert.ok(r.lines.every(l => l.pts >= 0 && l.pts <= l.max));
  });

test('voar pior vale menos', () => {
  const m = MISSIONS.find(q => q.id === 'vento')!,
    good = fly(m).r!.score,
    hard = fly(m, { flare: 1.2 }),
    far = fly(m, { aim: 420 }),
    side = fly(m, { off: 9 });
  for (const [k, q] of Object.entries({ hard, far, side }))
    assert.ok(q.f.crashed || q.r!.score < good - 40, `${k}: ${q.r?.score} contra ${good}`);
});
test('na pane, largar o avião não chega à pista', () => {
  const q = fly(
    MISSIONS.find(m => m.id === 'pane')!,
    { idle: true },
  );
  assert.ok(q.f.engineOut);
  assert.ok(q.f.crashed || (q.r?.score ?? 0) <= 300);
});
test('no modo assistido, tocar com o nariz torto pelo vento não tira o avião da pista', () => {
  for (const side of [-1, 1]) {
    const f = new Flight(SPECS.c172, { height: () => 0, isWater: () => false, obstacle: () => -Infinity });
    f.weather.wind.set(side * 7, 0, 0);
    f.setFlaps(3);
    f.pos.set(0, 1.9, 0);
    f.trimAt(60 / KT, -side * 0.2, -0.02);
    f.vel.x = 0;
    f.snapView();
    f.ctl.throttle = 0;
    f.ctl.brake = true;
    for (let n = 0; n < 200 * 20; n++) f.step(1 / 200);
    assert.equal(f.crashed, null);
    assert.ok(f.vel.length() < 0.5);
    assert.ok(Math.abs(f.pos.x) < 12, `terminou a ${f.pos.x.toFixed(1)} m do eixo`);
  }
});
test('motor parado não empurra', () => {
  const d = relief('noronha'),
    f = new Flight(SPECS.c172, d);
  f.pos.set(-7000, 900, 1800);
  f.trimAt(65 / KT, 0);
  f.assist = false;
  f.engineOut = true;
  f.ctl.throttle = 1;
  for (let n = 0; n < 200 * 3; n++) f.step(1 / 200);
  assert.ok(f.thrust <= 0 && f.n1 < 0.01, `empuxo ${f.thrust}`);
  assert.ok(f.vel.y * FPM < -200, `desce a ${(f.vel.y * FPM).toFixed(0)} pés/min`);
});
test('link de desafio', () => {
  const u = new URL(challengeUrl('https://exemplo.com/jogo/', 'lukla', 812)),
    c = readChallenge(u.searchParams)!;
  assert.equal(c.mission.id, 'lukla');
  assert.equal(c.score, 812);
  assert.equal(readChallenge(new URLSearchParams('m=nada&p=5')), null);
  assert.equal(readChallenge(new URLSearchParams('m=lukla&p=99999'))!.score, 1000);
  assert.equal(readChallenge(new URLSearchParams('m=lukla&p=<b>'))!.score, 0);
  assert.equal(readChallenge(new URLSearchParams('m=lukla'))!.score, 0);
});
test('ids únicos, pistas certas e anéis acima do chão', () => {
  assert.equal(new Set(MISSIONS.map(m => m.id)).size, MISSIONS.length);
  assert.deepEqual([0, 500, 750, 900].map(starsOf), [0, 1, 2, 3]);
  for (const m of MISSIONS) {
    const d = relief(m.scene);
    assert.ok(d.def.airports[m.plan.airport]);
    for (const [x, z] of m.rings ?? [])
      for (let a = 0; a < 6.3; a += 0.5) {
        const g = d.terrain(x + Math.cos(a) * m.ringR!, z + Math.sin(a) * m.ringR!);
        assert.ok(m.ringY! - g > 20, `${m.id}: anel em ${x}, ${z} a ${(m.ringY! - g).toFixed(0)} m do chão`);
      }
  }
});

for (const id of SCENE_ORDER)
  test(`cenário ${id}: nenhum prédio na pista nem na rampa de pouso`, () => {
    const d = relief(id);
    for (const a of SCENES[id].airports) {
      const r = d.runways[a.runway];
      for (const end of a.land !== undefined ? [a.land] : ([0, 1] as const)) {
        const [x0, z0, el, s] = end ? [r.b[0], r.b[1], r.hb, 1] : [r.a[0], r.a[1], r.ha, -1];
        let worst = 1e9,
          at = 0;
        for (let t = -r.len; t < 1500; t += 4)
          for (let o = -18; o <= 18; o += 4) {
            const top = d.obstacle(x0 + r.dx * t * s - r.dz * o, z0 + r.dz * t * s + r.dx * o),
              room = (t < 0 ? 0 : el + 10 + t * 0.045) - top;
            if (t < 0 ? top > -Infinity : room < worst) ((worst = t < 0 ? -1 : room), (at = t));
          }
        assert.ok(worst > 2, `${a.name}, cabeceira ${end}: prédio a ${at} m, folga ${worst.toFixed(1)} m`);
      }
    }
  });

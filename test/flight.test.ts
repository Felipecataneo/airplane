// Valida o modelo contra desempenho publicado (tolerâncias largas: é um jogo, não um simulador certificado).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Flight, isa, G } from '../src/sim/flight.ts';
import { AIRCRAFT_ORDER, SPECS, type AircraftId } from '../src/sim/specs.ts';

const KT = 0.514444,
  flat = { height: () => 0, isWater: () => false, obstacle: () => -Infinity };
const mk = (id: AircraftId, h = 1000) => {
  const f = new Flight(SPECS[id], flat);
  f.pos.y = h;
  f.gearDown = f.s.gearFixed;
  return f;
};
const run = (f: Flight, t: number, cb?: () => void) => {
  for (let i = 0; i < t * 50; i++) {
    cb?.();
    f.update(0.02);
  }
};
const within = (v: number, a: number, b: number, what: string) => {
  console.log(`  ${what}: ${v.toFixed(1)}  [${a}..${b}]`);
  assert.ok(v >= a && v <= b, `${what} = ${v.toFixed(1)} fora de ${a}..${b}`);
};

test('ISA', () => {
  assert.ok(Math.abs(isa(0).rho - 1.225) < 1e-3);
  assert.ok(Math.abs(isa(11000).rho - 0.3639) < 2e-3);
});

const PERF: Record<
  AircraftId,
  { stall: [number, number]; vmax: [number, number, number]; climb: [number, number]; roll: [number, number] }
> = {
  //            estol pouso (KIAS)   vmax KTAS @ alt(m)        subida ft/min       corrida de decolagem (m)
  c172: { stall: [36, 48], vmax: [115, 135, 300], climb: [600, 950], roll: [180, 420] },
  a29: { stall: [70, 92], vmax: [280, 335, 3000], climb: [3000, 5200], roll: [200, 650] },
  e195: { stall: [88, 118], vmax: [440, 520, 10500], climb: [2000, 6500], roll: [800, 1700] },
  gripen: { stall: [95, 140], vmax: [1000, 1250, 11000], climb: [25000, 65000], roll: [250, 800] },
  // estol do F-22: sem valor público; só garante que fica bem abaixo da aproximação (140 kt)
  f22: { stall: [80, 125], vmax: [1120, 1300, 11000], climb: [45000, 80000], roll: [250, 800] },
};

for (const id of Object.keys(PERF) as AircraftId[]) {
  const P = PERF[id],
    s = SPECS[id];
  test(`${id}: voo trimado estável (assistido e direto)`, () => {
    for (const assist of [true, false]) {
      const f = mk(id);
      f.assist = assist;
      f.trimAt(s.cruise, 0.5);
      run(f, 40);
      assert.equal(f.crashed, null);
      within(Math.abs(f.pos.y - 1000), 0, assist ? 25 : 150, `${id} desvio de altitude ${assist ? 'assist' : 'direto'}`);
      within(Math.abs(f.bank * 57.3), 0, assist ? 1 : 25, 'inclinação');
    }
  });
  test(`${id}: velocidade de estol em configuração de pouso`, () => {
    const f = mk(id, 1500);
    f.gearDown = true;
    f.setFlaps(9);
    f.trimAt(s.vref, 0);
    f.ctl.throttle = 0;
    let vmin = 999;
    run(f, 60, () => {
      f.ctl.pitch = f.vel.y < 0 ? 1 : 0.2;
      if (f.nz > 0.93 && f.agl > 100) vmin = Math.min(vmin, f.ias);
    });
    within(vmin / KT, ...P.stall, `${id} Vs0 KIAS`);
  });
  if (id === 'c172')
    test('c172: estol a 1 g confere com o manual do 172N (50 kt sem flape, 44 com flape todo)', () => {
      const f = mk(id);
      within(f.vs1 / KT, 48, 53, 'Vs1');
      f.setFlaps(9);
      within(f.vs1 / KT, 42, 47, 'Vs0');
    });
  test(`${id}: buzina de estol avisa antes, e não na aproximação normal`, () => {
    const f = mk(id, 1500);
    f.gearDown = true;
    f.setFlaps(9);
    f.trimAt(s.vref, -0.05);
    assert.equal(f.stallWarning, false);
    if (s.fbw) return;
    f.ctl.throttle = 0;
    let v = 0;
    run(f, 40, () => {
      f.ctl.pitch = f.vel.y < 0 ? 0.6 : 0.1;
      if (!v && f.stallWarning) v = f.ias;
    });
    within(v / f.vs1, 1.02, 1.25, `${id} buzina / Vs`);
  });
  test(`${id}: velocidade máxima`, () => {
    const f = mk(id, P.vmax[2]);
    f.trimAt(s.cruise * (id === 'c172' ? 1 : 1.25), 0);
    f.ctl.throttle = 1;
    run(f, 320);
    within(f.tas / KT, P.vmax[0], P.vmax[1], `${id} Vmax KTAS`);
  });
  test(`${id}: razão de subida (excesso de potência ao nível do mar)`, () => {
    let best = 0;
    for (let V = s.vref; V < s.vne; V += 5) {
      const f = mk(id, 0),
        t = f.trimAt(V, 0);
      if (t.throttle > 0.999) continue;
      const { rho, a } = isa(0),
        W = s.mass * G,
        T = f.thrustAt(1, V, rho, V / a),
        D = f.thrustAt(t.throttle, V, rho, V / a);
      best = Math.max(best, (((T - D) * V) / W) * 196.85);
    }
    within(best, ...P.climb, `${id} subida ft/min`);
  });
  test(`${id}: manche todo para o lado logo após decolar não derruba o avião (assistida)`, () => {
    const f = new Flight(s, flat);
    f.setFlaps(1);
    f.flap = 1;
    f.placeOnGround(0, 0, 0);
    f.ctl.throttle = 1;
    while (f.ias < s.vr * 1.06 && f.time < 90) f.update(0.02);
    f.ctl.pitch = 0.5;
    while (f.agl < 30 && f.time < 120) {
      f.ctl.pitch = f.pitch < 0.17 ? 0.5 : 0;
      f.update(0.02);
    }
    f.ctl.pitch = 0;
    f.ctl.roll = 1;
    run(f, 1.5);
    f.ctl.roll = 0;
    let lo = 1e9;
    run(f, 12, () => {
      lo = Math.min(lo, f.agl);
    });
    assert.equal(f.crashed, null);
    within(lo, 15, 2000, `${id} altura mínima m`);
  });
  test(`${id}: meio manche basta para tirar o avião do chão (assistida)`, () => {
    const f = new Flight(s, flat);
    f.setFlaps(1);
    f.flap = 1;
    f.placeOnGround(0, 0, 0);
    f.ctl.throttle = 1;
    while (f.ias < s.vr && f.time < 90) f.update(0.02);
    const t0 = f.time;
    while (f.onGround && f.time < t0 + 20) {
      f.ctl.pitch = f.pitch < 0.17 ? 0.6 : 0;
      f.update(0.02);
    }
    assert.equal(f.crashed, null);
    within(f.time - t0, 0, 5, `${id} rotação s`);
  });
  test(`${id}: curva assistida mantém altitude`, () => {
    const f = mk(id, 1500);
    f.trimAt(s.cruise, 0);
    f.ctl.throttle = Math.min(1, f.ctl.throttle + 0.25);
    f.ctl.roll = 1;
    let t = 0;
    while (Math.abs(f.bank) < Math.min(s.bankHold, 1.05) && t++ < 500) f.update(0.02);
    f.ctl.roll = 0;
    let lo = 0;
    run(f, 25, () => {
      lo = Math.min(lo, f.pos.y - 1500);
    });
    within(Math.abs(f.bank * 57.3), 20, 85, 'inclinação retida');
    within(lo, s.gLimit[0] > 8 ? -60 : -35, 0, `${id} perda máxima de altura`);
    within(Math.abs(f.vel.y), 0, 2.5, 'vertical ao fim m/s');
  });
  test(`${id}: decolagem, curva e pouso sem quebrar`, () => {
    const f = new Flight(s, flat);
    f.setFlaps(1);
    f.placeOnGround(0, 0, 0);
    run(f, 2);
    assert.equal(f.crashed, null);
    within(f.vel.length(), 0, 0.1, 'parado no freio');
    f.ctl.throttle = 1;
    let roll = 0,
      drift = 0;
    run(f, 60, () => {
      if (f.ias > s.vr && f.agl < 300) f.ctl.pitch = f.pitch < 0.15 ? 0.6 : 0;
      if (f.onGround) {
        roll = -f.pos.z;
        drift = Math.abs(f.pos.x);
      }
    });
    assert.equal(f.crashed, null);
    within(roll, ...P.roll, `${id} corrida de decolagem m`);
    within(drift, 0, 8, 'desvio lateral na pista');
    assert.ok(f.agl > 50, 'deveria estar voando');
    f.ctl.pitch = 0;
    f.ctl.roll = 0.5;
    run(f, 1.5);
    f.ctl.roll = 0;
    run(f, 10);
    assert.ok(Math.abs(f.bank) > 0.1, 'deveria manter a curva');
    assert.equal(f.crashed, null);
    // aproximação de 3° com arredondamento simples
    const l = new Flight(s, flat);
    l.setFlaps(9);
    l.pos.set(0, 150, 0);
    l.trimAt(s.vref * 1.03, 0, (-3 * Math.PI) / 180);
    let rolled = false;
    run(l, 110, () => {
      const h = l.agl + Math.min(...s.gear.map(g => g.pos[1])),
        flare = s.vref * 0.16;
      const want = h > flare ? -Math.sin(0.052) * l.vel.length() : -0.5 - (h / flare) * 2.2;
      if (!l.onGround && !rolled) {
        l.ctl.pitch = Math.max(-0.4, Math.min(0.5, (want - l.vel.y) * 0.22));
        if (h < flare) l.ctl.throttle = 0;
      } else {
        rolled = true;
        l.ctl.throttle = 0;
        l.ctl.pitch = 0;
        l.ctl.brake = true;
      }
    });
    assert.equal(l.crashed, null);
    assert.ok(l.touchdown, 'deveria ter tocado');
    within(l.touchdown!.sink * 196.85, 0, 500, `${id} toque ft/min`);
    within(l.vel.length(), 0, 1, 'parou');
    within(-l.pos.z, 1000, 6000, 'distância total');
  });
}

test('f22: supercruzeiro, passa de Mach 1,5 sem pós-combustão; o Gripen não', () => {
  const top = (id: AircraftId) => {
    const f = mk(id, 12000);
    f.trimAt(480 * KT, 0);
    f.ctl.throttle = 0.88;
    f.vel.multiplyScalar((1.55 * 295) / f.vel.length());
    run(f, 400);
    return f.mach;
  };
  within(top('f22'), 1.5, 1.95, 'F-22 Mach seco');
  within(top('gripen'), 0.8, 1.4, 'Gripen Mach seco');
});
test('f22: pós-estol só no modo realista, e volta ao soltar o manche', () => {
  for (const assist of [true, false]) {
    const f = mk('f22', 4000);
    f.assist = assist;
    f.trimAt(220 * KT, 0);
    f.ctl.throttle = 1;
    f.ctl.pitch = 1;
    let a = 0,
      side = 0;
    run(f, 5, () => {
      a = Math.max(a, f.alpha * 57.3);
      side = Math.max(side, Math.abs(f.bank) * (Math.abs(f.pitch) < 1.2 ? 57.3 : 0));
    });
    within(a, assist ? 15 : 40, assist ? 29 : 65, `ângulo de ataque máx. (assistida ${assist})`);
    f.ctl.pitch = 0;
    run(f, 8);
    assert.equal(f.crashed, null);
    within(Math.abs(f.alpha * 57.3), 0, 28, 'ângulo de ataque depois de soltar');
  }
});

for (const id of ['gripen', 'f22'] as const)
  test(`${id}: chegar um pouco rápido não bate a cauda no arredondamento`, () => {
    const s = SPECS[id],
      gy = -s.gear[1].pos[1];
    for (const extra of [0, 5, 10])
      for (const k of [0.12, 0.16, 0.2]) {
        const l = new Flight(s, flat),
          v = s.vref + extra * KT;
        l.setFlaps(9);
        l.pos.set(0, 150, 0);
        l.trimAt(v, 0, -0.052);
        let down = false;
        run(l, 60, () => {
          const h = l.agl - gy,
            flare = v * k,
            want = h > flare ? -Math.sin(0.052) * l.vel.length() : -0.5 - (h / flare) * 2.2;
          if (!l.onGround && !down) {
            l.ctl.pitch = Math.max(-0.4, Math.min(0.5, (want - l.vel.y) * 0.22));
            if (h < flare) l.ctl.throttle = 0;
          } else {
            down = true;
            l.ctl.throttle = l.ctl.pitch = 0;
            l.ctl.brake = true;
          }
        });
        assert.equal(l.crashed, null, `vref+${extra}, arredondando a ${(v * k).toFixed(0)} m`);
      }
  });

test('pista de Lukla (527 m, descendo, a 2.845 m): todos decolam, menos o E195', () => {
  for (const id of AIRCRAFT_ORDER) {
    const s = SPECS[id],
      f = new Flight(s, { height: (_x, z) => 2845 + z * 0.118, isWater: () => false, obstacle: () => -Infinity });
    f.setFlaps(1);
    f.flap = 1;
    f.placeOnGround(0, 0, 0);
    f.ctl.throttle = 1;
    let d = 0;
    while (f.time < 60 && f.agl < 8 && !f.crashed) {
      f.ctl.pitch = f.ias > s.vr * 0.98 ? 0.35 : 0;
      f.update(0.02);
      if (f.onGround) d = -f.pos.z;
    }
    console.log(`  ${id}: ${d.toFixed(0)} m`);
    assert.equal(f.crashed, null);
    if (id === 'e195') assert.ok(d > 900);
    else assert.ok(d < 500, `${id} usou ${d} m`);
  }
});
test('corrida de decolagem informada no menu confere com a física', () => {
  for (const id of AIRCRAFT_ORDER) {
    const s = SPECS[id],
      f = new Flight(s, flat);
    f.setFlaps(1);
    f.flap = 1;
    f.placeOnGround(0, 0, 0);
    f.ctl.throttle = 1;
    let d = 0;
    while (f.time < 60 && f.agl < 8) {
      f.ctl.pitch = f.ias > s.vr * 0.98 ? 0.35 : 0;
      f.update(0.02);
      if (f.onGround) d = -f.pos.z;
    }
    within(d / s.run, 0.85, 1.15, `${id} corrida medida/informada`);
  }
});

test('movimento desenhado é uniforme em qualquer taxa de quadros', () => {
  for (const hz of [50, 60, 90, 120, 144]) {
    const f = mk('f22', 500);
    f.trimAt(200, 0, 0);
    const d: number[] = [];
    for (let i = 0; i < hz * 2; i++) {
      const z = f.viewPos.z;
      f.update(1 / hz);
      d.push(Math.abs(f.viewPos.z - z));
    }
    const v = d.slice(5),
      lo = Math.min(...v),
      hi = Math.max(...v);
    assert.ok((hi - lo) / hi < 0.02, `${hz} Hz: de ${lo.toFixed(3)} a ${hi.toFixed(3)} m por quadro`);
  }
});

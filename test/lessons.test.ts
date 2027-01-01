// Um aluno simulado cumpre cada instrução pelos mesmos comandos do jogador. Se ele não termina, a aula está mal escrita.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Flight } from '../src/sim/flight.ts';
import { SPECS } from '../src/sim/specs.ts';
import { advice, LESSONS, LessonRun, words } from '../src/lessons.ts';
import type { Strip } from '../src/start.ts';

const KT = 1.94384,
  cl = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const strip: Strip = { x: 0, z: 0, dx: 0, dz: -1, el: 55, len: 1820, width: 45 },
  world = { height: () => 55, isWater: () => false, obstacle: () => -Infinity };

function setup(id: string) {
  const def = LESSONS.find(l => l.id === id)!,
    f = new Flight(SPECS.c172, world);
  if (def.start === 'pista') {
    f.setFlaps(1);
    f.flap = 1;
    f.placeOnGround(0, -35, 0);
  } else if (def.start === 'final') {
    f.setFlaps(3);
    f.pos.set(0, 55 + 2900 * Math.tan((3.1 * Math.PI) / 180) + 3, 2600);
    f.trimAt(f.s.vref, 0, (-3.1 * Math.PI) / 180);
  } else {
    f.pos.set(0, def.alt!, 0);
    f.trimAt(95 / KT, 1);
  }
  return new LessonRun(def, f, strip, words('toque', false));
}
function student(c: LessonRun) {
  const f = c.f,
    k = f.ctl,
    a = c.approach();
  const bank = (b: number) => {
    k.roll = Math.abs(b - c.bank) < 2 ? 0 : cl((b - c.bank) * 0.05, -0.6, 0.6);
  };
  const vs = (v: number) => {
    k.pitch = Math.abs(v - c.vs) < 50 ? 0 : cl((v - c.vs) * 0.0012, -0.5, 0.5);
  };
  const speed = (v: number, base: number) => {
    k.throttle = cl(base + (v - c.kt) * 0.025, 0, 1);
  };
  const climb75 = () => {
    bank(0);
    vs(cl((c.kt - 72) * 120, 0, 780));
    k.throttle = 1;
  };
  const final = () => {
    bank(cl(a.turn * 1.5, -28, 28));
    vs(cl((-65 / KT) * Math.tan(0.054) * 196.85 - a.devP * 12, -900, 100));
    speed(65, 0.39);
  };
  const ring = (alt: number, v: number, base: number) => {
    const g = c.gates[c.gate] ?? c.gates.at(-1)!,
      e = Math.atan2(g.x - f.pos.x, -(g.z - f.pos.z)) - f.heading;
    bank(cl(Math.atan2(Math.sin(e), Math.cos(e)) * 90, -28, 28));
    vs(cl((alt - f.pos.y) * 20, -600, 600));
    speed(v, base);
  };
  k.brake = false;
  const act: Record<string, () => void> = {
    potencia: () => {
      k.throttle = 1;
    },
    corrida: () => {},
    roda: () => {
      k.pitch = f.pitch < 0.12 ? 0.35 : 0;
    },
    vy: climb75,
    sobe: () => {
      f.setFlaps(0);
      climb75();
    },
    nivela: () => {
      bank(0);
      vs(0);
    },
    cruzeiro: () => {
      vs(0);
      k.throttle = 0.6;
    },
    inclina: () => bank(30),
    mantem: () => {
      k.roll = k.pitch = 0;
    },
    sai: () => bank(0),
    fim: () => bank(0),
    proa: () => bank(Math.abs(c.off) < 10 ? 0 : c.off < 0 ? -28 : 15),
    volta: () => {
      bank(30);
      vs((c.alt0 - c.ft) * 4);
    },
    reduz: () => {
      k.throttle = 0.25;
    },
    segura: () => speed(70, 0.55),
    limpa: () => {
      k.throttle = 1;
      f.setFlaps(0);
      vs(0);
    },
    estola: () => {
      k.throttle = 0;
      k.pitch = 0.5;
      bank(0);
    },
    recupera: () => {
      k.pitch = c.vs > -900 ? -0.5 : 0;
      k.throttle = 1;
    },
    final,
    corte: () => {
      k.throttle = 0;
    },
    arredonda: () => {
      bank(0);
      vs(-60 - c.h * 45);
    },
    freia: () => {
      k.throttle = k.pitch = k.roll = 0;
      k.brake = true;
    },
    decola: () => {
      k.throttle = 1;
      k.pitch = c.kt > 55 && f.pitch < 0.15 ? 0.5 : 0;
    },
    vento: () => ring(900 / 3.28084, 90, 0.55),
    prepara: () => {
      f.setFlaps(2);
      ring(900 / 3.28084, 70, 0.4);
    },
    base: () => ring(c.gates[c.gate]?.y ?? 200, 70, 0.35),
    flape: () => {
      if (c.def.id === 'decolar') f.setFlaps(0);
      else if (c.def.id === 'lento') f.setFlaps(2);
      else {
        f.setFlaps(3);
        final();
      }
    },
  };
  assert.ok(act[c.step.id], `aluno não sabe "${c.step.id}"`);
  act[c.step.id]();
}

for (const l of LESSONS)
  test(`aula "${l.name}" pode ser concluída seguindo as instruções`, () => {
    const c = setup(l.id),
      log: string[] = [];
    let i = -1,
      tips = 0;
    for (let n = 0; n < 50 * 600 && !c.finished && !c.f.crashed; n++) {
      if (c.i !== i) {
        i = c.i;
        log.push(`${c.step.id}@${c.f.time.toFixed(0)}s ${c.kt.toFixed(0)}kt ${c.ft.toFixed(0)}ft`);
        if (i) c.f.ctl.pitch = c.f.ctl.roll = 0;
      }
      student(c);
      c.f.update(0.02);
      c.update(0.02);
      if (c.tip) tips++;
      assert.ok(!/undefined|NaN/.test(c.text + c.tip), c.text);
    }
    console.log(
      `  ${l.id}: ${c.f.time.toFixed(0)} s, correção na tela ${(tips / 50).toFixed(0)} s | ${log.join(' > ')}${c.finished ? ' | ' + c.summary() : ''}`,
    );
    assert.equal(c.f.crashed, null);
    assert.ok(c.finished, `parou em "${c.step.id}": ${c.tip}`);
    if (c.gates.length) assert.ok(c.hits >= c.gates.length - 1, `só ${c.hits} de ${c.gates.length} anéis`);
  });

test('instrutor corrige para o lado certo na final', () => {
  const at = (dx: number, dy: number, v: number) => {
    const c = setup('pouso');
    c.f.pos.x += dx;
    c.f.pos.y += dy;
    c.f.trimAt(v / KT, 0, (-3.1 * Math.PI) / 180);
    return c.step.coach!(c) ?? '';
  };
  assert.match(at(-200, 0, 65), /para a direita/);
  assert.match(at(200, 0, 65), /para a esquerda/);
  assert.match(at(0, 80, 65), /Alto/);
  assert.match(at(0, -80, 65), /Baixo/);
  assert.match(at(0, 0, 90), /Rápido/);
  assert.match(at(-200, 0, 52), /Lento/);
  assert.equal(at(0, 0, 66), '');
  // torto: está à direita do eixo, mas já voando muito para a esquerda. Tem de mandar virar à direita
  const c = setup('pouso');
  c.f.pos.x += 60;
  c.f.trimAt(65 / KT, -1, -0.05);
  assert.match(c.step.coach!(c) ?? '', /para a direita/);
});
test('eixo invertido troca puxar e empurrar', () => {
  assert.equal(words('toque', true)[0].pull, words('toque', false)[0].push);
});
test('quem puxa demais na decolagem é avisado antes de perder velocidade', () => {
  const c = setup('decolar'),
    k = c.f.ctl,
    tips = new Set<string>();
  let warned = 0;
  for (let n = 0; n < 50 * 40 && !warned; n++) {
    k.throttle = 1;
    k.pitch = c.kt > 55 && c.i >= 2 ? 0.55 : 0;
    c.f.update(0.02);
    c.update(0.02);
    if (c.tip) {
      tips.add(c.tip);
      warned = c.kt;
    }
  }
  assert.ok(warned > 50, `avisou a ${warned.toFixed(0)} kt: ${[...tips]}`);
  let low = 0;
  for (let n = 0; n < 50 * 20; n++) {
    k.pitch = n < 40 ? 0.55 : /cima/.test(c.tip ?? '') ? -0.35 : /baixo/.test(c.tip ?? '') ? 0.35 : 0;
    c.f.update(0.02);
    c.update(0.02);
  } // demora 0,8 s para reagir e então obedece
  assert.equal(c.f.crashed, null);
  assert.ok(c.kt > 62 && c.h > 40, `recuperou para ${c.kt.toFixed(0)} kt a ${c.h.toFixed(0)} m`);
  assert.ok(low > -200, `seguindo o instrutor, chegou a descer ${low.toFixed(0)} pés/min`);
});
test('explica o acidente por falta de velocidade', () => {
  const c = setup('pouso');
  c.f.ias = 20;
  c.f.crash('Impacto no solo: nariz');
  assert.match(advice(c.f), /velocidade/);
});

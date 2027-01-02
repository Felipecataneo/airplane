import '@fontsource/b612/latin-400.css';
import '@fontsource/b612/latin-700.css';
import '@fontsource/b612-mono/latin-400.css';
import '@fontsource/b612-mono/latin-700.css';
import './style.css';
import { CAMS, Game, type Setup } from './game.ts';
import type { StartId, WeatherId } from './start.ts';
import { AIRCRAFT_ORDER, SPECS, type AircraftId } from './sim/specs.ts';
import { TIMES, type TimeId } from './world/atmosphere.ts';
import { SCENE_ORDER, SCENES, type SceneId } from './world/scenes.ts';
import { advice, LESSONS, LessonRun, words, type Hint, type Lesson } from './lessons.ts';
import { challengeUrl, type Mission, MISSIONS, MissionRun, readChallenge, type Result, starsOf } from './missions.ts';
import { Input, type InputMode } from './ui/input.ts';
import { Hud } from './ui/hud.ts';
import { Perf } from './ui/perf.ts';
import { Sound } from './audio.ts';
import { canPrompt, canStore, download, install, installed, isApple, remove, saved, sceneBytes, startPwa } from './offline.ts';

const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
type State = 'menu' | 'loading' | 'fly' | 'pause' | 'end';
interface Prefs extends Setup {
  mode: InputMode;
  invert: boolean;
  sound: boolean;
  done: string[];
  best: Record<string, number>;
}
const DEF: Prefs = {
  aircraft: 'c172',
  scene: 'rio',
  airport: 0,
  time: 'manha',
  weather: 'nuvens',
  start: 'pista',
  assist: true,
  traffic: true,
  mode: 'toque',
  invert: false,
  sound: true,
  done: [],
  best: {},
};
const prefs: Prefs = { ...DEF, ...read() };
function read(): Partial<Prefs> {
  try {
    const p = JSON.parse(localStorage.getItem('aeroplano') ?? '{}');
    return p.aircraft in SPECS && p.scene in SCENES && p.time in TIMES ? p : {};
  } catch {
    return {};
  }
}
const save = () => {
  try {
    localStorage.setItem('aeroplano', JSON.stringify(prefs));
  } catch {
    /* modo privado */
  }
};

let state: State = 'menu',
  game: Game;
const input = new Input(),
  hud = new Hud($('#hud'), $('#map')),
  sound = new Sound();
/** voo em andamento: o escolhido no menu, o de uma aula ou o de uma missão */
let cur: Setup = prefs,
  lessonDef: Lesson | null = null,
  lesson: LessonRun | null = null,
  missionDef: Mission | null = null,
  mission: MissionRun | null = null;
/** pontos a bater, quando se chegou por um link de desafio */
let rival: { id: string; score: number } | null = null;
const setState = (s: State) => {
  state = s;
  document.body.dataset.state = s;
  $('#pause').hidden = s !== 'pause';
  $('#end').hidden = s !== 'end';
  $('#loading').hidden = s !== 'loading';
};

// ---------- interface ----------
function seg<T extends string | boolean | number>(label: string, get: () => T, opts: [T, string][], set: (v: T) => void): HTMLElement {
  const d = document.createElement('div'),
    sg = document.createElement('div'),
    sp = document.createElement('span');
  d.className = 'opt';
  sg.className = 'seg';
  sp.textContent = label;
  sg.setAttribute('role', 'radiogroup');
  sg.setAttribute('aria-label', label);
  const paint = () => [...sg.children].forEach((b, i) => b.setAttribute('aria-checked', String(opts[i][0] === get())));
  for (const [v, t] of opts) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = t;
    b.setAttribute('role', 'radio');
    b.onclick = async () => {
      await set(v);
      save();
      paint();
    };
    sg.append(b);
  }
  paint();
  d.append(sp, sg);
  return d;
}
const optMode = () =>
  seg(
    'Comando',
    () => prefs.mode,
    [
      ['toque', 'Manche na tela'],
      ['inclinar', 'Inclinar o celular'],
    ],
    async v => {
      if (v === 'inclinar' && !(await input.enableTilt())) {
        toast('Este aparelho não liberou o sensor de movimento.');
        v = 'toque';
      }
      prefs.mode = input.mode = v;
    },
  );
const optAssist = () =>
  seg(
    'Pilotagem',
    () => prefs.assist,
    [
      [true, 'Assistida'],
      [false, 'Realista'],
    ],
    v => {
      prefs.assist = v;
      if (game.flight) game.flight.assist = v;
      paintSys();
    },
  );
function paintMenu() {
  const s = SPECS[prefs.aircraft],
    sc = SCENES[prefs.scene];
  $('#school-open').textContent = prefs.done.length ? `Escola ${prefs.done.length}/${LESSONS.length}` : 'Aprender';
  document.body.dataset.plane = s.id;
  $('#p-role').textContent = s.role;
  $('#p-name').textContent = s.name;
  $('#p-blurb').textContent = s.blurb;
  $('#p-spec').innerHTML = [
    ['Máxima', s.topSpeed],
    ['Decola a', `${Math.round(s.vr / 0.5144)} kt`],
    ['Peso', s.mass >= 10000 ? `${(s.mass / 1000).toLocaleString('pt-BR')} t` : `${s.mass.toLocaleString('pt-BR')} kg`],
  ]
    .map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`)
    .join('');
  document
    .querySelectorAll('#p-list button')
    .forEach((b, i) => b.setAttribute('aria-checked', String(AIRCRAFT_ORDER[i] === prefs.aircraft)));
  document.querySelectorAll('#scenes button').forEach((b, i) => b.setAttribute('aria-checked', String(SCENE_ORDER[i] === prefs.scene)));
  $('#s-blurb').textContent = sc.blurb;
  const o = $('#opts');
  o.replaceChildren(
    seg<StartId>(
      'Começar',
      () => prefs.start,
      [
        ['pista', 'Na pista'],
        ['final', 'Pousando'],
        ['ar', 'No ar'],
      ],
      v => {
        prefs.start = v;
        paintWarn();
      },
    ),
    ...(sc.airports.length > 1
      ? [
          seg(
            'Aeroporto',
            () => prefs.airport,
            sc.airports.map((a, i) => [i, a.name] as [number, string]),
            v => {
              prefs.airport = v;
              paintWarn();
            },
          ),
        ]
      : []),
    seg<TimeId>(
      'Luz',
      () => prefs.time,
      (Object.keys(TIMES) as TimeId[]).map(t => [t, TIMES[t].name]),
      v => {
        prefs.time = v;
        game.showPreview(prefs.aircraft, v, prefs.scene);
      },
    ),
    seg<WeatherId>(
      'Tempo',
      () => prefs.weather,
      [
        ['limpo', 'Limpo'],
        ['nuvens', 'Nuvens'],
        ['vento', 'Turbulento'],
      ],
      v => {
        prefs.weather = v;
      },
    ),
    seg(
      'Tráfego',
      () => prefs.traffic,
      [
        [true, 'Com outros aviões'],
        [false, 'Céu vazio'],
      ],
      v => {
        prefs.traffic = v;
      },
    ),
    optAssist(),
    optMode(),
  );
  paintWarn();
}
/** Avisa quando a pista não dá para o avião escolhido. */
function paintWarn() {
  const s = SPECS[prefs.aircraft],
    sc = SCENES[prefs.scene],
    ap = sc.airports[prefs.airport] ?? sc.airports[0],
    r = sc.runways[ap.runway],
    len = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]);
  const need = s.run * (1 + ap.elev / 5000) * (ap.land === undefined ? 1 : 0.75) + 60,
    w = $('#warn');
  w.hidden = prefs.start === 'ar' || need < len;
  w.textContent = `O ${s.name} precisa de uns ${(Math.ceil(need / 50) * 50).toLocaleString('pt-BR')} m de pista; ${ap.name} tem ${Math.round(len).toLocaleString('pt-BR')} m.`;
}
function buildMenu() {
  const short: Record<AircraftId, string> = { c172: 'Cessna', a29: 'Super Tucano', e195: 'E195', gripen: 'Gripen', f22: 'F-22' };
  for (const id of AIRCRAFT_ORDER) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = short[id];
    b.setAttribute('role', 'radio');
    b.onclick = () => {
      prefs.aircraft = id;
      save();
      paintMenu();
      game.showPreview(id, prefs.time, prefs.scene);
    };
    $('#p-list').append(b);
  }
  for (const id of SCENE_ORDER) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.style.backgroundImage = `url(${import.meta.env.BASE_URL}scenes/${id}/thumb.webp)`;
    b.innerHTML = `<span>${SCENES[id].name}</span>`;
    b.onclick = () => {
      prefs.scene = id as SceneId;
      prefs.airport = 0;
      save();
      paintMenu();
      game.showPreview(prefs.aircraft, prefs.time, id);
    };
    $('#scenes').append(b);
  }
  $('#about-open').onclick = () => $<HTMLDialogElement>('#about').showModal();
  $('#go').onclick = () => void fly();
  $('#school-open').onclick = openSchool;
  $('#mission-open').onclick = openMissions;
  $('#e-share').onclick = () => void share();
  $('#app-open').onclick = openApp;
  $('#p-opts').replaceChildren(
    optMode(),
    optAssist(),
    seg(
      'Eixo vertical',
      () => prefs.invert,
      [
        [false, 'Puxar sobe'],
        [true, 'Puxar desce'],
      ],
      v => {
        prefs.invert = input.invert = v;
      },
    ),
    seg(
      'Som',
      () => prefs.sound,
      [
        [true, 'Ligado'],
        [false, 'Mudo'],
      ],
      v => {
        prefs.sound = v;
        sound.muted = !v;
      },
    ),
  );
}

let tipT = 0;
function toast(s: string, sec = 5) {
  const t = $('#tip');
  t.textContent = s;
  t.classList.add('show');
  tipT = sec;
  if (state === 'menu') {
    t.style.display = 'block';
    setTimeout(() => {
      t.style.display = '';
      t.classList.remove('show');
    }, 3500);
  }
}
const kt = (v: number) => Math.round(v / 0.514444 / 5) * 5;

function openSchool() {
  const next = LESSONS.find(l => !prefs.done.includes(l.id));
  $('#lessons').replaceChildren(
    ...LESSONS.map((l, i) => {
      const li = document.createElement('li'),
        b = document.createElement('button'),
        ok = prefs.done.includes(l.id);
      b.type = 'button';
      b.className = ok ? 'ok' : l === next ? 'now' : '';
      b.innerHTML = `<i>${ok ? '✓' : i + 1}</i><b>${l.name}</b><span>${l.about}</span>`;
      b.onclick = () => {
        $<HTMLDialogElement>('#school').close();
        void fly(l);
      };
      li.append(b);
      return li;
    }),
  );
  $<HTMLDialogElement>('#school').showModal();
}
const stars = (n: number) => `<i aria-label="${n} de 3 estrelas">${'★'.repeat(n)}<s>${'★'.repeat(3 - n)}</s></i>`,
  pts = (n: number) => `${n.toLocaleString('pt-BR')} pontos`;
function openMissions() {
  $('#m-list').replaceChildren(
    ...MISSIONS.map(m => {
      const li = document.createElement('li'),
        b = document.createElement('button'),
        top = prefs.best[m.id];
      b.type = 'button';
      b.style.backgroundImage = `linear-gradient(90deg, rgba(16, 27, 33, .92) 45%, rgba(16, 27, 33, .5)), url(${import.meta.env.BASE_URL}scenes/${m.scene}/thumb.webp)`;
      b.innerHTML = `<b>${m.name}</b><span>${m.about}</span><em>${top === undefined ? 'Ainda não voada' : `${stars(starsOf(top))} ${pts(top)}`}</em>`;
      b.onclick = () => {
        $<HTMLDialogElement>('#missions').close();
        void fly(null, m);
      };
      li.append(b);
      return li;
    }),
  );
  $<HTMLDialogElement>('#missions').showModal();
}
function missionDone(r: Result) {
  const m = missionDef!,
    old = prefs.best[m.id],
    record = r.score > (old ?? 0);
  if (record) {
    prefs.best = { ...prefs.best, [m.id]: r.score };
    save();
  }
  sound.chime();
  const won =
    rival?.id === m.id
      ? r.score > rival.score
        ? `Desafio vencido: eram ${pts(rival.score)}. `
        : `O desafio era ${pts(rival.score)}: ${r.score === rival.score ? 'empate' : `faltaram ${(rival.score + 1 - r.score).toLocaleString('pt-BR')}`}. `
      : '';
  showEnd(
    m.name,
    won +
      (record
        ? old === undefined
          ? 'Primeira marca registrada. '
          : `Recorde! O anterior era ${pts(old)}. `
        : old !== undefined
          ? `Seu recorde continua em ${pts(old)}. `
          : '') +
      r.note,
    false,
    r,
  );
}
async function share() {
  const m = missionDef,
    r = mission?.result;
  if (!m || !r) return;
  const url = challengeUrl(location.origin + location.pathname, m.id, r.score),
    text = `Fiz ${pts(r.score)} na missão “${m.name}” do Aeroplano. Consegue mais?`,
    b = $('#e-share');
  try {
    if (navigator.share) await navigator.share({ text, url });
    else {
      await navigator.clipboard.writeText(`${text} ${url}`);
      b.textContent = 'Link copiado';
      setTimeout(() => {
        b.textContent = 'Desafiar alguém';
      }, 2500);
    }
  } catch (e) {
    if ((e as Error).name !== 'AbortError') {
      $('#e-text').textContent = url;
    }
  }
}
function openDare(c: { mission: Mission; score: number }) {
  const m = c.mission;
  rival = c.score ? { id: m.id, score: c.score } : null;
  $('#d-title').textContent = c.score ? `Desafio: passe de ${pts(c.score)}` : m.name;
  $('#d-text').textContent = `${m.name}. ${m.about}`;
  $('#d-go').onclick = () => void fly(null, m);
  $<HTMLDialogElement>('#dare').showModal();
}
const mb = (n: number) => `${(n / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: n < 1e7 ? 1 : 0 })} MB`;
let busy = false;
function paintInstall() {
  const done = installed();
  $('#app-install').hidden = done;
  $('#app-go').hidden = !canPrompt();
  $('#app-how').textContent = canPrompt()
    ? 'Abre em tela cheia, sem a barra do navegador.'
    : isApple()
      ? 'No Safari, toque em Compartilhar e depois em Adicionar à Tela de Início. Assim o jogo abre em tela cheia.'
      : 'No menu do navegador, escolha Instalar app ou Adicionar à tela inicial. Assim o jogo abre em tela cheia.';
}
async function paintScenes() {
  const ok = canStore();
  $('#app-off').hidden = $('#app-all').hidden = !ok;
  $('#app-no').hidden = ok;
  if (!ok) return;
  const have = await Promise.all(SCENE_ORDER.map(saved)),
    left = SCENE_ORDER.filter((_, i) => !have[i]);
  $('#app-scenes').replaceChildren(
    ...SCENE_ORDER.map((id, i) => {
      const li = document.createElement('li'),
        n = document.createElement('b'),
        z = document.createElement('span'),
        b = document.createElement('button');
      li.dataset.id = id;
      n.textContent = SCENES[id].name;
      z.textContent = have[i] ? `${mb(sceneBytes(id))}, guardado` : mb(sceneBytes(id));
      b.type = 'button';
      b.textContent = have[i] ? 'Apagar' : 'Baixar';
      b.setAttribute('aria-label', `${b.textContent} ${SCENES[id].name}`);
      b.onclick = async () => {
        if (busy) return;
        if (have[i]) {
          await remove(id);
          void paintScenes();
        } else void fetchScenes([id]);
      };
      li.append(n, z, b);
      return li;
    }),
  );
  const a = $<HTMLButtonElement>('#app-all');
  a.hidden = !left.length;
  a.textContent = `Baixar ${left.length === SCENE_ORDER.length ? 'todos' : 'os que faltam'} (${mb(left.reduce((s, id) => s + sceneBytes(id), 0))})`;
  a.onclick = () => void fetchScenes(left);
}
async function fetchScenes(ids: SceneId[]) {
  if (busy) return;
  busy = true;
  $('#app').toggleAttribute('data-busy', true);
  $('#app-msg').textContent = '';
  try {
    for (const id of ids) {
      const z = $(`#app-scenes [data-id=${id}] span`);
      await download(id, f => {
        z.textContent = `${Math.round(f * 100)}%`;
      });
      z.textContent = `${mb(sceneBytes(id))}, guardado`;
    }
    await paintScenes();
  } catch (e) {
    console.warn(e);
    await paintScenes();
    $('#app-msg').textContent = navigator.onLine
      ? 'O download parou. Pode faltar espaço no aparelho.'
      : 'Sem internet. O que já foi baixado continua guardado.';
  } finally {
    busy = false;
    $('#app').removeAttribute('data-busy');
  }
}
function openApp() {
  paintInstall();
  void paintScenes();
  $('#app-go').onclick = async () => {
    await install();
    paintInstall();
  };
  $<HTMLDialogElement>('#app').showModal();
}
async function fly(l: Lesson | null = null, m: Mission | null = null) {
  sound.unlock();
  lessonDef = l;
  missionDef = m;
  cur = m
    ? { ...m.plan, scene: m.scene, time: m.time, traffic: false, assist: prefs.assist }
    : l
      ? {
          aircraft: 'c172',
          scene: 'noronha',
          airport: 0,
          time: 'manha',
          weather: 'limpo',
          start: l.start,
          assist: true,
          traffic: false,
          alt: l.alt,
        }
      : prefs;
  if (l) game.cam = 'externa';
  document.body.dataset.plane = cur.aircraft;
  // tela cheia e paisagem onde o navegador permite (Android); no iPhone, só pelo atalho na tela de início
  if (game.mobile) {
    try {
      await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' });
      await (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape');
    } catch {
      /* não suportado */
    }
  }
  const s = SPECS[cur.aircraft],
    c = SCENES[cur.scene];
  $('#l-title').textContent = m ? m.name : l ? `Aula ${LESSONS.indexOf(l) + 1}: ${l.name}` : `${s.name}, ${c.name}`;
  $('#l-tip').textContent = m
    ? `${m.about} ${m.goal}.`
    : l
      ? l.about
      : {
          pista:
            prefs.mode === 'inclinar'
              ? `Segure o celular como for confortável: essa posição vira o centro. Na pista, gire para os lados para dirigir. Perto de ${kt(s.vr)} nós, incline a tela para você.`
              : `Motor a 100%. Perto de ${kt(s.vr)} nós, puxe o manche de leve e deixe o avião subir.`,
          final: `Mantenha cerca de ${kt(s.vref)} nós apontando para a cabeceira. Duas luzes brancas e duas vermelhas ao lado da pista: rampa certa.`,
          ar: 'Arraste a tela para olhar em volta. Com dois dedos, aproxime ou afaste a câmera.',
        }[cur.start];
  const bar = $('#bar i');
  bar.style.transform = 'scaleX(0)';
  setState('loading');
  const fl = game.flight;
  if (fl) sound.stop();
  try {
    sound.muted = !prefs.sound;
    await game.load({ ...cur }, f => {
      bar.style.transform = `scaleX(${f})`;
    });
    begin();
    wake();
  } catch (e) {
    console.error(e);
    setState('menu');
    game.showPreview(prefs.aircraft, prefs.time, prefs.scene);
    toast(
      navigator.onLine
        ? 'Não foi possível baixar o cenário. Tente de novo.'
        : 'Sem internet, e este cenário ainda não está guardado no aparelho.',
    );
  }
}
let stopped = false;
function begin() {
  const f = game.flight!;
  input.mode = prefs.mode;
  input.invert = prefs.invert;
  input.reset(f.ctl.throttle);
  stopped = false;
  paintSys();
  sound.start(f);
  setState('fly');
  hud.resize();
  lesson =
    lessonDef &&
    new LessonRun(
      lessonDef,
      f,
      game.strip(),
      words(input.padOn ? 'controle' : prefs.mode === 'inclinar' ? 'inclinar' : game.mobile ? 'toque' : 'teclado', prefs.invert),
    );
  game.setGates(lesson?.gates ?? []);
  game.markGate(0);
  document.body.toggleAttribute('data-lesson', !!lesson);
  shown = '';
  $('#coach').hidden = !lesson;
  hint(null);
  paintCoach();
  mission = missionDef && new MissionRun(missionDef, f, game.strip());
  if (mission?.gates.length) {
    game.setGates(mission.gates);
    game.markGate(0);
  }
  if (mission) toast(mission.def.goal, 9);
  else if (!lesson)
    toast(
      prefs.start === 'pista'
        ? `Leve a potência a 100% e puxe o manche aos ${kt(f.s.vr)} kt`
        : prefs.start === 'final'
          ? `Pista à frente. Mantenha ${kt(f.s.vref)} kt até cruzar a cabeceira`
          : 'Voo livre',
      7,
    );
}

// ---------- instrutor ----------
let shown = '';
const HINT_EL = { throttle: '#throttle', stick: '#stick', flaps: '#flaps', brake: '#brake' };
function hint(h: Hint | null) {
  document.querySelectorAll('.hint').forEach(e => {
    e.classList.remove('hint');
    e.removeAttribute('data-dir');
  });
  if (!h || (h.el === 'stick' && prefs.mode === 'inclinar')) return;
  const e = $(HINT_EL[h.el]);
  let d = h.dir;
  if (h.el === 'stick' && prefs.invert) d = d === 'up' ? 'down' : d === 'down' ? 'up' : d;
  e.classList.add('hint');
  if (d) e.dataset.dir = d;
}
function paintCoach() {
  const l = lesson;
  if (!l) return;
  $('#coach').classList.toggle('brief', !!l.tip && l.t > 7);
  const k = `${l.i}|${l.tip ?? ''}`;
  if (k === shown) return;
  const fresh = shown.split('|')[0] !== String(l.i),
    first = !shown;
  shown = k;
  if (fresh) {
    $('#c-step').textContent = `${l.i + 1} de ${l.def.steps.length}`;
    $('#c-text').textContent = l.text;
    hint(l.step.hint ?? null);
    if (!first) {
      sound.chime();
      const c = $('#coach');
      c.classList.remove('step');
      void c.offsetWidth;
      c.classList.add('step');
    }
  }
  $('#c-tip').textContent = l.tip ?? '';
}
function lessonDone() {
  const l = lesson!;
  if (!prefs.done.includes(l.def.id)) {
    prefs.done = [...prefs.done, l.def.id];
    save();
  }
  hint(null);
  sound.chime();
  showEnd('Aula concluída', l.summary(), true);
}
function showEnd(title: string, text: string, ok = false, r: Result | null = null) {
  const sc = $('#e-score'),
    li = $('#e-lines');
  sc.hidden = li.hidden = $('#e-share').hidden = !r;
  $('#end').toggleAttribute('data-score', !!r);
  if (r) {
    sc.innerHTML = `<b>${r.score.toLocaleString('pt-BR')}</b> ${stars(r.stars)}`;
    li.innerHTML = r.lines.map(q => `<div><dt>${q.name}</dt><dd>${q.detail}</dd><dd>${q.pts}<small>/${q.max}</small></dd></div>`).join('');
  }
  const next = ok && lessonDef ? LESSONS[LESSONS.indexOf(lessonDef) + 1] : undefined;
  $('#e-title').textContent = title;
  $('#e-text').textContent = text;
  $('#e-next').hidden = !next;
  if (next) $('#e-next').textContent = `Próxima: ${next.name}`;
  const a = $('#e-again');
  a.textContent = ok ? 'Repetir aula' : r ? 'Voar de novo' : 'Tentar de novo';
  a.classList.toggle('main', !next);
  setState('end');
}

let lock: { release(): Promise<void> } | null = null;
async function wake() {
  try {
    lock =
      (await (navigator as unknown as { wakeLock?: { request(t: string): Promise<typeof lock> } }).wakeLock?.request('screen')) ?? null;
  } catch {
    /* ok */
  }
}
function toMenu() {
  sound.stop();
  lesson = lessonDef = mission = missionDef = rival = null;
  $('#coach').hidden = true;
  hint(null);
  document.body.removeAttribute('data-lesson');
  game.setGates([]);
  void lock?.release();
  setState('menu');
  paintMenu();
  game.camera.clearViewOffset();
  game.showPreview(prefs.aircraft, prefs.time, prefs.scene);
}

const CAM_NAME = { externa: 'Externa', cabine: 'Cabine', asa: 'Asa', torre: 'Solo' };
function paintSys() {
  const f = game.flight;
  if (!f) return;
  const g = $('#gear');
  g.hidden = f.s.gearFixed;
  g.dataset.s = f.gear > 0.99 ? 'dn' : f.gear < 0.01 ? 'up' : 'mv';
  g.querySelector('b')!.textContent = f.gear > 0.99 ? 'BAIXO' : f.gear < 0.01 ? 'CIMA' : '···';
  $('#flap-v').textContent = f.flapStep.label;
  $('#trim').hidden = f.assist || f.s.fbw;
  $('#trim-v').textContent = `${f.ctl.trim >= 0 ? '+' : '−'}${Math.abs(f.ctl.trim * 100).toFixed(0)}`;
  $('#brake b').textContent = f.onGround ? 'RODAS' : f.s.brakeCD ? 'AERO' : '·';
  $('#cam-v').textContent = CAM_NAME[game.cam];
  document.body.dataset.cam = game.cam;
}
input.onAction = a => {
  const f = game?.flight;
  if (a === 'menu') return toMenu();
  if (!f || state === 'menu' || state === 'loading') return;
  if (a === 'pause') {
    if (state === 'fly') setState('pause');
    else if (state === 'pause') {
      input.calibrate();
      setState('fly');
    }
  } else if (a === 'next') {
    const n = lessonDef && LESSONS[LESSONS.indexOf(lessonDef) + 1];
    if (n) void fly(n);
  } else if (a === 'restart') {
    game.reset();
    begin();
  } else if (state === 'fly') {
    if (a === 'flap+') f.setFlaps(f.flapIndex + 1);
    if (a === 'flap-') f.setFlaps(f.flapIndex - 1);
    if (a === 'gear') {
      if (f.onGround) toast('O trem só recolhe em voo', 2);
      f.toggleGear();
    }
    if (a === 'trim+') f.ctl.trim = Math.min(1, f.ctl.trim + 0.02);
    if (a === 'trim-') f.ctl.trim = Math.max(-1, f.ctl.trim - 0.02);
    if (a === 'camera') {
      game.cam = CAMS[(CAMS.indexOf(game.cam) + 1) % CAMS.length];
      input.look.yaw = input.look.pitch = 0;
      input.look.zoom = 1;
    }
  }
  paintSys();
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state === 'fly') setState('pause');
});
for (const e of ['gesturestart', 'contextmenu', 'dblclick']) document.addEventListener(e, v => v.preventDefault());

function landed() {
  const f = game.flight!,
    t = f.touchdown!,
    d = game.data!,
    r = d.runwayAt(f.pos.x, f.pos.z, 4),
    v = Math.round((t.sink * 196.85) / 10) * 10;
  stopped = true;
  const q = v < 130 ? 'Pouso macio' : v < 300 ? 'Bom pouso' : v < 500 ? 'Pouso firme' : 'Pouso duro';
  const off = r ? Math.abs((f.pos.x - r.a[0]) * -r.dz + (f.pos.z - r.a[1]) * r.dx) : 0;
  toast(r ? `${q}: ${v} pés/min, parou a ${off.toFixed(0)} m do eixo da pista` : `${q}: ${v} pés/min, fora da pista`, 9);
}

// ---------- laço ----------
let perf: Perf | null = null;
let last = 0,
  n = 0,
  endT = 0;
const drag = { yaw: 0, pitch: 0 };
function loop(now: number) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000 || 0.016);
  last = now;
  n++;
  if (state === 'menu' || state === 'loading') perf?.restart();
  if (state === 'menu') {
    drag.yaw = input.look.yaw;
    drag.pitch = input.look.pitch;
    const box = (s: string) => $(s).getBoundingClientRect(),
      plan = box('#plan'),
      port = plan.top > innerHeight * 0.3;
    game.renderPreview(
      dt,
      { x0: 8, y0: box('#p-spec').bottom + 6, x1: port ? innerWidth - 8 : plan.left - 8, y1: box('#p-list').top - 6 },
      drag.yaw,
      drag.pitch,
    );
    return;
  }
  const f = game.flight;
  if (state === 'loading' || !f) return;
  input.poll(dt, state === 'fly');
  if (game.flight !== f) return;
  const paused = state === 'pause' || (state === 'end' && !f.crashed),
    t0 = performance.now();
  if (!paused) input.apply(f, dt);
  game.update(dt, paused, input.look);
  perf?.frame(now, performance.now() - t0, game);
  sound.update(f, game.cam === 'cabine', paused);
  if (lesson && state === 'fly') {
    const g = lesson.gate;
    lesson.update(dt);
    if (g !== lesson.gate) {
      game.markGate(lesson.gate);
      sound.chime();
    }
    if (lesson.finished) lessonDone();
    else if (!f.crashed) paintCoach();
  }
  if (mission && state === 'fly') {
    const g = mission.gate,
      h = mission.hits;
    mission.update(dt);
    if (g !== mission.gate) game.markGate(mission.gate);
    if (h !== mission.hits) sound.chime();
    if (mission.news) {
      toast(mission.news, mission.def.kind === 'aneis' ? 2 : 9);
      mission.news = null;
    }
    if (mission.result) missionDone(mission.result);
  }
  const near = (game.traffic?.contacts ?? []).slice(0, 3).map(c => ({ ...c, at: game.project(c.x, c.y, c.z) }));
  const gt = state === 'fly' ? (lesson?.gates[lesson.gate] ?? mission?.gates[mission.gate]) : undefined;
  hud.draw(f, {
    near,
    traffic: !!game.traffic?.alert,
    bug: lesson?.target,
    mark: gt && { ...game.project(gt.x, gt.y, gt.z), dist: f.pos.distanceTo(gt) },
    cockpit: game.cam === 'cabine',
    panel: game.panel && !lesson,
    analog: !!game.model?.cockpit,
    fovPx: innerHeight / 2 / Math.tan((game.camera.fov * Math.PI) / 360),
    lookYaw: input.look.yaw,
    lookPitch: input.look.pitch,
  });
  if (n % 3 === 0) hud.drawMap(f, game.data!, game.traffic?.contacts ?? []);
  if (n % 6 === 0) paintSys();
  if (tipT > 0 && !paused && (tipT -= dt) <= 0) $('#tip').classList.remove('show');
  if (!lesson && !mission && f.onGround && f.touchdown && !stopped && f.vel.length() < 0.6) landed();
  if (f.onGround === false && f.agl > 60) stopped = false;
  if (f.crashed && state === 'fly') {
    endT += dt;
    if (endT > 1.1) {
      endT = 0;
      showEnd(
        f.crashed,
        `${advice(f)} No impacto: ${Math.round(f.ias / 0.5144)} nós, descendo a ${Math.max(0, Math.round(-f.vel.y * 196.85))} pés por minuto.`,
      );
    }
  } else if (!f.crashed) endT = 0;
}

async function boot() {
  await Promise.all(
    ['400 16px B612', '700 16px B612', '400 16px "B612 Mono"', '700 16px "B612 Mono"'].map(f => document.fonts.load(f)),
  ).catch(() => {});
  try {
    game = new Game($('#view'));
  } catch {
    document.body.innerHTML = '<p style="padding:24px">Este navegador não oferece WebGL 2, necessário para o simulador.</p>';
    return;
  }
  buildMenu();
  paintMenu();
  startPwa(paintInstall);
  document.querySelector('#scenes [aria-checked=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  hud.resize();
  addEventListener('resize', () => hud.resize());
  game.showPreview(prefs.aircraft, prefs.time, prefs.scene);
  requestAnimationFrame(loop);
  // link de desafio: /?m=lukla&p=812. Some do endereço para não reaparecer a cada visita
  const dare = readChallenge(new URLSearchParams(location.search));
  if (dare && !new URLSearchParams(location.search).has('fly')) {
    history.replaceState(null, '', location.pathname);
    openDare(dare);
  }
  // modo de teste: /?fly&aircraft=gripen&scene=alps&start=ar&time=tarde
  const q = new URLSearchParams(location.search);
  if (q.has('fly')) {
    for (const k of ['aircraft', 'scene', 'start', 'time', 'weather'] as const)
      if (q.get(k)) (prefs as unknown as Record<string, string>)[k] = q.get(k)!;
    if (q.get('airport')) prefs.airport = +q.get('airport')!;
    if (q.get('cam')) game.cam = q.get('cam') as typeof game.cam;
    paintMenu();
    if (dare?.score) rival = { id: dare.mission.id, score: dare.score };
    void fly(null, dare?.mission ?? null);
  }
  if (q.has('debug')) {
    perf = new Perf();
    document.body.append(perf.el);
  }
  if (import.meta.env.DEV || q.has('debug'))
    (window as unknown as Record<string, unknown>).__g = {
      game,
      input,
      prefs,
      state: () => state,
      lesson: () => lesson,
      mission: () => mission,
      done: missionDone,
    };
}
void boot();

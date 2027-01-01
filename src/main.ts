import '@fontsource/b612/latin-400.css'; import '@fontsource/b612/latin-700.css'; import '@fontsource/b612-mono/latin-400.css'; import '@fontsource/b612-mono/latin-700.css';
import './style.css';
import { CAMS, Game, type Setup, type StartId, type WeatherId } from './game.ts';
import { AIRCRAFT_ORDER, SPECS, type AircraftId } from './sim/specs.ts';
import { TIMES, type TimeId } from './world/atmosphere.ts';
import { SCENE_ORDER, SCENES, type SceneId } from './world/scenes.ts';
import { Input, type InputMode } from './ui/input.ts';
import { Hud } from './ui/hud.ts';
import { Sound } from './audio.ts';

const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
type State = 'menu' | 'loading' | 'fly' | 'pause' | 'end';
interface Prefs extends Setup { mode: InputMode; invert: boolean; sound: boolean }
const DEF: Prefs = { aircraft: 'c172', scene: 'rio', airport: 0, time: 'manha', weather: 'nuvens', start: 'pista', assist: true, mode: 'toque', invert: false, sound: true };
const prefs: Prefs = { ...DEF, ...read() };
function read(): Partial<Prefs> { try { const p = JSON.parse(localStorage.getItem('aeroplano') ?? '{}'); return p.aircraft in SPECS && p.scene in SCENES && p.time in TIMES ? p : {}; } catch { return {}; } }
const save = () => { try { localStorage.setItem('aeroplano', JSON.stringify(prefs)); } catch { /* modo privado */ } };

let state: State = 'menu', game: Game; const input = new Input(), hud = new Hud($('#hud'), $('#map')), sound = new Sound();
const setState = (s: State) => { state = s; document.body.dataset.state = s; $('#pause').hidden = s !== 'pause'; $('#end').hidden = s !== 'end'; $('#loading').hidden = s !== 'loading'; };

// ---------- interface ----------
function seg<T extends string | boolean | number>(label: string, get: () => T, opts: [T, string][], set: (v: T) => void): HTMLElement {
  const d = document.createElement('div'), sg = document.createElement('div'), sp = document.createElement('span'); d.className = 'opt'; sg.className = 'seg'; sp.textContent = label; sg.setAttribute('role', 'radiogroup'); sg.setAttribute('aria-label', label);
  const paint = () => [...sg.children].forEach((b, i) => b.setAttribute('aria-checked', String(opts[i][0] === get())));
  for (const [v, t] of opts) { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; b.setAttribute('role', 'radio'); b.onclick = async () => { await set(v); save(); paint(); }; sg.append(b); } paint(); d.append(sp, sg); return d;
}
const optMode = () => seg('Comando', () => prefs.mode, [['toque', 'Manche na tela'], ['inclinar', 'Inclinar o celular']], async v => { if (v === 'inclinar' && !(await input.enableTilt())) { toast('Este aparelho não liberou o sensor de movimento.'); v = 'toque'; } prefs.mode = input.mode = v; });
const optAssist = () => seg('Pilotagem', () => prefs.assist, [[true, 'Assistida'], [false, 'Realista']], v => { prefs.assist = v; if (game.flight) game.flight.assist = v; paintSys(); });
function paintMenu() {
  const s = SPECS[prefs.aircraft], sc = SCENES[prefs.scene]; document.body.dataset.plane = s.id; $('#p-role').textContent = s.role; $('#p-name').textContent = s.name; $('#p-blurb').textContent = s.blurb;
  $('#p-spec').innerHTML = [['Máxima', s.topSpeed], ['Decola a', `${Math.round(s.vr / 0.5144)} kt`], ['Peso', s.mass >= 10000 ? `${(s.mass / 1000).toLocaleString('pt-BR')} t` : `${s.mass.toLocaleString('pt-BR')} kg`]].map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('');
  document.querySelectorAll('#p-list button').forEach((b, i) => b.setAttribute('aria-checked', String(AIRCRAFT_ORDER[i] === prefs.aircraft))); document.querySelectorAll('#scenes button').forEach((b, i) => b.setAttribute('aria-checked', String(SCENE_ORDER[i] === prefs.scene))); $('#s-blurb').textContent = sc.blurb;
  const o = $('#opts'); o.replaceChildren(
    seg<StartId>('Começar', () => prefs.start, [['pista', 'Na pista'], ['final', 'Pousando'], ['ar', 'No ar']], v => { prefs.start = v; }),
    ...(sc.airports.length > 1 ? [seg('Aeroporto', () => prefs.airport, sc.airports.map((a, i) => [i, a.name] as [number, string]), v => { prefs.airport = v; })] : []),
    seg<TimeId>('Luz', () => prefs.time, (Object.keys(TIMES) as TimeId[]).map(t => [t, TIMES[t].name]), v => { prefs.time = v; game.showPreview(prefs.aircraft, v, prefs.scene); }),
    seg<WeatherId>('Tempo', () => prefs.weather, [['limpo', 'Limpo'], ['nuvens', 'Nuvens'], ['vento', 'Turbulento']], v => { prefs.weather = v; }), optAssist(), optMode());
}
function buildMenu() {
  const short: Record<AircraftId, string> = { c172: 'Cessna 172', a29: 'Super Tucano', e195: 'E195-E2', gripen: 'Gripen' };
  for (const id of AIRCRAFT_ORDER) { const b = document.createElement('button'); b.type = 'button'; b.textContent = short[id]; b.setAttribute('role', 'radio'); b.onclick = () => { prefs.aircraft = id; save(); paintMenu(); game.showPreview(id, prefs.time, prefs.scene); }; $('#p-list').append(b); }
  for (const id of SCENE_ORDER) { const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'radio'); b.style.backgroundImage = `url(${import.meta.env.BASE_URL}scenes/${id}/thumb.webp)`; b.innerHTML = `<span>${SCENES[id].name}</span>`; b.onclick = () => { prefs.scene = id as SceneId; prefs.airport = 0; save(); paintMenu(); game.showPreview(prefs.aircraft, prefs.time, id); }; $('#scenes').append(b); }
  $('#about-open').onclick = () => $<HTMLDialogElement>('#about').showModal(); $('#go').onclick = () => void fly();
  $('#p-opts').replaceChildren(optMode(), optAssist(), seg('Eixo vertical', () => prefs.invert, [[false, 'Puxar sobe'], [true, 'Puxar desce']], v => { prefs.invert = input.invert = v; }), seg('Som', () => prefs.sound, [[true, 'Ligado'], [false, 'Mudo']], v => { prefs.sound = v; sound.muted = !v; }));
}

let tipT = 0; function toast(s: string, sec = 5) { const t = $('#tip'); t.textContent = s; t.classList.add('show'); tipT = sec; if (state === 'menu') { t.style.display = 'block'; setTimeout(() => { t.style.display = ''; t.classList.remove('show'); }, 3500); } }
const kt = (v: number) => Math.round(v / 0.514444 / 5) * 5;

async function fly() {
  sound.unlock();
  // tela cheia e paisagem onde o navegador permite (Android); no iPhone, só pelo atalho na tela de início
  if (game.mobile) { try { await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }); await (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape'); } catch { /* não suportado */ } }
  const s = SPECS[prefs.aircraft], c = SCENES[prefs.scene]; $('#l-title').textContent = `${s.name}, ${c.name}`; $('#l-tip').textContent = ({ pista: `Motor a 100%. Perto de ${kt(s.vr)} nós, puxe o manche de leve e deixe o avião subir.`, final: `Mantenha cerca de ${kt(s.vref)} nós apontando para a cabeceira. Duas luzes brancas e duas vermelhas ao lado da pista: rampa certa.`, ar: 'Arraste a tela para olhar em volta. Com dois dedos, aproxime ou afaste a câmera.' })[prefs.start];
  const bar = $('#bar i'); bar.style.transform = 'scaleX(0)'; setState('loading');
  const fl = game.flight; if (fl) sound.stop();
  try { sound.muted = !prefs.sound; await game.load({ ...prefs }, f => { bar.style.transform = `scaleX(${f})`; }); begin(); wake(); }
  catch (e) { console.error(e); setState('menu'); game.showPreview(prefs.aircraft, prefs.time, prefs.scene); toast('Não foi possível baixar o cenário. Confira a conexão e tente de novo.'); }
}
let stopped = false;
function begin() {
  const f = game.flight!; input.mode = prefs.mode; input.invert = prefs.invert; input.reset(f.ctl.throttle); stopped = false; paintSys(); sound.start(f); setState('fly'); hud.resize();
  toast(prefs.start === 'pista' ? `Leve a potência a 100% e puxe o manche aos ${kt(f.s.vr)} kt` : prefs.start === 'final' ? `Pista à frente. Mantenha ${kt(f.s.vref)} kt até cruzar a cabeceira` : 'Voo livre', 7);
}
let lock: { release(): Promise<void> } | null = null; async function wake() { try { lock = await (navigator as unknown as { wakeLock?: { request(t: string): Promise<typeof lock> } }).wakeLock?.request('screen') ?? null; } catch { /* ok */ } }
function toMenu() { sound.stop(); void lock?.release(); setState('menu'); paintMenu(); game.camera.clearViewOffset(); game.showPreview(prefs.aircraft, prefs.time, prefs.scene); }

const CAM_NAME = { externa: 'Externa', cabine: 'Cabine', asa: 'Asa', torre: 'Solo' };
function paintSys() {
  const f = game.flight; if (!f) return; const g = $('#gear'); g.hidden = f.s.gearFixed; g.dataset.s = f.gear > 0.99 ? 'dn' : f.gear < 0.01 ? 'up' : 'mv'; g.querySelector('b')!.textContent = f.gear > 0.99 ? 'BAIXO' : f.gear < 0.01 ? 'CIMA' : '···';
  $('#flap-v').textContent = f.flapStep.label; $('#trim').hidden = f.assist || f.s.fbw; $('#trim-v').textContent = `${f.ctl.trim >= 0 ? '+' : '−'}${Math.abs(f.ctl.trim * 100).toFixed(0)}`; $('#brake b').textContent = f.onGround ? 'RODAS' : f.s.brakeCD ? 'AERO' : '·'; $('#cam-v').textContent = CAM_NAME[game.cam];
}
input.onAction = a => {
  const f = game?.flight; if (a === 'menu') return toMenu(); if (!f || state === 'menu' || state === 'loading') return;
  if (a === 'pause') { if (state === 'fly') setState('pause'); else if (state === 'pause') { input.calibrate(); setState('fly'); } }
  else if (a === 'restart') { game.reset(); begin(); }
  else if (state === 'fly') {
    if (a === 'flap+') f.setFlaps(f.flapIndex + 1); if (a === 'flap-') f.setFlaps(f.flapIndex - 1);
    if (a === 'gear') { if (f.onGround) toast('O trem só recolhe em voo', 2); f.toggleGear(); } if (a === 'trim+') f.ctl.trim = Math.min(1, f.ctl.trim + 0.02); if (a === 'trim-') f.ctl.trim = Math.max(-1, f.ctl.trim - 0.02);
    if (a === 'camera') { game.cam = CAMS[(CAMS.indexOf(game.cam) + 1) % CAMS.length]; input.look.yaw = input.look.pitch = 0; input.look.zoom = 1; }
  } paintSys();
};
document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'fly') setState('pause'); });
for (const e of ['gesturestart', 'contextmenu', 'dblclick']) document.addEventListener(e, v => v.preventDefault());

function landed() {
  const f = game.flight!, t = f.touchdown!, d = game.data!, r = d.runwayAt(f.pos.x, f.pos.z, 4), v = Math.round(t.sink * 196.85 / 10) * 10; stopped = true;
  const q = v < 130 ? 'Pouso macio' : v < 300 ? 'Bom pouso' : v < 500 ? 'Pouso firme' : 'Pouso duro'; const off = r ? Math.abs((f.pos.x - r.a[0]) * -r.dz + (f.pos.z - r.a[1]) * r.dx) : 0;
  toast(r ? `${q}: ${v} pés/min, parou a ${off.toFixed(0)} m do eixo da pista` : `${q}: ${v} pés/min, fora da pista`, 9);
}

// ---------- laço ----------
let last = 0, n = 0, endT = 0; const drag = { yaw: 0, pitch: 0 };
function loop(now: number) {
  requestAnimationFrame(loop); const dt = Math.min(0.1, (now - last) / 1000 || 0.016); last = now; n++;
  if (state === 'menu') {
    drag.yaw = input.look.yaw; drag.pitch = input.look.pitch; const port = innerHeight > innerWidth; game.renderPreview(dt, port ? 0 : innerWidth * 0.17, port ? innerHeight * 0.235 : innerHeight * 0.04, drag.yaw, drag.pitch); return;
  }
  const f = game.flight; if (state === 'loading' || !f) return; const paused = state === 'pause';
  if (!paused) input.apply(f, dt); game.update(dt, paused, input.look); sound.update(f, game.cam === 'cabine', paused);
  hud.draw(f, { cockpit: game.cam === 'cabine', fovPx: innerHeight / 2 / Math.tan((game.camera.fov * Math.PI) / 360), lookYaw: input.look.yaw, lookPitch: input.look.pitch }); if (n % 3 === 0) hud.drawMap(f, game.data!); if (n % 6 === 0) paintSys();
  if (tipT > 0 && !paused && (tipT -= dt) <= 0) $('#tip').classList.remove('show');
  if (f.onGround && f.touchdown && !stopped && f.vel.length() < 0.6) landed(); if (f.onGround === false && f.agl > 60) stopped = false;
  if (f.crashed && state === 'fly') { endT += dt; if (endT > 1.1) { endT = 0; $('#e-title').textContent = f.crashed; $('#e-text').textContent = `${Math.round(f.ias / 0.5144)} nós, descendo a ${Math.max(0, Math.round(-f.vel.y * 196.85))} pés por minuto.`; setState('end'); } } else if (!f.crashed) endT = 0;
}

async function boot() {
  await Promise.all(['400 16px B612', '700 16px B612', '400 16px "B612 Mono"', '700 16px "B612 Mono"'].map(f => document.fonts.load(f))).catch(() => {});
  try { game = new Game($('#view')); } catch { document.body.innerHTML = '<p style="padding:24px">Este navegador não oferece WebGL 2, necessário para o simulador.</p>'; return; }
  buildMenu(); paintMenu(); hud.resize(); addEventListener('resize', () => hud.resize()); game.showPreview(prefs.aircraft, prefs.time, prefs.scene); requestAnimationFrame(loop);
  // modo de teste: /?fly&aircraft=gripen&scene=alps&start=ar&time=tarde
  const q = new URLSearchParams(location.search); if (q.has('fly')) { for (const k of ['aircraft', 'scene', 'start', 'time', 'weather'] as const) if (q.get(k)) (prefs as unknown as Record<string, string>)[k] = q.get(k)!; if (q.get('airport')) prefs.airport = +q.get('airport')!; if (q.get('cam')) game.cam = q.get('cam') as typeof game.cam; paintMenu(); void fly(); }
  if (import.meta.env.DEV || q.has('debug')) (window as unknown as Record<string, unknown>).__g = { game, input, prefs, state: () => state };
}
void boot();

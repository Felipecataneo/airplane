import type { SceneId } from './world/scenes.ts';

// Instalação como aplicativo e cenários guardados no aparelho. O service worker (src/sw.js) usa as mesmas chaves.
declare const __SCENE_FILES__: Record<string, Record<string, [string, number]>>;
const LAND = 'cenarios',
  url = (s: string, f: string) => `/scenes/${s}/${f}`,
  key = (s: string, f: string) => `${url(s, f)}?v=${__SCENE_FILES__[s][f][0]}`;
export const canStore = () => 'caches' in window && 'serviceWorker' in navigator && !import.meta.env.DEV;
export const sceneBytes = (s: SceneId) => Object.values(__SCENE_FILES__[s]).reduce((a, f) => a + f[1], 0);

export async function saved(s: SceneId): Promise<boolean> {
  const c = await caches.open(LAND);
  return (await Promise.all(Object.keys(__SCENE_FILES__[s]).map(f => c.match(key(s, f), { ignoreVary: true })))).every(Boolean);
}
/** Baixa o que falta; progresso de 0 a 1 por bytes. */
export async function download(s: SceneId, progress: (f: number) => void) {
  const c = await caches.open(LAND),
    all = sceneBytes(s);
  let done = 0;
  void navigator.storage?.persist?.();
  for (const [f, [, n]] of Object.entries(__SCENE_FILES__[s])) {
    const k = key(s, f);
    if (!(await c.match(k, { ignoreVary: true }))) {
      const r = await fetch(k);
      if (!r.ok) throw new Error(`${f}: ${r.status}`);
      await c.put(k, r);
    }
    done += n;
    progress(done / all);
  }
}
export async function remove(s: SceneId) {
  const c = await caches.open(LAND);
  await Promise.all(Object.keys(__SCENE_FILES__[s]).map(f => c.delete(key(s, f), { ignoreVary: true })));
}

interface InstallEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}
let ask: InstallEvent | null = null;
export const installed = () =>
  (matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches && !document.fullscreenElement) ||
  (navigator as { standalone?: boolean }).standalone === true;
export const isApple = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const canPrompt = () => !!ask;
export async function install(): Promise<boolean> {
  const a = ask;
  if (!a) return false;
  ask = null;
  await a.prompt();
  return (await a.userChoice).outcome === 'accepted';
}

export function startPwa(changed: () => void) {
  addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    ask = e as InstallEvent;
    changed();
  });
  addEventListener('appinstalled', () => {
    ask = null;
    changed();
  });
  if (canStore()) void navigator.serviceWorker.register('/sw.js').catch(e => console.warn('sem service worker', e));
}

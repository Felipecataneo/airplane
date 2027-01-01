// Gera dist/sw.js no fim do build, com a lista exata de arquivos e o hash de cada um.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

const hash = (b: Buffer | string) => createHash('sha256').update(b).digest('hex').slice(0, 10);
const walk = (d: string, p = ''): string[] =>
  readdirSync(join(d, p)).flatMap(f => {
    const q = p ? `${p}/${f}` : f;
    return statSync(join(d, q)).isDirectory() ? walk(d, q) : [q];
  });

/** Arquivos pesados de cada cenário: nome -> [hash, bytes]. A miniatura faz parte do app. */
export function sceneFiles(root = 'public/scenes'): Record<string, Record<string, [string, number]>> {
  return Object.fromEntries(
    readdirSync(root)
      .filter(s => existsSync(join(root, s, 'meta.json')))
      .map(s => [
        s,
        Object.fromEntries(
          readdirSync(join(root, s))
            .filter(f => f !== 'thumb.webp')
            .map(f => {
              const b = readFileSync(join(root, s, f));
              return [f, [hash(b), b.length]];
            }),
        ),
      ]),
  );
}

export function pwa(): Plugin {
  let out = 'dist';
  return {
    name: 'aeroplano-pwa',
    apply: 'build',
    configResolved(c) {
      out = c.build.outDir;
    },
    closeBundle() {
      const shell = walk(out).filter(
        f =>
          f !== 'sw.js' &&
          f !== 'index.html' &&
          !f.startsWith('shots/') &&
          !f.endsWith('.map') &&
          (!f.startsWith('scenes/') || f.endsWith('thumb.webp')),
      );
      const ver = hash(['index.html', ...shell].map(f => f + hash(readFileSync(join(out, f)))).join()),
        scenes = Object.fromEntries(
          Object.entries(sceneFiles()).flatMap(([s, fs]) => Object.entries(fs).map(([f, [h]]) => [`/scenes/${s}/${f}`, h])),
        );
      writeFileSync(
        join(out, 'sw.js'),
        readFileSync('src/sw.js', 'utf8')
          .replace('__VERSION__', ver)
          .replace('__SHELL__', JSON.stringify(['/', ...shell.map(f => `/${f}`)]))
          .replace('__SCENES__', JSON.stringify(scenes)),
      );
    },
  };
}

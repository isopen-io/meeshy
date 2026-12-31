import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { allFiles } from '../../../scripts/lib/files.mjs';

/**
 * **Un seul contrôle de lecture audio** (#25404, jumelle de la garde iOS
 * `AudioPlayControlUnicitySourceGuardTests`) : tout point de lecture d'un
 * audio monte `MeeshyAudioPlayRing` du kit. Aucun bouton de lecture audio
 * redessiné localement, aucun `<audio controls>` natif hors registre.
 */
const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
const SRC = join(ROOT, 'apps', 'web', 'src');

/** Les exceptions, avec leur raison : le registre ne fait que décroître. */
const REGISTRY: Readonly<Record<string, string>> = {
  'components/kernel/kernel-viewer.tsx': 'visionneuse générique : contrôles natifs assumés, hors périmètre du kit audio',
  'components/reel-page.tsx': 'réel plein écran, vidéo ou son : surface de tap globale, pas l’anneau du kit',
};

/** Les sites convertis : ils montent l'atome, jamais un glyphe redessiné. */
const CONVERTED = ['routes/sounds-mine.tsx'] as const;

const read = (path: string): string => readFileSync(join(SRC, path), 'utf8');

const stripComments = (source: string): string =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => {
      const at = line.indexOf('//');
      return at === -1 ? line : line.slice(0, at);
    })
    .join('\n');

const writesNativeAudioControls = (source: string): boolean => /<audio\b[^>]*\bcontrols\b/.test(source);

/** Un glyphe de lecture dans le corps d'un `<button>` d'un fichier qui lit un `<audio>`. */
const writesLocalAudioPlayGlyph = (source: string): boolean => {
  if (!/<audio\b/.test(source)) return false;
  let from = 0;
  for (;;) {
    const open = source.indexOf('<button', from);
    if (open === -1) return false;
    const close = source.indexOf('</button>', open);
    if (close === -1) return false;
    if (source.slice(open, close).includes('fillPlay')) return true;
    from = close + '</button>'.length;
  }
};

const sourceFiles = (): readonly string[] =>
  allFiles(SRC)
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => relative(SRC, file).split('\\').join('/'));

describe('la garde d’unicité du contrôle de lecture audio', () => {
  test('aucun fichier hors registre ne redessine un bouton de lecture audio ni ne pose de contrôles natifs', () => {
    const offenders = sourceFiles()
      .filter((path) => {
        const code = stripComments(read(path));
        return (writesNativeAudioControls(code) || writesLocalAudioPlayGlyph(code)) && REGISTRY[path] === undefined;
      })
      .sort();
    expect(offenders).toEqual([]);
  });

  test('chaque entrée du registre est vivante : le fichier écrit encore ce qu’elle excuse', () => {
    for (const path of Object.keys(REGISTRY)) {
      const code = stripComments(read(path));
      expect(writesNativeAudioControls(code) || writesLocalAudioPlayGlyph(code)).toBe(true);
    }
  });

  test('les sites convertis montent l’anneau du kit, sans glyphe de lecture local', () => {
    for (const path of CONVERTED) {
      const code = stripComments(read(path));
      expect(code).toContain('MeeshyAudioPlayRing');
      expect(writesLocalAudioPlayGlyph(code)).toBe(false);
    }
  });
});

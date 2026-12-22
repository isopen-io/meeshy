import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { CoqueNative } from '@/lib/native-shell';
import { chainTo, staticClosure, WEB_SRC } from '@/test-support/static-import-graph';

import { setShellAudioRoute, shellAudioRoutes } from './shell-audio-route';

/**
 * LE CHOIX DE SORTIE AUDIO DE LA COQUE (D6, #8049) — et son module tient seul (#25751) : l'écran d'appel le charge
 * à la demande, et sa liste de préchargement n'emporte pas le pont d'appel entier (`shell-call.ts`, la navigation
 * d'une notification).
 */

type Sent = { readonly plugin: string; readonly method: string; readonly options: object };

function coque(platform: string, reply: unknown = {}, methods: readonly string[] = ['getAudioRoutes', 'setAudioRoute']) {
  const sent: Sent[] = [];
  const shell: CoqueNative = {
    getPlatform: () => platform,
    PluginHeaders: [{ name: 'MeeshyCall', methods: methods.map((name) => ({ name })) }],
    nativePromise: (plugin, method, options) => {
      sent.push({ plugin, method, options });
      return Promise.resolve(reply);
    },
    addListener: () => ({ remove: () => Promise.resolve() }),
  };
  return { shell, sent };
}

describe('shellAudioRoutes / setShellAudioRoute — le choix de sortie audio', () => {
  test('hors coque Android : null', async () => {
    expect(await shellAudioRoutes(coque('web').shell)).toBeNull();
    expect(await setShellAudioRoute('speaker', undefined)).toBeNull();
  });

  test('une coque sans la méthode : null, jamais un rejet au premier geste', async () => {
    expect(await shellAudioRoutes(coque('android', {}, []).shell)).toBeNull();
  });

  test('les sorties servies, filtrées aux sorties connues', async () => {
    const { shell } = coque('android', { routes: ['earpiece', 'speaker', 'hdmi', 'bluetooth'], route: 'earpiece' });
    expect(await shellAudioRoutes(shell)).toEqual({ routes: ['earpiece', 'speaker', 'bluetooth'], route: 'earpiece' });
  });

  test('choisir une sortie la transmet au plugin', async () => {
    const { shell, sent } = coque('android', { routes: ['earpiece', 'speaker'], route: 'speaker' });
    expect(await setShellAudioRoute('speaker', shell)).toEqual({ routes: ['earpiece', 'speaker'], route: 'speaker' });
    expect(sent).toEqual([{ plugin: 'MeeshyCall', method: 'setAudioRoute', options: { route: 'speaker' } }]);
  });

  test('une réponse illisible rend une liste vide', async () => {
    expect(await shellAudioRoutes(coque('android', null).shell)).toEqual({ routes: [], route: null });
  });
});

describe('le choix de sortie audio ne tire pas le pont d’appel (#25751)', () => {
  const closure = staticClosure(join(WEB_SRC, 'lib/calls/shell-audio-route.ts'));

  for (const target of ['lib/calls/shell-call.ts', 'lib/notifications/tap-navigation.ts']) {
    test(`n’atteint pas ${target}`, () => {
      expect(chainTo(closure, join(WEB_SRC, target))).toEqual([]);
    });
  }

  for (const host of ['components/call-control-pill.tsx', 'components/call-devices-sheet.tsx']) {
    test(`${host} charge le choix de sortie par son module, jamais par le pont`, () => {
      const source = readFileSync(join(WEB_SRC, host), 'utf8');
      expect(source).toContain("import('@/lib/calls/shell-audio-route')");
      expect(source).not.toContain("import('@/lib/calls/shell-call-runtime')");
    });
  }
});

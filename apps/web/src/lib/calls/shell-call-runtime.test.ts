import { describe, expect, test } from 'bun:test';

import type { CoqueNative } from '@/lib/native-shell';

import { callStore } from './call-store';
import { startShellCall } from './shell-call-runtime';

/**
 * LES RÉELS DE L'APPEL NATIF (#8049) : rien ne démarre hors coque Android ni
 * sur une coque qui ne déclare pas `MeeshyCall` (le choix de sortie audio :
 * `shell-audio-route.test.ts`).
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

describe('startShellCall — seule la coque Android qui déclare le pont démarre', () => {
  test('une coque iOS ne démarre rien', () => {
    const { shell, sent } = coque('ios');
    startShellCall(shell);
    callStore.setState({ call: null });
    expect(sent.filter((entry) => entry.method === 'startCallService')).toEqual([]);
  });

  test('un navigateur (aucune coque) ne démarre rien', () => {
    expect(() => startShellCall(undefined)).not.toThrow();
  });
});

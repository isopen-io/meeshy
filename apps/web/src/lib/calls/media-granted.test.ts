import { describe, expect, test } from 'bun:test';

import { callMediaGranted } from './media-granted';

const answering = (states: Record<string, string>) => async (descriptor: { readonly name: PermissionName }) => ({ state: states[descriptor.name] ?? 'prompt' });

describe('le média d’une sonnerie ne pose jamais la question (#24457)', () => {
  test('sans API de permissions : non', async () => {
    expect(await callMediaGranted(null, false)).toBe(false);
  });

  test('micro accordé : oui pour un appel audio, sans regarder la caméra', async () => {
    expect(await callMediaGranted(answering({ microphone: 'granted', camera: 'denied' }), false)).toBe(true);
  });

  test('appel vidéo : micro ET caméra doivent être accordés', async () => {
    expect(await callMediaGranted(answering({ microphone: 'granted', camera: 'granted' }), true)).toBe(true);
    expect(await callMediaGranted(answering({ microphone: 'granted', camera: 'prompt' }), true)).toBe(false);
  });

  test('« prompt » ou « denied » : non — l’invite ne vient qu’au geste', async () => {
    expect(await callMediaGranted(answering({ microphone: 'prompt' }), false)).toBe(false);
    expect(await callMediaGranted(answering({ microphone: 'denied' }), false)).toBe(false);
  });

  test('une requête qui lève (navigateur sans « microphone ») : non', async () => {
    const throwing = async (): Promise<{ state: string }> => {
      throw new TypeError('unsupported');
    };
    expect(await callMediaGranted(throwing, false)).toBe(false);
  });
});

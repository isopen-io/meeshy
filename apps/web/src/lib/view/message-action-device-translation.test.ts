import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { message } from '@/lib/api/fixtures-base';
import type { Message } from '@/lib/api/types';
import { menuScope } from '@/test-support/menu-viewer';

import { requestDeviceTranslation, type DeviceTranslationPorts } from './device-translation-request';
import { messageActionsOf, type ActionScope } from './message-action-scope';

/**
 * #24612 — EN BOUT EN BOUT, « TRADUIRE » SE FAIT SUR L'APPAREIL, OU NE S'OFFRE PAS.
 * La capacité de l'appareil entre dans la loi par `ActionScope.deviceTranslation` ;
 * absente, elle vaut « indisponible ».
 */
const NOW = Date.parse('2026-12-18T12:00:00.000Z');
const row = (overrides: Partial<Message> = {}): Message =>
  message({ id: 'm-1', conversationId: 'c-a', senderId: 'u-other', content: 'Hello', originalLanguage: 'en', translations: [], createdAt: new Date(NOW - 60_000), ...overrides });

const scopeOf = (mode: string | null, deviceTranslation?: ActionScope['deviceTranslation']): ActionScope => ({
  ...menuScope({}, { encryptionMode: mode }),
  ...(deviceTranslation === undefined ? {} : { deviceTranslation }),
});
const actionsIn = (scope: ActionScope) => messageActionsOf(row(), scope, { now: NOW });

describe('le geste « Traduire » selon la capacité de l’appareil', () => {
  test('bout en bout, appareil indisponible : aucun « translate » dans les groupes', () => {
    const actions = actionsIn(scopeOf('e2ee', 'unavailable'));
    expect(actions.verdicts.translate).toBeNull();
    expect(Object.values(actions.groups).flat()).not.toContain('translate');
  });

  test('bout en bout, capacité inconnue (absente) : fermé, comme indisponible', () => {
    expect(actionsIn(scopeOf('e2ee')).verdicts.translate).toBeNull();
  });

  test('bout en bout, appareil disponible : « translate » se fait sur l’appareil', () => {
    const actions = actionsIn(scopeOf('e2ee', 'available'));
    expect(actions.verdicts.translate).toBe('device');
    expect(Object.values(actions.groups).flat()).toContain('translate');
  });

  test('serveur, hybride, en clair : « translate » reste servi, quelle que soit la capacité', () => {
    for (const mode of ['server', 'hybrid', null]) {
      expect(actionsIn(scopeOf(mode, 'unavailable')).verdicts.translate).toBe('served-switch');
      expect(actionsIn(scopeOf(mode, 'available')).verdicts.translate).toBe('served-switch');
    }
  });
});

describe('le verdict « device » ne touche jamais le serveur', () => {
  test('requestDeviceTranslation ne passe que par les ports de l’appareil, aucun fetch', async () => {
    const realFetch = globalThis.fetch;
    const fetched: unknown[] = [];
    globalThis.fetch = ((...args: unknown[]) => {
      fetched.push(args);
      return Promise.reject(new Error('aucun appel réseau attendu'));
    }) as unknown as typeof fetch;
    try {
      const offers: unknown[] = [];
      const ports: DeviceTranslationPorts = { granted: async () => true, offer: async (_client, params) => void offers.push(params), openSettings: () => undefined };
      const params = { messages: [row()], viewerId: 'u-viewer', preferredLanguages: ['fr'], conversationEncryptionMode: 'e2ee' };
      expect(await requestDeviceTranslation({ ports, queryClient: new QueryClient(), params })).toBe('queued');
      expect(offers).toEqual([params]);
      expect(fetched).toEqual([]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test('sans consentement : les réglages s’ouvrent, rien n’est offert ni envoyé', async () => {
    const calls: string[] = [];
    const ports: DeviceTranslationPorts = { granted: async () => false, offer: async () => void calls.push('offer'), openSettings: () => void calls.push('settings') };
    const outcome = await requestDeviceTranslation({
      ports,
      queryClient: new QueryClient(),
      params: { messages: [row()], viewerId: 'u-viewer', preferredLanguages: ['fr'], conversationEncryptionMode: 'e2ee' },
    });
    expect(outcome).toBe('consent-needed');
    expect(calls).toEqual(['settings']);
  });
});

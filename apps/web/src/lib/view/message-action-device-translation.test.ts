import { describe, expect, test } from 'bun:test';

import { message } from '@/lib/api/fixtures-base';
import type { Message } from '@/lib/api/types';
import { menuScope } from '@/test-support/menu-viewer';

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

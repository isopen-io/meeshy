import { afterEach, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';

import { loadDefaultEngineDeps } from './engine-defaults';

/**
 * **LE NAVIGATEUR RÉPOND AU MOTEUR PAR LA RÈGLE FAIL-CLOSED** (#26110) — la
 * messagerie d'un appel sans réponse n'est offerte que vers une conversation
 * que ce navigateur SAIT en clair : chiffrée de bout en bout, ou absente du
 * cache, elle ne l'est pas (iOS `CallEndedVoicemail.unlessSealed`).
 */
afterEach(() => {
  appQueryClient.removeQueries({ queryKey: ['conversations'] });
});

describe('le régime que le moteur lit pour l’offre de messagerie (#26110)', () => {
  test('une conversation servie en clair accepte la messagerie', () => {
    appQueryClient.setQueryData(['conversations', 'c-clear'], { id: 'c-clear', encryptionMode: null });
    expect(loadDefaultEngineDeps().servesPlaintext('c-clear')).toBe(true);
  });

  test('une conversation servie chiffrée de bout en bout la refuse', () => {
    appQueryClient.setQueryData(['conversations', 'c-sealed'], { id: 'c-sealed', encryptionMode: 'e2ee' });
    expect(loadDefaultEngineDeps().servesPlaintext('c-sealed')).toBe(false);
  });

  test('une conversation que le cache ne connaît pas la refuse aussi', () => {
    expect(loadDefaultEngineDeps().servesPlaintext('c-unknown')).toBe(false);
  });
});

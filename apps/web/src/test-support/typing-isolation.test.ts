import { afterAll, describe, expect, test } from 'bun:test';

import { typingStore, typistsOf } from '@/lib/api/typing-store';
import { pillTypingArmed } from '@/lib/view/pill-armed';

/**
 * LA FRAPPE NE TRAVERSE PAS LES TÉMOINS (#18596) — jumelle de
 * `caption-reveals-isolation.test.tsx` et de `presence-isolation.test.ts`,
 * pour le magasin que `bun test` partage entre tous les fichiers.
 *
 * `typingStore` est un singleton de module : un `typing:start` laissé par un
 * témoin arme `pillTypingArmed` (souscription `typing-store.ts:94`) pour tout
 * le reste du processus, et le témoin suivant lit une frappe qui n'est pas la
 * sienne. Le reset global (`afterEach` préchargé, forme
 * `presence-isolation.ts:42-50`) doit donc éteindre `byConversation` ET le
 * portillon, sans que ce fichier — ni aucun autre — ait à nettoyer chez lui.
 */
const { byConversation } = typingStore.getState();
afterAll(() => typingStore.setState({ byConversation }));

describe('la frappe ne traverse pas les témoins (#18596)', () => {
  test('un témoin fait `start` et prouve la frappe visible', () => {
    const now = 1_000;
    typingStore.getState().start('c-isolation', { userId: 'u-isolation', displayName: 'Ama' }, now);
    expect(typistsOf(typingStore.getState(), 'c-isolation', now).map((entry) => entry.userId)).toEqual(['u-isolation']);
    expect(pillTypingArmed.getState()).toBe(true);
  });

  test('le témoin suivant trouve `byConversation` vide et le portillon éteint', () => {
    expect(typingStore.getState().byConversation).toEqual({});
    expect(pillTypingArmed.getState()).toBe(false);
  });
});

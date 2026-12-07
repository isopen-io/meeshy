import { describe, expect, test } from 'bun:test';

import type { SharedLocationPointReplacement } from './shared-location-point-replacement';
import type { SharedLocationSharingCenter } from './shared-location-sharing';
import { shareRecentsKey, shareRecentsMemory } from './share-recents';
import { shareWithMany } from './share-many';

/**
 * UN ENVOI À PLUSIEURS, ET LA MÉMOIRE DE CEUX À QUI J'AI PARTAGÉ (#22735) — l'envoi reste celui du centre, une
 * personne après l'autre ; seul ce qui est parti entre dans les récents.
 */

type ShareRequest = Parameters<SharedLocationSharingCenter['share']>[0];
type ShareAnswer = Awaited<ReturnType<SharedLocationSharingCenter['share']>>;

const ASKED = { startedAt: '2026-12-07T10:00:00.000Z', recipientIds: ['u-old'] } as unknown as SharedLocationPointReplacement;

const centerOf = (answer: (request: ShareRequest) => ShareAnswer) => {
  const calls: ShareRequest[] = [];
  return {
    calls,
    share: async (request: ShareRequest) => {
      calls.push(request);
      return answer(request);
    },
  };
};

const choice = { precision: 'city', durationMinutes: 60 } as const;

describe('partager avec plusieurs personnes', () => {
  test('chacune reçoit le même choix, dans l’ordre de la sélection', async () => {
    const center = centerOf(() => null);
    const result = await shareWithMany({ center, userIds: ['u-a', 'u-b'], choice });
    expect(center.calls).toEqual([
      { userId: 'u-a', precision: 'city', durationMinutes: 60 },
      { userId: 'u-b', precision: 'city', durationMinutes: 60 },
    ]);
    expect(result).toEqual({ sent: ['u-a', 'u-b'], problem: null, asked: null, pending: [] });
  });

  test('un refus n’arrête pas les autres ; il est rendu, et seul ce qui est parti est dit envoyé', async () => {
    const center = centerOf((request) => (request.userId === 'u-a' ? 'rate-limited' : null));
    const result = await shareWithMany({ center, userIds: ['u-a', 'u-b'], choice });
    expect(result).toEqual({ sent: ['u-b'], problem: 'rate-limited', asked: null, pending: [] });
  });

  test('une localisation refusée arrête tout : elle ne se redemande pas pour chacun', async () => {
    const center = centerOf(() => 'location-denied');
    const result = await shareWithMany({ center, userIds: ['u-a', 'u-b', 'u-c'], choice });
    expect(center.calls).toHaveLength(1);
    expect(result).toEqual({ sent: [], problem: 'location-denied', asked: null, pending: [] });
  });

  test('devant un point choisi rien ne part : la question est rendue avec ceux qui attendent', async () => {
    const center = centerOf(() => ({ kind: 'replaces-chosen-point', asked: ASKED }));
    const result = await shareWithMany({ center, userIds: ['u-a', 'u-b'], choice });
    expect(center.calls).toHaveLength(1);
    expect(result).toEqual({ sent: [], problem: null, asked: ASKED, pending: ['u-a', 'u-b'] });
  });

  test('la réponse « montrer ma position réelle » voyage avec chaque envoi', async () => {
    const center = centerOf(() => null);
    await shareWithMany({ center, userIds: ['u-a', 'u-b'], choice, replacing: ASKED });
    expect(center.calls.map((call) => call.replacing)).toEqual([ASKED, ASKED]);
  });
});

const memoryStorage = () => {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
};

describe('la mémoire locale des récents', () => {
  test('écrite à l’envoi, relue le plus récent d’abord, par compte', () => {
    const storage = memoryStorage();
    const mine = shareRecentsMemory({ storage, account: () => 'me' });
    mine.note(['u-a']);
    mine.note(['u-b']);
    expect(mine.read()).toEqual(['u-b', 'u-a']);
    expect(storage.items.has(shareRecentsKey('me'))).toBe(true);
    expect(shareRecentsMemory({ storage, account: () => 'other' }).read()).toEqual([]);
  });

  test('sans compte, ou sans rien d’envoyé, rien ne s’écrit', () => {
    const storage = memoryStorage();
    shareRecentsMemory({ storage, account: () => null }).note(['u-a']);
    shareRecentsMemory({ storage, account: () => 'me' }).note([]);
    expect(storage.items.size).toBe(0);
    expect(shareRecentsMemory({ storage, account: () => null }).read()).toEqual([]);
  });

  test('un stockage qui refuse ne lève pas', () => {
    const refusing = {
      getItem: (): string | null => {
        throw new Error('refusé');
      },
      setItem: (): void => {
        throw new Error('refusé');
      },
      removeItem: (): void => undefined,
    };
    const memory = shareRecentsMemory({ storage: refusing, account: () => 'me' });
    expect(memory.read()).toEqual([]);
    expect(() => memory.note(['u-a'])).not.toThrow();
  });
});

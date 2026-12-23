import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { threadOpenScrollDecision, unreadSeparatorLabel } from './unread-separator';

beforeAll(async () => {
  ensureHappyDomRegistered();
  await loadInterfaceCatalog('fr');
  await loadInterfaceCatalog('de');
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

describe('unreadSeparatorLabel — pluriel, dans la langue de l’interface', () => {
  test('le SINGULIER a sa clé (#7182/#7226, même convention que stories.count)', () => {
    expect(unreadSeparatorLabel('fr', 1)).toBe('1 message non lu');
  });

  test('le PLURIEL, en français', () => {
    expect(unreadSeparatorLabel('fr', 3)).toBe('3 messages non lus');
  });

  test('une SECONDE langue, jamais une recopie du français', () => {
    expect(unreadSeparatorLabel('de', 3)).not.toContain('non lus');
    expect(unreadSeparatorLabel('de', 3)).toContain('3');
  });
});

const placedOf = (ids: readonly string[]) => ids.map((id) => ({ message: { id }, head: true, tail: true, opensDay: null }));

describe('threadOpenScrollDecision — D-L2 : sur le séparateur à l’OUVERTURE, jamais ensuite', () => {
  test('ouverture initiale + séparateur dans la fenêtre chargée ⇒ saut à son index', () => {
    const decision = threadOpenScrollDecision({
      isInitialOpen: true,
      unreadBoundary: { firstUnreadId: 'm-2', unreadCount: 2 },
      placed: placedOf(['m-1', 'm-2', 'm-3']),
    });
    expect(decision).toEqual({ kind: 'jump-to-separator', index: 1 });
  });

  test('ouverture initiale, tout est lu (unreadBoundary null) ⇒ ancrage en bas, comme aujourd’hui', () => {
    const decision = threadOpenScrollDecision({
      isInitialOpen: true,
      unreadBoundary: null,
      placed: placedOf(['m-1', 'm-2', 'm-3']),
    });
    expect(decision).toEqual({ kind: 'pin-to-bottom' });
  });

  test('le premier non-lu n’est PAS dans la fenêtre chargée (borne assumée S1) ⇒ repli sur l’ancrage en bas', () => {
    const decision = threadOpenScrollDecision({
      isInitialOpen: true,
      unreadBoundary: { firstUnreadId: 'm-trop-ancien', unreadCount: 40 },
      placed: placedOf(['m-1', 'm-2', 'm-3']),
    });
    expect(decision).toEqual({ kind: 'pin-to-bottom' });
  });

  test('un NOUVEAU message arrive en cours de session (pas une ouverture) ⇒ toujours l’ancrage en bas, MÊME avec un séparateur gelé non nul', () => {
    const decision = threadOpenScrollDecision({
      isInitialOpen: false,
      unreadBoundary: { firstUnreadId: 'm-2', unreadCount: 2 },
      placed: placedOf(['m-1', 'm-2', 'm-3', 'm-4']),
    });
    expect(decision).toEqual({ kind: 'pin-to-bottom' });
  });
});

describe('threadOpenScrollDecision — une ouverture ANCRÉE sur un message (#9294)', () => {
  test('ouverture initiale ancrée ⇒ saut au message, AVANT le séparateur', () => {
    const decision = threadOpenScrollDecision({
      isInitialOpen: true,
      unreadBoundary: { firstUnreadId: 'm-2', unreadCount: 2 },
      placed: placedOf(['m-1', 'm-2', 'm-3']),
      anchorMessageId: 'm-1',
    });
    expect(decision).toEqual({ kind: 'jump-to-message', messageId: 'm-1' });
  });

  test('l’ancre hors de la fenêtre chargée reste un saut : la recherche des pages plus anciennes appartient au saut', () => {
    const decision = threadOpenScrollDecision({
      isInitialOpen: true,
      unreadBoundary: null,
      placed: placedOf(['m-1', 'm-2']),
      anchorMessageId: 'm-ancien',
    });
    expect(decision).toEqual({ kind: 'jump-to-message', messageId: 'm-ancien' });
  });

  test('un message arrivé en cours de session ne rejoue jamais l’ancre ⇒ ancrage en bas', () => {
    const decision = threadOpenScrollDecision({
      isInitialOpen: false,
      unreadBoundary: null,
      placed: placedOf(['m-1', 'm-2', 'm-3']),
      anchorMessageId: 'm-1',
    });
    expect(decision).toEqual({ kind: 'pin-to-bottom' });
  });
});

/**
 * #25129 — HORS OUVERTURE, LE FIL NE SUIT SA QUEUE QUE SI LE LECTEUR LA REGARDE, OU S'IL VIENT D'ÉCRIRE. Avant ce lot
 * la décision rendait `pin-to-bottom` à chaque nouvelle queue : un message reçu arrachait le lecteur à l'historique
 * qu'il lisait, et la pastille « N nouveaux » se remettait à zéro aussitôt.
 */
describe('threadOpenScrollDecision — hors ouverture, suivre la queue est une décision (#25129)', () => {
  const session = { isInitialOpen: false, unreadBoundary: null, placed: placedOf(['m-1', 'm-2', 'm-3']) } as const;

  test('loin du bas + message REÇU ⇒ le fil ne bouge pas', () => {
    expect(threadOpenScrollDecision({ ...session, nearBottom: false, tailIsMine: false, tailIsNew: true })).toEqual({ kind: 'stay' });
  });

  test('près du bas + message reçu ⇒ le fil suit', () => {
    expect(threadOpenScrollDecision({ ...session, nearBottom: true, tailIsMine: false, tailIsNew: true })).toEqual({ kind: 'pin-to-bottom' });
  });

  test('loin du bas + MON envoi ⇒ le fil revient en bas', () => {
    expect(threadOpenScrollDecision({ ...session, nearBottom: false, tailIsMine: true, tailIsNew: true })).toEqual({ kind: 'pin-to-bottom' });
  });

  test('loin du bas + une queue qui redevient un de MES anciens messages (la dernière rangée a disparu) ⇒ le fil ne bouge pas', () => {
    expect(threadOpenScrollDecision({ ...session, nearBottom: false, tailIsMine: true, tailIsNew: false })).toEqual({ kind: 'stay' });
  });

  test('à l’OUVERTURE, la proximité ne décide de rien : ancrage en bas, séparateur et ancre inchangés', () => {
    const far = { nearBottom: false, tailIsMine: false, tailIsNew: true } as const;
    expect(threadOpenScrollDecision({ ...session, ...far, isInitialOpen: true })).toEqual({ kind: 'pin-to-bottom' });
    expect(threadOpenScrollDecision({ ...session, ...far, isInitialOpen: true, unreadBoundary: { firstUnreadId: 'm-2', unreadCount: 2 } })).toEqual({
      kind: 'jump-to-separator',
      index: 1,
    });
    expect(threadOpenScrollDecision({ ...session, ...far, isInitialOpen: true, anchorMessageId: 'm-1' })).toEqual({ kind: 'jump-to-message', messageId: 'm-1' });
  });

  test('un appelant qui ne dit rien de la proximité garde l’ancrage en bas', () => {
    expect(threadOpenScrollDecision(session)).toEqual({ kind: 'pin-to-bottom' });
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { dropHeldGuest, endedGuestOf, forgetExpiredGuests, guestIsHeld, heldGuestsOf, type DeviceGuest } from './guest-sessions';
import { createSessionStore, type GuestIdentity, type SessionStoreApi } from './session';

/**
 * QUAND LA SESSION D'UN INVITÉ FINIT VRAIMENT (#8682) — revenir à la liste
 * depuis une conversation lue en anonyme rend le compte, et l'identité reste
 * tenue : ses envois et ses reprises ne partent qu'à sa fin réelle.
 */
beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
});
afterAll(async () => {
  await releaseHappyDomIfRegistered();
});
/* Le magasin de l'application garde le stockage trouvé à son chargement : celui-ci écrit dans le `localStorage` du témoin. */
let sessionStore: SessionStoreApi;
beforeEach(() => {
  globalThis.localStorage.clear();
  sessionStore = createSessionStore({ storage: globalThis.localStorage });
});

const guest = (conversationId: string): GuestIdentity => ({ participantId: `p-${conversationId}`, nickname: 'Invitée', conversationId, link: 'lnk', mayWrite: true });
const store = () => sessionStore.getState();
const signIn = () => store().establish({ user: { id: 'u-ada', username: 'ada', displayName: 'Ada' }, token: 'jwt-ada', sessionToken: 'sess-ada', expiresIn: 3_600 });

function endedDuring(act: () => void) {
  const ended: unknown[] = [];
  const unfollow = sessionStore.subscribe((state, previous) => {
    const gone = endedGuestOf(previous.session, state.session);
    if (gone !== null) ended.push(gone);
  });
  act();
  unfollow();
  return ended;
}

describe('la fin d’une session d’invité', () => {
  test('sous un compte, quitter la conversation n’est pas une fin', () => {
    signIn();
    store().adoptAnonymous({ sessionToken: 'anon-1', guest: guest('c1') });
    expect(endedDuring(() => store().scopeAnonymous(null))).toEqual([]);
    expect(guestIsHeld('anon-1')).toBe(true);
    expect(heldGuestsOf('u-ada')).toEqual([{ sessionToken: 'anon-1', participantId: 'p-c1' }]);
  });

  test('sous un compte, l’identité refusée par la passerelle finit', () => {
    signIn();
    store().adoptAnonymous({ sessionToken: 'anon-1', guest: guest('c1') });
    expect(endedDuring(() => store().dropAnonymous('c1'))).toEqual([{ sessionToken: 'anon-1', participantId: 'p-c1' }]);
    expect(guestIsHeld('anon-1')).toBe(false);
  });

  test('sans compte, l’invité qui sort ou qui se connecte finit', () => {
    store().establishGuest({ sessionToken: 'anon-2', guest: guest('c2') });
    expect(endedDuring(() => store().clearSession())).toEqual([{ sessionToken: 'anon-2', participantId: 'p-c2' }]);
    store().establishGuest({ sessionToken: 'anon-3', guest: guest('c3') });
    expect(endedDuring(signIn)).toEqual([{ sessionToken: 'anon-3', participantId: 'p-c3' }]);
  });

  test('rejointe sous le compte, la conversation oublie son identité anonyme, même quand elle n’est pas la session active', () => {
    signIn();
    store().adoptAnonymous({ sessionToken: 'anon-1', guest: guest('c1') });
    store().adoptAnonymous({ sessionToken: 'anon-2', guest: guest('c2') });
    store().scopeAnonymous(null);
    const forgotten: unknown[] = [];
    dropHeldGuest('c1', { store: sessionStore, forget: (gone) => forgotten.push(gone) });
    expect(forgotten).toEqual([{ sessionToken: 'anon-1', participantId: 'p-c1' }]);
    expect(guestIsHeld('anon-1')).toBe(false);
    expect(guestIsHeld('anon-2')).toBe(true);
  });

  test('sans identité tenue pour cette conversation, rien ne s’oublie', () => {
    signIn();
    const forgotten: unknown[] = [];
    dropHeldGuest('c1', { store: sessionStore, forget: (gone) => forgotten.push(gone) });
    expect(forgotten).toEqual([]);
  });
});

describe('les identités qui finissent sans changement de session', () => {
  const HOUR = 3_600_000;
  const at = (clock: { now: number }) => {
    sessionStore = createSessionStore({ storage: globalThis.localStorage, now: () => clock.now });
  };
  const swept = (now: number): readonly DeviceGuest[] => {
    const forgotten: DeviceGuest[] = [];
    forgetExpiredGuests({ active: store().session, now, forget: (gone) => void forgotten.push(gone) });
    return forgotten;
  };

  test('échue pendant qu’on lit ailleurs, elle est oubliée une fois, puis quitte la liste ; les autres restent', () => {
    const clock = { now: Date.now() };
    at(clock);
    signIn();
    store().adoptAnonymous({ sessionToken: 'anon-1', guest: guest('c1') });
    clock.now += 20 * HOUR;
    store().adoptAnonymous({ sessionToken: 'anon-2', guest: guest('c2') });
    store().scopeAnonymous(null);
    clock.now += 5 * HOUR;
    store().scopeAnonymous('c1');
    expect(store().session.status).toBe('authenticated');
    expect(swept(clock.now)).toEqual([{ sessionToken: 'anon-1', participantId: 'p-c1' }]);
    expect(heldGuestsOf('u-ada').map((held) => held.sessionToken)).toEqual(['anon-2']);
    expect(swept(clock.now)).toEqual([]);
  });

  test('remplacée dans la même conversation, ou de trop, l’ancienne est oubliée', () => {
    const clock = { now: Date.now() };
    at(clock);
    signIn();
    store().adoptAnonymous({ sessionToken: 'anon-1', guest: guest('c1') });
    store().adoptAnonymous({ sessionToken: 'anon-1bis', guest: guest('c1') });
    expect(swept(clock.now).map((gone) => gone.sessionToken)).toEqual(['anon-1']);
    Array.from({ length: 20 }, (_, index) => store().adoptAnonymous({ sessionToken: `plus-${index}`, guest: guest(`d${index}`) }));
    expect(swept(clock.now).map((gone) => gone.sessionToken)).toEqual(['anon-1bis']);
    expect(heldGuestsOf('u-ada')).toHaveLength(20);
  });

  test('ouverte à l’instant, elle ne perd rien : sa session dira sa fin', () => {
    const clock = { now: Date.now() };
    at(clock);
    signIn();
    store().adoptAnonymous({ sessionToken: 'anon-1', guest: guest('c1') });
    expect(swept(clock.now + 25 * HOUR)).toEqual([]);
    expect(guestIsHeld('anon-1')).toBe(true);
  });
});

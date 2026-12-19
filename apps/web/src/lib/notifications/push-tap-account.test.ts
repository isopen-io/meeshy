import { describe, expect, test } from 'bun:test';

import { createAccountSwitcher, createAccountVault, type PreservedSession } from '@/lib/api/accounts';
import { createSessionStore, type SessionState, type SessionStorage, type SessionUser } from '@/lib/api/session';

import { openPushTapForAccount, pushTapAccountRoute } from './push-tap-account';

/**
 * LE TOUCHER D'UNE NOTIFICATION OUVRE LE COMPTE QU'ELLE VISE (#21304, jumelle
 * web de #21300). La passerelle nomme le destinataire (`recipientUserId`) ;
 * la page décide, contre le VRAI coffre et la VRAIE session : compte actif ⇒
 * inchangé ; compte gardé ⇒ bascule sans mot de passe, PUIS l'adresse ;
 * compte listé sans session ⇒ connexion pré-remplie qui revient à l'adresse ;
 * inconnu ⇒ l'application, sans la conversation. Jamais la conversation d'un
 * compte dans la session d'un autre.
 */

const NOW = Date.UTC(2026, 11, 2, 9, 0, 0);
const DAY_S = 24 * 60 * 60;

const alice: SessionUser = { id: 'a1', username: 'alice', displayName: 'Alice' };
const bob: SessionUser = { id: 'b2', username: 'bob', displayName: 'Bob' };

function memoryStorage(): SessionStorage {
  const raw = new Map<string, string>();
  return {
    getItem: (key) => raw.get(key) ?? null,
    setItem: (key, value) => void raw.set(key, value),
    removeItem: (key) => void raw.delete(key),
  };
}

function makeDevice() {
  const storage = memoryStorage();
  const now = () => NOW;
  const store = createSessionStore({ storage, now });
  const vault = createAccountVault({ storage, now });
  const ended: PreservedSession[] = [];
  const switcher = createAccountSwitcher({ vault, store, now, endServerSession: (session) => ended.push(session) });
  const signIn = (user: SessionUser, token: string, keepsSession?: boolean) => {
    store.getState().establish({ user, token, sessionToken: `s-${token}`, expiresIn: DAY_S });
    vault.noteActive(user, keepsSession);
  };
  const visits: { readonly url: string; readonly activeUserId: string | null }[] = [];
  const activeUserId = (): string | null => {
    const session: SessionState = store.getState().session;
    return session.status === 'authenticated' ? session.user.id : null;
  };
  const deps = {
    store,
    vault,
    switcher,
    navigate: (url: string) => void visits.push({ url, activeUserId: activeUserId() }),
    signInHref: (username: string, next: string) => `/login?methode=password&email=${username}&next=${encodeURIComponent(next)}`,
    homeHref: '/chats',
  };
  return { store, vault, switcher, signIn, visits, deps, activeUserId };
}

describe('pushTapAccountRoute — la décision', () => {
  test('sans destinataire (passerelle antérieure), le toucher reste ce qu’il était', () => {
    const device = makeDevice();
    device.signIn(alice, 'ta');
    expect(
      pushTapAccountRoute({
        recipientUserId: null,
        session: device.store.getState().session,
        accounts: device.vault.list(),
        isKept: (id) => device.vault.hasPreservedSession(id),
      }),
    ).toEqual({ kind: 'active' });
  });

  test('le compte actif est le destinataire : inchangé', () => {
    const device = makeDevice();
    device.signIn(alice, 'ta');
    expect(
      pushTapAccountRoute({
        recipientUserId: 'a1',
        session: device.store.getState().session,
        accounts: device.vault.list(),
        isKept: (id) => device.vault.hasPreservedSession(id),
      }),
    ).toEqual({ kind: 'active' });
  });

  test('un autre compte gardé : bascule', () => {
    const device = makeDevice();
    device.signIn(bob, 'tb');
    device.switcher.suspend();
    device.signIn(alice, 'ta');
    expect(
      pushTapAccountRoute({
        recipientUserId: 'b2',
        session: device.store.getState().session,
        accounts: device.vault.list(),
        isKept: (id) => device.vault.hasPreservedSession(id),
      }),
    ).toEqual({ kind: 'kept', userId: 'b2' });
  });

  test('un compte listé dont la session n’est plus gardée : connexion pré-remplie', () => {
    const device = makeDevice();
    device.signIn(alice, 'ta');
    device.vault.noteActive(bob, false);
    device.vault.noteActive(alice);
    expect(
      pushTapAccountRoute({
        recipientUserId: 'b2',
        session: device.store.getState().session,
        accounts: device.vault.list(),
        isKept: (id) => device.vault.hasPreservedSession(id),
      }),
    ).toEqual({ kind: 'sign-in', username: 'bob' });
  });

  test('un compte que l’appareil ne connaît pas : inconnu', () => {
    const device = makeDevice();
    device.signIn(alice, 'ta');
    expect(
      pushTapAccountRoute({
        recipientUserId: 'zz9',
        session: device.store.getState().session,
        accounts: device.vault.list(),
        isKept: (id) => device.vault.hasPreservedSession(id),
      }),
    ).toEqual({ kind: 'unknown' });
  });

  test('aucune session ouverte et un destinataire nommé : jamais « actif »', () => {
    const device = makeDevice();
    expect(
      pushTapAccountRoute({
        recipientUserId: 'a1',
        session: device.store.getState().session,
        accounts: device.vault.list(),
        isKept: (id) => device.vault.hasPreservedSession(id),
      }),
    ).toEqual({ kind: 'unknown' });
  });
});

describe('openPushTapForAccount — ce que le toucher fait', () => {
  test('compte actif : la conversation s’ouvre, dans sa session', () => {
    const device = makeDevice();
    device.signIn(alice, 'ta');
    openPushTapForAccount(device.deps, { recipientUserId: 'a1', url: '/c/conv-a' });
    expect(device.visits).toEqual([{ url: '/c/conv-a', activeUserId: 'a1' }]);
  });

  test('compte gardé : bascule SANS mot de passe, PUIS la conversation, ouverte dans la session du destinataire', () => {
    const device = makeDevice();
    device.signIn(bob, 'tb');
    device.switcher.suspend();
    device.signIn(alice, 'ta');

    openPushTapForAccount(device.deps, { recipientUserId: 'b2', url: '/c/conv-b' });

    expect(device.visits).toEqual([{ url: '/c/conv-b', activeUserId: 'b2' }]);
    expect(device.vault.hasPreservedSession('a1')).toBe(true);
  });

  test('compte listé sans session : connexion pré-remplie qui revient à la conversation, jamais ouverte dans le compte actif', () => {
    const device = makeDevice();
    device.signIn(alice, 'ta');
    device.vault.noteActive(bob, false);
    device.vault.noteActive(alice);

    openPushTapForAccount(device.deps, { recipientUserId: 'b2', url: '/c/conv-b' });

    expect(device.visits).toEqual([
      { url: `/login?methode=password&email=bob&next=${encodeURIComponent('/c/conv-b')}`, activeUserId: null },
    ]);
    expect(device.vault.hasPreservedSession('a1')).toBe(true);
  });

  test('compte inconnu : l’application s’ouvre sans la conversation, le compte actif intact', () => {
    const device = makeDevice();
    device.signIn(alice, 'ta');

    openPushTapForAccount(device.deps, { recipientUserId: 'zz9', url: '/c/conv-z' });

    expect(device.visits).toEqual([{ url: '/chats', activeUserId: 'a1' }]);
  });
});

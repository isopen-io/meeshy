import { describe, expect, test } from 'bun:test';

import { createAccountSwitcher, createAccountVault, type PreservedSession } from './accounts';
import { KEPT_PRODUCTION_SESSIONS } from './kept-session-limit';
import { PRODUCTION_ORIGIN } from './production-origin';
import { createSessionStore, type SessionStorage, type SessionUser } from './session';

/**
 * SEPT SESSIONS GARDÉES EN PRODUCTION, COMPTES ILLIMITÉS (#21245, jumelle web
 * de #21244). « Changer de compte » garde la session, « Se déconnecter » la
 * ferme ; au-delà de sept sessions de production gardées, la connexion
 * suivante ferme la moins récemment utilisée — serveur compris — et son compte
 * reste listé. Le staging n'est pas compté, et un compte retient l'origine de
 * l'API qui l'a ouvert : jamais un jeton ne part vers une autre.
 */

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const DAY_S = 24 * 60 * 60;
const STAGING_ORIGIN = 'https://gate.staging.meeshy.me';

function memoryStorage(seed: Readonly<Record<string, string>> = {}): SessionStorage & { readonly raw: Map<string, string> } {
  const raw = new Map(Object.entries(seed));
  return {
    raw,
    getItem: (key) => raw.get(key) ?? null,
    setItem: (key, value) => {
      raw.set(key, value);
    },
    removeItem: (key) => {
      raw.delete(key);
    },
  };
}

const userNumber = (n: number): SessionUser => ({ id: `u${n}`, username: `user${n}` });

function makeDevice({ origin = PRODUCTION_ORIGIN, storage = memoryStorage() }: { readonly origin?: string; readonly storage?: ReturnType<typeof memoryStorage> } = {}) {
  const clock = { now: NOW };
  const now = () => clock.now;
  const store = createSessionStore({ storage, now });
  const vault = createAccountVault({ storage, now, origin });
  const ended: PreservedSession[] = [];
  const switcher = createAccountSwitcher({ vault, store, now, endServerSession: (session) => ended.push(session) });
  /** Une connexion par mot de passe : la session s'établit, l'écran l'admet. */
  const signIn = (user: SessionUser, keepsSession?: boolean) => {
    clock.now += 1000;
    store.getState().establish({ user, token: `t-${user.id}`, sessionToken: `s-${user.id}`, expiresIn: DAY_S });
    switcher.admit(user, keepsSession);
  };
  /** « Ajouter un compte » : le compte actif est gardé, puis on se connecte au suivant. */
  const addAccount = (user: SessionUser) => {
    switcher.suspend();
    signIn(user);
  };
  const activeId = () => {
    const session = store.getState().session;
    return session.status === 'authenticated' ? session.user.id : null;
  };
  const kept = () => vault.list().filter((account) => vault.hasPreservedSession(account.user.id)).map((account) => account.user.id);
  return { storage, clock, store, vault, switcher, ended, signIn, addAccount, activeId, kept };
}

function deviceWith(count: number, options?: Parameters<typeof makeDevice>[0]) {
  const device = makeDevice(options);
  device.signIn(userNumber(1));
  Array.from({ length: count - 1 }, (_, index) => device.addAccount(userNumber(index + 2)));
  return device;
}

describe('sept sessions gardées en production', () => {
  test('la limite est sept', () => {
    expect(KEPT_PRODUCTION_SESSIONS).toBe(7);
  });

  test('sept comptes connectés gardent tous leur session', () => {
    const device = deviceWith(7);

    expect(device.activeId()).toBe('u7');
    expect(device.kept().sort()).toEqual(['u1', 'u2', 'u3', 'u4', 'u5', 'u6']);
    expect(device.ended).toEqual([]);
  });

  test('la 8e connexion ferme la session gardée la moins récemment utilisée, serveur compris', () => {
    const device = deviceWith(8);

    expect(device.activeId()).toBe('u8');
    expect(device.kept().sort()).toEqual(['u2', 'u3', 'u4', 'u5', 'u6', 'u7']);
    expect(device.ended.map((session) => session.token)).toEqual(['t-u1']);
    expect(device.storage.raw.get('meeshy.accounts') ?? '').not.toContain('"t-u1"');
  });

  test('le compte évincé reste listé, et sa reprise redemande le mot de passe', () => {
    const device = deviceWith(8);

    expect(device.vault.list().map((account) => account.user.id)).toContain('u1');
    expect(device.vault.list()).toHaveLength(8);
    expect(device.switcher.switchTo('u1')).toBe('needs-password');
  });

  test('« moins récemment utilisée » suit l’usage, pas l’ordre de connexion', () => {
    const device = deviceWith(7);
    device.clock.now += 1000;
    expect(device.switcher.switchTo('u1')).toBe('switched');

    device.addAccount(userNumber(8));

    expect(device.ended.map((session) => session.token)).toEqual(['t-u2']);
    expect(device.switcher.switchTo('u1')).toBe('switched');
  });

  test('les comptes enregistrés sont illimités : douze connexions, douze comptes listés, sept sessions gardées', () => {
    const device = deviceWith(12);

    expect(device.vault.list()).toHaveLength(12);
    expect(device.kept()).toHaveLength(KEPT_PRODUCTION_SESSIONS - 1);
    expect(device.ended.map((session) => session.token)).toEqual(['t-u1', 't-u2', 't-u3', 't-u4', 't-u5']);
  });

  test('passer d’un compte gardé à l’autre n’évince personne', () => {
    const device = deviceWith(7);
    ['u1', 'u3', 'u5', 'u2'].forEach((id) => {
      device.clock.now += 1000;
      expect(device.switcher.switchTo(id)).toBe('switched');
    });

    expect(device.ended).toEqual([]);
    expect(device.kept()).toHaveLength(6);
  });

  test('un compte créé hors de l’écran de connexion compte aussi dès qu’on le quitte', () => {
    const device = deviceWith(7);
    device.switcher.suspend();
    device.clock.now += 1000;
    device.store.getState().establish({ user: userNumber(8), token: 't-u8', sessionToken: 's-u8', expiresIn: DAY_S });

    expect(device.switcher.switchTo('u7')).toBe('switched');

    expect(device.ended.map((session) => session.token)).toEqual(['t-u1']);
    expect(device.vault.hasPreservedSession('u8')).toBe(true);
  });
});

describe('le staging n’est pas compté', () => {
  test('huit comptes sur le staging gardent tous leur session', () => {
    const device = deviceWith(8, { origin: STAGING_ORIGIN });

    expect(device.kept()).toHaveLength(7);
    expect(device.ended).toEqual([]);
  });
});

describe('changer de compte n’est pas se déconnecter', () => {
  test('changer garde la session : on revient sans mot de passe', () => {
    const device = deviceWith(2);

    device.switcher.suspend();

    expect(device.switcher.switchTo('u2')).toBe('switched');
    expect(device.ended).toEqual([]);
  });

  test('se déconnecter ferme la session : la reprise redemande le mot de passe', () => {
    const device = deviceWith(2);

    device.store.getState().clearSession();

    expect(device.vault.list().map((account) => account.user.id)).toContain('u2');
    expect(device.switcher.switchTo('u2')).toBe('needs-password');
  });
});

describe('un compte retient l’origine de son API', () => {
  test('un coffre servi par une autre origine ne liste pas ses comptes et ne rend jamais leurs jetons', () => {
    const production = deviceWith(2);
    const elsewhere = makeDevice({ origin: STAGING_ORIGIN, storage: production.storage });

    expect(elsewhere.vault.list()).toEqual([]);
    expect(elsewhere.vault.hasPreservedSession('u1')).toBe(false);
    expect(elsewhere.vault.take('u1')).toBeNull();
    expect(elsewhere.switcher.switchTo('u1')).toBe('needs-password');
  });

  test('un compte ouvert sur une autre origine ne fait pas disparaître ceux de la première', () => {
    const production = deviceWith(2);
    const elsewhere = makeDevice({ origin: STAGING_ORIGIN, storage: production.storage });
    elsewhere.signIn(userNumber(9));

    const back = makeDevice({ storage: production.storage });
    expect(back.vault.list().map((account) => account.user.id)).toEqual(['u2', 'u1']);
    expect(back.vault.hasPreservedSession('u1')).toBe(true);
  });

  test('une entrée écrite avant l’origine appartient à l’origine qui la lit', () => {
    const storage = memoryStorage({
      'meeshy.accounts': JSON.stringify({
        accounts: [{ user: { id: 'u1', username: 'user1' }, keepsSession: true, lastActiveAt: NOW, session: { token: 't', sessionToken: 's', expiresAt: NOW + 1000 } }],
      }),
    });
    const device = makeDevice({ storage });

    expect(device.vault.list().map((account) => account.origin)).toEqual([PRODUCTION_ORIGIN]);
    expect(device.vault.hasPreservedSession('u1')).toBe(true);
  });
});

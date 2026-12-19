import { describe, expect, test } from 'bun:test';

import { createAccountSwitcher, createAccountVault, type PreservedSession } from './accounts';
import { PRODUCTION_ORIGIN } from './production-origin';
import { admitProvenSession } from './proven-session';
import { admitOpenedSessions } from './session-admission';
import { createSessionStore, type SessionStorage, type SessionUser } from './session';

/**
 * LA LIMITE S'APPLIQUE DÈS QU'UNE SESSION S'OUVRE (#21280) — inscription et
 * lien magique comprises, pas seulement au geste suivant.
 */

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const DAY_S = 24 * 60 * 60;

function memoryStorage(): SessionStorage {
  const raw = new Map<string, string>();
  return {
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

function deviceWithSevenKept() {
  const storage = memoryStorage();
  const clock = { now: NOW };
  const now = () => clock.now;
  const store = createSessionStore({ storage, now, origin: PRODUCTION_ORIGIN });
  const vault = createAccountVault({ storage, now, origin: PRODUCTION_ORIGIN });
  const ended: PreservedSession[] = [];
  const switcher = createAccountSwitcher({ vault, store, now, endServerSession: (session) => ended.push(session) });
  Array.from({ length: 7 }, (_, index) => {
    clock.now += 1000;
    const user = userNumber(index + 1);
    store.getState().establish({ user, token: `t-${user.id}`, sessionToken: `s-${user.id}`, expiresIn: DAY_S });
    switcher.admit(user);
    switcher.suspend();
  });
  admitOpenedSessions({ store, admit: (user) => switcher.admit(user) });
  clock.now += 1000;
  return { store, vault, ended };
}

describe('la limite dès l’ouverture d’une session', () => {
  test('une inscription évince la session gardée la moins récemment utilisée', () => {
    const device = deviceWithSevenKept();

    device.store.getState().establish({ user: userNumber(8), token: 't-u8', sessionToken: 's-u8', expiresIn: DAY_S });

    expect(device.ended.map((session) => session.token)).toEqual(['t-u1']);
    expect(device.vault.list().map((account) => account.user.id)).toContain('u8');
  });

  test('un lien magique aussi', () => {
    const device = deviceWithSevenKept();

    admitProvenSession(device.store, { kind: 'session', user: userNumber(8), token: 't-u8', sessionToken: 's-u8', expiresIn: DAY_S, receivedAt: NOW });

    expect(device.ended.map((session) => session.token)).toEqual(['t-u1']);
  });

  test('une session déjà ouverte au démarrage est admise à l’installation', () => {
    const storage = memoryStorage();
    const store = createSessionStore({ storage, now: () => NOW, origin: PRODUCTION_ORIGIN });
    store.getState().establish({ user: userNumber(1), token: 't', sessionToken: 's', expiresIn: DAY_S });
    const admitted: string[] = [];

    admitOpenedSessions({ store, admit: (user) => admitted.push(user.id) });
    store.getState().updateUser({ displayName: 'Un' });

    expect(admitted).toEqual(['u1']);
  });
});

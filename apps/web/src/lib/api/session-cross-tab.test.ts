import { describe, expect, test } from 'bun:test';

import { createAccountVault } from './accounts';
import { keepRealtimeConnection } from './realtime-identity';
import { exclusiveOver, type LockManagerLike } from './renewal-lock';
import { createSessionStore, heldAccountOf, type SessionStorage, type SessionStoreApi } from './session';
import { followSharedSession, type StorageEventTarget } from './session-follow';
import { adoptPersisted, followStorageChange, renewHeldToken } from './session-shared';
import { SUPERSEDED_WAIT_MS, createSessionRenewer, type RenewalCall, type RenewedSession } from './session-renewal';
import type { ApiResult } from './http';

const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);
const ORIGIN = 'https://gate.test';
const KEY = 'meeshy.session';

const segment = (value: unknown): string =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const jwt = ({ gen, iat = NOW / 1000 - 86_400 + gen, sid = 'sid-ada', expiresAtMs }: { readonly gen: number; readonly iat?: number; readonly sid?: string; readonly expiresAtMs: number }): string =>
  `${segment({ alg: 'HS256' })}.${segment({ userId: 'u-ada', sid, gen, iat, exp: expiresAtMs / 1000 })}.s`;

const GEN0 = jwt({ gen: 0, expiresAtMs: NOW - 1_000 });
const GEN1 = jwt({ gen: 1, expiresAtMs: NOW + 86_400_000 });
const GEN1_LATER = jwt({ gen: 1, iat: NOW / 1000, expiresAtMs: NOW + 86_400_000 });
const GEN2 = jwt({ gen: 2, expiresAtMs: NOW + 2 * 86_400_000 });

type Listener = (event: { readonly key: string | null }) => void;

function sharedDisk() {
  const raw = new Map<string, string>();
  const tabs: { readonly listeners: Set<Listener> }[] = [];
  const tab = (): { readonly storage: SessionStorage; readonly target: StorageEventTarget } => {
    const self = { listeners: new Set<Listener>() };
    tabs.push(self);
    const tell = (key: string): void => tabs.filter((other) => other !== self).forEach((other) => [...other.listeners].forEach((listener) => listener({ key })));
    return {
      storage: {
        getItem: (key) => raw.get(key) ?? null,
        setItem: (key, value) => {
          const changed = raw.get(key) !== value;
          raw.set(key, value);
          if (changed) tell(key);
        },
        removeItem: (key) => {
          if (raw.delete(key)) tell(key);
        },
      },
      target: { addEventListener: (_type, listener) => void self.listeners.add(listener) },
    };
  };
  return { raw, tab, persistedToken: (): string | null => (raw.has(KEY) ? (JSON.parse(raw.get(KEY) ?? '{}') as { token?: string }).token ?? null : null) };
}

const ADA = { id: 'u-ada', username: 'ada' };
const BOB = { id: 'u-bob', username: 'bob' };

const tokenOf = (store: SessionStoreApi): string | null => heldAccountOf(store.getState().session)?.token ?? null;

const served = (token: string): ApiResult<RenewedSession> => ({ ok: true, data: { token, sessionToken: 'sess-ada', expiresIn: 86_400 } });

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function fakeLocks(): LockManagerLike {
  const tails = new Map<string, Promise<unknown>>();
  return {
    request: (name, _options, task) => {
      const run = (tails.get(name) ?? Promise.resolve()).then(() => task());
      tails.set(name, run.catch(() => undefined));
      return run;
    },
  };
}

function twoTabs({ following = false, locks }: { readonly following?: boolean; readonly locks?: LockManagerLike } = {}) {
  const shared = sharedDisk();
  const calls: { readonly tab: 'a' | 'b'; readonly token: string }[] = [];
  const refused: string[] = [];
  const pauses: number[] = [];
  const during: { pause: () => void | Promise<void> } = { pause: () => undefined };
  const responders: { a: RenewalCall; b: RenewalCall } = { a: async () => served(GEN1), b: async () => served(GEN1) };
  const open = (name: 'a' | 'b') => {
    const { storage, target } = shared.tab();
    const disk = { storage, origin: ORIGIN };
    const store = createSessionStore({ storage, now: () => NOW, origin: ORIGIN });
    const vault = createAccountVault({ storage, now: () => NOW, origin: ORIGIN });
    const renewer = createSessionRenewer({
      store,
      disk,
      now: () => NOW,
      call: (request) => {
        calls.push({ tab: name, token: request.token });
        return responders[name](request);
      },
      onRefused: () => {
        refused.push(name);
        store.getState().clearSession();
      },
      shelved: { read: (userId) => vault.preserved(userId), write: (userId, session) => vault.restash(userId, session) },
      ...(locks === undefined ? {} : { exclusive: exclusiveOver(locks) }),
      pause: async (ms) => {
        pauses.push(ms);
        await during.pause();
      },
    });
    if (following) followSharedSession(target, () => followStorageChange(store, disk));
    return { store, storage, disk, vault, renewer };
  };
  const a = open('a');
  a.store.getState().establish({ user: ADA, token: GEN0, sessionToken: 'sess-ada', expiresIn: 365 * 86_400 });
  const b = open('b');
  b.store.getState().restoreSession();
  return { disk: shared, a, b, calls, refused, responders, pauses, during };
}

describe('deux onglets, une session — le jeton persisté est adopté, jamais rejoué (#24006, #24001)', () => {
  test('avant de renouveler, l’onglet adopte le jeton que l’autre a déjà obtenu, sans appeler /auth/refresh', async () => {
    const { a, b, calls, disk } = twoTabs();
    await a.renewer.ensureFresh();
    expect(tokenOf(b.store)).toBe(GEN0);

    expect(b.renewer.isDue()).toBe(true);
    await b.renewer.ensureFresh();

    expect(calls).toEqual([{ tab: 'a', token: GEN0 }]);
    expect(tokenOf(b.store)).toBe(GEN1);
    expect(disk.persistedToken()).toBe(GEN1);
  });

  test('sur un 401, l’onglet adopte le jeton persisté et fait rejouer, sans renouveler ni fermer la session', async () => {
    const { a, b, calls, refused } = twoTabs();
    await a.renewer.ensureFresh();

    expect(await b.renewer.renewAfterRefusal(GEN0, 'u-ada')).toBe('renewed');

    expect(calls).toEqual([{ tab: 'a', token: GEN0 }]);
    expect(tokenOf(b.store)).toBe(GEN1);
    expect(refused).toEqual([]);
  });

  test('une session non gardée dont l’autre onglet a rouvert le compte adopte au lieu de se fermer', async () => {
    const { a, b, refused } = twoTabs();
    b.store.getState().keepSession(false);
    a.store.getState().establish({ user: ADA, token: GEN2, sessionToken: 'sess-ada-2', expiresIn: 86_400 });

    expect(await b.renewer.renewAfterRefusal(GEN0, 'u-ada')).toBe('renewed');
    expect(tokenOf(b.store)).toBe(GEN2);
    expect(refused).toEqual([]);
  });

  test('le jeton d’un AUTRE compte n’est jamais adopté : l’onglet renouvelle le sien', async () => {
    const { a, b, calls, disk } = twoTabs();
    a.store.getState().establish({ user: BOB, token: 'jeton-bob', sessionToken: 'sess-bob', expiresIn: 86_400 });

    await b.renewer.ensureFresh();

    expect(calls).toEqual([{ tab: 'b', token: GEN0 }]);
    expect(b.store.getState().session).toMatchObject({ status: 'authenticated', user: { id: 'u-ada' }, token: GEN1 });
    expect(disk.persistedToken()).toBe('jeton-bob');
  });

  test('la session d’une autre passerelle n’est pas adoptée', () => {
    const { b, disk } = twoTabs();
    disk.raw.set(KEY, JSON.stringify({ user: ADA, token: GEN1, sessionToken: 'sess-ada', expiresAt: NOW + 1, origin: 'https://ailleurs.test' }));

    expect(adoptPersisted(b.store, b.disk)).toBe('foreign');
    expect(tokenOf(b.store)).toBe(GEN0);
  });

  test('un jeton persisté PLUS ANCIEN que le jeton tenu n’est pas adopté : le disque est réparé', () => {
    const { a, b, disk } = twoTabs();
    b.store.getState().renewToken({ userId: 'u-ada', presentedToken: GEN0, token: GEN2, sessionToken: 'sess-ada', expiresIn: 86_400 });
    a.store.getState().establish({ user: ADA, token: GEN1, sessionToken: 'sess-ada', expiresIn: 86_400 });
    expect(disk.persistedToken()).toBe(GEN1);

    expect(adoptPersisted(b.store, b.disk)).toBe('unchanged');

    expect(tokenOf(b.store)).toBe(GEN2);
    expect(disk.persistedToken()).toBe(GEN2);
  });

  test('l’adoption garde le compte tenu derrière une identité anonyme', () => {
    const { a, b } = twoTabs();
    b.store.getState().adoptAnonymous({ sessionToken: 'anon-1', guest: { participantId: null, nickname: 'x', conversationId: 'c-1', link: 'l-1', mayWrite: true } });
    a.store.getState().renewToken({ userId: 'u-ada', presentedToken: GEN0, token: GEN1, sessionToken: 'sess-ada', expiresIn: 86_400 });

    expect(adoptPersisted(b.store, b.disk)).toBe('adopted');
    expect(b.store.getState().session).toMatchObject({ status: 'guest', sessionToken: 'anon-1', account: { token: GEN1 } });
  });
});

const forged = (claims: Record<string, unknown>): string => `${segment({ alg: 'HS256' })}.${segment({ sid: 'sid-x', gen: 9, iat: NOW / 1000, exp: NOW / 1000 + 86_400, ...claims })}.s`;

describe('une entrée écrite sur le disque n’est crue que si le JETON nomme le compte tenu', () => {
  for (const [cause, token] of [
    ['le jeton d’un autre compte sous l’identifiant du compte tenu', forged({ userId: 'u-bob' })],
    ['un jeton sans `userId`', forged({})],
    ['un jeton illisible', 'jeton-opaque'],
  ] as const) {
    test(`${cause} ⇒ étranger : ni adopté, ni cause de fermeture`, async () => {
      const { b, disk, calls, responders } = twoTabs({ following: true });
      responders.b = async () => served(GEN1);
      const intruder = disk.tab().storage;

      intruder.setItem(KEY, JSON.stringify({ user: ADA, token, sessionToken: 'sess-ada', expiresAt: NOW + 86_400_000, origin: ORIGIN }));

      expect(b.store.getState().session).toMatchObject({ status: 'authenticated', user: { id: 'u-ada' }, token: GEN0 });
      expect(adoptPersisted(b.store, b.disk)).toBe('foreign');
      expect(await b.renewer.renewAfterRefusal(GEN0, 'u-ada')).toBe('renewed');
      expect(calls).toEqual([{ tab: 'b', token: GEN0 }]);
      expect(tokenOf(b.store)).toBe(GEN1);
    });
  }

  test('le coffre ne fait pas adopter le jeton d’un autre compte rangé sous ce compte', async () => {
    const { a, b, calls } = twoTabs();
    a.vault.noteActive(ADA);
    a.vault.stash('u-ada', { token: forged({ userId: 'u-bob' }), sessionToken: 'sess-ada', expiresAt: NOW + 86_400_000 });
    a.store.getState().establish({ user: BOB, token: 'jeton-bob', sessionToken: 'sess-bob', expiresIn: 86_400 });

    await b.renewer.ensureFresh();

    expect(calls).toEqual([{ tab: 'b', token: GEN0 }]);
    expect(tokenOf(b.store)).toBe(GEN1);
  });
});

describe('un rejeu refusé relit le disque une fois avant de fermer', () => {
  test('le disque tient un jeton plus récent : adopté, sans renouveler', async () => {
    const { a, b, calls, refused } = twoTabs();
    a.store.getState().renewToken({ userId: 'u-ada', presentedToken: GEN0, token: GEN1, sessionToken: 'sess-ada', expiresIn: 86_400 });

    expect(await b.renewer.renewAfterRefusal(GEN0, 'u-ada', true)).toBe('renewed');

    expect(tokenOf(b.store)).toBe(GEN1);
    expect(calls).toEqual([]);
    expect(refused).toEqual([]);
  });

  test('rien de plus récent : le renouveleur ne rappelle pas /auth/refresh et laisse le transport fermer', async () => {
    const { b, calls, refused } = twoTabs();

    expect(await b.renewer.renewAfterRefusal(GEN0, 'u-ada', true)).toBeNull();

    expect(calls).toEqual([]);
    expect(refused).toEqual([]);
    expect(tokenOf(b.store)).toBe(GEN0);
  });
});

describe('deux onglets — un écrit plus ancien n’écrase jamais un plus récent', () => {
  test('la réponse d’un renouvellement plus ancienne que le disque n’est ni écrite ni tenue', () => {
    const { a, b, disk } = twoTabs();
    a.store.getState().renewToken({ userId: 'u-ada', presentedToken: GEN0, token: GEN2, sessionToken: 'sess-ada', expiresIn: 86_400 });

    expect(renewHeldToken(b.store, b.disk, { userId: 'u-ada', presentedToken: GEN0, token: GEN1, sessionToken: 'sess-ada', expiresIn: 86_400 })).toBe(true);

    expect(disk.persistedToken()).toBe(GEN2);
    expect(tokenOf(b.store)).toBe(GEN2);
  });

  test('même génération servie aux deux onglets : le dernier émis reste, quel que soit l’ordre d’écriture', () => {
    const { a, b, disk } = twoTabs();
    a.store.getState().renewToken({ userId: 'u-ada', presentedToken: GEN0, token: GEN1_LATER, sessionToken: 'sess-ada', expiresIn: 86_400 });
    renewHeldToken(b.store, b.disk, { userId: 'u-ada', presentedToken: GEN0, token: GEN1, sessionToken: 'sess-ada', expiresIn: 86_400 });

    expect(disk.persistedToken()).toBe(GEN1_LATER);
    expect(tokenOf(b.store)).toBe(GEN1_LATER);
  });
});

describe('deux onglets — l’événement `storage`', () => {
  test('le jeton renouvelé par un onglet est adopté par l’autre dès qu’il est écrit', async () => {
    const { a, b, calls } = twoTabs({ following: true });

    await a.renewer.ensureFresh();

    expect(tokenOf(b.store)).toBe(GEN1);
    expect(b.renewer.isDue()).toBe(false);
    await b.renewer.ensureFresh();
    expect(calls).toEqual([{ tab: 'a', token: GEN0 }]);
  });

  test('la déconnexion dans un onglet ferme la session de l’autre, sans rien effacer du disque', () => {
    const { a, b, disk } = twoTabs({ following: true });
    disk.raw.set('meeshy.accounts', 'intact');

    a.store.getState().clearSession();

    expect(b.store.getState().session).toEqual({ status: 'anonymous' });
    expect(disk.raw.get('meeshy.accounts')).toBe('intact');
  });

  test('une déconnexion suivie d’une autre connexion, vue en retard, n’efface pas la session du nouveau compte', () => {
    const { a, b, disk } = twoTabs();
    const late: Listener[] = [];
    followSharedSession({ addEventListener: (_type, listener) => void late.push(listener) }, () => followStorageChange(b.store, b.disk));
    a.store.getState().clearSession();
    a.store.getState().establish({ user: BOB, token: 'jeton-bob', sessionToken: 'sess-bob', expiresIn: 86_400 });

    late.forEach((listener) => listener({ key: KEY }));

    expect(disk.persistedToken()).toBe('jeton-bob');
    expect(b.store.getState().session).toMatchObject({ status: 'authenticated', user: { id: 'u-ada' } });
  });

  test('la session fermée d’un onglet resté sur un compte quitté ailleurs n’efface pas celle du compte ouvert depuis', () => {
    const { a, b, disk } = twoTabs({ following: true });
    a.store.getState().establish({ user: BOB, token: 'jeton-bob', sessionToken: 'sess-bob', expiresIn: 86_400 });

    b.store.getState().clearSession();

    expect(b.store.getState().session).toEqual({ status: 'anonymous' });
    expect(disk.persistedToken()).toBe('jeton-bob');
    expect(a.store.getState().session).toMatchObject({ status: 'authenticated', user: { id: 'u-bob' } });
  });

  test('une autre clé du stockage ne fait rien relire ; un `clear()` (clé nulle) fait relire', () => {
    const { b, disk } = twoTabs();
    const listeners: Listener[] = [];
    followSharedSession({ addEventListener: (_type, listener) => void listeners.push(listener) }, () => followStorageChange(b.store, b.disk));
    disk.raw.delete(KEY);

    listeners.forEach((listener) => listener({ key: 'meeshy.scheme' }));
    expect(tokenOf(b.store)).toBe(GEN0);

    listeners.forEach((listener) => listener({ key: null }));
    expect(b.store.getState().session).toEqual({ status: 'anonymous' });
  });

  test('un invité de lien sans compte n’est pas fermé par la disparition d’une session', () => {
    const disk = sharedDisk();
    const { storage, target } = disk.tab();
    const store = createSessionStore({ storage, now: () => NOW, origin: ORIGIN });
    store.getState().establishGuest({ sessionToken: 'anon-1', guest: { participantId: null, nickname: 'x', conversationId: 'c-1', link: 'l-1', mayWrite: true } });
    followSharedSession(target, () => followStorageChange(store, { storage, origin: ORIGIN }));

    disk.tab().storage.removeItem(KEY);

    expect(store.getState().session.status).toBe('guest');
  });
});

const SUPERSEDED: ApiResult<RenewedSession> = { ok: false, status: 401, error: 'Jeton remplacé', code: 'SESSION_TOKEN_SUPERSEDED' };

describe('401 SESSION_TOKEN_SUPERSEDED — la session vit, le jeton est ailleurs (#24001)', () => {
  test('le jeton plus récent est déjà sur le disque : adopté, la requête se rejoue, la session reste', async () => {
    const { a, b, refused, responders, pauses } = twoTabs();
    responders.b = async () => {
      a.store.getState().renewToken({ userId: 'u-ada', presentedToken: GEN0, token: GEN1, sessionToken: 'sess-ada', expiresIn: 86_400 });
      return SUPERSEDED;
    };

    expect(await b.renewer.renewAfterRefusal(GEN0, 'u-ada')).toBe('renewed');

    expect(tokenOf(b.store)).toBe(GEN1);
    expect(refused).toEqual([]);
    expect(pauses).toEqual([]);
  });

  test('rien de plus récent encore : l’onglet attend l’écriture de l’autre, puis l’adopte', async () => {
    const { a, b, refused, responders, pauses, during } = twoTabs();
    responders.b = async () => SUPERSEDED;
    during.pause = () => {
      if (pauses.length === 3) a.store.getState().renewToken({ userId: 'u-ada', presentedToken: GEN0, token: GEN1, sessionToken: 'sess-ada', expiresIn: 86_400 });
    };

    expect(await b.renewer.renewAfterRefusal(GEN0, 'u-ada')).toBe('renewed');

    expect(tokenOf(b.store)).toBe(GEN1);
    expect(refused).toEqual([]);
    expect(pauses).toHaveLength(3);
  });

  test('l’événement `storage` arrive pendant l’attente : la mémoire a déjà le jeton, la session reste', async () => {
    const { a, b, refused, responders, during } = twoTabs({ following: true });
    responders.b = async () => SUPERSEDED;
    during.pause = () => void a.store.getState().renewToken({ userId: 'u-ada', presentedToken: GEN0, token: GEN1, sessionToken: 'sess-ada', expiresIn: 86_400 });

    expect(await b.renewer.renewAfterRefusal(GEN0, 'u-ada')).toBe('renewed');
    expect(tokenOf(b.store)).toBe(GEN1);
    expect(refused).toEqual([]);
  });

  test('aucun jeton plus récent n’arrive dans le délai : alors seulement la session se ferme', async () => {
    const { b, refused, responders, pauses } = twoTabs();
    responders.b = async () => SUPERSEDED;

    expect(await b.renewer.renewAfterRefusal(GEN0, 'u-ada')).toBe('refused');

    expect(refused).toEqual(['b']);
    expect(pauses.reduce((total, ms) => total + ms, 0)).toBe(SUPERSEDED_WAIT_MS);
  });
});

describe('deux onglets — un seul renouvellement en vol ENTRE onglets', () => {
  test('deux onglets dont le jeton expire au même instant : un seul présente le jeton, l’autre adopte', async () => {
    const { a, b, calls, responders, disk } = twoTabs({ locks: fakeLocks() });
    const flight = deferred<ApiResult<RenewedSession>>();
    responders.a = () => flight.promise;
    responders.b = async () => served(GEN2);

    const first = a.renewer.ensureFresh();
    const second = b.renewer.ensureFresh();
    await Promise.resolve();
    flight.resolve(served(GEN1));
    await Promise.all([first, second]);

    expect(calls).toEqual([{ tab: 'a', token: GEN0 }]);
    expect(tokenOf(a.store)).toBe(GEN1);
    expect(tokenOf(b.store)).toBe(GEN1);
    expect(disk.persistedToken()).toBe(GEN1);
  });

  test('sans Web Locks, la course que le serveur tolère laisse le jeton le plus récent sur le disque et chez les deux', async () => {
    const { a, b, calls, responders, disk } = twoTabs({ following: true });
    const slow = deferred<ApiResult<RenewedSession>>();
    responders.a = () => slow.promise;
    responders.b = async () => served(GEN1_LATER);

    const first = a.renewer.ensureFresh();
    await b.renewer.ensureFresh();
    slow.resolve(served(GEN1));
    await first;

    expect(calls.map((call) => call.tab).sort()).toEqual(['a', 'b']);
    expect(disk.persistedToken()).toBe(GEN1_LATER);
    expect(tokenOf(a.store)).toBe(GEN1_LATER);
    expect(tokenOf(b.store)).toBe(GEN1_LATER);
  });
});

describe('deux onglets, deux comptes — le compte rangé au coffre ne garde pas un jeton périmé', () => {
  test('l’onglet resté sur le compte quitté ailleurs écrit son jeton renouvelé dans le coffre', async () => {
    const { a, b, calls } = twoTabs();
    a.vault.noteActive(ADA);
    a.vault.stash('u-ada', { token: GEN0, sessionToken: 'sess-ada', expiresAt: NOW + 86_400_000 });
    a.store.getState().establish({ user: BOB, token: 'jeton-bob', sessionToken: 'sess-bob', expiresIn: 86_400 });

    await b.renewer.ensureFresh();

    expect(calls).toEqual([{ tab: 'b', token: GEN0 }]);
    expect(a.vault.preserved('u-ada')).toMatchObject({ token: GEN1 });
  });

  test('le coffre tient un jeton plus récent pour ce compte : il est adopté, sans renouveler', async () => {
    const { a, b, calls } = twoTabs();
    a.vault.noteActive(ADA);
    a.vault.stash('u-ada', { token: GEN1, sessionToken: 'sess-ada', expiresAt: NOW + 86_400_000 });
    a.store.getState().establish({ user: BOB, token: 'jeton-bob', sessionToken: 'sess-bob', expiresIn: 86_400 });

    await b.renewer.ensureFresh();

    expect(calls).toEqual([]);
    expect(tokenOf(b.store)).toBe(GEN1);
  });

  test('`restash` n’invente pas de jeton rangé pour un compte actif', () => {
    const { a } = twoTabs();
    a.vault.noteActive(ADA);

    a.vault.restash('u-ada', { token: GEN1, sessionToken: 'sess-ada', expiresAt: NOW + 1 });

    expect(a.vault.preserved('u-ada')).toBeNull();
    expect(a.vault.hasPreservedSession('u-ada')).toBe(false);
  });
});

describe('deux onglets — le socket repart avec le jeton adopté', () => {
  test('l’adoption recrée la connexion temps réel sous le jeton neuf', async () => {
    const { a, b } = twoTabs({ following: true });
    const opened: (string | undefined)[] = [];
    let destroyed = 0;
    const live = keepRealtimeConnection({
      open: (auth) => {
        opened.push(auth.token);
        return { destroy: () => void (destroyed += 1) };
      },
      onChange: () => undefined,
    });
    b.store.subscribe((state) => live.sync(state.session));
    live.sync(b.store.getState().session);

    await a.renewer.ensureFresh();

    expect(opened).toEqual([GEN0, GEN1]);
    expect(destroyed).toBe(1);
  });
});

describe('exclusiveOver — le verrou entre onglets, avec repli', () => {
  test('sans gestionnaire de verrous, la tâche s’exécute directement', async () => {
    expect(await exclusiveOver(undefined)('n', async () => 'fait')).toBe('fait');
  });

  test('un verrou qui ne vient pas dans le délai ne retient pas le renouvellement', async () => {
    const stuck: LockManagerLike = {
      request: (_name, options) =>
        new Promise((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => reject(new DOMException('délai', 'AbortError')));
        }),
    };
    expect(await exclusiveOver(stuck, 5)('n', async () => 'fait')).toBe('fait');
  });

  test('un gestionnaire qui lève à la demande n’empêche pas la tâche', async () => {
    const broken: LockManagerLike = {
      request: () => {
        throw new Error('SecurityError');
      },
    };
    expect(await exclusiveOver(broken)('n', async () => 'fait')).toBe('fait');
  });

  test('l’échec de la tâche elle-même est rendu, la tâche n’est pas rejouée', async () => {
    let runs = 0;
    const outcome = exclusiveOver(fakeLocks())('n', async () => {
      runs += 1;
      throw new Error('tâche');
    });
    expect(await outcome.then(() => 'rendu', (error: unknown) => (error instanceof Error ? error.message : 'autre'))).toBe('tâche');
    expect(runs).toBe(1);
  });
});

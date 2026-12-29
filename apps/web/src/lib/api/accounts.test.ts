import { describe, expect, test } from 'bun:test';

import { forgetAccountCaches } from './account-caches';
import {
  createAccountSwitcher,
  createAccountVault,
  forgettingLocalData,
  purgeAccountLocalData,
  type PreservedSession,
} from './accounts';
import { profileEditsStorageKey } from './profile-edits';
import { reactionReplayStorageKey } from './reaction-replay';
import { rowGesturesStorageKey } from './row-gestures';
import { createAppQueryClient } from './query-client';
import { createSessionStore, type SessionStorage, type SessionUser } from './session';

/**
 * PLUSIEURS COMPTES SUR L'APPAREIL (#8286) — le coffre des comptes et la
 * bascule, éprouvés contre le VRAI magasin de session (jamais un mock) : ce
 * qui compte est ce que la session devient, et ce qui reste sur le disque.
 */

const NOW = Date.UTC(2026, 8, 27, 12, 0, 0);
const DAY_S = 24 * 60 * 60;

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

const alice: SessionUser = { id: 'a1', username: 'alice', displayName: 'Alice', avatar: 'https://cdn/a.png', systemLanguage: 'fr' };
const bob: SessionUser = { id: 'b2', username: 'bob', displayName: 'Bob' };

function makeDevice() {
  const storage = memoryStorage();
  const clock = { now: NOW };
  const now = () => clock.now;
  const store = createSessionStore({ storage, now });
  const vault = createAccountVault({ storage, now });
  const ended: PreservedSession[] = [];
  const switcher = createAccountSwitcher({ vault, store, now, endServerSession: (session) => ended.push(session) });
  const signIn = (user: SessionUser, token: string, keepsSession?: boolean) => {
    store.getState().establish({ user, token, sessionToken: `s-${token}`, expiresIn: DAY_S });
    vault.noteActive(user, keepsSession);
  };
  const activeToken = () => {
    const session = store.getState().session;
    return session.status === 'authenticated' ? session.token : null;
  };
  return { storage, clock, store, vault, switcher, ended, signIn, activeToken };
}

describe('le premier compte', () => {
  test('est gardé par défaut, sans question', () => {
    const device = makeDevice();
    expect(device.switcher.offersKeepSignedIn()).toBe(false);

    device.signIn(alice, 'tA');

    expect(device.vault.list().map((a) => [a.user.username, a.keepsSession])).toEqual([['alice', true]]);
  });
});

describe('la case « Rester connecté »', () => {
  test('est proposée dès qu’un autre compte garde sa session', () => {
    const device = makeDevice();
    device.signIn(alice, 'tA');
    device.switcher.suspend();

    expect(device.store.getState().session.status).toBe('anonymous');
    expect(device.switcher.offersKeepSignedIn()).toBe(true);
  });

  test('n’est pas proposée si le seul compte listé a été déconnecté', () => {
    const device = makeDevice();
    device.signIn(alice, 'tA');
    device.store.getState().clearSession();

    expect(device.switcher.offersKeepSignedIn()).toBe(false);
  });
});

describe('changer de compte', () => {
  test('va et revient entre deux comptes gardés, sans mot de passe', () => {
    const device = makeDevice();
    device.signIn(alice, 'tA');
    device.switcher.suspend();
    device.signIn(bob, 'tB', true);

    expect(device.switcher.switchTo('a1')).toBe('switched');
    expect(device.activeToken()).toBe('tA');
    expect(device.switcher.switchTo('b2')).toBe('switched');
    expect(device.activeToken()).toBe('tB');
  });

  test('la bascule rend l’identité du compte, projection comprise', () => {
    const device = makeDevice();
    device.signIn(alice, 'tA');
    device.switcher.suspend();
    device.signIn(bob, 'tB');
    device.switcher.switchTo('a1');

    const session = device.store.getState().session;
    expect(session.status === 'authenticated' ? session.user : null).toEqual(alice);
  });

  test('un compte connecté SANS « rester connecté » est fermé quand on le quitte', () => {
    const device = makeDevice();
    device.signIn(alice, 'tA');
    device.switcher.suspend();
    device.signIn(bob, 'tB', false);

    expect(device.switcher.switchTo('a1')).toBe('switched');

    expect(device.vault.hasPreservedSession('b2')).toBe(false);
    expect(device.ended.map((s) => s.token)).toEqual(['tB']);
    expect(device.switcher.switchTo('b2')).toBe('needs-password');
  });

  test('les jetons du compte ACTIF ne dorment jamais dans le coffre', () => {
    const device = makeDevice();
    device.signIn(alice, 'tA');
    device.switcher.suspend();
    device.signIn(bob, 'tB');
    device.switcher.switchTo('a1');

    const stored = device.storage.raw.get('meeshy.accounts') ?? '';
    expect(stored).not.toContain('"tA"');
    expect(stored).toContain('"tB"');
  });

  test('une session GARDÉE dont l’horizon annoncé est passé se reprend sans mot de passe : c’est son renouvellement qui dira si elle vaut encore (#23996)', () => {
    const device = makeDevice();
    device.signIn(alice, 'tA');
    device.switcher.suspend();
    device.clock.now = NOW + (DAY_S + 1) * 1000;

    expect(device.vault.hasPreservedSession('a1')).toBe(true);
    expect(device.switcher.switchTo('a1')).toBe('switched');
    expect(device.activeToken()).toBe('tA');
  });

  test('« Rester connecté » décoché à la connexion : la session ouverte porte ce choix (#23996)', () => {
    const device = makeDevice();
    device.signIn(alice, 'tA');
    device.switcher.suspend();
    device.store.getState().establish({ user: bob, token: 'tB', sessionToken: 's-tB', expiresIn: DAY_S });

    device.switcher.admit(bob, false);

    expect(device.store.getState().session).toMatchObject({ user: { id: 'b2' }, kept: false });
    expect(JSON.parse(device.storage.raw.get('meeshy.session') ?? '')).toMatchObject({ kept: false });
  });

  test('la case cochée, ou non proposée : la session ouverte est gardée', () => {
    const device = makeDevice();
    device.store.getState().establish({ user: alice, token: 'tA', sessionToken: 's-tA', expiresIn: DAY_S });

    device.switcher.admit(alice);

    const session = device.store.getState().session;
    expect(session.status === 'authenticated' ? session.kept : false).toBeUndefined();
  });

  test('un compte inconnu redemande le mot de passe', () => {
    expect(makeDevice().switcher.switchTo('zz')).toBe('needs-password');
  });
});

describe('déconnexion', () => {
  test('le compte reste listé, et y revenir exige le mot de passe', () => {
    const device = makeDevice();
    device.signIn(alice, 'tA');
    device.store.getState().clearSession();

    expect(device.vault.list().map((a) => a.user.username)).toEqual(['alice']);
    expect(device.switcher.switchTo('a1')).toBe('needs-password');
  });

  test('retirer un compte l’efface de la liste ET du coffre', () => {
    const device = makeDevice();
    device.signIn(alice, 'tA');
    device.switcher.suspend();
    device.vault.forget('a1');

    expect(device.vault.list()).toEqual([]);
    expect(device.storage.raw.get('meeshy.accounts') ?? '').not.toContain('tA');
  });

  test('retirer un compte efface aussi le cache rangé de ce compte (#8674)', () => {
    const device = makeDevice();
    const client = createAppQueryClient({ storage: device.storage, buster: 't', session: device.store });
    const vault = forgettingLocalData(device.vault, (userId) =>
      forgetAccountCaches({ userId, storage: device.storage, cacheStorage: { keys: async () => [], delete: async () => false } }),
    );
    device.signIn(alice, 'tA');
    client.setQueryData(['conversations'], [{ id: 'c-a', title: 'liste d’Alice' }]);
    device.switcher.suspend();
    device.signIn(bob, 'tB');
    expect([...device.storage.raw.values()].join('\n')).toContain('liste d’Alice');

    vault.forget('a1');

    expect([...device.storage.raw.values()].join('\n')).not.toContain('liste d’Alice');
    expect(vault.list().map((a) => a.user.username)).toEqual(['bob']);
  });
});

describe('le coffre', () => {
  test('liste le compte le plus récemment actif en tête', () => {
    const device = makeDevice();
    device.signIn(alice, 'tA');
    device.switcher.suspend();
    device.clock.now = NOW + 1000;
    device.signIn(bob, 'tB');

    expect(device.vault.list().map((a) => a.user.username)).toEqual(['bob', 'alice']);
  });

  test('un coffre dont la seule entrée est corrompue rend vide, jamais une exception', () => {
    const storage = memoryStorage({ 'meeshy.accounts': '{"accounts":[{"user":{"id":1}}]}' });
    expect(createAccountVault({ storage, now: () => NOW }).list()).toEqual([]);
    const garbage = memoryStorage({ 'meeshy.accounts': 'pas du json' });
    expect(createAccountVault({ storage: garbage, now: () => NOW }).list()).toEqual([]);
  });

  /* #25110 — une entrée illisible ne coûte QU'ELLE. Le parse était par LOT :
     une seule entrée abîmée rendait `[]`, et comme toute écriture relit
     d'abord, la connexion suivante gravait un coffre qui ne contenait plus
     qu'elle — les autres comptes et leurs sessions gardées partaient du
     disque. */
  const vaultWith = (...entries: readonly unknown[]) => memoryStorage({ 'meeshy.accounts': JSON.stringify({ accounts: entries }) });
  const entryOf = (user: SessionUser, session: PreservedSession | null = null) => ({
    user,
    keepsSession: true,
    lastActiveAt: NOW,
    session,
    origin: 'http://localhost:3000',
  });

  test('une entrée illisible parmi d’autres ne fait tomber qu’elle', () => {
    const storage = vaultWith(entryOf(alice), { user: { id: 1 } }, entryOf(bob));

    const listed = createAccountVault({ storage, now: () => NOW, origin: 'http://localhost:3000' }).list();

    expect(listed.map((account) => account.user.username)).toEqual(['alice', 'bob']);
  });

  test('et la connexion qui suit n’efface pas les comptes qu’elle masquait', () => {
    const kept: PreservedSession = { token: 'tA', sessionToken: 's-tA', expiresAt: NOW + DAY_S * 1000 };
    const storage = vaultWith(entryOf(alice, kept), { lastActiveAt: 'hier' });
    const vault = createAccountVault({ storage, now: () => NOW, origin: 'http://localhost:3000' });

    vault.noteActive(bob);

    // Même instant pour les deux entrées : le tri retombe sur l'identifiant (`a1` < `b2`).
    expect(vault.list().map((account) => account.user.username)).toEqual(['alice', 'bob']);
    expect(vault.preserved('a1')).toEqual(kept);
    expect(storage.raw.get('meeshy.accounts') ?? '').toContain('alice');
  });

  test('ne retient de l’utilisateur que les champs de la session', () => {
    const device = makeDevice();
    device.vault.noteActive({ ...alice, email: 'alice@x.io', role: 'ADMIN' } as SessionUser);

    const stored = device.storage.raw.get('meeshy.accounts') ?? '';
    expect(stored).not.toContain('alice@x.io');
    expect(stored).not.toContain('ADMIN');
  });

  test('survit à un rechargement', () => {
    const device = makeDevice();
    device.signIn(alice, 'tA');
    device.switcher.suspend();

    const reloaded = createAccountVault({ storage: device.storage, now: () => NOW });
    expect(reloaded.hasPreservedSession('a1')).toBe(true);
  });
});

describe('les données locales d’un compte déconnecté', () => {
  test('partent, celles des autres comptes restent', () => {
    const storage = memoryStorage({
      'meeshy.draft.u_a1.c1': '{}',
      'meeshy.draft.story.a1': '{}',
      'meeshy.studio.audience.a1': 'PUBLIC',
      'meeshy.reading-mode.u_a1.c1': 'focal',
      'meeshy.last-opened.u_a1.c1': '1',
      'meeshy.draft.u_b2.c1': '{}',
      'meeshy.draft.story.b2': '{}',
      'meeshy.call-journal.u_a1': '[]',
      'meeshy.call-journal.u_a1.call-1': '[]',
      'meeshy.call-journal.u_b2': '[]',
      'meeshy.composer-wand.u_a1.c1': '[]',
      'meeshy.composer-wand.u_b2.c1': '[]',
      'meeshy.translation-offer.u_a1': '[]',
      'meeshy.translation-offer.u_b2': '[]',
      'meeshy.compose-language.u_a1': '[["c1","en"]]',
      'meeshy.compose-language.u_b2': '[["c1","de"]]',
      'meeshy.audio-autoplay.u_a1': '1',
      'meeshy.audio-autoplay.u_b2': '1',
      'meeshy.scheme': 'dark',
    });

    purgeAccountLocalData({ storage, userId: 'a1', keys: [...storage.raw.keys()] });

    expect([...storage.raw.keys()].sort()).toEqual([
      'meeshy.audio-autoplay.u_b2',
      'meeshy.call-journal.u_b2',
      'meeshy.compose-language.u_b2',
      'meeshy.composer-wand.u_b2.c1',
      'meeshy.draft.story.b2',
      'meeshy.draft.u_b2.c1',
      'meeshy.scheme',
      'meeshy.translation-offer.u_b2',
    ]);
  });

  test('ses gestes de rangée en attente partent avec lui (#18917), jamais ceux d’un autre compte', () => {
    const storage = memoryStorage({
      [rowGesturesStorageKey('a1')]: '[]',
      [rowGesturesStorageKey('b2')]: '[]',
    });

    purgeAccountLocalData({ storage, userId: 'a1', keys: [...storage.raw.keys()] });

    expect([...storage.raw.keys()]).toEqual([rowGesturesStorageKey('b2')]);
  });

  test('ses réactions en attente partent avec lui (#5868), jamais celles d’un autre compte', () => {
    const storage = memoryStorage({
      [reactionReplayStorageKey('a1')]: '[]',
      [reactionReplayStorageKey('b2')]: '[]',
    });

    purgeAccountLocalData({ storage, userId: 'a1', keys: [...storage.raw.keys()] });

    expect([...storage.raw.keys()]).toEqual([reactionReplayStorageKey('b2')]);
  });

  test('ses éditions de profil en attente partent avec lui (#6325), jamais celles d’un autre compte', () => {
    const storage = memoryStorage({
      [profileEditsStorageKey('a1')]: '[]',
      [profileEditsStorageKey('b2')]: '[]',
    });

    purgeAccountLocalData({ storage, userId: 'a1', keys: [...storage.raw.keys()] });

    expect([...storage.raw.keys()]).toEqual([profileEditsStorageKey('b2')]);
  });

  test('ses identités anonymes tenues partent avec lui (#8816), jamais celles d’un autre compte', () => {
    const storage = memoryStorage({
      'meeshy.anonymous-sessions.u_a1': '[]',
      'meeshy.anonymous-sessions.u_b2': '[]',
    });

    purgeAccountLocalData({ storage, userId: 'a1', keys: [...storage.raw.keys()] });

    expect([...storage.raw.keys()]).toEqual(['meeshy.anonymous-sessions.u_b2']);
  });
});

describe('la liste des comptes montre MA photo du moment (#8886)', () => {
  test('une photo confirmée réécrit ma ligne, sans me faire remonter ni toucher aux autres', () => {
    const device = makeDevice();
    device.signIn(alice, 't-alice');
    device.clock.now = NOW + 1000;
    device.signIn(bob, 't-bob');
    device.clock.now = NOW + 2000;

    device.vault.refreshUser({ ...bob, avatar: '2026/09/b2/avatar_2.webp' });

    const listed = device.vault.list();
    expect(listed.map((account) => account.user.id)).toEqual(['b2', 'a1']);
    expect(listed[0]?.user.avatar).toBe('2026/09/b2/avatar_2.webp');
    expect(listed[0]?.lastActiveAt).toBe(NOW + 1000);
    expect(listed[1]?.user.avatar).toBe('https://cdn/a.png');
  });

  test('un compte que l’appareil ne connaît pas n’est pas ajouté par une photo', () => {
    const device = makeDevice();
    device.signIn(alice, 't-alice');
    device.vault.refreshUser({ ...bob, avatar: 'x.webp' });
    expect(device.vault.list().map((account) => account.user.id)).toEqual(['a1']);
  });

  test('quitter un compte range son identité du MOMENT, pas celle de sa première connexion', () => {
    const device = makeDevice();
    device.signIn(alice, 't-alice');
    device.store.getState().updateUser({ avatar: '2026/09/a1/avatar_2.webp' });

    device.switcher.suspend();

    expect(device.vault.list()[0]?.user.avatar).toBe('2026/09/a1/avatar_2.webp');
    expect(device.vault.hasPreservedSession('a1')).toBe(true);
  });
});

describe('un compte gardé reçoit le jeton renouvelé (#23996)', () => {
  test('le jeton renouvelé pendant la session est celui que le coffre range, et celui que la bascule rend', () => {
    const device = makeDevice();
    device.signIn(alice, 'ta');
    device.store.getState().renewToken({ userId: alice.id, presentedToken: 'ta', token: 'ta-renouvele', expiresIn: DAY_S });

    device.switcher.suspend();
    device.signIn(bob, 'tb');

    expect(device.vault.list().find((account) => account.user.id === alice.id)?.session).toMatchObject({ token: 'ta-renouvele', sessionToken: 's-ta' });
    expect(device.switcher.switchTo(alice.id)).toBe('switched');
    expect(device.activeToken()).toBe('ta-renouvele');
  });
});

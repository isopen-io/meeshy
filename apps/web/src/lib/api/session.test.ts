import { describe, expect, test } from 'bun:test';

import { createSessionStore, type SessionStorage, type SessionUser } from './session';

/**
 * LE MAGASIN DE SESSION (#5605, T3) — `zustand/vanilla`, motif
 * `conversation-store.ts:26-32` : `createStore` rend le magasin observable
 * HORS de tout composant, exactement ce qu'un témoin exploite ici.
 *
 * `storage` ET `now` INJECTABLES (motif `scheme.test.ts`) : pas de DOM, un
 * `Map` en mémoire, et une horloge FIGÉE — l'échéance d'une session est une
 * comparaison à `Date.now()`, donc un témoin qui la laisserait courir
 * mesurerait la machine, pas la règle.
 */

/** Horloge figée — la doctrine des captures du README, portée aux témoins. */
const FIXED_NOW = Date.UTC(2026, 8, 7, 12, 0, 0);

function fakeStorage(seed: Readonly<Record<string, string>> = {}): SessionStorage & { readonly raw: Map<string, string> } {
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

describe('createSessionStore — état initial', () => {
  test('anonymous, aucun jeton', () => {
    const store = createSessionStore({ storage: fakeStorage(), now: () => FIXED_NOW });
    expect(store.getState().session).toEqual({ status: 'anonymous' });
  });
});

describe('createSessionStore — establish()', () => {
  test('⇒ authenticated ET écrit `meeshy.session` dans le storage', () => {
    const storage = fakeStorage();
    const store = createSessionStore({ storage, now: () => FIXED_NOW, origin: 'https://gate.meeshy.me' });

    store.getState().establish({
      user: { id: 'u-1', username: 'ada', displayName: 'Ada' },
      token: 'jwt-1',
      sessionToken: 'sess-1',
      expiresIn: 86_400,
    });

    expect(store.getState().session).toEqual({
      status: 'authenticated',
      user: { id: 'u-1', username: 'ada', displayName: 'Ada' },
      token: 'jwt-1',
      sessionToken: 'sess-1',
      expiresAt: FIXED_NOW + 86_400_000,
    });
    const persisted = JSON.parse(storage.raw.get('meeshy.session')!);
    expect(persisted).toEqual({
      token: 'jwt-1',
      sessionToken: 'sess-1',
      user: { id: 'u-1', username: 'ada', displayName: 'Ada' },
      expiresAt: FIXED_NOW + 86_400_000,
      origin: 'https://gate.meeshy.me',
    });
  });
});

/**
 * L'INVITÉ D'UN LIEN (#5561) — une SESSION, pas un état d'écran. Ce qui se
 * garde ici : sa créance est un jeton de session (jamais un JWT), son identité
 * est PROJETÉE comme celle d'un compte, son horizon est posé côté client, et
 * une entrée écrite AVANT ce lot (sans `kind`) reste un compte.
 */
const GUEST = {
  participantId: 'p-invitee',
  nickname: 'Awa',
  conversationId: 'c-deploiement',
  link: 'mshy_equipe_7f3a',
  mayWrite: true,
};

const GUEST_HORIZON_MS = 24 * 60 * 60 * 1000;

describe('createSessionStore — establishGuest() (#5561)', () => {
  test('⇒ guest, jeton de session, et l’entrée persistée se DÉCLARE invitée', () => {
    const storage = fakeStorage();
    const store = createSessionStore({ storage, now: () => FIXED_NOW, origin: 'https://gate.meeshy.me' });

    store.getState().establishGuest({ sessionToken: 'anon_abc', guest: GUEST });

    expect(store.getState().session).toEqual({
      status: 'guest',
      sessionToken: 'anon_abc',
      guest: GUEST,
      expiresAt: FIXED_NOW + GUEST_HORIZON_MS,
    });
    expect(JSON.parse(storage.raw.get('meeshy.session')!)).toEqual({
      kind: 'guest',
      sessionToken: 'anon_abc',
      guest: GUEST,
      expiresAt: FIXED_NOW + GUEST_HORIZON_MS,
      origin: 'https://gate.meeshy.me',
    });
  });

  /** La MÊME discipline que `pickSessionUser` (règle 1) : un objet NEUF, cinq
   * champs, et rien de ce que la charge de jonction transporte à côté. */
  test('la projection : rien de la charge de jonction ne suit dans le stockage', () => {
    const storage = fakeStorage();
    const store = createSessionStore({ storage, now: () => FIXED_NOW });

    store.getState().establishGuest({
      sessionToken: 'anon_abc',
      guest: { ...GUEST, entry: { rights: { canSendFiles: true } }, deviceFingerprint: 'Mozilla/5.0' } as never,
    });

    const session = store.getState().session;
    if (session.status !== 'guest') throw new Error('unreachable');
    expect(Object.keys(session.guest).sort()).toEqual(['conversationId', 'link', 'mayWrite', 'nickname', 'participantId']);
    expect(storage.raw.get('meeshy.session')).not.toContain('Mozilla');
  });

  test('un invité restauré retrouve son lien et sa conversation — sans eux, rien ne se rejoue', () => {
    const storage = fakeStorage({
      'meeshy.session': JSON.stringify({ kind: 'guest', sessionToken: 'anon_abc', guest: GUEST, expiresAt: FIXED_NOW + 1_000 }),
    });
    const store = createSessionStore({ storage, now: () => FIXED_NOW });

    store.getState().restoreSession();

    expect(store.getState().session).toEqual({
      status: 'guest',
      sessionToken: 'anon_abc',
      guest: GUEST,
      expiresAt: FIXED_NOW + 1_000,
    });
  });

  test('un invité PÉRIMÉ ⇒ anonymous et purgé, comme un compte', () => {
    const storage = fakeStorage({
      'meeshy.session': JSON.stringify({ kind: 'guest', sessionToken: 'anon_abc', guest: GUEST, expiresAt: FIXED_NOW - 1 }),
    });
    const store = createSessionStore({ storage, now: () => FIXED_NOW });

    store.getState().restoreSession();

    expect(store.getState().session).toEqual({ status: 'anonymous' });
    expect(storage.raw.has('meeshy.session')).toBe(false);
  });

  test('les familles de pièces jointes du lien (#10003) se persistent et se restaurent avec l’invité', () => {
    const storage = fakeStorage();
    createSessionStore({ storage, now: () => FIXED_NOW })
      .getState()
      .establishGuest({ sessionToken: 'anon_abc', guest: { ...GUEST, attachmentKinds: ['text', 'audio'] } });
    const reloaded = createSessionStore({ storage, now: () => FIXED_NOW });

    reloaded.getState().restoreSession();

    const session = reloaded.getState().session;
    expect(session.status === 'guest' ? session.guest.attachmentKinds : 'perdue').toEqual(['text', 'audio']);
  });

  test('une famille enregistrée inconnue de ce client ne déconnecte pas l’invité — la règle du composeur l’écarte', () => {
    const storage = fakeStorage({
      'meeshy.session': JSON.stringify({ kind: 'guest', sessionToken: 'a', guest: { ...GUEST, attachmentKinds: ['exe'] }, expiresAt: FIXED_NOW + 1_000 }),
    });
    const store = createSessionStore({ storage, now: () => FIXED_NOW });

    store.getState().restoreSession();

    const session = store.getState().session;
    expect(session.status === 'guest' ? session.guest.attachmentKinds : 'perdue').toEqual(['exe']);
  });

  const CORROMPUS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ['aux familles qui ne sont pas des noms', { kind: 'guest', sessionToken: 'a', guest: { ...GUEST, attachmentKinds: [42] }, expiresAt: FIXED_NOW + 1_000 }],
    ['jeton vide', { kind: 'guest', sessionToken: '', guest: GUEST, expiresAt: FIXED_NOW + 1_000 }],
    ['sans conversation', { kind: 'guest', sessionToken: 'a', guest: { ...GUEST, conversationId: '' }, expiresAt: FIXED_NOW + 1_000 }],
    ['sans lien', { kind: 'guest', sessionToken: 'a', guest: { ...GUEST, link: '' }, expiresAt: FIXED_NOW + 1_000 }],
    ['sans identité', { kind: 'guest', sessionToken: 'a', expiresAt: FIXED_NOW + 1_000 }],
  ];

  for (const [cause, entree] of CORROMPUS) {
    test(`invité ${cause} ⇒ anonymous et purgé — fail-closed`, () => {
      const storage = fakeStorage({ 'meeshy.session': JSON.stringify(entree) });
      const store = createSessionStore({ storage, now: () => FIXED_NOW });

      store.getState().restoreSession();

      expect(store.getState().session).toEqual({ status: 'anonymous' });
      expect(storage.raw.has('meeshy.session')).toBe(false);
    });
  }

  /** Une entrée écrite AVANT #5561 ne porte pas `kind` : l'absence est la
   * valeur par défaut « compte », jamais une corruption. */
  test('une entrée SANS `kind` reste un compte — la bascule ne déconnecte personne', () => {
    const storage = fakeStorage({
      'meeshy.session': JSON.stringify({
        token: 'jwt-1',
        sessionToken: 'sess-1',
        user: { id: 'u-1', username: 'ada' },
        expiresAt: FIXED_NOW + 1_000,
      }),
    });
    const store = createSessionStore({ storage, now: () => FIXED_NOW });

    store.getState().restoreSession();

    expect(store.getState().session.status).toBe('authenticated');
  });

  test('clearSession() ferme une session d’invité comme une autre', () => {
    const storage = fakeStorage();
    const store = createSessionStore({ storage, now: () => FIXED_NOW });

    store.getState().establishGuest({ sessionToken: 'anon_abc', guest: GUEST });
    store.getState().clearSession();

    expect(store.getState().session).toEqual({ status: 'anonymous' });
    expect(storage.raw.has('meeshy.session')).toBe(false);
  });

  test('updateUser() reste sans effet sur un invité : il n’y a pas de soi à modifier', () => {
    const store = createSessionStore({ storage: fakeStorage(), now: () => FIXED_NOW });
    store.getState().establishGuest({ sessionToken: 'anon_abc', guest: GUEST });

    store.getState().updateUser({ displayName: 'Autre' });

    expect(store.getState().session).toEqual({
      status: 'guest',
      sessionToken: 'anon_abc',
      guest: GUEST,
      expiresAt: FIXED_NOW + GUEST_HORIZON_MS,
    });
  });
});

describe('createSessionStore — restoreSession()', () => {
  test('storage pré-rempli ⇒ authenticated avec les MÊMES jetons — la session est tenue', () => {
    const storage = fakeStorage({
      'meeshy.session': JSON.stringify({
        token: 'jwt-2',
        sessionToken: 'sess-2',
        user: { id: 'u-2', username: 'bo' },
        expiresAt: FIXED_NOW + 86_400_000,
      }),
    });
    const store = createSessionStore({ storage, now: () => FIXED_NOW });

    store.getState().restoreSession();

    expect(store.getState().session).toEqual({
      status: 'authenticated',
      user: { id: 'u-2', username: 'bo' },
      token: 'jwt-2',
      sessionToken: 'sess-2',
      expiresAt: FIXED_NOW + 86_400_000,
    });
  });

  test('rien en storage ⇒ reste anonymous', () => {
    const store = createSessionStore({ storage: fakeStorage(), now: () => FIXED_NOW });
    store.getState().restoreSession();
    expect(store.getState().session).toEqual({ status: 'anonymous' });
  });

  test('JSON invalide ⇒ anonymous, PAS d’exception, l’entrée est purgée', () => {
    const storage = fakeStorage({ 'meeshy.session': '{ pas du json' });
    const store = createSessionStore({ storage, now: () => FIXED_NOW });

    expect(() => store.getState().restoreSession()).not.toThrow();

    expect(store.getState().session).toEqual({ status: 'anonymous' });
    expect(storage.raw.has('meeshy.session')).toBe(false);
  });

  test('champs manquants (pas de sessionToken) ⇒ anonymous, purgé — fail-closed', () => {
    const storage = fakeStorage({
      'meeshy.session': JSON.stringify({
        token: 'jwt-3',
        user: { id: 'u-3', username: 'c' },
        expiresAt: FIXED_NOW + 1_000,
      }),
    });
    const store = createSessionStore({ storage, now: () => FIXED_NOW });

    store.getState().restoreSession();

    expect(store.getState().session).toEqual({ status: 'anonymous' });
    expect(storage.raw.has('meeshy.session')).toBe(false);
  });
});

/**
 * CE QUI PART À CÔTÉ DU JETON (doctrine cycle 125 du CLAUDE.md racine) — la
 * charge SERVIE par `login.ts:206` est `formatUserResponse(user, permissions)`
 * (`routes/auth/types.ts:131-165`), soit VINGT-SEPT champs : `email`,
 * `phoneNumber`, `role`, `lastLoginIp`, `lastLoginLocation`,
 * `lastLoginDevice`, `permissions`… Le TYPE `SessionUser` en déclare quatre,
 * mais TypeScript est STRUCTUREL : il ne retire rien à l'exécution. Sans
 * projection, `localStorage` garde durablement, sur la machine du lecteur,
 * son adresse IP et la géolocalisation de sa dernière connexion.
 */
const SERVED_USER = {
  id: 'u-9',
  username: 'ada',
  displayName: 'Ada',
  avatar: 'https://cdn.example/a.png',
  firstName: 'Ada',
  lastName: 'Lovelace',
  email: 'ada@example.io',
  phoneNumber: '+33600000000',
  role: 'USER',
  lastLoginIp: '203.0.113.7',
  lastLoginLocation: 'Paris, FR',
  lastLoginDevice: 'Chrome / macOS',
  permissions: { canAccessAdmin: false },
};

describe('createSessionStore — la projection de l’utilisateur', () => {
  test('establish() ne retient NI ne persiste rien d’autre que les quatre champs déclarés', () => {
    const storage = fakeStorage();
    const store = createSessionStore({ storage, now: () => FIXED_NOW });

    store.getState().establish({ user: SERVED_USER, token: 'jwt', sessionToken: 'sess', expiresIn: 86400 });

    const session = store.getState().session;
    if (session.status !== 'authenticated') throw new Error('unreachable');
    expect(Object.keys(session.user).sort()).toEqual(['avatar', 'displayName', 'id', 'username']);

    const persisted = JSON.parse(storage.raw.get('meeshy.session')!) as { user: Record<string, unknown> };
    expect(Object.keys(persisted.user).sort()).toEqual(['avatar', 'displayName', 'id', 'username']);
    expect(storage.raw.get('meeshy.session')).not.toContain('203.0.113.7');
    expect(storage.raw.get('meeshy.session')).not.toContain('ada@example.io');
  });

  test('beginTwoFactor() ne retient que les sept champs de login.ts:145-158', () => {
    const store = createSessionStore({ storage: fakeStorage(), now: () => FIXED_NOW });

    store.getState().beginTwoFactor({ user: SERVED_USER, twoFactorToken: 'tok' });

    const session = store.getState().session;
    if (session.status !== 'pending2fa') throw new Error('unreachable');
    expect(Object.keys(session.user).sort()).toEqual([
      'avatar',
      'displayName',
      'email',
      'firstName',
      'id',
      'lastName',
      'username',
    ]);
    expect(Object.keys(session.user)).not.toContain('lastLoginIp');
  });
});

/**
 * F6 (#5650) — le Prisme du lecteur vient de la SESSION en source `gateway` :
 * `SessionUser` gagne les trois rangs servis par `formatUserResponse`
 * (`services/gateway/src/routes/auth/types.ts:146-148`).
 */
describe('createSessionStore — F6, les trois langues du Prisme', () => {
  test('establish() projette les trois langues et jamais email', () => {
    const storage = fakeStorage();
    const store = createSessionStore({ storage, now: () => FIXED_NOW });

    store.getState().establish({
      user: {
        ...SERVED_USER,
        systemLanguage: 'en',
        regionalLanguage: 'fr',
        customDestinationLanguage: null,
      },
      token: 'jwt',
      sessionToken: 'sess',
      expiresIn: 86400,
    });

    const session = store.getState().session;
    if (session.status !== 'authenticated') throw new Error('unreachable');
    expect(session.user.systemLanguage).toBe('en');
    expect(session.user.regionalLanguage).toBe('fr');
    expect(session.user.customDestinationLanguage).toBeNull();
    expect('email' in session.user).toBe(false);
  });

  test('une entrée persistée SANS langues (forme d’avant ce lot) se restaure encore', () => {
    const storage = fakeStorage({
      'meeshy.session': JSON.stringify({
        token: 'jwt-old',
        sessionToken: 'sess-old',
        user: { id: 'u-old', username: 'old' },
        expiresAt: FIXED_NOW + 86_400_000,
      }),
    });
    const store = createSessionStore({ storage, now: () => FIXED_NOW });

    store.getState().restoreSession();

    expect(store.getState().session).toEqual({
      status: 'authenticated',
      user: { id: 'u-old', username: 'old' },
      token: 'jwt-old',
      sessionToken: 'sess-old',
      expiresAt: FIXED_NOW + 86_400_000,
    });
  });
});

/**
 * « LA SESSION EST TENUE » ne peut pas vouloir dire « une session PÉRIMÉE est
 * présentée comme tenue » : le jeton servi porte sa durée (`expiresIn`,
 * `login.ts:211` — 24 h, ou 365 j sous `rememberDevice`), et un JWT expiré
 * fait 401 sur le PREMIER appel. Restaurer un écran authentifié pour le
 * défaire aussitôt est un état de plus, pas une session tenue.
 */
describe('createSessionStore — l’expiration', () => {
  test('une session encore valide est restaurée', () => {
    const storage = fakeStorage({
      'meeshy.session': JSON.stringify({
        token: 'jwt-4',
        sessionToken: 'sess-4',
        user: { id: 'u-4', username: 'dd' },
        expiresAt: FIXED_NOW + 1_000,
      }),
    });
    const store = createSessionStore({ storage, now: () => FIXED_NOW });

    store.getState().restoreSession();

    expect(store.getState().session.status).toBe('authenticated');
  });

  test('un compte dont l’échéance annoncée est passée est RESTAURÉ : c’est le renouvellement en ligne qui dira s’il vaut encore (#23996)', () => {
    const storage = fakeStorage({
      'meeshy.session': JSON.stringify({
        token: 'jwt-5',
        sessionToken: 'sess-5',
        user: { id: 'u-5', username: 'ee' },
        expiresAt: FIXED_NOW - 1,
      }),
    });
    const store = createSessionStore({ storage, now: () => FIXED_NOW });

    store.getState().restoreSession();

    expect(store.getState().session).toMatchObject({ status: 'authenticated', token: 'jwt-5', sessionToken: 'sess-5' });
    expect(storage.raw.has('meeshy.session')).toBe(true);
  });

  test('une entrée SANS échéance est corrompue — fail-closed, jamais « valide pour toujours »', () => {
    const storage = fakeStorage({
      'meeshy.session': JSON.stringify({
        token: 'jwt-6',
        sessionToken: 'sess-6',
        user: { id: 'u-6', username: 'ff' },
      }),
    });
    const store = createSessionStore({ storage, now: () => FIXED_NOW });

    store.getState().restoreSession();

    expect(store.getState().session).toEqual({ status: 'anonymous' });
    expect(storage.raw.has('meeshy.session')).toBe(false);
  });
});

describe('createSessionStore — clearSession() (miroir SessionSnapshotStore.wipe())', () => {
  test('⇒ anonymous, clé retirée du storage', () => {
    const storage = fakeStorage();
    const store = createSessionStore({ storage, now: () => FIXED_NOW });
    store
      .getState()
      .establish({ user: { id: 'u-1', username: 'ada' }, token: 't', sessionToken: 's', expiresIn: 86_400 });

    store.getState().clearSession();

    expect(store.getState().session).toEqual({ status: 'anonymous' });
    expect(storage.raw.has('meeshy.session')).toBe(false);
  });

  test('idempotent : deux appels rendent le même état', () => {
    const store = createSessionStore({ storage: fakeStorage(), now: () => FIXED_NOW });
    store.getState().clearSession();
    store.getState().clearSession();
    expect(store.getState().session).toEqual({ status: 'anonymous' });
  });
});

/**
 * LA LANGUE DE L'INVITÉ (#9710) — celle qu'il a choisie en rejoignant. Elle
 * voyage avec son identité (rang 1 de son Prisme, donc langue de composition
 * par défaut) et SURVIT au rechargement ; une entrée d'avant ce lot, qui ne la
 * porte pas, reste une session valide.
 */
describe('createSessionStore — la langue choisie par l’invité (#9710)', () => {
  test('elle est tenue, persistée, puis restaurée au rechargement', () => {
    const storage = fakeStorage();
    createSessionStore({ storage, now: () => FIXED_NOW }).getState().establishGuest({
      sessionToken: 'anon_abc',
      guest: { ...GUEST, language: 'en' },
    });

    const reloaded = createSessionStore({ storage, now: () => FIXED_NOW });
    reloaded.getState().restoreSession();

    const session = reloaded.getState().session;
    if (session.status !== 'guest') throw new Error('session d’invité attendue');
    expect(session.guest.language).toBe('en');
  });

  test('une entrée d’avant #9710, sans langue, se restaure sans en inventer une', () => {
    const storage = fakeStorage({
      'meeshy.session': JSON.stringify({ kind: 'guest', sessionToken: 'anon_abc', guest: GUEST, expiresAt: FIXED_NOW + 1_000 }),
    });
    const store = createSessionStore({ storage, now: () => FIXED_NOW });
    store.getState().restoreSession();

    const session = store.getState().session;
    if (session.status !== 'guest') throw new Error('session d’invité attendue');
    expect('language' in session.guest).toBe(false);
  });

  test('une langue qui n’est pas une chaîne rend l’entrée corrompue — jamais une session à moitié restaurée', () => {
    const storage = fakeStorage({
      'meeshy.session': JSON.stringify({ kind: 'guest', sessionToken: 'anon_abc', guest: { ...GUEST, language: 42 }, expiresAt: FIXED_NOW + 1_000 }),
    });
    const store = createSessionStore({ storage, now: () => FIXED_NOW });
    store.getState().restoreSession();

    expect(store.getState().session).toEqual({ status: 'anonymous' });
  });
});

/**
 * DEUX ONGLETS, DEUX COMPTES, UN SEUL STOCKAGE (#18914, audit C3) — aucun
 * onglet ne suit l'autre. La session tenue par l'onglet d'Ada ne réécrit
 * jamais l'entrée persistée d'un AUTRE compte : l'onglet de Bob, rechargé, se
 * réveillait en Ada dès qu'Ada éditait son profil, ou que `GET /me` le
 * projetait en fond.
 */
describe('createSessionStore — une session tenue n’écrase pas l’entrée persistée d’un autre compte', () => {
  const ADA: SessionUser = { id: 'u-ada', username: 'ada', displayName: 'Ada', systemLanguage: 'fr' };
  const BOB: SessionUser = { id: 'u-bob', username: 'bob', displayName: 'Bob', systemLanguage: 'es' };

  const adaTabThenBobTab = (storage: SessionStorage, ada: SessionUser = ADA) => {
    const adaTab = createSessionStore({ storage, now: () => FIXED_NOW });
    adaTab.getState().establish({ user: ada, token: 'jwt-ada', sessionToken: 'sess-ada', expiresIn: 3600 });
    createSessionStore({ storage, now: () => FIXED_NOW }).getState().establish({ user: BOB, token: 'jwt-bob', sessionToken: 'sess-bob', expiresIn: 3600 });
    return adaTab;
  };

  const reloadedUser = (storage: SessionStorage): SessionUser | undefined => {
    const store = createSessionStore({ storage, now: () => FIXED_NOW });
    store.getState().restoreSession();
    const session = store.getState().session;
    return session.status === 'authenticated' ? session.user : undefined;
  };

  test('l’onglet d’Ada édite son profil : sa session tenue suit, l’onglet de Bob rechargé reste Bob', () => {
    const storage = fakeStorage();
    const adaTab = adaTabThenBobTab(storage);

    adaTab.getState().updateUser({ systemLanguage: 'en' });

    const held = adaTab.getState().session;
    expect(held.status === 'authenticated' ? held.user.systemLanguage : undefined).toBe('en');
    expect(reloadedUser(storage)?.id).toBe('u-bob');
    expect(reloadedUser(storage)?.systemLanguage).toBe('es');
  });

  test('l’adresse d’Ada prouvée dans son onglet ne réécrit pas non plus l’entrée de Bob', () => {
    const storage = fakeStorage();
    const adaTab = adaTabThenBobTab(storage, { ...ADA, emailUnproven: true });

    adaTab.getState().noteEmailProven();

    expect(reloadedUser(storage)?.id).toBe('u-bob');
  });

  test('un seul compte : l’édition se persiste et survit au rechargement, comme avant', () => {
    const storage = fakeStorage();
    const store = createSessionStore({ storage, now: () => FIXED_NOW });
    store.getState().establish({ user: ADA, token: 'jwt-ada', sessionToken: 'sess-ada', expiresIn: 3600 });

    store.getState().updateUser({ systemLanguage: 'en' });

    expect(reloadedUser(storage)?.systemLanguage).toBe('en');
  });
});

/**
 * DEUX ONGLETS, UN MÊME COMPTE, DEUX SESSIONS (#19132, réserve R2 de #19081).
 * Ada se reconnecte dans un onglet : l'entrée persistée porte désormais son
 * jeton RÉCENT. L'autre onglet tient encore l'ancienne session ; une édition
 * de profil — ou la projection de `GET /me` en fond — y réécrivait l'entrée
 * avec l'ANCIEN jeton, que le prochain rechargement reprenait : révoqué ou
 * échu, il déconnectait Ada sans raison. Comparer le seul compte ne suffit
 * pas : deux sessions du même compte ne sont pas la même session.
 */
describe('createSessionStore — une session tenue ne remplace jamais le jeton plus récent d’une autre session du même compte', () => {
  const ADA: SessionUser = { id: 'u-ada', username: 'ada', displayName: 'Ada', systemLanguage: 'fr' };

  const staleTabThenFreshLogin = (storage: SessionStorage, ada: SessionUser = ADA) => {
    const staleTab = createSessionStore({ storage, now: () => FIXED_NOW });
    staleTab.getState().establish({ user: ada, token: 'jwt-ancien', sessionToken: 'sess-ancienne', expiresIn: 3600 });
    createSessionStore({ storage, now: () => FIXED_NOW }).getState().establish({ user: ada, token: 'jwt-recent', sessionToken: 'sess-recente', expiresIn: 7200 });
    return staleTab;
  };

  const reloaded = (storage: SessionStorage) => {
    const store = createSessionStore({ storage, now: () => FIXED_NOW });
    store.getState().restoreSession();
    return store.getState().session;
  };

  test('l’onglet au jeton ancien édite le profil : l’entrée persistée garde le jeton récent', () => {
    const storage = fakeStorage();
    const staleTab = staleTabThenFreshLogin(storage);

    staleTab.getState().updateUser({ systemLanguage: 'en' });

    const held = staleTab.getState().session;
    expect(held.status === 'authenticated' ? held.user.systemLanguage : undefined).toBe('en');
    const after = reloaded(storage);
    expect(after.status === 'authenticated' ? after.token : undefined).toBe('jwt-recent');
    expect(after.status === 'authenticated' ? after.sessionToken : undefined).toBe('sess-recente');
    expect(after.status === 'authenticated' ? after.expiresAt : undefined).toBe(FIXED_NOW + 7200 * 1000);
  });

  test('l’adresse prouvée dans l’onglet au jeton ancien ne remplace pas non plus le jeton récent', () => {
    const storage = fakeStorage();
    const staleTab = staleTabThenFreshLogin(storage, { ...ADA, emailUnproven: true });

    staleTab.getState().noteEmailProven();

    const after = reloaded(storage);
    expect(after.status === 'authenticated' ? after.token : undefined).toBe('jwt-recent');
  });

  test('le même identifiant de session sous un autre jeton reste une autre session : rien n’est réécrit', () => {
    const storage = fakeStorage();
    const staleTab = createSessionStore({ storage, now: () => FIXED_NOW });
    staleTab.getState().establish({ user: ADA, token: 'jwt-ancien', sessionToken: 'sess-ada', expiresIn: 3600 });
    createSessionStore({ storage, now: () => FIXED_NOW }).getState().establish({ user: ADA, token: 'jwt-renouvele', sessionToken: 'sess-ada', expiresIn: 7200 });

    staleTab.getState().updateUser({ displayName: 'Ada L.' });

    const after = reloaded(storage);
    expect(after.status === 'authenticated' ? after.token : undefined).toBe('jwt-renouvele');
    expect(after.status === 'authenticated' ? after.user.displayName : undefined).toBe('Ada');
  });

  test('la session qui a écrit l’entrée y persiste toujours son édition', () => {
    const storage = fakeStorage();
    staleTabThenFreshLogin(storage);
    const freshTab = createSessionStore({ storage, now: () => FIXED_NOW });
    freshTab.getState().restoreSession();

    freshTab.getState().updateUser({ systemLanguage: 'en' });

    const after = reloaded(storage);
    expect(after.status === 'authenticated' ? after.user.systemLanguage : undefined).toBe('en');
    expect(after.status === 'authenticated' ? after.token : undefined).toBe('jwt-recent');
  });
});

describe('createSessionStore — renewToken() (#23996)', () => {
  const ADA: SessionUser = { id: 'u-ada', username: 'ada' };

  function heldBy(storage = fakeStorage()) {
    const store = createSessionStore({ storage, now: () => FIXED_NOW, origin: 'https://gate.meeshy.me' });
    store.getState().establish({ user: ADA, token: 'jwt-old', sessionToken: 'sess-ada', expiresIn: 86_400 });
    return { store, storage };
  }

  test('le jeton renouvelé remplace l’ancien, en mémoire et sur le disque — même compte, même session', () => {
    const { store, storage } = heldBy();

    const applied = store.getState().renewToken({ userId: 'u-ada', presentedToken: 'jwt-old', token: 'jwt-new', expiresIn: 86_400 });

    expect(applied).toBe(true);
    expect(store.getState().session).toMatchObject({ status: 'authenticated', user: ADA, token: 'jwt-new', sessionToken: 'sess-ada' });
    expect(JSON.parse(storage.raw.get('meeshy.session') ?? '')).toMatchObject({ token: 'jwt-new', sessionToken: 'sess-ada', origin: 'https://gate.meeshy.me' });
  });

  test('un renouvellement n’abrège jamais l’horizon annoncé à la connexion', () => {
    const storage = fakeStorage();
    const store = createSessionStore({ storage, now: () => FIXED_NOW });
    store.getState().establish({ user: ADA, token: 'jwt-old', sessionToken: 'sess-ada', expiresIn: 365 * 86_400 });

    store.getState().renewToken({ userId: 'u-ada', presentedToken: 'jwt-old', token: 'jwt-new', expiresIn: 86_400 });

    expect(store.getState().session).toMatchObject({ expiresAt: FIXED_NOW + 365 * 86_400_000 });
  });

  test('le compte a changé pendant le vol : le jeton d’Ada ne s’écrit pas chez Bob', () => {
    const { store, storage } = heldBy();
    store.getState().establish({ user: { id: 'u-bob', username: 'bob' }, token: 'jwt-bob', sessionToken: 'sess-bob', expiresIn: 86_400 });

    const applied = store.getState().renewToken({ userId: 'u-ada', presentedToken: 'jwt-old', token: 'jwt-new', expiresIn: 86_400 });

    expect(applied).toBe(false);
    expect(store.getState().session).toMatchObject({ user: { id: 'u-bob' }, token: 'jwt-bob' });
    expect(JSON.parse(storage.raw.get('meeshy.session') ?? '')).toMatchObject({ token: 'jwt-bob' });
  });

  test('le jeton présenté n’est plus celui du compte : rien n’est écrit', () => {
    const { store } = heldBy();

    expect(store.getState().renewToken({ userId: 'u-ada', presentedToken: 'jwt-ancien', token: 'jwt-new', expiresIn: 86_400 })).toBe(false);
    expect(store.getState().session).toMatchObject({ token: 'jwt-old' });
  });

  test('un autre onglet a ouvert une AUTRE session du même compte : son entrée persistée reste la sienne', () => {
    const { store, storage } = heldBy();
    storage.setItem('meeshy.session', JSON.stringify({ token: 'jwt-recent', sessionToken: 'sess-recente', user: ADA, expiresAt: FIXED_NOW + 1_000 }));

    expect(store.getState().renewToken({ userId: 'u-ada', presentedToken: 'jwt-old', token: 'jwt-new', expiresIn: 86_400 })).toBe(true);

    expect(store.getState().session).toMatchObject({ token: 'jwt-new' });
    expect(JSON.parse(storage.raw.get('meeshy.session') ?? '')).toMatchObject({ token: 'jwt-recent', sessionToken: 'sess-recente' });
  });

  test('sous une identité anonyme tenue par le compte, c’est le compte tenu qui reçoit le jeton', () => {
    const { store } = heldBy();
    store.getState().adoptAnonymous({
      sessionToken: 'anon_1',
      guest: { participantId: null, nickname: 'x', conversationId: 'c-1', link: 'l-1', mayWrite: true },
    });

    expect(store.getState().renewToken({ userId: 'u-ada', presentedToken: 'jwt-old', token: 'jwt-new', expiresIn: 86_400 })).toBe(true);

    const session = store.getState().session;
    expect(session.status).toBe('guest');
    expect(session.status === 'guest' ? session.account?.token : null).toBe('jwt-new');
  });

  test('sans compte tenu, rien ne se renouvelle', () => {
    const store = createSessionStore({ storage: fakeStorage(), now: () => FIXED_NOW });
    expect(store.getState().renewToken({ userId: 'u-ada', presentedToken: 'jwt-old', token: 'jwt-new', expiresIn: 86_400 })).toBe(false);
  });
});

/**
 * « RESTER CONNECTÉ » DÉCOCHÉ (#23996, D-250) — une session que son lecteur n'a
 * pas voulu garder finit à l'horizon annoncé à sa connexion, et le
 * renouvellement ne le repousse pas. Une entrée d'avant ce champ est gardée.
 */
describe('createSessionStore — une session NON gardée finit à son horizon', () => {
  const ADA: SessionUser = { id: 'u-ada', username: 'ada' };

  function unkept() {
    const storage = fakeStorage();
    const clock = { now: FIXED_NOW };
    const store = createSessionStore({ storage, now: () => clock.now });
    store.getState().establish({ user: ADA, token: 'jwt-ada', sessionToken: 'sess-ada', expiresIn: 86_400 });
    store.getState().keepSession(false);
    return { storage, clock, store };
  }

  test('le choix s’écrit dans la session tenue et sur le disque', () => {
    const { storage, store } = unkept();

    expect(store.getState().session).toMatchObject({ status: 'authenticated', kept: false });
    expect(JSON.parse(storage.raw.get('meeshy.session') ?? '')).toMatchObject({ token: 'jwt-ada', kept: false });
  });

  test('passé l’horizon, elle est PURGÉE à la restauration', () => {
    const { storage, clock } = unkept();
    clock.now = FIXED_NOW + 86_400_000;
    const reopened = createSessionStore({ storage, now: () => clock.now });

    reopened.getState().restoreSession();

    expect(reopened.getState().session).toEqual({ status: 'anonymous' });
    expect(storage.raw.has('meeshy.session')).toBe(false);
  });

  test('avant l’horizon, elle est restaurée, et reste non gardée', () => {
    const { storage, clock } = unkept();
    clock.now = FIXED_NOW + 86_400_000 - 1;
    const reopened = createSessionStore({ storage, now: () => clock.now });

    reopened.getState().restoreSession();

    expect(reopened.getState().session).toMatchObject({ status: 'authenticated', token: 'jwt-ada', kept: false });
  });

  test('un renouvellement ne repousse pas son horizon', () => {
    const { clock, store } = unkept();
    clock.now = FIXED_NOW + 80_000_000;

    store.getState().renewToken({ userId: 'u-ada', presentedToken: 'jwt-ada', token: 'jwt-neuf', expiresIn: 86_400 });

    expect(store.getState().session).toMatchObject({ token: 'jwt-neuf', expiresAt: FIXED_NOW + 86_400_000, kept: false });
  });

  test('la recocher la rend gardée : son horizon passé ne la purge plus', () => {
    const { storage, clock, store } = unkept();
    store.getState().keepSession(true);
    clock.now = FIXED_NOW + 86_400_000;
    const reopened = createSessionStore({ storage, now: () => clock.now });

    reopened.getState().restoreSession();

    expect(reopened.getState().session).toMatchObject({ status: 'authenticated', token: 'jwt-ada' });
  });

  test('une session GARDÉE voit son horizon repoussé par le renouvellement', () => {
    const clock = { now: FIXED_NOW };
    const store = createSessionStore({ storage: fakeStorage(), now: () => clock.now });
    store.getState().establish({ user: ADA, token: 'jwt-ada', sessionToken: 'sess-ada', expiresIn: 86_400 });
    clock.now = FIXED_NOW + 80_000_000;

    store.getState().renewToken({ userId: 'u-ada', presentedToken: 'jwt-ada', token: 'jwt-neuf', expiresIn: 86_400 });

    expect(store.getState().session).toMatchObject({ expiresAt: FIXED_NOW + 80_000_000 + 86_400_000 });
  });

  test('`establish` peut ouvrir une session non gardée d’un seul geste', () => {
    const storage = fakeStorage();
    const store = createSessionStore({ storage, now: () => FIXED_NOW });

    store.getState().establish({ user: ADA, token: 'jwt-ada', sessionToken: 'sess-ada', expiresIn: 86_400, kept: false });

    expect(JSON.parse(storage.raw.get('meeshy.session') ?? '')).toMatchObject({ kept: false });
  });

  test('un `kept` qui n’est pas un booléen corrompt l’entrée : purgée, fail-closed', () => {
    const storage = fakeStorage({
      'meeshy.session': JSON.stringify({ token: 'jwt', sessionToken: 's', user: ADA, expiresAt: FIXED_NOW + 1_000, kept: 'non' }),
    });
    const store = createSessionStore({ storage, now: () => FIXED_NOW });

    store.getState().restoreSession();

    expect(store.getState().session).toEqual({ status: 'anonymous' });
    expect(storage.raw.has('meeshy.session')).toBe(false);
  });
});

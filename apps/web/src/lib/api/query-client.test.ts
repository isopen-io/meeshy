import { afterEach, describe, expect, test } from 'bun:test';

import { forgetAccountCaches, shelfKeyOf } from './account-caches';
import { ApiError } from './client';
import { isMediaAbsent, noteMediaAbsent, resetAbsentMedia } from './media-absent';
import { apiConfig } from './config';
import {
  CACHE_SCHEMA,
  cacheBuster,
  cacheBusterFor,
  createAppQueryClient,
  persistableQuery,
  purgeReaderCaches,
  type AppQueryClient,
  type StorageLike,
} from './query-client';
import { shouldRetry } from './query-retry';
import { reactionStore } from './reaction-store';
import { createSessionStore } from './session';
/* La CONSTANTE, jamais son littéral : un `'admin-souverain'` recopié ici
   laisserait ce témoin vert après un renommage — vert pour la mauvaise
   raison, sur une garde de confidentialité. */
import { ADMIN_SOUVERAIN_PREFIXE } from './souverain';

function fakeStorage(): StorageLike & { readonly raw: Map<string, string> } {
  const raw = new Map<string, string>();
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

describe('shouldRetry — les deux moitiés', () => {
  test('ApiError 401/403/404 ⇒ false dès le 1er échec', () => {
    for (const status of [401, 403, 404]) {
      const error = new ApiError({ ok: false, status, error: 'refus' });
      expect(shouldRetry(1, error)).toBe(false);
    }
  });

  test('status 0 / 500 / TIMEOUT ⇒ trois ESSAIS RÉELS au total, pas cinq', async () => {
    // Compte les appels de `queryFn` via `QueryClient.fetchQuery`, jamais les
    // verdicts bruts du prédicat : `failureCount` (query-core) démarre à 0 et
    // n'est incrémenté qu'après le verdict, donc raisonner en verdicts
    // 1-based masque un `<= 2` qui autorise cinq essais (#6210).
    for (const error of [
      new ApiError({ ok: false, status: 0, error: 'réseau' }),
      new ApiError({ ok: false, status: 500, error: 'panne' }),
      new ApiError({ ok: false, status: 0, error: 'délai', code: 'TIMEOUT' }),
    ]) {
      const client = createAppQueryClient({ storage: fakeStorage(), buster: '0.0.0-test:u1' });
      let calls = 0;
      let threw = false;
      try {
        await client.fetchQuery({
          queryKey: ['boom', error.message],
          queryFn: () => {
            calls += 1;
            return Promise.reject(error);
          },
          retry: shouldRetry,
          retryDelay: 0,
        });
      } catch {
        threw = true;
      }
      expect(threw).toBe(true);
      expect(calls).toBe(3);
    }
  });
});

/**
 * **RIEN D'ADMINISTRATIF SUR LE DISQUE** (#8876) — sauf la matrice de permissions
 * du lecteur, qui rend le menu flottant instantané au démarrage à froid.
 *
 * Les trois témoins écrivent dans un faux stockage puis RELISENT ce qui a été
 * écrit, et chacun porte son contraste : sans lui, un filtre qui n'écrirait plus
 * rien passerait aussi.
 */
describe('persistence — les données d’administration restent en mémoire', () => {
  const COMPTE = 'compte-prive-que-rien-ne-doit-ecrire-sur-le-disque';

  test('une liste de comptes d’administration n’est PAS persistée, la matrice du lecteur l’est', () => {
    const storage = fakeStorage();
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });

    client.setQueryData(['conversations'], [{ id: 'c-1' }]);
    client.setQueryData(['admin', 'users', 'offset=0'], { users: [{ displayName: COMPTE }] });
    client.setQueryData(['admin', 'permissions'], { role: 'BIGBOSS', permissions: { canAccessAdmin: true } });
    client.persist();

    const ecrit = [...storage.raw.values()].join('');
    expect(ecrit).not.toContain(COMPTE);
    expect(ecrit).toContain('BIGBOSS');
    expect(ecrit).toContain('c-1');
  });

  test('la mémoire les garde : écran à écran, rien n’est redemandé pour rien', () => {
    const client = createAppQueryClient({ storage: fakeStorage(), buster: '0.0.0-test:u1' });
    client.setQueryData(['admin', 'dash', 'kpis'], { total: 3 });
    client.persist();
    expect(client.getQueryData(['admin', 'dash', 'kpis'])).toEqual({ total: 3 });
  });

  test('l’exception est EXACTE : une clé voisine de la matrice n’en hérite pas', () => {
    const storage = fakeStorage();
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    client.setQueryData(['admin', 'permissions', 'autre'], { secret: COMPTE });
    client.setQueryData(['conversations'], [{ id: 'c-1' }]);
    client.persist();

    expect([...storage.raw.values()].join('')).not.toContain(COMPTE);
  });

  test('une lecture souveraine reste exclue — l’ancienne garde tient toujours', () => {
    expect(persistableQuery({ state: { status: 'success' }, queryKey: [ADMIN_SOUVERAIN_PREFIXE, 'messages'] })).toBe(false);
    expect(persistableQuery({ state: { status: 'success' }, queryKey: ['admin', 'permissions'] })).toBe(true);
    expect(persistableQuery({ state: { status: 'success' }, queryKey: ['admin', 'users', 'x'] })).toBe(false);
    expect(persistableQuery({ state: { status: 'success' }, queryKey: ['conversations'] })).toBe(true);
    expect(persistableQuery({ state: { status: 'error' }, queryKey: ['conversations'] })).toBe(false);
  });

  /* #7420 — la fenêtre autour d'un message est un moment de navigation : elle
     ne survit pas au rechargement, le présent du fil, si. */
  test('la fenêtre ancrée d’un fil reste en mémoire ; le présent du fil se persiste', () => {
    expect(persistableQuery({ state: { status: 'success' }, queryKey: ['conversations', 'c-1', 'messages'] })).toBe(true);
    expect(persistableQuery({ state: { status: 'success' }, queryKey: ['conversations', 'c-1', 'messages', 'around', 'm-1'] })).toBe(false);
  });
});

describe('persistence — round trip', () => {
  test('même storage, même buster ⇒ getQueryData rend la donnée persistée', () => {
    const storage = fakeStorage();
    const a = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    a.setQueryData(['conversations'], [{ id: 'c-1' }]);
    a.persist();

    const b = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    expect(b.getQueryData(['conversations'])).toEqual([{ id: 'c-1' }]);
  });

  /**
   * **UNE LECTURE SOUVERAINE NE TOUCHE PAS LE DISQUE** (#6862).
   *
   * `estClefSouveraine` est testé isolément dans `souverain`/`admin-conversations` ;
   * ces témoins-ci gardent la seule chose qui compte vraiment — que `persist()`
   * l'APPLIQUE. Un prédicat juste que le filtre n'appelle pas laisserait le
   * contenu d'une conversation privée sur le poste de l'administrateur, où il
   * survivrait à la session : une copie qu'`AdminAuditLog` ne connaît pas et
   * que personne ne révoque.
   *
   * Ce qui est écrit est lu depuis la Map du faux stockage plutôt que par une
   * clé de cache recopiée : le nom du seau est un détail d'implémentation, et
   * un troisième site qui le déclare finirait par diverger.
   */
  const CLEF_SOUVERAINE = [ADMIN_SOUVERAIN_PREFIXE, 'messages', 'conv-1', 0] as const;
  const SECRET = 'texte-prive-que-rien-ne-doit-ecrire-sur-le-disque';

  test('le contenu d’une lecture souveraine n’entre PAS dans le stockage', () => {
    const storage = fakeStorage();
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });

    client.setQueryData(['conversations'], [{ id: 'c-1' }]);
    client.setQueryData(CLEF_SOUVERAINE, { messages: [{ id: 'm-1', content: SECRET }] });
    client.persist();

    const ecrit = [...storage.raw.values()].join('');
    expect(ecrit).not.toContain(SECRET);
    expect(ecrit).not.toContain(ADMIN_SOUVERAIN_PREFIXE);

    // LE CONTRASTE, sans lequel ce témoin passerait aussi sur un filtre qui
    // n'écrirait plus RIEN — c'est-à-dire sur une v2 qui aurait perdu tout son
    // cache persisté sans que personne ne s'en aperçoive.
    expect(ecrit).toContain('conversations');
    expect(ecrit).toContain('c-1');
  });

  test('exclure du DISQUE n’est pas jeter : la donnée reste en mémoire pour l’écran qui la lit', () => {
    const storage = fakeStorage();
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });

    client.setQueryData(CLEF_SOUVERAINE, { secret: SECRET });
    client.persist();

    expect(client.getQueryData(CLEF_SOUVERAINE)).toEqual({ secret: SECRET });
  });

  test('un rechargement ne la restaure pas — elle n’a jamais été écrite', () => {
    const storage = fakeStorage();
    const avant = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    avant.setQueryData(['conversations'], [{ id: 'c-1' }]);
    avant.setQueryData(CLEF_SOUVERAINE, { secret: SECRET });
    avant.persist();

    const apres = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    expect(apres.getQueryData(CLEF_SOUVERAINE)).toBeUndefined();
    // Et le reste du cache a bien survécu : la garde est CIBLÉE, pas générale.
    expect(apres.getQueryData(['conversations'])).toEqual([{ id: 'c-1' }]);
  });

  test('buster différent ⇒ undefined ET l’entrée est purgée', () => {
    const storage = fakeStorage();
    const a = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    a.setQueryData(['conversations'], [{ id: 'c-1' }]);
    a.persist();

    const b = createAppQueryClient({ storage, buster: '0.0.0-test:u2' });
    expect(b.getQueryData(['conversations'])).toBeUndefined();
    expect(storage.raw.has('meeshy.query-cache')).toBe(false);
  });

  /**
   * `CACHE_SCHEMA` (#6195) — un cache écrit sous le buster de la VERSION
   * PRÉCÉDENTE de schéma (la FORME de `['conversations']` a changé : tableau
   * → `InfiniteData`) est PURGÉ, jamais hydraté ; sous le buster COURANT, il
   * l'est. Le buster composé réel (`currentBuster`, non exporté) place
   * `CACHE_SCHEMA` entre la version applicative et l'identité — ce témoin
   * fixe la même forme pour rester vrai quel que soit son emplacement exact,
   * tant que le SCHÉMA fait partie du buster.
   */
  test('CACHE_SCHEMA bumpé ⇒ un cache de l’ancien schéma est purgé, du courant est hydraté', () => {
    const previousSchema = CACHE_SCHEMA - 1;
    const storage = fakeStorage();
    const stale = createAppQueryClient({ storage, buster: `0.0.0-test:${previousSchema}:u1` });
    stale.setQueryData(['conversations'], { pages: [{ conversations: [{ id: 'c-1' }] }], pageParams: ['seed'] });
    stale.persist();

    const afterBump = createAppQueryClient({ storage, buster: `0.0.0-test:${CACHE_SCHEMA}:u1` });
    expect(afterBump.getQueryData(['conversations'])).toBeUndefined();
    expect(storage.raw.has('meeshy.query-cache')).toBe(false);

    afterBump.setQueryData(['conversations'], { pages: [{ conversations: [{ id: 'c-2' }] }], pageParams: ['seed'] });
    afterBump.persist();
    const reloaded = createAppQueryClient({ storage, buster: `0.0.0-test:${CACHE_SCHEMA}:u1` });
    expect(reloaded.getQueryData(['conversations'])).toEqual({
      pages: [{ conversations: [{ id: 'c-2' }] }],
      pageParams: ['seed'],
    });
  });

  test('JSON corrompu ⇒ undefined, aucune exception', () => {
    const storage = fakeStorage();
    storage.setItem('meeshy.query-cache', '{ pas du json');
    expect(() => createAppQueryClient({ storage, buster: '0.0.0-test:u1' })).not.toThrow();
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    expect(client.getQueryData(['conversations'])).toBeUndefined();
  });
});

describe('la session purge le cache', () => {
  test('clearSession() sur le magasin injecté ⇒ getQueryData undefined et le storage ne porte plus meeshy.query-cache', () => {
    const storage = fakeStorage();
    const session = createSessionStore({ storage: fakeStorage() });
    session.getState().establish({
      user: { id: 'u-1', username: 'ada' },
      token: 'jwt',
      sessionToken: 'sess',
      expiresIn: 86_400,
    });

    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u-1', session });
    client.setQueryData(['conversations'], [{ id: 'c-1' }]);
    client.persist();
    expect(storage.raw.has('meeshy.query-cache')).toBe(true);

    session.getState().clearSession();

    expect(client.getQueryData(['conversations'])).toBeUndefined();
    expect(storage.raw.has('meeshy.query-cache')).toBe(false);
  });
});

/**
 * UNE NOUVELLE VERSION DE L'APPLICATION GARDE LE CACHE DU LECTEUR (#18923, qui
 * révise #6936). Le `buster` portait la version de `package.json` : chaque
 * mise en ligne jetait le cache, et le premier démarrage qui suivait peignait
 * des squelettes partout puis relisait la liste sur N pages — « cache d'abord,
 * jamais de spinner sur un cache non vide », démenti à chaque version. Seul un
 * changement de FORME doit purger, et c'est le rôle de `CACHE_SCHEMA` (tenu
 * par `persisted-shapes.test.ts`). La session, les préférences et les
 * brouillons restent hors de ce cache, comme avant.
 */
describe('une nouvelle version garde le cache persisté ; seul CACHE_SCHEMA le purge', () => {
  const persistedUnder = (storage: StorageLike, buster: string): void => {
    const writer = createAppQueryClient({ storage, buster });
    writer.setQueryData(['conversations'], { pages: [{ conversations: [{ id: 'c-1' }] }], pageParams: ['seed'] });
    writer.persist();
  };

  test('le buster d’un compte ne porte pas la version de l’application', () => {
    expect(cacheBusterFor('u-1')).not.toContain(__APP_VERSION__);
    expect(cacheBusterFor('u-1')).toBe(cacheBuster({ schema: CACHE_SCHEMA, apiBase: apiConfig.base, userId: 'u-1' }));
  });

  test('le schéma, l’origine de l’API et le compte le distinguent encore', () => {
    const base = { schema: CACHE_SCHEMA, apiBase: 'https://gate.meeshy.me', userId: 'u-1' } as const;

    expect(cacheBuster({ ...base, schema: CACHE_SCHEMA + 1 })).not.toBe(cacheBuster(base));
    expect(cacheBuster({ ...base, apiBase: 'https://staging.meeshy.me' })).not.toBe(cacheBuster(base));
    expect(cacheBuster({ ...base, userId: 'u-2' })).not.toBe(cacheBuster(base));
    expect(cacheBuster({ ...base, userId: null })).not.toBe(cacheBuster(base));
  });

  test('un cache écrit sous le MÊME schéma par une autre version est relu', () => {
    const storage = fakeStorage();
    persistedUnder(storage, cacheBuster({ schema: CACHE_SCHEMA, apiBase: apiConfig.base, userId: 'u-1' }));

    const nextVersion = createAppQueryClient({ storage, buster: cacheBusterFor('u-1') });

    expect(nextVersion.getQueryData(['conversations'])).toEqual({ pages: [{ conversations: [{ id: 'c-1' }] }], pageParams: ['seed'] });
    expect(storage.raw.has('meeshy.query-cache')).toBe(true);
  });

  test('un cache écrit sous un AUTRE schéma est purgé, jamais hydraté', () => {
    const storage = fakeStorage();
    persistedUnder(storage, cacheBuster({ schema: CACHE_SCHEMA - 1, apiBase: apiConfig.base, userId: 'u-1' }));

    const afterBump = createAppQueryClient({ storage, buster: cacheBusterFor('u-1') });

    expect(afterBump.getQueryData(['conversations'])).toBeUndefined();
    expect(storage.raw.has('meeshy.query-cache')).toBe(false);
  });

  /* La complétion des lignes réduites a pu y inscrire un nom inventé (#26651) : le réseau ne ressert pas une ligne qui n'a pas changé, il resterait à l'écran. */
  test('les pages gardées sous le schéma 3, où un nom inventé a pu entrer, ne se relisent pas', () => {
    const storage = fakeStorage();
    persistedUnder(storage, cacheBuster({ schema: 3, apiBase: apiConfig.base, userId: 'u-1' }));

    expect(createAppQueryClient({ storage, buster: cacheBusterFor('u-1') }).getQueryData(['conversations'])).toBeUndefined();
  });

  test('le client ne jette plus son cache : rien ne l’y invite, et un rechargement le relit', () => {
    const storage = fakeStorage();
    const client = createAppQueryClient({ storage, buster: cacheBusterFor('u-1') });
    client.setQueryData(['conversations'], [{ id: 'c-1' }]);
    client.persist();

    expect('discardPersisted' in client).toBe(false);
    expect(createAppQueryClient({ storage, buster: cacheBusterFor('u-1') }).getQueryData(['conversations'])).toEqual([{ id: 'c-1' }]);
  });
});

/**
 * REVUE-CORRECTION (#5650) — CE QUI PART À CÔTÉ DU CACHE DE REQUÊTES.
 *
 * Le `buster` par identité protège le cache TanStack et son entrée de
 * `localStorage`. Mais câbler la passerelle a fait entrer, pour la PREMIÈRE
 * fois, des réponses `/api/**` dans le `runtimeCaching` du service worker
 * (`vite.config.ts` : seau `api`, NetworkFirst, 200 entrées, sept jours) et
 * des médias dans le seau `medias` — sur le DISQUE, et resservis dès que le
 * réseau dépasse trois secondes ou tombe. Sans cette purge, la liste du
 * compte PRÉCÉDENT restait servable au compte suivant sur le même appareil.
 *
 * Le témoin exige aussi que le seau de PRÉCACHE survive : purger le shell à
 * chaque déconnexion referait payer 400 Ko au lecteur pour rien.
 */
describe('la session purge AUSSI les seaux du service worker (D-6)', () => {
  function fakeCaches(names: readonly string[]) {
    const remaining = new Set(names);
    return {
      remaining,
      keys: async () => [...remaining],
      delete: async (name: string) => remaining.delete(name),
    };
  }

  test('la FIN d’un compte ⇒ les seaux `api`, `medias` et `recent-media` (#11326) sont supprimés, le précache SURVIT (#8674 : plus au simple changement)', async () => {
    const cacheStorage = fakeCaches(['api', 'medias', 'recent-media', 'workbox-precache-v2-https://x/']);

    forgetAccountCaches({ userId: 'u-1', storage: fakeStorage(), cacheStorage });
    await Promise.resolve();
    await Promise.resolve();

    expect([...cacheStorage.remaining]).toEqual(['workbox-precache-v2-https://x/']);
  });

  test('purgeReaderCaches sans CacheStorage (coque, Node) ⇒ aucune exception', () => {
    expect(() => purgeReaderCaches(undefined)).not.toThrow();
  });
});

/**
 * « MES RÉACTIONS » SURVIT SUR LA MÊME HORLOGE QUE LE CACHE DES MESSAGES
 * (revue #5814, défaut majeur 5, BLOQUANT) — reproduit exactement la
 * séquence mesurée (`recette4.mjs`) : sans ce correctif, un rechargement
 * restaurait `reactionSummary` (persisté avec le reste du cache) mais PAS
 * `reactionStore.mine` (magasin séparé, jamais persisté) — un compte de
 * réactions affiché sans que « la vôtre » ne le reconnaisse plus, doublant
 * au tap suivant et rendant le RETRAIT définitivement inerte (loi 4).
 *
 * `reactionStore` est un singleton de MODULE (comme en production) — chaque
 * test le remet à `{}` pour ne pas polluer le suivant.
 */
describe('« mes réactions » (reactionStore) survit au rechargement, SUR LA MÊME HORLOGE que le cache (revue #5814, défaut majeur 5)', () => {
  afterEach(() => {
    reactionStore.setState({ mine: {} });
  });

  test('même storage, même buster ⇒ reactionStore.mine est restauré APRÈS un rechargement simulé', () => {
    const storage = fakeStorage();
    const a = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    reactionStore.getState().add('m1', '😂');
    a.persist();

    // « rechargement » : un NOUVEAU client, sur le MÊME storage/buster —
    // le module `reactionStore` est un singleton, donc un vrai rechargement
    // de page le remettrait à `{}` avant l'hydratation ; on simule cette
    // remise à zéro ici pour isoler ce que l'hydratation restaure.
    reactionStore.setState({ mine: {} });
    expect(reactionStore.getState().mine.m1).toBeUndefined();

    createAppQueryClient({ storage, buster: '0.0.0-test:u1' });

    expect(reactionStore.getState().mine.m1).toEqual(['😂']);
  });

  test('buster différent (déconnexion/reconnexion) ⇒ reactionStore.mine ne fuit PAS vers la nouvelle identité (D-6)', () => {
    const storage = fakeStorage();
    createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    reactionStore.getState().add('m1', '😂');
    storage.setItem(
      'meeshy.query-cache',
      JSON.stringify({ buster: '0.0.0-test:u1', state: { queries: [], mutations: [] }, reactions: { m1: ['😂'] } }),
    );

    reactionStore.setState({ mine: {} });
    createAppQueryClient({ storage, buster: '0.0.0-test:u2' });

    expect(reactionStore.getState().mine.m1).toBeUndefined();
  });

  test('un cache écrit AVANT ce correctif (sans `reactions`) ⇒ hydratation SANS exception, `mine` reste vide', () => {
    const storage = fakeStorage();
    storage.setItem('meeshy.query-cache', JSON.stringify({ buster: '0.0.0-test:u1', state: { queries: [], mutations: [] } }));

    expect(() => createAppQueryClient({ storage, buster: '0.0.0-test:u1' })).not.toThrow();
    expect(reactionStore.getState().mine).toEqual({});
  });

  test('changement d’identité ⇒ reactionStore.mine est vidé, même sans nouvelle réaction pour l’écraser', () => {
    const storage = fakeStorage();
    const session = createSessionStore({ storage: fakeStorage() });
    session.getState().establish({ user: { id: 'u-1', username: 'ada' }, token: 'jwt', sessionToken: 'sess', expiresIn: 86_400 });
    createAppQueryClient({ storage, buster: '0.0.0-test:u-1', session });
    reactionStore.getState().add('m1', '😂');
    expect(reactionStore.getState().mine.m1).toEqual(['😂']);

    session.getState().clearSession();

    expect(reactionStore.getState().mine.m1).toBeUndefined();
  });
});

/**
 * LE REGISTRE DES MÉDIAS ABSENTS (#7022) SURVIT AU CHANGEMENT DE COMPTE — LA
 * COUPURE D'ACCÈS (revue adversariale 2026-09-18, défaut REVUE_NON_JOUÉE §1).
 *
 * Scénario mesuré : A ouvre une publication dont un média lui est REFUSÉ
 * (403) → `noteMediaAbsent` grave la source absente, au niveau MODULE. A se
 * déconnecte, B se connecte dans le MÊME onglet (SPA, pas de rechargement) —
 * B, qui a le DROIT de voir ce média, hérite du verdict de A et voit « Média
 * indisponible » pour toute sa session. Le registre ne connaît que des
 * ÉCHECS DE CHARGEMENT, jamais une identité ; une source qui a échoué pour A
 * n'a RIEN prouvé sur ce que B peut voir.
 *
 * Le site est le MÊME que celui qui vide `reactionStore` ci-dessus : le
 * changement d'identité, dans `createAppQueryClient`. Deux registres de
 * MODULE, deux fuites SYMÉTRIQUES entre deux comptes du même navigateur.
 */
describe('changement d’identité ⇒ le registre des médias absents ne fuit PAS vers le compte suivant (#7022)', () => {
  afterEach(() => {
    resetAbsentMedia();
  });

  test('un média gravé absent pour un compte redevient demandable pour le compte SUIVANT', () => {
    const storage = fakeStorage();
    const session = createSessionStore({ storage: fakeStorage() });
    session.getState().establish({ user: { id: 'u-1', username: 'ada' }, token: 'jwt', sessionToken: 'sess', expiresIn: 86_400 });
    createAppQueryClient({ storage, buster: '0.0.0-test:u-1', session });

    const src = 'https://gate.meeshy.me/api/v1/attachments/file/2026%2F09%2Frestreint-a-ada.jpg';
    noteMediaAbsent(src);
    expect(isMediaAbsent(src)).toBe(true);

    session.getState().establish({ user: { id: 'u-2', username: 'bob' }, token: 'jwt2', sessionToken: 'sess2', expiresIn: 86_400 });

    expect(isMediaAbsent(src)).toBe(false);
  });
});

/**
 * PLAFOND MESURÉ ET ÉVICTION LRU DU CACHE PERSISTÉ (#5790) — `persist()`
 * n'écrit jamais plus que `maxPersistedChars` caractères (l’unité des quotas), les requêtes au
 * `dataUpdatedAt` le plus ancien sortent de la copie disque d'abord, et un
 * `QuotaExceededError` déclenche éviction + nouvel essai plutôt que de couper
 * la persistance en silence. La mémoire du `QueryClient` n'est jamais touchée.
 * `updatedAt` est injecté à `setQueryData` pour ordonner l'éviction sans
 * dépendre de l'horloge de la machine.
 */
describe('persistence — plafond mesuré et éviction LRU par requête (#5790)', () => {
  afterEach(() => {
    reactionStore.setState({ mine: {} });
  });

  const caracteres = (value: string): number => value.length;
  const ecrit = (storage: { readonly raw: ReadonlyMap<string, string> }): string => [...storage.raw.values()].join('');

  const semer = (client: AppQueryClient, cle: readonly unknown[], marqueur: string, charge: string, updatedAt: number): void => {
    client.setQueryData(cle, { marqueur: `${marqueur}-${charge}` }, { updatedAt });
  };

  test('sous le plafond injecté, tout est écrit (le contraste d’une troncature totale)', () => {
    const storage = fakeStorage();
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u1', maxPersistedChars: 10_000 });
    semer(client, ['plafond', 'ancien'], 'ancien', 'o'.repeat(100), 1_000);
    semer(client, ['plafond', 'moyen'], 'moyen', 'm'.repeat(100), 2_000);
    semer(client, ['plafond', 'recent'], 'recent', 'r'.repeat(100), 3_000);

    client.persist();

    const written = ecrit(storage);
    expect(caracteres(written)).toBeLessThanOrEqual(10_000);
    expect(written).toContain('ancien');
    expect(written).toContain('moyen');
    expect(written).toContain('recent');
  });

  test('au-dessus du plafond, la plus ancienne sort, la plus récente reste, caracteres écrits ≤ plafond', () => {
    const storage = fakeStorage();
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u1', maxPersistedChars: 1_000 });
    semer(client, ['plafond', 'ancien'], 'ancien', 'o'.repeat(400), 1_000);
    semer(client, ['plafond', 'moyen'], 'moyen', 'm'.repeat(400), 2_000);
    semer(client, ['plafond', 'recent'], 'recent', 'r'.repeat(400), 3_000);

    client.persist();

    const written = ecrit(storage);
    expect(storage.raw.size).toBe(1);
    expect(caracteres(written)).toBeLessThanOrEqual(1_000);
    expect(written).not.toContain('ancien');
    expect(written).not.toContain('moyen');
    expect(written).toContain('recent');
    // La mémoire n'est jamais touchée : seule la copie déshydratée est tronquée.
    expect(client.getQueryData(['plafond', 'ancien'])).toEqual({ marqueur: `ancien-${'o'.repeat(400)}` });
    expect(client.getQueryData(['plafond', 'moyen'])).toEqual({ marqueur: `moyen-${'m'.repeat(400)}` });
    expect(client.getQueryData(['plafond', 'recent'])).toEqual({ marqueur: `recent-${'r'.repeat(400)}` });
  });

  test('égalité de dataUpdatedAt ⇒ l’ordre d’origine tranche : le premier semé sort le premier', () => {
    const storage = fakeStorage();
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u1', maxPersistedChars: 1_000 });
    semer(client, ['plafond', 'premier'], 'premier', 'p'.repeat(400), 2_000);
    semer(client, ['plafond', 'second'], 'second', 's'.repeat(400), 2_000);

    client.persist();

    const written = ecrit(storage);
    expect(caracteres(written)).toBeLessThanOrEqual(1_000);
    expect(written).not.toContain('premier');
    expect(written).toContain('second');
    expect(client.getQueryData(['plafond', 'premier'])).toEqual({ marqueur: `premier-${'p'.repeat(400)}` });
    expect(client.getQueryData(['plafond', 'second'])).toEqual({ marqueur: `second-${'s'.repeat(400)}` });
  });

  test('au-dessus du plafond, un fil garde sa page PRÉSENTE : son passé se redemande en défilant', () => {
    const storage = fakeStorage();
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u1', maxPersistedChars: 1_000 });
    client.setQueryData(['plafond', 'fil'], { pages: ['p'.repeat(300), 'a'.repeat(900)], pageParams: [undefined, 'c-1'] }, { updatedAt: 1_000 });

    client.persist();

    const relu = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    expect(relu.getQueryData(['plafond', 'fil'])).toEqual({ pages: ['p'.repeat(300)], pageParams: [undefined] });
  });

  test('une donnée inchangée ne se resérialise pas à l’écriture suivante', () => {
    let reads = 0;
    const client = createAppQueryClient({ storage: fakeStorage(), buster: '0.0.0-test:u1' });
    const counted = (label: string) => ({ toJSON: () => { reads += 1; return label; } });
    client.setQueryData(['plafond', 'stable'], counted('stable'));
    client.persist();
    client.setQueryData(['plafond', 'neuve'], counted('neuve'));
    client.persist();
    expect(reads).toBe(2);
  });

  test('une requête seule au-dessus du plafond est écartée, le reste (buster, réactions) s’écrit, mémoire intacte', () => {
    const storage = fakeStorage();
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u1', maxPersistedChars: 800 });
    semer(client, ['plafond', 'grosse'], 'grosse', 'x'.repeat(2_000), 1_000);
    reactionStore.getState().add('m-1', '😂');

    expect(() => client.persist()).not.toThrow();

    const written = ecrit(storage);
    expect(storage.raw.size).toBe(1);
    expect(caracteres(written)).toBeLessThanOrEqual(800);
    expect(written).not.toContain('grosse');
    expect(written).toContain('0.0.0-test:u1');
    expect(written).toContain('m-1');
    expect(client.getQueryData(['plafond', 'grosse'])).toEqual({ marqueur: `grosse-${'x'.repeat(2_000)}` });
  });

  test('plafond par défaut : une charge de 2 millions de caractères sort, la petite récente reste', () => {
    const storage = fakeStorage();
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    semer(client, ['plafond', 'grosse'], 'grosse', 'x'.repeat(2_000_000), 1_000);
    semer(client, ['plafond', 'petite'], 'petite', 'p'.repeat(50), 2_000);

    client.persist();

    const written = ecrit(storage);
    expect(caracteres(written)).toBeLessThanOrEqual(1_200_000);
    expect(written).not.toContain('grosse');
    expect(written).toContain('petite');
    expect(client.getQueryData(['plafond', 'grosse'])).toEqual({ marqueur: `grosse-${'x'.repeat(2_000_000)}` });
    expect(client.getQueryData(['plafond', 'petite'])).toEqual({ marqueur: `petite-${'p'.repeat(50)}` });
  });

  test('plafond par défaut : deux charges de 700 000 caractères ne tiennent pas ensemble, la plus récente tient seule', () => {
    const storage = fakeStorage();
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    semer(client, ['plafond', 'ancien'], 'ancien', 'o'.repeat(700_000), 1_000);
    semer(client, ['plafond', 'recent'], 'recent', 'r'.repeat(700_000), 2_000);

    client.persist();

    const written = ecrit(storage);
    expect(caracteres(written)).toBeLessThanOrEqual(1_200_000);
    expect(written).not.toContain('ancien');
    expect(written).toContain('recent');
    expect(client.getQueryData(['plafond', 'ancien'])).toEqual({ marqueur: `ancien-${'o'.repeat(700_000)}` });
    expect(client.getQueryData(['plafond', 'recent'])).toEqual({ marqueur: `recent-${'r'.repeat(700_000)}` });
  });

  test('changement d’identité : le cache rangé dans l’étagère est aussi borné, la plus ancienne sort', () => {
    const storage = fakeStorage();
    const session = createSessionStore({ storage: fakeStorage() });
    session.getState().establish({ user: { id: 'u-1', username: 'ada' }, token: 'jwt', sessionToken: 'sess', expiresIn: 86_400 });
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u-1', session, maxPersistedChars: 1_000 });
    semer(client, ['plafond', 'ancien'], 'ancien', 'o'.repeat(400), 1_000);
    semer(client, ['plafond', 'recent'], 'recent', 'r'.repeat(400), 2_000);

    session.getState().establish({ user: { id: 'u-2', username: 'bob' }, token: 'jwt2', sessionToken: 'sess2', expiresIn: 86_400 });

    const written = storage.raw.get(shelfKeyOf('u-1')) ?? '';
    expect(written).not.toBe('');
    expect(caracteres(written)).toBeLessThanOrEqual(1_000);
    expect(written).not.toContain('ancien');
    expect(written).toContain('recent');
  });

  test('quota au premier setItem, accepté après éviction : la persistance survit au persist() suivant', () => {
    const raw = new Map<string, string>();
    let attempts = 0;
    const storage: StorageLike = {
      getItem: (key) => raw.get(key) ?? null,
      setItem: (key, value) => {
        attempts += 1;
        if (attempts === 1) throw new DOMException('plein', 'QuotaExceededError');
        raw.set(key, value);
      },
      removeItem: (key) => {
        raw.delete(key);
      },
    };
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    semer(client, ['plafond', 'ancien'], 'ancien', 'o'.repeat(100), 1_000);
    semer(client, ['plafond', 'moyen'], 'moyen', 'm'.repeat(100), 2_000);
    semer(client, ['plafond', 'recent'], 'recent', 'r'.repeat(100), 3_000);

    expect(() => client.persist()).not.toThrow();
    expect(attempts).toBeGreaterThanOrEqual(2);
    const written = [...raw.values()].join('');
    expect(written).not.toContain('ancien');
    expect(written).toContain('recent');
    expect(client.getQueryData(['plafond', 'ancien'])).toEqual({ marqueur: `ancien-${'o'.repeat(100)}` });

    const avant = attempts;
    expect(() => client.persist()).not.toThrow();
    expect(attempts).toBe(avant + 1);
    // Le quota est passé : l'éviction était une copie transitoire, pas un
    // état figé — tout, l'ancienne requête comprise, se réécrit.
    expect([...raw.values()].join('')).toContain('ancien');
    expect([...raw.values()].join('')).toContain('recent');
  });

  test('round-trip après éviction : un nouveau client relit la récente, pas l’évincée', () => {
    const storage = fakeStorage();
    const a = createAppQueryClient({ storage, buster: '0.0.0-test:u1', maxPersistedChars: 1_000 });
    semer(a, ['plafond', 'ancien'], 'ancien', 'o'.repeat(400), 1_000);
    semer(a, ['plafond', 'recent'], 'recent', 'r'.repeat(400), 2_000);
    a.persist();

    const b = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    expect(b.getQueryData(['plafond', 'ancien'])).toBeUndefined();
    expect(b.getQueryData(['plafond', 'recent'])).toEqual({ marqueur: `recent-${'r'.repeat(400)}` });
  });

  test('quota réel plus petit que le plafond : l’éviction continue jusqu’à ce que l’écriture tienne', () => {
    const raw = new Map<string, string>();
    let attempts = 0;
    const storage: StorageLike = {
      getItem: (key) => raw.get(key) ?? null,
      setItem: (key, value) => {
        attempts += 1;
        if (caracteres(value) > 1_000) throw new DOMException('plein', 'QuotaExceededError');
        raw.set(key, value);
      },
      removeItem: (key) => {
        raw.delete(key);
      },
    };
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    semer(client, ['plafond', 'ancien'], 'ancien', 'o'.repeat(400), 1_000);
    semer(client, ['plafond', 'moyen'], 'moyen', 'm'.repeat(400), 2_000);
    semer(client, ['plafond', 'recent'], 'recent', 'r'.repeat(400), 3_000);

    expect(() => client.persist()).not.toThrow();

    expect(attempts).toBeGreaterThanOrEqual(2);
    const written = [...raw.values()].join('');
    expect(caracteres(written)).toBeLessThanOrEqual(1_000);
    expect(written).not.toContain('ancien');
    expect(written).not.toContain('moyen');
    expect(written).toContain('recent');
    expect(client.getQueryData(['plafond', 'ancien'])).toEqual({ marqueur: `ancien-${'o'.repeat(400)}` });
  });

  test('le nom Firefox NS_ERROR_DOM_QUOTA_REACHED déclenche aussi éviction puis nouvel essai', () => {
    const raw = new Map<string, string>();
    let attempts = 0;
    const storage: StorageLike = {
      getItem: (key) => raw.get(key) ?? null,
      setItem: (key, value) => {
        attempts += 1;
        if (attempts === 1) throw Object.assign(new Error('plein'), { name: 'NS_ERROR_DOM_QUOTA_REACHED' });
        raw.set(key, value);
      },
      removeItem: (key) => {
        raw.delete(key);
      },
    };
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    semer(client, ['plafond', 'ancien'], 'ancien', 'o'.repeat(100), 1_000);
    semer(client, ['plafond', 'recent'], 'recent', 'r'.repeat(100), 2_000);

    expect(() => client.persist()).not.toThrow();
    expect(attempts).toBeGreaterThanOrEqual(2);
    const written = [...raw.values()].join('');
    expect(written).not.toContain('ancien');
    expect(written).toContain('recent');
  });

  test('quota permanent, même état vide refusé : boucle bornée (≤ requêtes + 1), aucune exception, mémoire intacte', () => {
    let attempts = 0;
    const storage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        attempts += 1;
        throw new DOMException('plein', 'QuotaExceededError');
      },
      removeItem: () => undefined,
    };
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    semer(client, ['plafond', 'ancien'], 'ancien', 'o'.repeat(10), 1_000);
    semer(client, ['plafond', 'moyen'], 'moyen', 'm'.repeat(10), 2_000);
    semer(client, ['plafond', 'recent'], 'recent', 'r'.repeat(10), 3_000);

    expect(() => client.persist()).not.toThrow();
    // Jamais avalé sans essai d'éviction : au moins un nouvel essai après le premier refus.
    expect(attempts).toBeGreaterThanOrEqual(2);
    expect(attempts).toBeLessThanOrEqual(4);
    expect(client.getQueryData(['plafond', 'ancien'])).toEqual({ marqueur: `ancien-${'o'.repeat(10)}` });
    expect(client.getQueryData(['plafond', 'recent'])).toEqual({ marqueur: `recent-${'r'.repeat(10)}` });

    const avant = attempts;
    expect(() => client.persist()).not.toThrow();
    expect(attempts - avant).toBeGreaterThanOrEqual(2);
    expect(attempts - avant).toBeLessThanOrEqual(4);
  });

  test('erreur non-quota (SecurityError) : un seul essai, aucune exception, mémoire intacte', () => {
    let attempts = 0;
    const storage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        attempts += 1;
        throw new DOMException('privé', 'SecurityError');
      },
      removeItem: () => undefined,
    };
    const client = createAppQueryClient({ storage, buster: '0.0.0-test:u1' });
    semer(client, ['plafond', 'ancien'], 'ancien', 'o'.repeat(10), 1_000);
    semer(client, ['plafond', 'recent'], 'recent', 'r'.repeat(10), 2_000);

    expect(() => client.persist()).not.toThrow();
    expect(attempts).toBe(1);
    expect(client.getQueryData(['plafond', 'ancien'])).toEqual({ marqueur: `ancien-${'o'.repeat(10)}` });

    expect(() => client.persist()).not.toThrow();
    expect(attempts).toBe(2);
  });
});

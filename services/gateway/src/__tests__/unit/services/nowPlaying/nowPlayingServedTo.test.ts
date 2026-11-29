/**
 * L'ÉCOUTE SAIT À QUI ELLE A ÉTÉ SERVIE (#20834) — comme la batterie (`servedTo`).
 *
 * L'état scellé porte la liste des lecteurs à qui une projection est partie. Les retraits (baisse,
 * retrait d'accord, effacement, sortie de compte) la relisent : une écoute publiée entre une capture
 * et l'écriture qui la coupe s'efface quand même chez qui l'a reçue, et jamais chez qui ne l'a pas
 * reçue. Le registre ne voyage jamais : il est scellé avec l'état, et aucune projection ne le porte.
 *
 * @jest-environment node
 */
import { describe, it, expect, afterEach } from '@jest/globals';
import { relationPairKey } from '@meeshy/shared/types/relation';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { readNowPlaying } from '../../../../services/nowPlaying/nowPlayingStore';
import {
  captureNowPlayingAccess,
  clearNowPlayingFor,
  clearNowPlayingOf,
  nowPlayingSnapshotFor,
  publishNowPlaying,
  refreshNowPlayingBetween,
  type NowPlayingRelayDeps,
} from '../../../../services/nowPlaying/nowPlayingRelay';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink, type Row } from '../../../helpers/messaging-circle-world';

const EMETTEUR = '6300000000000000000000e1';
const SANG = '6300000000000000000000b1';
const PROCHE = '6300000000000000000000c1';
const PROCHE_SANS_ACCORD = '6300000000000000000000c2';
const AMI = '6300000000000000000000f1';

const T0 = Date.parse('2026-11-29T08:00:00.000Z');
const ECOUTE = { category: 'music', title: 'Nuit blanche — Les Étoiles', source: 'Spotify' } as const;
const KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';

type Emission = { readonly room: string; readonly event: string; readonly data: Record<string, unknown> };

const LIENS: readonly CircleLink[] = [
  [EMETTEUR, SANG, 'BLOOD'],
  [EMETTEUR, PROCHE, 'CLOSE'],
  [EMETTEUR, PROCHE_SANS_ACCORD, 'CLOSE'],
  [EMETTEUR, AMI, 'FRIEND'],
];

const accord = (otherId: string, extra: Row = {}): Row => ({ ownerId: EMETTEUR, otherId, listeningCategoryShared: true, listeningTitleShared: false, ...extra });

function monde() {
  const world = messagingWorld({ links: LIENS, users: [EMETTEUR, SANG, PROCHE, PROCHE_SANS_ACCORD, AMI].map((id) => ({ id, birthDate: ADULT_BIRTH, role: 'USER' })) });
  const settings = table([
    accord(SANG, { listeningTitleShared: true }),
    accord(PROCHE),
    { ownerId: EMETTEUR, otherId: PROCHE_SANS_ACCORD, listeningCategoryShared: false, listeningTitleShared: false },
    accord(AMI, { listeningTitleShared: true }),
  ]);
  const entries = new Map<string, { value: string; ttl?: number }>();
  const cache = {
    entries,
    get: (key: string) => Promise.resolve(entries.get(key)?.value ?? null),
    set: (key: string, value: string, ttl?: number) => {
      entries.set(key, { value, ttl });
      return Promise.resolve();
    },
    del: (key: string) => {
      entries.delete(key);
      return Promise.resolve();
    },
    setnx: (key: string, value: string, ttl?: number) => {
      if (entries.has(key)) return Promise.resolve(false);
      entries.set(key, { value, ttl });
      return Promise.resolve(true);
    },
  };
  const emissions: Emission[] = [];
  let now = T0;
  const deps: NowPlayingRelayDeps = {
    prisma: { ...world.prisma, relationFeatureSetting: settings } as unknown as PrismaClient,
    cache,
    io: { to: (room: string) => ({ emit: (event: string, data: Record<string, unknown>) => emissions.push({ room, event, data }) }) } as unknown as NowPlayingRelayDeps['io'],
    now: () => now,
  };
  return {
    deps,
    world,
    settings,
    cache,
    emissions,
    avancer: (ms: number) => {
      now += ms;
    },
    vers: (userId: string) => emissions.filter((e) => e.room === ROOMS.user(userId)).map((e) => e.event),
    lier: async (a: string, b: string, level: string) => {
      await world.prisma.userRelation.updateMany({ where: relationPairKey(a, b), data: { grantedByLow: level, grantedByHigh: level } });
    },
    desactiver: (id: string) => world.users.rows.filter((u) => u.id === id).forEach((u) => Object.assign(u, { deactivatedAt: new Date(now) })),
  };
}

afterEach(() => {
  delete process.env.SECRETS_AT_REST_KEY;
});

describe('une écoute publiée après la capture s\'efface quand même chez qui l\'a reçue', () => {
  it('capture sans écoute, publication, puis baisse du Proche : l\'effacement part vers lui', async () => {
    const m = monde();
    const avant = await captureNowPlayingAccess(m.deps, { userA: EMETTEUR, userB: PROCHE });
    await publishNowPlaying(m.deps, EMETTEUR, ECOUTE);
    await m.lier(EMETTEUR, PROCHE, 'FRIEND');

    await refreshNowPlayingBetween(m.deps, { userA: EMETTEUR, userB: PROCHE, before: avant });

    expect(m.vers(PROCHE)).toEqual([SERVER_EVENTS.NOW_PLAYING_CHANGED, SERVER_EVENTS.NOW_PLAYING_CLEARED]);
  });

  it('la même course vers qui n\'a RIEN reçu ne dit rien', async () => {
    const m = monde();
    const avant = await captureNowPlayingAccess(m.deps, { userA: EMETTEUR, userB: PROCHE_SANS_ACCORD });
    await publishNowPlaying(m.deps, EMETTEUR, ECOUTE);
    await m.lier(EMETTEUR, PROCHE_SANS_ACCORD, 'FRIEND');

    await refreshNowPlayingBetween(m.deps, { userA: EMETTEUR, userB: PROCHE_SANS_ACCORD, before: avant });

    expect(m.vers(PROCHE_SANS_ACCORD)).toEqual([]);
  });

  it('un Ami monté au Sang puis redescendu, sans aucune capture, reçoit l\'effacement', async () => {
    const m = monde();
    await publishNowPlaying(m.deps, EMETTEUR, ECOUTE);
    await m.lier(EMETTEUR, AMI, 'BLOOD');
    await refreshNowPlayingBetween(m.deps, { userA: EMETTEUR, userB: AMI });
    await m.lier(EMETTEUR, AMI, 'FRIEND');

    await refreshNowPlayingBetween(m.deps, { userA: EMETTEUR, userB: AMI });

    expect(m.vers(AMI)).toEqual([SERVER_EVENTS.NOW_PLAYING_CHANGED, SERVER_EVENTS.NOW_PLAYING_CLEARED]);
  });

  it('un effacement suivi d\'une baisse ne répète rien : le registre a été soldé', async () => {
    const m = monde();
    await publishNowPlaying(m.deps, EMETTEUR, ECOUTE);
    await m.lier(EMETTEUR, PROCHE, 'FRIEND');
    await refreshNowPlayingBetween(m.deps, { userA: EMETTEUR, userB: PROCHE });
    await m.lier(EMETTEUR, PROCHE, 'ACQUAINTANCE');

    await refreshNowPlayingBetween(m.deps, { userA: EMETTEUR, userB: PROCHE });

    expect(m.vers(PROCHE)).toEqual([SERVER_EVENTS.NOW_PLAYING_CHANGED, SERVER_EVENTS.NOW_PLAYING_CLEARED]);
  });
});

describe('les autres retraits lisent le registre', () => {
  it('republier après une baisse non rejouée efface chez qui voyait, sans rien lui servir', async () => {
    const m = monde();
    await publishNowPlaying(m.deps, EMETTEUR, ECOUTE);
    await m.lier(EMETTEUR, PROCHE, 'FRIEND');

    await publishNowPlaying(m.deps, EMETTEUR, { category: 'video' });

    expect(m.vers(PROCHE)).toEqual([SERVER_EVENTS.NOW_PLAYING_CHANGED, SERVER_EVENTS.NOW_PLAYING_CLEARED]);
    expect(m.vers(PROCHE_SANS_ACCORD)).toEqual([]);
  });

  it('arrêter l\'écoute l\'efface chez qui l\'a reçue même si sa proximité a baissé depuis', async () => {
    const m = monde();
    await publishNowPlaying(m.deps, EMETTEUR, ECOUTE);
    await m.lier(EMETTEUR, PROCHE, 'FRIEND');
    m.emissions.length = 0;

    await clearNowPlayingOf(m.deps, EMETTEUR);

    expect(m.emissions.map((e) => e.room).sort()).toEqual([ROOMS.user(PROCHE), ROOMS.user(SANG)].sort());
  });

  it('sortie de compte : une écoute publiée après une capture vide s\'efface chez ses lecteurs servis', async () => {
    const m = monde();
    await publishNowPlaying(m.deps, EMETTEUR, ECOUTE);
    m.desactiver(EMETTEUR);
    m.emissions.length = 0;

    await clearNowPlayingFor(m.deps, EMETTEUR, { readerIds: [], hadListening: false });

    expect(m.emissions.map((e) => [e.room, e.event]).sort()).toEqual(
      [SANG, PROCHE].map((id) => [ROOMS.user(id), SERVER_EVENTS.NOW_PLAYING_CLEARED]).sort(),
    );
  });

  it('un lecteur qui rattrape l\'écoute à la connexion entre au registre', async () => {
    const m = monde();
    await publishNowPlaying(m.deps, EMETTEUR, ECOUTE);
    await m.lier(EMETTEUR, AMI, 'BLOOD');
    expect((await nowPlayingSnapshotFor(m.deps, AMI)).items).toHaveLength(1);
    await m.lier(EMETTEUR, AMI, 'FRIEND');

    await refreshNowPlayingBetween(m.deps, { userA: EMETTEUR, userB: AMI });

    expect(m.vers(AMI)).toEqual([SERVER_EVENTS.NOW_PLAYING_CLEARED]);
  });
});

describe('le registre ne voyage jamais', () => {
  it('il est scellé avec l\'état : aucun identifiant de lecteur en clair au repos, et la durée de vie ne s\'allonge pas', async () => {
    process.env.SECRETS_AT_REST_KEY = KEY;
    const m = monde();
    await publishNowPlaying(m.deps, EMETTEUR, ECOUTE);
    m.avancer(60_000);
    await m.lier(EMETTEUR, PROCHE, 'FRIEND');
    await refreshNowPlayingBetween(m.deps, { userA: EMETTEUR, userB: PROCHE });

    const [entry] = [...m.cache.entries.values()];
    expect(entry.value).not.toContain(SANG);
    expect(entry.value).not.toContain(PROCHE);
    expect(entry.ttl).toBeLessThanOrEqual(900 - 60);
  });

  it('aucune projection ne porte le registre', async () => {
    const m = monde();
    await publishNowPlaying(m.deps, EMETTEUR, ECOUTE);
    const snapshot = await nowPlayingSnapshotFor(m.deps, SANG);

    expect(m.emissions.every((e) => !('servedTo' in e.data))).toBe(true);
    expect(snapshot.items.every((i) => !('servedTo' in i))).toBe(true);
  });
});

/**
 * Les courses de l'audit (#20834) : une opération concurrente part au milieu d'une autre (au
 * premier `get` ou au premier `set` du cache) et reçoit un tour de boucle entier. Sous le verrou de
 * l'émetteur, elles se sérialisent : rien ne ressuscite, rien n'écrase, et une baisse qui croise
 * une publication finit effacée chez qui l'a reçue.
 */
function croisement(m: ReturnType<typeof monde>) {
  const pending: Promise<unknown>[] = [];
  const hooks: { onGet?: () => Promise<unknown>; onSet?: () => Promise<unknown> } = {};
  // L'opération concurrente part, et l'hôte lui laisse un tour de boucle entier : sans verrou elle
  // s'achève au milieu de l'hôte ; sous verrou, elle attend qu'il le rende.
  const fire = async (hook: (() => Promise<unknown>) | undefined): Promise<void> => {
    if (!hook) return;
    pending.push(hook());
    await new Promise((resolve) => setImmediate(resolve));
  };
  const cache: NowPlayingRelayDeps['cache'] = {
    get: async (key) => {
      const value = await m.cache.get(key);
      const hook = hooks.onGet;
      hooks.onGet = undefined;
      await fire(hook);
      return value;
    },
    set: async (key, value, ttl) => {
      const hook = hooks.onSet;
      hooks.onSet = undefined;
      await fire(hook);
      return m.cache.set(key, value, ttl);
    },
    del: m.cache.del,
    setnx: m.cache.setnx,
  };
  return { deps: { ...m.deps, cache }, hooks, settle: () => Promise.all(pending) };
}

describe('les écritures d\'un émetteur se sérialisent sous son verrou', () => {
  it('un rattrapage qui croise un arrêt ne ressuscite pas l\'écoute effacée', async () => {
    const m = monde();
    const x = croisement(m);
    await publishNowPlaying(x.deps, EMETTEUR, ECOUTE);
    await m.lier(EMETTEUR, AMI, 'BLOOD');
    x.hooks.onGet = () => clearNowPlayingOf(x.deps, EMETTEUR);

    await nowPlayingSnapshotFor(x.deps, AMI);
    await x.settle();

    expect(await readNowPlaying(m.cache, EMETTEUR, T0)).toBeNull();
  });

  it('un rattrapage qui croise une republication ne réécrit pas l\'ancienne écoute', async () => {
    const m = monde();
    const x = croisement(m);
    await publishNowPlaying(x.deps, EMETTEUR, { category: 'music', title: 'Ancienne' });
    await m.lier(EMETTEUR, AMI, 'BLOOD');
    x.hooks.onGet = () => publishNowPlaying(x.deps, EMETTEUR, { category: 'video', title: 'Nouvelle' });

    await nowPlayingSnapshotFor(x.deps, AMI);
    await x.settle();

    expect((await readNowPlaying(m.cache, EMETTEUR, T0))?.title).toBe('Nouvelle');
  });

  it('une baisse rejouée pendant une publication finit effacée chez le Proche rétrogradé', async () => {
    const m = monde();
    const x = croisement(m);
    x.hooks.onSet = async () => {
      await m.lier(EMETTEUR, PROCHE, 'FRIEND');
      await refreshNowPlayingBetween(x.deps, { userA: EMETTEUR, userB: PROCHE });
    };

    await publishNowPlaying(x.deps, EMETTEUR, ECOUTE);
    await x.settle();

    expect(m.vers(PROCHE).at(-1)).toBe(SERVER_EVENTS.NOW_PLAYING_CLEARED);
    expect(m.vers(PROCHE_SANS_ACCORD)).toEqual([]);
  });

  it('une écriture de registre refusée n\'empêche pas l\'effacement chez le lecteur baissé', async () => {
    const m = monde();
    await publishNowPlaying(m.deps, EMETTEUR, ECOUTE);
    await m.lier(EMETTEUR, PROCHE, 'FRIEND');
    const refuse: NowPlayingRelayDeps = { ...m.deps, cache: { ...m.cache, set: () => Promise.reject(new Error('redis down')) } };

    await refreshNowPlayingBetween(refuse, { userA: EMETTEUR, userB: PROCHE });

    expect(m.vers(PROCHE)).toEqual([SERVER_EVENTS.NOW_PLAYING_CHANGED, SERVER_EVENTS.NOW_PLAYING_CLEARED]);
  });

  it('sortie de compte : le registre s\'unit à la capture, un lecteur que le registre a manqué est effacé aussi', async () => {
    const m = monde();
    await publishNowPlaying(m.deps, EMETTEUR, ECOUTE);
    m.desactiver(EMETTEUR);
    m.emissions.length = 0;

    await clearNowPlayingFor(m.deps, EMETTEUR, { readerIds: [AMI], hadListening: true });

    expect(m.emissions.map((e) => e.room).sort()).toEqual([AMI, SANG, PROCHE].map((id) => ROOMS.user(id)).sort());
  });
});

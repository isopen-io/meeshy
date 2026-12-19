/**
 * UNE SORTIE DE COMPTE TRAITÉE PENDANT UNE PANNE REDIS EST REJOUÉE AU RETOUR DE REDIS (#21097) — suite de l'audit
 * adversarial de #21064.
 *
 * - pendant une vraie panne, le cache de chaque passerelle se replie sur SA mémoire : la réconciliation de la sortie lit
 *   un registre local vide et n'efface rien de ce que Redis garde. Le registre partagé sert encore le compte parti
 *   quand Redis revient. La sortie se rejoue donc au retour de Redis, avec les émetteurs lus au moment de la sortie
 *   (la purge des liens qui la suit fermerait toute relecture) ;
 * - un verrou d'émetteur resté pris pendant le volet lecteur (`BatteryBusyError`) émet l'effacement sans réécrire le
 *   registre : ce volet demande désormais un rejeu sous le verrou, comme les rafraîchissements.
 *
 * Le monde simule deux passerelles qui partagent un Redis et gardent chacune leur mémoire de repli, avec la sémantique
 * de `CacheStore` : en panne, `get`/`set`/`setnx` se replient sur la mémoire locale et `getStrict` lève.
 *
 * @jest-environment node
 */
import { afterEach, describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { sharedFormerEmitters } from '../../../../services/battery/batteryAccess';
import { pendingBatteryExits, replayBatteryExits, stopBatteryExitReplay } from '../../../../services/battery/batteryExitReplay';
import { forgetBatteryOf, reconcileBatteryOfAccount, type BatteryReaderContext, type BatteryRelayDeps } from '../../../../services/battery/batteryRelay';
import { readBatteryRecord, storeBatteryRecord, type BatteryCache, type BatteryRecord } from '../../../../services/battery/batteryStore';
import { ADULT_BIRTH, circleLink, messagingWorld, table, type CircleLink, type Row } from '../../../helpers/messaging-circle-world';
import { relationStore } from '../../../helpers/user-relation-store';

const PARTANT = '6600000000000000000000e3';
const SERVANT = '7800000000000000000000e1';
const LECTEUR = '7800000000000000000000e2';
const T0 = Date.parse('2026-12-04T13:00:00.000Z');

const EPISODE: BatteryRecord['episode'] = {
  phase: 'low',
  announcedThresholds: [],
  criticalFloor: null,
  closedAt: null,
  lastReading: null,
  lastSeenAt: null,
};
const servi = (servedTo: readonly string[]): BatteryRecord => ({ episode: EPISODE, anchor: null, deviceLabel: null, servedTo });

/** Un Redis partagé, qu'on peut couper. */
function redisPartage() {
  const entries = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  return { entries, sets, down: false };
}

type Redis = ReturnType<typeof redisPartage>;

/**
 * Le cache d'UNE passerelle : Redis d'abord, sa mémoire en repli ; `getStrict` lève pendant la panne, et les ENSEMBLES
 * (client Redis natif en production) aussi.
 */
function passerelle(redis: Redis): BatteryCache {
  const memoire = new Map<string, string>();
  const ici = () => (redis.down ? { entries: memoire } : redis);
  return {
    get: async (key) => ici().entries.get(key) ?? null,
    getStrict: async (key) => {
      if (redis.down) throw new Error('redis down');
      return redis.entries.get(key) ?? null;
    },
    set: async (key, value) => void ici().entries.set(key, value),
    del: async (key) => void ici().entries.delete(key),
    setnx: async (key, value) => {
      const { entries } = ici();
      if (entries.has(key)) return false;
      entries.set(key, value);
      return true;
    },
    addMember: async (key, member) => {
      if (redis.down) throw new Error('redis down');
      redis.sets.set(key, new Set([...(redis.sets.get(key) ?? []), member]));
    },
    removeMember: async (key, member) => {
      if (redis.down) throw new Error('redis down');
      redis.sets.get(key)?.delete(member);
    },
    members: async (key) => {
      if (redis.down) throw new Error('redis down');
      return [...(redis.sets.get(key) ?? [])];
    },
  };
}

/** `PARTANT` est Proche de `SERVANT` et de `LECTEUR` ; il sert sa batterie à `LECTEUR`, `SERVANT` lui sert la sienne. */
function monde() {
  const relations = relationStore({ relations: ([[SERVANT, PARTANT, 'CLOSE'], [LECTEUR, PARTANT, 'CLOSE']] as const satisfies readonly CircleLink[]).map(circleLink) });
  const users: Row[] = [PARTANT, SERVANT, LECTEUR].map((id) => ({ id, birthDate: ADULT_BIRTH, role: 'USER' }));
  const world = messagingWorld({ users });
  const prisma = { ...world.prisma, ...relations.prisma, relationFeatureSetting: table([]) } as unknown as PrismaClient;
  const emissions: { readonly room: string; readonly event: string }[] = [];
  const io = { to: (room: string) => ({ emit: (event: string) => emissions.push({ room, event }) }) };
  const redis = redisPartage();
  const depsDe = (cache: BatteryCache): BatteryRelayDeps => ({
    prisma,
    cache,
    io: io as unknown as BatteryRelayDeps['io'],
    now: () => T0,
    context: async ({ readerIds }) => new Map<string, BatteryReaderContext>(readerIds.map((id) => [id, { roomOpen: true, lastExchangeAt: null, awaitingReply: false }])),
    push: async () => true,
    isTrackedDevice: async () => true,
    trackedDeviceConnected: async () => false,
    retractPushes: async () => undefined,
  });
  const partir = () => Object.assign(world.users.rows.find((r) => r.id === PARTANT) ?? {}, { isActive: false, deletedAt: new Date(T0 - 60_000) });
  /** La purge des liens qui suit une sortie : plus aucune relecture ne retrouve les émetteurs. */
  const purgerLesLiens = () => relations.prisma.userRelation.deleteMany({ where: {} } as never);
  const vers = (userId: string) => emissions.filter((e) => e.room === ROOMS.user(userId)).map((e) => e.event);
  const enRedis = (emitterId: string) => readBatteryRecord(passerelle({ ...redis, down: false }), emitterId);
  return { prisma, redis, depsDe, partir, purgerLesLiens, vers, enRedis };
}

const verrouDe = (emitterId: string) => `battery:lock:${emitterId.toLowerCase()}`;

afterEach(() => stopBatteryExitReplay());

describe('une sortie traitée pendant une panne Redis est rejouée au retour de Redis (#21097)', () => {
  it('la passerelle A solde la sortie pendant la panne ; au retour, le rejeu efface le compte parti des registres PARTAGÉS', async () => {
    const m = monde();
    const a = m.depsDe(passerelle(m.redis));
    await storeBatteryRecord(a.cache, SERVANT, servi([PARTANT]));
    await storeBatteryRecord(a.cache, PARTANT, servi([LECTEUR]));

    m.redis.down = true;
    m.partir();
    await reconcileBatteryOfAccount(a, PARTANT, { formerEmitters: sharedFormerEmitters(a.prisma as never, PARTANT) });
    await m.purgerLesLiens();
    m.redis.down = false;

    expect((await m.enRedis(SERVANT))?.servedTo).toEqual([PARTANT]);
    expect(pendingBatteryExits()).toEqual([PARTANT]);

    await replayBatteryExits();

    expect((await m.enRedis(SERVANT))?.servedTo).toEqual([]);
    expect((await m.enRedis(PARTANT))?.servedTo).toEqual([]);
    expect(m.vers(PARTANT)).toContain(SERVER_EVENTS.BATTERY_CLEARED);
    expect(m.vers(LECTEUR)).toContain(SERVER_EVENTS.BATTERY_CLEARED);
    expect(pendingBatteryExits()).toEqual([]);
  });

  it('tant que Redis ne répond pas, le rejeu attend et garde la sortie', async () => {
    const m = monde();
    const a = m.depsDe(passerelle(m.redis));
    await storeBatteryRecord(a.cache, SERVANT, servi([PARTANT]));

    m.redis.down = true;
    m.partir();
    await reconcileBatteryOfAccount(a, PARTANT, { formerEmitters: sharedFormerEmitters(a.prisma as never, PARTANT) });
    await replayBatteryExits();

    expect(pendingBatteryExits()).toEqual([PARTANT]);
    m.redis.down = false;
    await replayBatteryExits();
    expect((await m.enRedis(SERVANT))?.servedTo).toEqual([]);
  });

  it('une sortie soldée sans panne ne laisse rien à rejouer', async () => {
    const m = monde();
    const a = m.depsDe(passerelle(m.redis));
    await storeBatteryRecord(a.cache, SERVANT, servi([PARTANT]));

    m.partir();
    await reconcileBatteryOfAccount(a, PARTANT, { formerEmitters: sharedFormerEmitters(a.prisma as never, PARTANT) });

    expect((await m.enRedis(SERVANT))?.servedTo).toEqual([]);
    expect(pendingBatteryExits()).toEqual([]);
  });

  it('un pas de la passerelle B qui range le compte parti dans Redis pendant que A le croit soldé est rattrapé par le rejeu', async () => {
    const m = monde();
    const a = m.depsDe(passerelle(m.redis));
    const b = passerelle(m.redis);
    await storeBatteryRecord(a.cache, SERVANT, servi([]));

    m.redis.down = true;
    m.partir();
    await reconcileBatteryOfAccount(a, PARTANT, { formerEmitters: sharedFormerEmitters(a.prisma as never, PARTANT) });
    m.redis.down = false;
    await storeBatteryRecord(b, SERVANT, servi([PARTANT]));

    await replayBatteryExits();

    expect((await m.enRedis(SERVANT))?.servedTo).toEqual([]);
  });
});

describe('un départ définitif pendant la panne (#21097, audit)', () => {
  it('l\'oubli se rejoue APRÈS la réconciliation : les lecteurs reçoivent l\'effacement, puis l\'épisode quitte Redis', async () => {
    const m = monde();
    const a = m.depsDe(passerelle(m.redis));
    await storeBatteryRecord(a.cache, PARTANT, servi([LECTEUR]));
    m.redis.sets.set('battery:watched', new Set([PARTANT]));

    m.redis.down = true;
    m.partir();
    await reconcileBatteryOfAccount(a, PARTANT, { formerEmitters: sharedFormerEmitters(a.prisma as never, PARTANT) });
    await forgetBatteryOf(a, PARTANT).catch(() => undefined);
    await m.purgerLesLiens();
    m.redis.down = false;
    await replayBatteryExits();

    expect(await m.enRedis(PARTANT)).toBeNull();
    expect([...(m.redis.sets.get('battery:watched') ?? [])]).toEqual([]);
    expect(m.vers(LECTEUR)).toContain(SERVER_EVENTS.BATTERY_CLEARED);
    expect(pendingBatteryExits()).toEqual([]);
  });

  it('une erreur de la base pendant la panne n\'empêche pas la mise en file', async () => {
    const m = monde();
    const a = m.depsDe(passerelle(m.redis));
    m.redis.down = true;
    m.partir();

    await expect(reconcileBatteryOfAccount(a, PARTANT, { formerEmitters: async () => Promise.reject(new Error('mongo')) })).rejects.toThrow('mongo');

    expect(pendingBatteryExits()).toEqual([PARTANT]);
  });
});

describe('un verrou d\'émetteur resté pris pendant le volet lecteur demande un rejeu (#21097)', () => {
  it('un verrou tenu par un processus mort au-delà du rejeu immédiat met la sortie en file, soldée une fois le verrou expiré', async () => {
    const m = monde();
    const cache = passerelle(m.redis);
    const a = m.depsDe(cache);
    await storeBatteryRecord(cache, SERVANT, servi([PARTANT]));
    m.redis.entries.set(verrouDe(SERVANT), 'processus-mort');

    m.partir();
    await reconcileBatteryOfAccount(a, PARTANT, { formerEmitters: sharedFormerEmitters(a.prisma as never, PARTANT) });

    expect((await m.enRedis(SERVANT))?.servedTo).toEqual([PARTANT]);
    expect(pendingBatteryExits()).toEqual([PARTANT]);
    m.redis.entries.delete(verrouDe(SERVANT));
    await replayBatteryExits();
    expect((await m.enRedis(SERVANT))?.servedTo).toEqual([]);
    expect(pendingBatteryExits()).toEqual([]);
  }, 10_000);

  it('le registre est réécrit sous le verrou une fois celui-ci relâché, sans attendre un autre pas', async () => {
    const m = monde();
    const cache = passerelle(m.redis);
    const a = m.depsDe(cache);
    await storeBatteryRecord(cache, SERVANT, servi([PARTANT]));
    m.redis.entries.set(verrouDe(SERVANT), 'un-pas-bloque');
    const relache = setTimeout(() => m.redis.entries.delete(verrouDe(SERVANT)), 1_100);

    m.partir();
    await reconcileBatteryOfAccount(a, PARTANT, { formerEmitters: sharedFormerEmitters(a.prisma as never, PARTANT) });
    clearTimeout(relache);

    expect((await m.enRedis(SERVANT))?.servedTo).toEqual([]);
    expect(m.vers(PARTANT)).toContain(SERVER_EVENTS.BATTERY_CLEARED);
  }, 10_000);
});

/**
 * UNE SORTIE DE COMPTE À MILLIERS DE LIENS SE SOLDE EN UNE SEULE ÉNUMÉRATION, SANS VERROUILLER CHAQUE ÉMETTEUR
 * (#20973) — suivi de l'audit de #20923.
 *
 * - `formerEmittersOf` (liens Proche/Sang paginés + comptes de l'équipe) se lit UNE fois par sortie et se partage
 *   entre les cinq relais (batterie, injoignabilité, inactivité, appel, chute) ; une lecture qui échoue n'est pas
 *   gardée : le relais suivant la relit ;
 * - le volet lecteur de la batterie ne prend le verrou que des émetteurs dont le registre sert le compte parti, ou
 *   dont le verrou est pris au moment de la lecture (un pas en cours a pu juger avant la sortie et ranger le lecteur
 *   juste après) ; le verrou se lit AVANT le registre.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { sharedFormerEmitters } from '../../../../services/battery/batteryAccess';
import { reconcileBatteryOfAccount, type BatteryReaderContext, type BatteryRelayDeps } from '../../../../services/battery/batteryRelay';
import { readBatteryRecord, storeBatteryRecord, type BatteryRecord } from '../../../../services/battery/batteryStore';
import { prepareAccountExit } from '../../../../services/relations/accountExitLive';
import { revokeTeamSharesOf } from '../../../../services/relations/teamShareGrant';
import { ADULT_BIRTH, circleLink, messagingWorld, table, type CircleLink, type Row } from '../../../helpers/messaging-circle-world';
import { relationStore } from '../../../helpers/user-relation-store';
import { batteryCacheInMemory } from '../battery/batteryWorld';
import { accountExitDepsAround } from './accountExitWorld';

const PARTANT = '6600000000000000000000d2';
const T0 = Date.parse('2026-11-29T17:00:00.000Z');

const proche = (i: number): string => `78${i.toString(16).padStart(22, '0')}`;
const SERVANT = proche(1);

const EPISODE: BatteryRecord['episode'] = {
  phase: 'low',
  announcedThresholds: [],
  criticalFloor: null,
  closedAt: null,
  lastReading: null,
  lastSeenAt: null,
};
const servi = (servedTo: readonly string[]): BatteryRecord => ({ episode: EPISODE, anchor: null, deviceLabel: null, servedTo });

type Lecture = { readonly where?: { readonly AND?: readonly Record<string, unknown>[] }; readonly orderBy?: unknown };

/** `PARTANT` (compte ordinaire) a `proches` liens Proche ou Sang, sans aucun partage accordé. */
function monde(proches: number) {
  const links: CircleLink[] = Array.from({ length: proches }, (_, i): CircleLink => [proche(i), PARTANT, i % 2 === 0 ? 'CLOSE' : 'BLOOD']);
  const relations = relationStore({ relations: links.map(circleLink) });
  const users: Row[] = [{ id: PARTANT, birthDate: ADULT_BIRTH, role: 'USER' }, ...links.map(([id]) => ({ id, birthDate: ADULT_BIRTH, role: 'USER' }))];
  const world = messagingWorld({ users });
  const enumerations: Lecture[] = [];
  const findMany = relations.prisma.userRelation.findMany.bind(relations.prisma.userRelation);
  const userRelation = {
    ...relations.prisma.userRelation,
    findMany: (args: Lecture) => {
      const parPageDesLiens = JSON.stringify(args.orderBy) === JSON.stringify({ id: 'asc' }) && (args.where?.AND ?? []).some((c) => 'grantedByHigh' in c);
      if (parPageDesLiens) enumerations.push(args);
      return findMany(args as never);
    },
  };
  const prisma = { ...world.prisma, ...relations.prisma, userRelation, relationFeatureSetting: table([]) } as unknown as PrismaClient;
  const emissions: { readonly room: string; readonly event: string }[] = [];
  const io = { to: (room: string) => ({ emit: (event: string) => emissions.push({ room, event }) }) };
  const cache = batteryCacheInMemory();
  const verrous: string[] = [];
  const setnx = cache.setnx;
  const espion = { ...cache, setnx: (key: string, value: string, ttl?: number) => (key.startsWith('battery:lock:') && verrous.push(key), setnx(key, value, ttl)) };
  const battery: BatteryRelayDeps = {
    prisma,
    cache: espion,
    io: io as unknown as BatteryRelayDeps['io'],
    now: () => T0,
    context: async ({ readerIds }) => new Map<string, BatteryReaderContext>(readerIds.map((id) => [id, { roomOpen: true, lastExchangeAt: null, awaitingReply: false }])),
    push: async () => true,
    isTrackedDevice: async () => true,
    trackedDeviceConnected: async () => false,
    retractPushes: async () => undefined,
  };
  const partir = () => Object.assign(world.users.rows.find((r) => r.id === PARTANT) ?? {}, { isActive: false, deletedAt: new Date(T0 - 60_000) });
  const vers = (userId: string) => emissions.filter((e) => e.room === ROOMS.user(userId)).map((e) => e.event);
  return { prisma, battery, cache, enumerations, verrous, partir, vers };
}

const verrouDe = (emitterId: string) => `battery:lock:${emitterId.toLowerCase()}`;

describe('une sortie de compte énumère ses émetteurs UNE fois pour les cinq relais', () => {
  it('à 1 200 liens, la sortie lit les pages des liens une seule fois, pas une fois par relais', async () => {
    const m = monde(1_200);
    const deps = accountExitDepsAround(m.battery, { battery: m.battery });

    const finir = await prepareAccountExit(deps, PARTANT);
    m.partir();
    m.enumerations.length = 0;
    await finir({ forget: true });

    expect(m.enumerations).toHaveLength(3);
  });

  it('la fin de l\'accord hors rituel partage de même une seule énumération entre ses cinq réconciliations', async () => {
    const m = monde(1_200);
    const deps = accountExitDepsAround(m.battery, { battery: m.battery });
    m.partir();

    await revokeTeamSharesOf(m.prisma as never, { userId: PARTANT, now: new Date(T0), ...deps });

    expect(m.enumerations).toHaveLength(3);
  });

  it('une lecture qui échoue n\'est pas gardée : l\'appel suivant relit, et rend l\'ensemble', async () => {
    let lectures = 0;
    const prisma = {
      userRelation: { findMany: async () => (lectures++ === 0 ? Promise.reject(new Error('mongo')) : []) },
      user: { findMany: async () => [] },
    } as unknown as PrismaClient;
    const emetteurs = sharedFormerEmitters(prisma, PARTANT);

    await expect(emetteurs()).rejects.toThrow('mongo');
    await expect(emetteurs()).resolves.toEqual([]);
    await expect(emetteurs()).resolves.toEqual([]);
    expect(lectures).toBe(2);
  });
});

describe('le volet lecteur de la batterie ne verrouille que les émetteurs qui servaient le compte parti', () => {
  it('à 1 200 liens, un seul émetteur sert : un seul verrou d\'émetteur est pris, et lui seul efface', async () => {
    const m = monde(1_200);
    await storeBatteryRecord(m.cache as never, proche(700), servi([PARTANT]));
    await storeBatteryRecord(m.cache as never, proche(701), servi([]));

    m.partir();
    await reconcileBatteryOfAccount(m.battery, PARTANT);

    expect(m.verrous.filter((key) => key !== verrouDe(PARTANT))).toEqual([verrouDe(proche(700))]);
    expect((await readBatteryRecord(m.cache as never, proche(700)))?.servedTo).toEqual([]);
    expect(m.vers(PARTANT)).toEqual([SERVER_EVENTS.BATTERY_CLEARED]);
  });

  it('un émetteur dont le verrou est PRIS passe sous le verrou : le lecteur qu\'il range pendant ce temps est effacé', async () => {
    const m = monde(3);
    m.cache.entries.set(verrouDe(SERVANT), { value: 'un-pas-en-cours' });
    await storeBatteryRecord(m.cache as never, SERVANT, servi([]));
    const enCours = new Promise<void>((resolve) =>
      setTimeout(() => {
        void storeBatteryRecord(m.cache as never, SERVANT, servi([PARTANT])).then(() => {
          m.cache.entries.delete(verrouDe(SERVANT));
          resolve();
        });
      }, 60),
    );
    m.partir();
    await reconcileBatteryOfAccount(m.battery, PARTANT);
    await enCours;

    expect((await readBatteryRecord(m.cache as never, SERVANT))?.servedTo).toEqual([]);
    expect(m.vers(PARTANT)).toEqual([SERVER_EVENTS.BATTERY_CLEARED]);
  });

  it('le verrou se lit AVANT le registre : un pas qui range le lecteur et relâche le verrou entre les deux lectures est vu', async () => {
    const m = monde(3);
    m.cache.entries.set(verrouDe(SERVANT), { value: 'un-pas-en-cours' });
    await storeBatteryRecord(m.cache as never, SERVANT, servi([]));
    const lire = m.battery.cache.get;
    let pas: Promise<void> | null = null;
    const finirLePas = () =>
      (pas ??= storeBatteryRecord(m.cache as never, SERVANT, servi([PARTANT])).then(() => void m.cache.entries.delete(verrouDe(SERVANT))));
    const minuterie = setTimeout(() => void finirLePas(), 60);
    const cache = {
      ...m.battery.cache,
      get: async (key: string) => {
        const valeur = await lire(key);
        if (key === `battery:state:${SERVANT}`) await finirLePas();
        return valeur;
      },
    };

    m.partir();
    await reconcileBatteryOfAccount({ ...m.battery, cache }, PARTANT);
    clearTimeout(minuterie);

    expect((await readBatteryRecord(m.cache as never, SERVANT))?.servedTo).toEqual([]);
    expect(m.vers(PARTANT)).toEqual([SERVER_EVENTS.BATTERY_CLEARED]);
  });

  it('un verrou ILLISIBLE vaut « pris » (#21064) : le lecteur qu\'un pas en cours range pendant ce temps est effacé', async () => {
    const m = monde(3);
    m.cache.entries.set(verrouDe(SERVANT), { value: 'un-pas-en-cours' });
    await storeBatteryRecord(m.cache as never, SERVANT, servi([]));
    const enCours = new Promise<void>((resolve) =>
      setTimeout(() => {
        void storeBatteryRecord(m.cache as never, SERVANT, servi([PARTANT])).then(() => {
          m.cache.entries.delete(verrouDe(SERVANT));
          resolve();
        });
      }, 60),
    );
    const lire = m.battery.cache.get;
    const panne = (key: string) => key === verrouDe(SERVANT) && m.cache.entries.get(key)?.value === 'un-pas-en-cours';
    const cache = {
      ...m.battery.cache,
      get: async (key: string) => (panne(key) ? null : lire(key)),
      getStrict: async (key: string) => (panne(key) ? Promise.reject(new Error('redis down')) : lire(key)),
    };

    m.partir();
    await reconcileBatteryOfAccount({ ...m.battery, cache }, PARTANT);
    await enCours;

    expect((await readBatteryRecord(m.cache as never, SERVANT))?.servedTo).toEqual([]);
    expect(m.vers(PARTANT)).toEqual([SERVER_EVENTS.BATTERY_CLEARED]);
  });

  it('un verrou d\'émetteur qui reste pris (disjoncteur ouvert) n\'abandonne pas le registre : le repli efface, puis un rejeu sous le verrou retire le compte parti et efface une seconde fois, sans effet (#21097)', async () => {
    const m = monde(3);
    await storeBatteryRecord(m.cache as never, SERVANT, servi([PARTANT]));
    const refus = { prises: 0 };
    const prendre = m.battery.cache.setnx;
    const replieEffectue = () => m.vers(PARTANT).includes(SERVER_EVENTS.BATTERY_CLEARED);
    const cache = {
      ...m.battery.cache,
      setnx: async (key: string, value: string, ttl?: number) => {
        if (key === verrouDe(SERVANT) && !replieEffectue()) {
          refus.prises += 1;
          return false;
        }
        return prendre(key, value, ttl);
      },
    };

    m.partir();
    await reconcileBatteryOfAccount({ ...m.battery, cache }, PARTANT);

    expect(refus.prises).toBeGreaterThan(0);
    expect((await readBatteryRecord(m.cache as never, SERVANT))?.servedTo).toEqual([]);
    expect(m.vers(PARTANT)).toEqual([SERVER_EVENTS.BATTERY_CLEARED, SERVER_EVENTS.BATTERY_CLEARED]);
  }, 10_000);
});

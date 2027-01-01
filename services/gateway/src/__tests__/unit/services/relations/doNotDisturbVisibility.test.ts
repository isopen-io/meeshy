/**
 * #14107 (PRE-07) — « Ne pas déranger » se voit dès Connaissance : le lecteur
 * apprend que la personne est indisponible, jamais sa fenêtre ni ses jours.
 * Sous Connaissance, bloqué, ou présence masquée par la cible : `false`, comme
 * pour quelqu'un qui n'est pas en Ne pas déranger — rien ne se distingue.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { servedDoNotDisturb } from '../../../../services/relations/doNotDisturbVisibility';
import { ADULT_BIRTH, messagingWorld, table } from '../../../helpers/messaging-circle-world';

const LECTEUR = '6500000000000000000000a1';
const CONNAISSANCE_EN_DND = '6500000000000000000000a2';
const INCONNU_EN_DND = '6500000000000000000000a3';
const CONNAISSANCE_DISPONIBLE = '6500000000000000000000a4';
const CONNAISSANCE_DISCRETE = '6500000000000000000000a5';

const NOW = new Date('2026-11-02T23:30:00.000Z');
const DND_NIGHT = { dndEnabled: true, dndStartTime: '22:00', dndEndTime: '08:00', dndDays: [], dndUtcOffsetMinutes: 0 };

type DndNotification = {
  readonly dndEnabled: boolean;
  readonly dndStartTime: string;
  readonly dndEndTime: string;
  readonly dndDays: readonly string[];
  readonly dndUtcOffsetMinutes: number;
};

function monde(
  zones: Readonly<Record<string, string>> = {},
  options: {
    readonly notification?: DndNotification;
    readonly blockedUserIds?: Readonly<Record<string, readonly string[]>>;
  } = {},
) {
  const notification = options.notification ?? DND_NIGHT;
  const world = messagingWorld({
    links: [
      [LECTEUR, CONNAISSANCE_EN_DND, 'ACQUAINTANCE'],
      [LECTEUR, CONNAISSANCE_DISPONIBLE, 'ACQUAINTANCE'],
      [LECTEUR, CONNAISSANCE_DISCRETE, 'FRIEND'],
    ],
    users: [LECTEUR, CONNAISSANCE_EN_DND, INCONNU_EN_DND, CONNAISSANCE_DISPONIBLE, CONNAISSANCE_DISCRETE].map((id) => {
      const blocked = options.blockedUserIds?.[id];
      return { id, birthDate: ADULT_BIRTH, deviceTimeZone: zones[id] ?? null, ...(blocked ? { blockedUserIds: [...blocked] } : {}) };
    }),
  });
  const userPreferences = table([
    { userId: CONNAISSANCE_EN_DND, notification, privacy: { showOnlineStatus: true } },
    { userId: INCONNU_EN_DND, notification, privacy: { showOnlineStatus: true } },
    { userId: CONNAISSANCE_DISPONIBLE, notification: { dndEnabled: false }, privacy: { showOnlineStatus: true } },
    { userId: CONNAISSANCE_DISCRETE, notification: DND_NIGHT, privacy: { showOnlineStatus: false } },
  ]);
  return { ...world.prisma, userPreferences } as unknown as PrismaClient;
}

describe('servedDoNotDisturb', () => {
  it('une Connaissance en Ne pas déranger se voit indisponible', async () => {
    const served = await servedDoNotDisturb(monde(), { viewerId: LECTEUR, targetIds: [CONNAISSANCE_EN_DND], now: NOW });
    expect(served.get(CONNAISSANCE_EN_DND)).toBe(true);
  });

  it('un inconnu en Ne pas déranger se sert comme quelqu\'un de disponible', async () => {
    const served = await servedDoNotDisturb(monde(), { viewerId: LECTEUR, targetIds: [INCONNU_EN_DND], now: NOW });
    expect(served.get(INCONNU_EN_DND)).toBe(false);
  });

  it('hors de la fenêtre, personne n\'est indisponible', async () => {
    const served = await servedDoNotDisturb(monde(), { viewerId: LECTEUR, targetIds: [CONNAISSANCE_EN_DND, CONNAISSANCE_DISPONIBLE], now: new Date('2026-11-02T12:00:00.000Z') });
    expect([...served.values()]).toEqual([false, false]);
  });

  it('une cible qui masque sa présence masque aussi son Ne pas déranger', async () => {
    const served = await servedDoNotDisturb(monde(), { viewerId: LECTEUR, targetIds: [CONNAISSANCE_DISCRETE], now: NOW });
    expect(served.get(CONNAISSANCE_DISCRETE)).toBe(false);
  });

  it('un lecteur sans compte ne voit rien, sans aucune lecture', async () => {
    const served = await servedDoNotDisturb(monde(), { viewerId: null, targetIds: [CONNAISSANCE_EN_DND], now: NOW });
    expect(served.get(CONNAISSANCE_EN_DND)).toBe(false);
  });

  it('#26131 — la fenêtre se juge à l’heure de l’appareil : 23 h 30 à Londres, 8 h 30 à Tokyo', async () => {
    const params = { viewerId: LECTEUR, targetIds: [CONNAISSANCE_EN_DND], now: NOW };
    expect((await servedDoNotDisturb(monde({ [CONNAISSANCE_EN_DND]: 'Europe/London' }), params)).get(CONNAISSANCE_EN_DND)).toBe(true);
    expect((await servedDoNotDisturb(monde({ [CONNAISSANCE_EN_DND]: 'Asia/Tokyo' }), params)).get(CONNAISSANCE_EN_DND)).toBe(false);
  });

  it('une Connaissance bloquée, dans un sens comme dans l’autre, se sert comme disponible', async () => {
    const params = { viewerId: LECTEUR, targetIds: [CONNAISSANCE_EN_DND], now: NOW };
    expect((await servedDoNotDisturb(monde({}, { blockedUserIds: { [LECTEUR]: [CONNAISSANCE_EN_DND] } }), params)).get(CONNAISSANCE_EN_DND)).toBe(false);
    expect((await servedDoNotDisturb(monde({}, { blockedUserIds: { [CONNAISSANCE_EN_DND]: [LECTEUR] } }), params)).get(CONNAISSANCE_EN_DND)).toBe(false);
  });

  it('une erreur de base sert false, comme une personne disponible', async () => {
    const db = monde();
    (db as unknown as { userPreferences: { findMany: () => Promise<never> } }).userPreferences.findMany = async () => {
      throw new Error('base indisponible');
    };
    const served = await servedDoNotDisturb(db, { viewerId: LECTEUR, targetIds: [CONNAISSANCE_EN_DND], now: NOW });
    expect(served.get(CONNAISSANCE_EN_DND)).toBe(false);
  });

  // #14479 — la valeur SERVIE ne doit pas permettre de reconstituer la fenêtre
  // à la minute en sondant la présence en boucle : elle est jugée au début de
  // l’heure UTC courante, donc stable pendant toute l’heure. La règle des
  // notifications (`isWithinDnd`, à l’instant réel) n’est pas touchée.
  describe('#14479 — la valeur servie est stable à l’heure UTC', () => {
    const DEBUT_2230: DndNotification = { dndEnabled: true, dndStartTime: '22:30', dndEndTime: '08:00', dndDays: [], dndUtcOffsetMinutes: 0 };
    const FIN_2330: DndNotification = { dndEnabled: true, dndStartTime: '22:00', dndEndTime: '23:30', dndDays: [], dndUtcOffsetMinutes: 0 };

    const serviA = async (notification: DndNotification, instant: string): Promise<boolean | undefined> =>
      (await servedDoNotDisturb(monde({}, { notification }), { viewerId: LECTEUR, targetIds: [CONNAISSANCE_EN_DND], now: new Date(instant) })).get(CONNAISSANCE_EN_DND);

    it('ne bascule pas à la minute : un début à 22 h 30 ne sert rien à 22 h 29 ni à 22 h 31', async () => {
      expect(await serviA(DEBUT_2230, '2026-11-02T22:29:00.000Z')).toBe(false);
      expect(await serviA(DEBUT_2230, '2026-11-02T22:31:00.000Z')).toBe(false);
    });

    it('ne bascule qu’à l’heure : 22 h 59 sert false, 23 h 00 sert true', async () => {
      expect(await serviA(DEBUT_2230, '2026-11-02T22:59:00.000Z')).toBe(false);
      expect(await serviA(DEBUT_2230, '2026-11-02T23:00:00.000Z')).toBe(true);
    });

    it('juge dndDays sur l’instant tronqué : lundi seul, lundi 23 h 30 true, mardi 23 h 30 false', async () => {
      const lundiSeul: DndNotification = { ...FIN_2330, dndDays: ['mon'] };
      expect(await serviA(lundiSeul, '2026-11-02T23:30:00.000Z')).toBe(true);
      expect(await serviA(lundiSeul, '2026-11-03T23:30:00.000Z')).toBe(false);
    });

    it('reste stable dans l’heure : 23 h 05 et 23 h 55 servent true, même après la fin réelle à 23 h 30', async () => {
      expect(await serviA(FIN_2330, '2026-11-02T23:05:00.000Z')).toBe(true);
      expect(await serviA(FIN_2330, '2026-11-02T23:55:00.000Z')).toBe(true);
    });
  });
});

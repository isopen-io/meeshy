/**
 * La sonnerie directe part d'Ami (#14687) : Ami et au-dessus sonnent, la
 * Connaissance reçoit une demande, Public et Communauté ne reçoivent rien.
 * La préférence `acceptCallsFromNonContacts` ne fait que restreindre en plus.
 * La garde est fail-closed : une lecture qui échoue ne fait sonner ni ne
 * demander à personne.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  assertDirectCalleeReachable,
  partitionRingableCallees,
} from '../callRingPolicy';
import { clearPrivacyPreferencesCache } from '../../preferences/privacy-cache';
import {
  ADULT_BIRTH,
  messagingWorld,
  table,
} from '../../../__tests__/helpers/messaging-circle-world';

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const CALLER = '507f1f77bcf86cd799439001';
const AMI = '507f1f77bcf86cd799439002';
const PROCHE = '507f1f77bcf86cd799439003';
const CONNAISSANCE = '507f1f77bcf86cd799439004';
const COMMUNAUTAIRE = '507f1f77bcf86cd799439005';
const INCONNU = '507f1f77bcf86cd799439006';

/** `true` = porte ouverte (défaut), `false` = réglage coupé. */
const monde = (prefs: Readonly<Record<string, boolean>> = {}): PrismaClient => {
  clearPrivacyPreferencesCache();
  const world = messagingWorld({
    links: [
      [CALLER, AMI, 'FRIEND'],
      [CALLER, PROCHE, 'CLOSE'],
      [CALLER, CONNAISSANCE, 'ACQUAINTANCE'],
    ],
    users: [CALLER, AMI, PROCHE, CONNAISSANCE, COMMUNAUTAIRE, INCONNU].map((id) => ({ id, birthDate: ADULT_BIRTH })),
    communityMembers: [
      { userId: CALLER, communityId: 'comm-1', leftAt: null },
      { userId: COMMUNAUTAIRE, communityId: 'comm-1', leftAt: null },
    ],
  });
  const userPreferences = table(
    [AMI, PROCHE, CONNAISSANCE, COMMUNAUTAIRE, INCONNU].map((userId) => ({
      userId,
      privacy: { acceptCallsFromNonContacts: prefs[userId] ?? true },
    })),
  );
  return { ...world.prisma, userPreferences } as unknown as PrismaClient;
};

describe('partitionRingableCallees — la sonnerie part d’Ami (#14687)', () => {
  beforeEach(() => clearPrivacyPreferencesCache());

  it('un Ami et un Proche sonnent, porte ouverte comme fermée', async () => {
    const ouvert = await partitionRingableCallees(monde(), { callerUserId: CALLER, calleeUserIds: [AMI, PROCHE] });
    expect(ouvert).toEqual({ ringable: [AMI, PROCHE], requestable: [], refused: [] });

    const ferme = await partitionRingableCallees(monde({ [AMI]: false, [PROCHE]: false }), {
      callerUserId: CALLER,
      calleeUserIds: [AMI, PROCHE],
    });
    expect(ferme).toEqual({ ringable: [AMI, PROCHE], requestable: [], refused: [] });
  });

  it('une Connaissance à la porte ouverte ne sonne pas : elle est demandable', async () => {
    const result = await partitionRingableCallees(monde(), { callerUserId: CALLER, calleeUserIds: [CONNAISSANCE] });
    expect(result).toEqual({ ringable: [], requestable: [CONNAISSANCE], refused: [] });
  });

  it('une Connaissance à la porte fermée ne reçoit ni sonnerie ni demande', async () => {
    const result = await partitionRingableCallees(monde({ [CONNAISSANCE]: false }), {
      callerUserId: CALLER,
      calleeUserIds: [CONNAISSANCE],
    });
    expect(result).toEqual({ ringable: [], requestable: [], refused: [CONNAISSANCE] });
  });

  it('Public et Communauté ne reçoivent rien, même à la porte ouverte', async () => {
    const result = await partitionRingableCallees(monde(), {
      callerUserId: CALLER,
      calleeUserIds: [COMMUNAUTAIRE, INCONNU],
    });
    expect(result).toEqual({ ringable: [], requestable: [], refused: [COMMUNAUTAIRE, INCONNU] });
  });

  it('un groupe est classé appelé par appelé : Ami sonne, Connaissance demande, les autres rien', async () => {
    const result = await partitionRingableCallees(monde(), {
      callerUserId: CALLER,
      calleeUserIds: [CALLER, AMI, CONNAISSANCE, COMMUNAUTAIRE, INCONNU],
    });
    expect(result).toEqual({
      ringable: [AMI],
      requestable: [CONNAISSANCE],
      refused: [COMMUNAUTAIRE, INCONNU],
    });
  });

  it('une lecture en échec vide les trois seaux (fail-closed)', async () => {
    const prisma = monde();
    (prisma as unknown as { userPreferences: { findMany: jest.Mock } }).userPreferences.findMany = jest
      .fn(async () => {
        throw new Error('db down');
      });
    const result = await partitionRingableCallees(prisma, {
      callerUserId: CALLER,
      calleeUserIds: [AMI, CONNAISSANCE],
    });
    expect(result).toEqual({ ringable: [], requestable: [], refused: [] });
  });
});

describe('assertDirectCalleeReachable — plus de refus pour un non-Ami (#14687)', () => {
  beforeEach(() => clearPrivacyPreferencesCache());

  it('laisse passer un Public et une Connaissance : la session se crée, l’issue sera « sans réponse »', async () => {
    const prisma = monde({ [INCONNU]: false, [CONNAISSANCE]: false });
    const withMembers = {
      ...prisma,
      participant: {
        findMany: jest.fn(async () => [
          { userId: CALLER, messageRequestAt: null },
          { userId: INCONNU, messageRequestAt: null },
        ]),
      },
    } as unknown as PrismaClient;
    await expect(
      assertDirectCalleeReachable(withMembers, { conversationId: 'conv', callerUserId: CALLER }),
    ).resolves.toBeUndefined();

    const withConnaissance = {
      ...prisma,
      participant: {
        findMany: jest.fn(async () => [
          { userId: CALLER, messageRequestAt: null },
          { userId: CONNAISSANCE, messageRequestAt: null },
        ]),
      },
    } as unknown as PrismaClient;
    await expect(
      assertDirectCalleeReachable(withConnaissance, { conversationId: 'conv', callerUserId: CALLER }),
    ).resolves.toBeUndefined();
  });

  it('laisse passer un Ami, comme avant', async () => {
    const prisma = {
      ...monde({ [AMI]: false }),
      participant: {
        findMany: jest.fn(async () => [
          { userId: CALLER, messageRequestAt: null },
          { userId: AMI, messageRequestAt: null },
        ]),
      },
    } as unknown as PrismaClient;
    await expect(
      assertDirectCalleeReachable(prisma, { conversationId: 'conv', callerUserId: CALLER }),
    ).resolves.toBeUndefined();
  });
});

/**
 * L'ADRESSE D'AVANT UNE ATTENTE (#26844) ne se garde que tant qu'elle sert : elle
 * s'efface quand l'attente se termine ou se relit, sur un MongoDB réel.
 *
 * @jest-environment node
 */
import { afterAll, afterEach, beforeAll, expect, it, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../services/CacheStore', () => ({ getCacheStore: () => ({ del: async () => undefined, delIfStrict: async () => true, setnxStrict: async () => true }) }));
const mockInformed: string[] = [];
jest.mock('../../../../services/EmailService', () => ({
  EmailService: function EmailService() { return { sendSecurityAlertEmail: async ({ to }: { to: string }) => { mockInformed.push(to); return { success: true }; } }; },
}));
jest.mock('../../../../services/notifications/contact-joined', () => ({ scheduleContactJoinedAnnouncement: jest.fn() }));
jest.mock('../../../../services/auth/contact-proof-engagement', () => ({ creditContactProof: jest.fn() }));

import { activateContactChange } from '../../../../services/auth/contact-change-activation';
import { CONTACT_HOLDER_SELECT, eraseKeptAddresses, isContactRecoveryHeld, type ContactProof } from '../../../../services/auth/contact-replacement';
import { UserManagementService } from '../../../../services/admin/user-management.service';

jest.setTimeout(120_000);

const HOUR = 60 * 60 * 1000;
const FIRST = 'ana.premiere@example.org';
const SECOND = 'ana.deuxieme@example.org';
const THIRD = 'ana.troisieme@example.org';

describeWithMongod('l’adresse d’avant une attente, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('adresse-avant'));
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });
  afterEach(async () => {
    mockInformed.length = 0;
    await prisma.securityEvent.deleteMany({});
    await prisma.user.deleteMany({});
  });

  const settled = () => new Promise((resolve) => setTimeout(resolve, 200));
  const account = async (username = 'ana', email = FIRST): Promise<string> => {
    const { id } = await prisma.user.create({
      data: { username, email, emailVerifiedAt: new Date(0), password: 'inerte', firstName: 'Ana', lastName: 'Bell', systemLanguage: 'fr' },
      select: { id: true },
    });
    return id;
  };
  /** Le titulaire valide une nouvelle adresse, avec la preuve qu'il a donnée. */
  const replace = async (id: string, value: string, proof: ContactProof) => {
    await prisma.user.update({ where: { id }, data: { pendingEmail: value, pendingEmailVerificationToken: 'secret' } });
    const holder = await prisma.user.findUniqueOrThrow({ where: { id }, select: CONTACT_HOLDER_SELECT });
    const { kind } = await activateContactChange({ prisma }, { channel: 'email', holder, value, storedSecret: 'secret', proof, language: 'fr' });
    expect(kind).toBe('activated');
    await settled();
  };
  const later = async (hours: number) => {
    for (const { id, createdAt } of await prisma.securityEvent.findMany({ select: { id: true, createdAt: true } })) {
      await prisma.securityEvent.update({ where: { id }, data: { createdAt: new Date(createdAt.getTime() - hours * HOUR) } });
    }
  };
  const kept = async (userId: string) =>
    (await prisma.securityEvent.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } })).map(({ metadata }) => (metadata as { emailBeforeHold?: string }).emailBeforeHold ?? null);
  const recoveryHeld = async (userId: string) => {
    const held = await isContactRecoveryHeld(prisma, { userId, channel: 'email' });
    await settled();
    return held;
  };

  it('en cours, l’attente la garde', async () => {
    const id = await account();
    await replace(id, SECOND, 'seniority');
    expect([await recoveryHeld(id), await kept(id)]).toEqual([true, [FIRST]]);
  });

  it('l’attente finie, la première lecture l’efface, et l’événement demeure', async () => {
    const [id, other] = [await account(), await account('nour', 'nour@example.org')];
    await replace(id, SECOND, 'seniority');
    await replace(other, 'nour.deux@example.org', 'seniority');
    await later(49);
    expect([await recoveryHeld(id), await kept(id)]).toEqual([false, [null]]);
    expect(await prisma.securityEvent.findMany({ where: { userId: id }, select: { eventType: true, metadata: true } }))
      .toEqual([{ eventType: 'EMAIL_REPLACED', metadata: { proof: 'seniority', recoveryHeld: true } }]);
    expect(await kept(other)).toEqual(['nour@example.org']);
  });

  it('le changement suivant efface celle d’une attente finie, et garde la sienne', async () => {
    const id = await account();
    await replace(id, SECOND, 'seniority');
    await later(49);
    await replace(id, THIRD, 'seniority');
    expect(await kept(id)).toEqual([null, SECOND]);
  });

  it('un mot de passe donné termine l’attente : elle prévient une dernière fois, puis s’efface', async () => {
    const id = await account();
    await replace(id, SECOND, 'seniority');
    mockInformed.length = 0;
    await replace(id, THIRD, 'password');
    expect(mockInformed.sort()).toEqual([SECOND, FIRST].sort());
    expect(await kept(id)).toEqual([null, null]);
  });

  it.each([
    ['aucun changement lu', async (_id: string): Promise<void> => undefined],
    ['une attente déjà levée', async (id: string) => { await replace(id, SECOND, 'password'); await later(1); }],
  ])('un changement écrit pendant l’effacement garde son adresse (%s)', async (_label, before) => {
    const id = await account();
    await before(id);
    const current = (await prisma.user.findUniqueOrThrow({ where: { id }, select: { email: true } })).email;
    const findFirst = async (args: Parameters<PrismaClient['securityEvent']['findFirst']>[0]) => {
      const read = await prisma.securityEvent.findFirst(args);
      await replace(id, THIRD, 'seniority');
      return read;
    };
    const interleaved = { securityEvent: { findFirst }, $runCommandRaw: prisma.$runCommandRaw.bind(prisma) } as unknown as PrismaClient;

    // Un changement est daté avant d'être validé : l'effacement peut partir après cette date et le lire absent.
    await eraseKeptAddresses(interleaved, id, new Date(Date.now() + 5_000));

    expect((await kept(id)).at(-1)).toBe(current);
  });

  const PHONE = '+33612345678';
  it.each([
    ['par la personne', async (id: string) => {
      await prisma.user.update({ where: { id }, data: { pendingPhoneNumber: PHONE, pendingPhoneVerificationCode: 'secret' } });
      const holder = await prisma.user.findUniqueOrThrow({ where: { id }, select: CONTACT_HOLDER_SELECT });
      const { kind } = await activateContactChange({ prisma }, { channel: 'phone', holder, value: PHONE, storedSecret: 'secret', proof: 'password', language: 'fr' });
      expect(kind).toBe('activated');
    }],
    ['par l’équipe', async (id: string) => { await new UserManagementService(prisma).updateUser(id, { phoneNumber: PHONE }); }],
  ])('un numéro changé %s n’efface pas l’adresse que l’avis d’un changement d’adresse va lire', async (_label, changeNumber) => {
    const id = await account();
    await replace(id, SECOND, 'seniority');
    mockInformed.length = 0;
    await prisma.user.update({ where: { id }, data: { pendingEmail: THIRD, pendingEmailVerificationToken: 'secret' } });
    const holder = await prisma.user.findUniqueOrThrow({ where: { id }, select: CONTACT_HOLDER_SELECT });
    let numberSettled: () => void = () => undefined;
    const afterNumber = new Promise<void>((resolve) => { numberSettled = resolve; });
    const findFirst = async (args: Parameters<PrismaClient['securityEvent']['findFirst']>[0]) => {
      await afterNumber;
      return prisma.securityEvent.findFirst(args);
    };
    const waiting = {
      $transaction: prisma.$transaction.bind(prisma), $runCommandRaw: prisma.$runCommandRaw.bind(prisma), securityEvent: { findFirst },
    } as unknown as PrismaClient;

    await activateContactChange({ prisma: waiting }, { channel: 'email', holder, value: THIRD, storedSecret: 'secret', proof: 'password', language: 'fr' });
    await changeNumber(id);
    await settled();
    numberSettled();
    await settled();

    expect(mockInformed).toEqual(expect.arrayContaining([FIRST, SECOND]));
    expect(await kept(id)).toEqual(expect.not.arrayContaining([FIRST]));
  });

  it('l’équipe termine l’attente : elle prévient une dernière fois, puis s’efface', async () => {
    const id = await account();
    await replace(id, SECOND, 'seniority');
    mockInformed.length = 0;
    await new UserManagementService(prisma).updateUser(id, { email: THIRD });
    await settled();
    expect(mockInformed.sort()).toEqual([SECOND, FIRST].sort());
    expect(await kept(id)).toEqual([null, null]);
  });
});

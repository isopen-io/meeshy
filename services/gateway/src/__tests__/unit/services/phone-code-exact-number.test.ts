/**
 * Le code SMS vise UN numéro entier : un morceau de numéro ne désigne personne,
 * et la même personne se retrouve sous les écritures que les clients envoient.
 *
 * @jest-environment node
 */

import crypto from 'crypto';
import { describe, it, expect, jest } from '@jest/globals';

const sendVerificationCode = jest.fn<any>(async () => ({ success: true, provider: 'test', messageId: 'm1' }));
jest.mock('../../../services/SmsService', () => ({
  smsService: { sendVerificationCode: (...args: unknown[]) => sendVerificationCode(...args) },
}));

import { sendPhoneVerificationCode, verifyPhoneCode } from '../../../services/auth/phone-verification';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';

const sha256 = (v: string) => crypto.createHash('sha256').update(v).digest('hex');

const compte = (extra: MongoDocument = {}): MongoDocument => ({
  id: 'u1',
  isActive: true,
  phoneNumber: '+33612345678',
  phoneVerifiedAt: null,
  phoneVerificationCode: sha256('123456'),
  phoneVerificationExpiry: new Date(Date.now() + 60_000),
  ...extra,
});

function base(rows: readonly MongoDocument[]) {
  const update = jest.fn<any>(async () => rows[0]);
  const findFirst = jest.fn<any>(async ({ where }: { where: MongoDocument }) => rows.find((row) => matchesMongoWhere(row, where)) ?? null);
  const updateMany = jest.fn<any>(async ({ where }: { where: MongoDocument }) => ({ count: rows.filter((row) => matchesMongoWhere(row, where)).length }));
  return { prisma: { user: { findFirst, update, updateMany } } as never, update, updateMany };
}

describe('vérifier un numéro par code SMS', () => {
  it.each(['+3361234', '612345', '33612345', '78'])('refuse le bon code avec le morceau de numéro %s', async (morceau) => {
    const { prisma, updateMany } = base([compte()]);

    expect((await verifyPhoneCode(prisma, morceau, '123456')).success).toBe(false);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it.each(['+33612345678', '+33 6 12 34 56 78', '33612345678', '0612345678'])('retrouve le compte sous l’écriture %s', async (ecriture) => {
    const { prisma } = base([compte()]);

    expect(await verifyPhoneCode(prisma, ecriture, '123456')).toEqual({ success: true, verifiedUserId: 'u1' });
  });

  it('retrouve un numéro rangé tel quel avant la forme internationale', async () => {
    const { prisma } = base([compte({ phoneNumber: '677123456' })]);

    expect((await verifyPhoneCode(prisma, '677123456', '123456')).success).toBe(true);
  });
});

describe('demander un code SMS', () => {
  it('n’envoie rien pour un morceau de numéro', async () => {
    sendVerificationCode.mockClear();
    const { prisma, update } = base([compte()]);

    expect((await sendPhoneVerificationCode(prisma, '+3361234')).success).toBe(false);
    expect(update).not.toHaveBeenCalled();
    expect(sendVerificationCode).not.toHaveBeenCalled();
  });

  it('dit au serveur, jamais au client, pourquoi rien n’est parti', async () => {
    const inconnu = await sendPhoneVerificationCode(base([]).prisma, '+33699999999');
    const dejaVerifie = await sendPhoneVerificationCode(base([compte({ phoneVerifiedAt: new Date() })]).prisma, '+33612345678');

    expect(inconnu).toMatchObject({ success: false, reason: 'unknown' });
    expect(dejaVerifie).toMatchObject({ success: false, reason: 'already_verified' });
  });
});

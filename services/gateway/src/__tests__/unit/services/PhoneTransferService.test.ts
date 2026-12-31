/**
 * Unit tests for PhoneTransferService.
 * Covers: checkPhoneOwnership (not found, not verified, verified owner),
 * initiateTransfer (no owner, SMS fail, happy path, DB error),
 * verifyAndTransfer (expired, max attempts, invalid code, valid code, DB error),
 * cancelTransfer, resendCode (expired, rate limited, SMS fail, happy path),
 * initiateTransferForRegistration (no owner, SMS fail, happy path),
 * verifyForRegistration (expired, wrong type, max attempts, invalid code, valid code),
 * claimRegistrationProof (invalid token, expired, not verified, another number, once),
 * executeRegistrationTransfer (happy path, number held elsewhere),
 * getTransferDataByToken (invalid token, expired, not verified, valid).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import crypto from 'crypto';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    info: jest.fn(),
    child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
  },
}));

import { PhoneTransferService } from '../../../services/PhoneTransferService';
import { PhoneNumberLockUnavailable } from '../../../services/auth/phone-number-lock';

// ─── Factories ────────────────────────────────────────────────────────────────

const OWNER = {
  id: 'owner-1',
  displayName: 'Jean Dupont',
  username: 'jdupont',
  email: 'jean@example.com',
  phoneVerifiedAt: new Date('2025-01-01'),
};

function makePrisma(overrides: {
  owner?: any;
} = {}) {
  const { owner = OWNER } = overrides;

  const txClient = {
    user: {
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findUniqueOrThrow: jest.fn<any>().mockResolvedValue({ displayName: null, avatar: null, bio: null, email: 'new@example.com' }),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
      update: jest.fn<any>().mockResolvedValue({}),
    },
    securityEvent: { create: jest.fn<any>().mockResolvedValue({}) },
    phonePasswordResetToken: { updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    passwordResetToken: { updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
  };

  return {
    user: {
      findFirst: jest.fn<any>().mockResolvedValue(owner),
      findUnique: jest.fn<any>().mockResolvedValue(owner),
    },
    securityEvent: {
      create: jest.fn<any>().mockResolvedValue({}),
    },
    $transaction: jest.fn<any>().mockImplementation(async (fn: any) => fn(txClient)),
    _txClient: txClient,
  };
}

function makeCache(initialData: Record<string, string | null> = {}) {
  const store: Record<string, string | null> = { ...initialData };
  const read = async (key: string) => store[key] ?? null;
  const claim = async (key: string, value: string) => {
    if (store[key]) return false;
    store[key] = value;
    return true;
  };
  return {
    get: jest.fn<any>().mockImplementation(read),
    getStrict: jest.fn<any>().mockImplementation(read),
    set: jest.fn<any>().mockImplementation(async (key: string, value: string) => {
      store[key] = value;
    }),
    del: jest.fn<any>().mockImplementation(async (key: string) => {
      delete store[key];
    }),
    setnx: jest.fn<any>().mockImplementation(claim),
    setnxStrict: jest.fn<any>().mockImplementation(claim),
    delIfStrict: jest.fn<any>().mockImplementation(async (key: string, value: string) => store[key] === value && delete store[key]),
    _store: store,
  };
}

function makeSms(success = true) {
  return {
    sendPhoneTransferCode: jest.fn<any>().mockResolvedValue({ success }),
  };
}

function makeSut(overrides: {
  owner?: any;
  cacheData?: Record<string, string | null>;
  smsSuccess?: boolean;
} = {}) {
  const prisma = makePrisma({ owner: overrides.owner });
  const cache = makeCache(overrides.cacheData ?? {});
  const sms = makeSms(overrides.smsSuccess ?? true);
  const sut = new PhoneTransferService(prisma as any, cache as any, sms as any);
  return { sut, prisma, cache, sms };
}

function makeTransferData(overrides: Record<string, any> = {}) {
  const code = '123456';
  const codeHash = crypto.createHash('sha256').update(code).digest('hex');
  return {
    fromUserId: 'owner-1',
    toUserId: 'new-user-1' as string | undefined,
    phoneNumber: '+33612345678',
    phoneCountryCode: '+33',
    codeHash,
    createdAt: Date.now(),
    ipAddress: '1.2.3.4',
    userAgent: 'jest-test',
    _code: code,
    ...overrides,
  };
}

// ─── checkPhoneOwnership ──────────────────────────────────────────────────────

describe('checkPhoneOwnership', () => {
  it('returns exists:false when no user owns the phone number', async () => {
    const { sut } = makeSut({ owner: null });

    const result = await sut.checkPhoneOwnership('+33612345678');

    expect(result.exists).toBe(false);
  });

  it('returns exists:false when the owner has not verified their phone', async () => {
    const unverified = { ...OWNER, phoneVerifiedAt: null };
    const { sut } = makeSut({ owner: unverified });

    const result = await sut.checkPhoneOwnership('+33612345678');

    expect(result.exists).toBe(false);
  });

  it('returns exists:true with masked owner info for a verified owner', async () => {
    const { sut } = makeSut();

    const result = await sut.checkPhoneOwnership('+33612345678');

    expect(result.exists).toBe(true);
    expect(result.ownerId).toBe('owner-1');
    expect(result.maskedInfo).toBeDefined();
    expect(typeof result.maskedInfo!.displayName).toBe('string');
    expect(typeof result.maskedInfo!.username).toBe('string');
    expect(typeof result.maskedInfo!.email).toBe('string');
  });
});

// ─── initiateTransfer ────────────────────────────────────────────────────────

describe('initiateTransfer', () => {
  const REQ = {
    phoneNumber: '+33612345678',
    phoneCountryCode: '+33',
    newUserId: 'new-user-1',
    language: 'fr',
    ipAddress: '1.2.3.4',
    userAgent: 'jest',
  };

  it('returns phone_not_found when no verified owner exists', async () => {
    const { sut } = makeSut({ owner: null });

    const result = await sut.initiateTransfer(REQ);

    expect(result.success).toBe(false);
    expect(result.error).toBe('phone_not_found');
  });

  it('returns sms_send_failed and cleans up cache when SMS fails', async () => {
    const { sut, cache } = makeSut({ smsSuccess: false });

    const result = await sut.initiateTransfer(REQ);

    expect(result.success).toBe(false);
    expect(result.error).toBe('sms_send_failed');
    expect(cache.del).toHaveBeenCalled();
  });

  it('returns success:true with transferId and masked owner info on happy path', async () => {
    const { sut } = makeSut();

    const result = await sut.initiateTransfer(REQ);

    expect(result.success).toBe(true);
    expect(typeof result.transferId).toBe('string');
    expect(result.maskedOwnerInfo).toBeDefined();
    expect(typeof result.maskedOwnerInfo!.email).toBe('string');
  });

  it('stores transfer data in cache with expiry', async () => {
    const { sut, cache } = makeSut();

    await sut.initiateTransfer(REQ);

    expect(cache.set).toHaveBeenCalledWith(
      expect.stringContaining('phone-transfer:'),
      expect.any(String),
      600 // 10 * 60
    );
  });

  it('returns internal_error on DB exception', async () => {
    const { sut, prisma } = makeSut();
    (prisma.user.findFirst as jest.Mock<any>).mockRejectedValue(new Error('DB down'));

    const result = await sut.initiateTransfer(REQ);

    expect(result.success).toBe(false);
    expect(result.error).toBe('internal_error');
  });
});

// ─── verifyAndTransfer ───────────────────────────────────────────────────────

describe('verifyAndTransfer', () => {
  const CALLER = makeTransferData().toUserId;

  it.each([
    ['né pour un autre compte', { toUserId: 'autre-compte' }],
    ['né du parcours d’inscription, sans compte', { toUserId: undefined }],
  ])('un transfert %s ne se confirme pas, même avec le bon code', async (_name, overrides) => {
    const { _code, ...data } = makeTransferData(overrides);
    const { sut, prisma } = makeSut({ cacheData: { 'phone-transfer:xfer-0': JSON.stringify(data) } });

    const result = await sut.verifyAndTransfer({ transferId: 'xfer-0', code: _code, ipAddress: '1.2.3.4', callerUserId: CALLER, proof: 'none', language: 'fr' });

    expect(result).toEqual({ success: false, error: 'transfer_expired' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('returns transfer_expired when cache has no matching entry', async () => {
    const { sut } = makeSut({ cacheData: {} });

    const result = await sut.verifyAndTransfer({ transferId: 'bad-id', code: '123456', ipAddress: '1.2.3.4', callerUserId: CALLER, proof: 'none', language: 'fr' });

    expect(result.success).toBe(false);
    expect(result.error).toBe('transfer_expired');
  });

  it('refuses the right code once five wrong ones were tried, and deletes the transfer', async () => {
    const td = makeTransferData();
    const { _code, ...data } = td;
    const { sut, cache } = makeSut({ cacheData: { 'phone-transfer:xfer-1': JSON.stringify(data) } });
    for (let i = 0; i < 5; i += 1) await sut.verifyAndTransfer({ transferId: 'xfer-1', code: `00000${i}`, ipAddress: '1.2.3.4', callerUserId: CALLER, proof: 'none', language: 'fr' });

    const result = await sut.verifyAndTransfer({ transferId: 'xfer-1', code: '123456', ipAddress: '1.2.3.4', callerUserId: CALLER, proof: 'none', language: 'fr' });

    expect(result.success).toBe(false);
    expect(result.error).toBe('max_attempts_exceeded');
    expect(cache.del).toHaveBeenCalledWith('phone-transfer:xfer-1');
  });

  it('returns invalid_code and keeps the transfer when code is wrong', async () => {
    const td = makeTransferData();
    const { _code, ...data } = td;
    const { sut, cache } = makeSut({ cacheData: { 'phone-transfer:xfer-2': JSON.stringify(data) } });

    const result = await sut.verifyAndTransfer({ transferId: 'xfer-2', code: 'WRONG_CODE', ipAddress: '1.2.3.4', callerUserId: CALLER, proof: 'none', language: 'fr' });

    expect(result.success).toBe(false);
    expect(result.error).toBe('invalid_code');
    expect((cache as any)._store['phone-transfer:xfer-2']).toBe(JSON.stringify(data));
  });

  it.each([
    ['verifyAndTransfer', undefined],
    ['verifyForRegistration', 'registration'],
  ] as const)('%s compares five codes at most, even when twenty arrive together', async (method, type) => {
    const { _code, ...data } = makeTransferData(type ? { type } : {});
    const { sut } = makeSut({ cacheData: { 'phone-transfer:burst': JSON.stringify(data) } });

    const issues = await Promise.all(
      Array.from({ length: 20 }, (_, i) => sut[method]({ transferId: 'burst', code: String(200000 + i), ipAddress: '1.2.3.4', callerUserId: CALLER, proof: 'none', language: 'fr' })),
    );

    expect(issues.filter((issue) => issue.error === 'invalid_code')).toHaveLength(5);
  });

  it('executes atomic transfer transaction and cleans up cache on valid code', async () => {
    const td = makeTransferData();
    const { _code, ...data } = td;
    const { sut, prisma, cache } = makeSut({ cacheData: { 'phone-transfer:xfer-3': JSON.stringify(data) } });

    const result = await sut.verifyAndTransfer({ transferId: 'xfer-3', code: td._code, ipAddress: '1.2.3.4', callerUserId: CALLER, proof: 'none', language: 'fr' });

    expect(result.success).toBe(true);
    expect(result.transferred).toBe(true);
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(cache.del).toHaveBeenCalledWith('phone-transfer:xfer-3');
  });

  it('returns internal_error on DB exception during transaction', async () => {
    const td = makeTransferData();
    const { _code, ...data } = td;
    const { sut, prisma, cache: _cache } = makeSut({ cacheData: { 'phone-transfer:xfer-4': JSON.stringify(data) } });
    (prisma.$transaction as jest.Mock<any>).mockRejectedValue(new Error('DB crash'));

    const result = await sut.verifyAndTransfer({ transferId: 'xfer-4', code: td._code, ipAddress: '1.2.3.4', callerUserId: CALLER, proof: 'none', language: 'fr' });

    expect(result.success).toBe(false);
    expect(result.error).toBe('internal_error');
  });
});

// ─── cancelTransfer ──────────────────────────────────────────────────────────

describe('cancelTransfer', () => {
  it('deletes the cache entry for the given transferId', async () => {
    const { sut, cache } = makeSut({ cacheData: { 'phone-transfer:xfer-99': 'data' } });

    await sut.cancelTransfer('xfer-99');

    expect(cache.del).toHaveBeenCalledWith('phone-transfer:xfer-99');
  });
});

// ─── resendCode ──────────────────────────────────────────────────────────────

describe('resendCode', () => {
  it('returns transfer_expired when cache has no entry for the transferId', async () => {
    const { sut } = makeSut({ cacheData: {} });

    const result = await sut.resendCode('xfer-gone', '1.2.3.4');

    expect(result.success).toBe(false);
    expect(result.error).toBe('transfer_expired');
  });

  it('returns rate_limited when a resend cooldown entry exists in cache', async () => {
    const td = makeTransferData();
    const { _code, ...data } = td;
    const { sut } = makeSut({
      cacheData: {
        'phone-transfer:xfer-rl': JSON.stringify(data),
        'ratelimit:phone-transfer:resend:xfer-rl': '1',
      },
    });

    const result = await sut.resendCode('xfer-rl', '1.2.3.4');

    expect(result.success).toBe(false);
    expect(result.error).toBe('rate_limited');
  });

  it('returns sms_send_failed when SMS service fails', async () => {
    const td = makeTransferData();
    const { _code, ...data } = td;
    const { sut } = makeSut({
      cacheData: { 'phone-transfer:xfer-sms': JSON.stringify(data) },
      smsSuccess: false,
    });

    const result = await sut.resendCode('xfer-sms', '1.2.3.4');

    expect(result.success).toBe(false);
    expect(result.error).toBe('sms_send_failed');
  });

  it('sends one message when ten resends arrive together', async () => {
    const { _code, ...data } = makeTransferData();
    const { sut, sms } = makeSut({ cacheData: { 'phone-transfer:xfer-burst': JSON.stringify(data) } });

    const issues = await Promise.all(Array.from({ length: 10 }, () => sut.resendCode('xfer-burst', '1.2.3.4')));

    expect(issues.filter((issue) => issue.success)).toHaveLength(1);
    expect(sms.sendPhoneTransferCode).toHaveBeenCalledTimes(1);
  });

  it('updates the code hash and sets the rate limit on success', async () => {
    const td = makeTransferData();
    const { _code, ...data } = td;
    const { sut, cache, sms } = makeSut({
      cacheData: { 'phone-transfer:xfer-ok': JSON.stringify(data) },
    });

    const result = await sut.resendCode('xfer-ok', '1.2.3.4');

    expect(result.success).toBe(true);
    expect(sms.sendPhoneTransferCode).toHaveBeenCalled();
    expect(cache.setnx).toHaveBeenCalledWith(
      'ratelimit:phone-transfer:resend:xfer-ok',
      '1',
      60
    );
  });

  // #5331 — `resendCode` prenait `ipAddress` sans jamais l'utiliser : contrairement
  // à ses trois voisins (`initiateTransfer`, `verifyAndTransfer`,
  // `initiateTransferForRegistration`) et à sa jumelle
  // `PhonePasswordResetService.resendCode`, aucun événement de sécurité
  // n'était journalisé pour un renvoi de code de transfert de téléphone.
  it('logs a PHONE_TRANSFER_CODE_RESENT security event with the caller IP on success', async () => {
    const td = makeTransferData();
    const { _code, ...data } = td;
    const { sut, prisma } = makeSut({
      cacheData: { 'phone-transfer:xfer-ok': JSON.stringify(data) },
    });

    await sut.resendCode('xfer-ok', '9.9.9.9');

    expect(prisma.securityEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: data.toUserId,
          eventType: 'PHONE_TRANSFER_CODE_RESENT',
          ipAddress: '9.9.9.9',
        }),
      })
    );
  });
});

// ─── initiateTransferForRegistration ─────────────────────────────────────────

describe('initiateTransferForRegistration', () => {
  const REG_REQ = {
    phoneNumber: '+33612345678',
    phoneCountryCode: '+33',
    pendingUsername: 'newuser',
    pendingEmail: 'new@example.com',
    language: 'fr',
    ipAddress: '1.2.3.4',
    userAgent: 'jest',
  };

  it('returns phone_not_found when no verified owner exists', async () => {
    const { sut } = makeSut({ owner: null });

    const result = await sut.initiateTransferForRegistration(REG_REQ);

    expect(result.success).toBe(false);
    expect(result.error).toBe('phone_not_found');
  });

  it('returns sms_send_failed and cleans up cache when SMS fails', async () => {
    const { sut, cache } = makeSut({ smsSuccess: false });

    const result = await sut.initiateTransferForRegistration(REG_REQ);

    expect(result.success).toBe(false);
    expect(result.error).toBe('sms_send_failed');
    expect(cache.del).toHaveBeenCalled();
  });

  it('returns success:true with transferId on happy path', async () => {
    const { sut, cache } = makeSut();

    const result = await sut.initiateTransferForRegistration(REG_REQ);

    expect(result.success).toBe(true);
    expect(typeof result.transferId).toBe('string');
    // Stores registration-type data
    const storedKey = Object.keys((cache as any)._store).find((k) =>
      k.startsWith('phone-transfer:')
    );
    expect(storedKey).toBeDefined();
    const stored = JSON.parse((cache as any)._store[storedKey!]);
    expect(stored.type).toBe('registration');
    expect(stored.pendingUsername).toBe('newuser');
  });
});

// ─── verifyForRegistration ────────────────────────────────────────────────────

describe('verifyForRegistration', () => {
  it('returns transfer_expired when cache has no entry', async () => {
    const { sut } = makeSut({ cacheData: {} });

    const result = await sut.verifyForRegistration({ transferId: 'gone', code: '111111', ipAddress: '1.2.3.4' });

    expect(result.success).toBe(false);
    expect(result.error).toBe('transfer_expired');
  });

  it('returns invalid_transfer_type when stored data is not registration type', async () => {
    const td = { ...makeTransferData(), type: 'account' };
    const { _code, ...data } = td;
    const { sut } = makeSut({ cacheData: { 'phone-transfer:vr-1': JSON.stringify(data) } });

    const result = await sut.verifyForRegistration({ transferId: 'vr-1', code: td._code, ipAddress: '1.2.3.4' });

    expect(result.success).toBe(false);
    expect(result.error).toBe('invalid_transfer_type');
  });

  it('refuses the sixth attempt', async () => {
    const td = { ...makeTransferData(), type: 'registration' };
    const { _code, ...data } = td;
    const { sut } = makeSut({ cacheData: { 'phone-transfer:vr-2': JSON.stringify(data) } });
    for (let i = 0; i < 5; i += 1) await sut.verifyForRegistration({ transferId: 'vr-2', code: `00001${i}`, ipAddress: '1.2.3.4' });

    const result = await sut.verifyForRegistration({ transferId: 'vr-2', code: '000000', ipAddress: '1.2.3.4' });

    expect(result.success).toBe(false);
    expect(result.error).toBe('max_attempts_exceeded');
  });

  it('returns invalid_code and keeps the transfer on wrong code', async () => {
    const td = { ...makeTransferData(), type: 'registration' };
    const { _code, ...data } = td;
    const { sut, cache } = makeSut({ cacheData: { 'phone-transfer:vr-3': JSON.stringify(data) } });

    const result = await sut.verifyForRegistration({ transferId: 'vr-3', code: 'WRONGG', ipAddress: '1.2.3.4' });

    expect(result.success).toBe(false);
    expect(result.error).toBe('invalid_code');
    expect((cache as any)._store['phone-transfer:vr-3']).toBe(JSON.stringify(data));
  });

  it('returns success:true with a transferToken on valid code', async () => {
    const td = { ...makeTransferData(), type: 'registration' };
    const { _code, ...data } = td;
    const { sut } = makeSut({ cacheData: { 'phone-transfer:vr-4': JSON.stringify(data) } });

    const result = await sut.verifyForRegistration({ transferId: 'vr-4', code: td._code, ipAddress: '1.2.3.4' });

    expect(result.success).toBe(true);
    expect(result.verified).toBe(true);
    expect(typeof result.transferToken).toBe('string');
    expect(result.transferToken!.length).toBeGreaterThan(0);
  });
});

// ─── claimRegistrationProof ──────────────────────────────────────────────────

const hashOf = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

function verifiedTransfer(token: string, transferId: string, overrides: Record<string, unknown> = {}) {
  const { _code, ...data } = makeTransferData({ type: 'registration', verified: true, transferTokenHash: hashOf(token), ...overrides });
  return {
    [`phone-transfer-token:${hashOf(token)}`]: transferId,
    [`phone-transfer:${transferId}`]: JSON.stringify(data),
  };
}

describe('claimRegistrationProof', () => {
  it('gives no proof when no token→transferId mapping exists', async () => {
    const { sut } = makeSut({ cacheData: {} });

    expect(await sut.claimRegistrationProof('fake-token', '+33612345678')).toBeNull();
  });

  it('gives no proof when transfer data no longer exists in cache', async () => {
    const { sut } = makeSut({ cacheData: { [`phone-transfer-token:${hashOf('raw-token-value')}`]: 'xfer-ghost' } });

    expect(await sut.claimRegistrationProof('raw-token-value', '+33612345678')).toBeNull();
  });

  it('gives no proof when transfer is not verified', async () => {
    const { sut } = makeSut({ cacheData: verifiedTransfer('raw-token-not-verified', 'xfer-nv', { verified: false }) });

    expect(await sut.claimRegistrationProof('raw-token-not-verified', '+33612345678')).toBeNull();
  });

  it('the proof belongs to its own number, and stays available for it', async () => {
    const { sut } = makeSut({ cacheData: verifiedTransfer('own-number', 'xfer-own') });

    expect(await sut.claimRegistrationProof('own-number', '+33699999999')).toBeNull();
    expect(await sut.claimRegistrationProof('own-number', '+33612345678')).toMatchObject({ transferId: 'xfer-own', phoneNumber: '+33612345678' });
  });

  it('a registration without a number takes the proven one', async () => {
    const { sut } = makeSut({ cacheData: verifiedTransfer('no-number', 'xfer-none') });

    expect(await sut.claimRegistrationProof('no-number', null)).toMatchObject({ phoneNumber: '+33612345678', fromUserId: 'owner-1' });
  });

  it('a proof is claimed once, and again only after it was released', async () => {
    const { sut } = makeSut({ cacheData: verifiedTransfer('once', 'xfer-once') });

    const claims = await Promise.all([1, 2].map(() => sut.claimRegistrationProof('once', '+33612345678')));
    const taken = claims.filter((claim) => claim !== null);
    expect(taken).toHaveLength(1);

    await sut.releaseRegistrationProof(taken[0]!);
    expect(await sut.claimRegistrationProof('once', '+33612345678')).not.toBeNull();
  });

  it('a store that does not answer is not an unknown token: the same proof is presented again', async () => {
    const { sut, cache } = makeSut({ cacheData: verifiedTransfer('silent', 'xfer-silent') });
    cache.getStrict.mockRejectedValueOnce(new Error('store down'));

    await expect(sut.claimRegistrationProof('silent', '+33612345678')).rejects.toBeInstanceOf(PhoneNumberLockUnavailable);
    expect(await sut.claimRegistrationProof('silent', '+33612345678')).not.toBeNull();
  });

  it('a proof taken by a claim whose answer never came back is given back, never one taken by another', async () => {
    const { sut, cache } = makeSut({ cacheData: verifiedTransfer('late', 'xfer-late') });
    cache.setnxStrict.mockImplementationOnce(async (key: string, value: string) => {
      cache._store[key] = value;
      throw new Error('answer lost');
    });

    await expect(sut.claimRegistrationProof('late', '+33612345678')).rejects.toBeInstanceOf(PhoneNumberLockUnavailable);
    expect(await sut.claimRegistrationProof('late', '+33612345678')).not.toBeNull();

    cache.setnxStrict.mockRejectedValueOnce(new Error('store down'));
    await expect(sut.claimRegistrationProof('late', '+33612345678')).rejects.toBeInstanceOf(PhoneNumberLockUnavailable);
    expect(await sut.claimRegistrationProof('late', '+33612345678')).toBeNull();
  });
});

// ─── executeRegistrationTransfer ─────────────────────────────────────────────

describe('executeRegistrationTransfer', () => {
  const claimed = async (token: string, transferId: string) => {
    const world = makeSut({ cacheData: verifiedTransfer(token, transferId) });
    return { ...world, proof: (await world.sut.claimRegistrationProof(token, '+33612345678'))! };
  };

  it('executes transfer atomically and cleans up both cache keys on happy path', async () => {
    const { sut, prisma, cache, proof } = await claimed('valid-raw-token', 'xfer-happy');

    const result = await sut.executeRegistrationTransfer(proof, 'new-user', '1.2.3.4');

    expect(result.success).toBe(true);
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(prisma._txClient.user.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'owner-1', phoneNumber: '+33612345678' } }));
    expect(cache.del).toHaveBeenCalledWith('phone-transfer:xfer-happy');
    expect(cache.del).toHaveBeenCalledWith(`phone-transfer-token:${hashOf('valid-raw-token')}`);
  });

  it('writes nothing when another active account now holds the number', async () => {
    const { sut, prisma, proof } = await claimed('held-token', 'xfer-held');
    prisma._txClient.user.findFirst.mockResolvedValue({ id: 'third-account' });

    const result = await sut.executeRegistrationTransfer(proof, 'new-user', '1.2.3.4');

    expect(result).toEqual({ success: false, error: 'phone_held_elsewhere' });
    expect(prisma._txClient.user.updateMany).not.toHaveBeenCalled();
    expect(prisma._txClient.user.update).not.toHaveBeenCalled();
  });
});

// ─── getTransferDataByToken ───────────────────────────────────────────────────

describe('getTransferDataByToken', () => {
  it('returns valid:false when no token mapping exists in cache', async () => {
    const { sut } = makeSut({ cacheData: {} });

    const result = await sut.getTransferDataByToken('ghost-token');

    expect(result.valid).toBe(false);
  });

  it('returns valid:false when transfer data expired from cache', async () => {
    const fakeToken = 'my-token';
    const tokenHash = crypto.createHash('sha256').update(fakeToken).digest('hex');
    const { sut } = makeSut({
      cacheData: {
        [`phone-transfer-token:${tokenHash}`]: 'xfer-expired',
        // no phone-transfer:xfer-expired
      },
    });

    const result = await sut.getTransferDataByToken(fakeToken);

    expect(result.valid).toBe(false);
  });

  it('returns valid:false when transfer is not marked as verified', async () => {
    const fakeToken = 'unverified-token';
    const tokenHash = crypto.createHash('sha256').update(fakeToken).digest('hex');
    const data = { verified: false, transferTokenHash: tokenHash, phoneNumber: '+1', phoneCountryCode: '+1', fromUserId: 'old' };
    const { sut } = makeSut({
      cacheData: {
        [`phone-transfer-token:${tokenHash}`]: 'xfer-unv',
        'phone-transfer:xfer-unv': JSON.stringify(data),
      },
    });

    const result = await sut.getTransferDataByToken(fakeToken);

    expect(result.valid).toBe(false);
  });

  it('returns valid:true with phoneNumber and fromUserId when verified', async () => {
    const fakeToken = 'verified-token';
    const tokenHash = crypto.createHash('sha256').update(fakeToken).digest('hex');
    const data = {
      verified: true,
      transferTokenHash: tokenHash,
      phoneNumber: '+33612345678',
      phoneCountryCode: '+33',
      fromUserId: 'old-user-1',
    };
    const { sut } = makeSut({
      cacheData: {
        [`phone-transfer-token:${tokenHash}`]: 'xfer-v',
        'phone-transfer:xfer-v': JSON.stringify(data),
      },
    });

    const result = await sut.getTransferDataByToken(fakeToken);

    expect(result.valid).toBe(true);
    expect(result.phoneNumber).toBe('+33612345678');
    expect(result.phoneCountryCode).toBe('+33');
    expect(result.fromUserId).toBe('old-user-1');
  });
});

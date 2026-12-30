/**
 * La récupération par téléphone se compte par NUMÉRO et par COMPTE, à l'heure et
 * au jour (#26845).
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

import { PhonePasswordResetService } from '../../../../services/PhonePasswordResetService';

const HOUR = 3600;
const DAY = 24 * HOUR;
const RIGHT = { fullUsername: 'alice2025', fullEmail: 'alice@example.com' };
const WRONG = { fullUsername: 'alice2025', fullEmail: 'autre@example.com' };

/** Un cache qui garde l'heure : chaque clé y expire quand son TTL est écoulé. */
function clockedCache() {
  const clock = { seconds: 0, down: false };
  const expiries = new Map<string, number>();
  const setnx = async (key: string, _value: string, ttl: number) => {
    if ((expiries.get(key) ?? 0) > clock.seconds) return false;
    expiries.set(key, clock.seconds + ttl);
    return true;
  };
  return {
    clock,
    keys: () => [...expiries.keys()],
    cache: {
      get: async () => null,
      set: async () => undefined,
      incr: async () => 1,
      expire: async () => true,
      del: async (key: string) => { expiries.delete(key); },
      setnx,
      setnxStrict: async (key: string, value: string, ttl: number) => {
        if (clock.down) throw new Error('cache indisponible');
        return setnx(key, value, ttl);
      },
    },
  };
}

type Account = { readonly id: string; readonly phoneNumber: string };

function harness() {
  const store = clockedCache();
  const sent: string[] = [];
  const state: { account: Account; step: string } = { account: { id: 'user-1', phoneNumber: '+33612345678' }, step: 'IDENTITY_PENDING' };
  const consumed = jest.fn(async () => ({ count: 1 }));
  const prisma = {
    user: {
      findFirst: async () => ({
        id: state.account.id, username: 'alice2025', email: 'alice@example.com', displayName: 'Alice Smith',
        avatar: 'https://media.example.com/2026/12/user-1/photo.jpg', phoneVerifiedAt: new Date(),
      }),
    },
    phonePasswordResetToken: {
      create: async () => ({ id: 'token-neuf' }),
      // Un jeton NEUF à chaque lecture : les plafonds du jeton n'arrêtent donc rien ici.
      findUnique: async ({ where }: { where: { id: string } }) => ({
        id: where.id, userId: state.account.id, isRevoked: false, usedAt: null, expiresAt: new Date(Date.now() + 600_000),
        verificationStep: state.step, identityAttempts: 0, codeAttempts: 0, codeHash: '',
        user: { ...state.account, username: 'alice2025', email: 'alice@example.com', firstName: 'Alice', lastName: 'Smith' },
      }),
      update: async () => ({}),
      updateMany: consumed,
    },
    securityEvent: { create: async () => ({}), findFirst: async () => null },
  };
  const sms = { sendPasswordResetCode: async (to: string) => { sent.push(to); return { success: true, provider: 'test' }; } };
  const service = new PhonePasswordResetService(prisma as never, store.cache as never, sms as never, { lookup: async () => null } as never);
  const ids = { next: 0 };
  const token = () => `jeton-${(ids.next += 1)}`;
  return {
    ...store, state, sent, consumed, service,
    identity: (answer: typeof RIGHT) => service.verifyIdentity({ tokenId: token(), ...answer, ipAddress: `198.51.100.${ids.next}`, userAgent: 'test' }),
    resend: () => service.resendCode(token(), `198.51.100.${ids.next}`),
  };
}

const errorsOf = async (times: number, act: () => Promise<{ error?: string }>) => {
  const errors: (string | undefined)[] = [];
  for (let index = 0; index < times; index += 1) errors.push((await act()).error);
  return errors;
};
const refusedFrom = (errors: readonly (string | undefined)[]) => errors.indexOf('rate_limited');

describe('la récupération par téléphone', () => {
  let h: ReturnType<typeof harness>;
  beforeEach(() => { h = harness(); });

  it('la recherche ne sert pas l’image du compte, et le reste de la réponse masquée ne change pas', async () => {
    const found = await h.service.lookupByPhone({ phoneNumber: '+33612345678', ipAddress: '198.51.100.1', userAgent: 'test' });
    expect(found).toEqual({
      success: true,
      tokenId: 'token-neuf',
      maskedUserInfo: { displayName: 'A**e S**h', username: 'a******5', email: 'al....e@e*****om' },
    });
    expect(JSON.stringify(found)).not.toContain('user-1');
  });

  it('les essais d’identité s’arrêtent dans l’heure, puis dans la journée, quels que soient le jeton et l’adresse IP', async () => {
    const first = await errorsOf(8, () => h.identity(WRONG));
    expect(first).toEqual([...Array(6).fill('identity_mismatch'), 'rate_limited', 'rate_limited']);

    h.clock.seconds = HOUR + 1;
    expect(refusedFrom(await errorsOf(8, () => h.identity(WRONG)))).toBe(6);

    h.clock.seconds = 2 * HOUR + 2;
    expect(refusedFrom(await errorsOf(2, () => h.identity(WRONG)))).toBe(0);

    h.clock.seconds = DAY + HOUR + 2;
    expect((await h.identity(WRONG)).error).toBe('identity_mismatch');
  });

  it('un essai refusé ne compare rien et n’use pas le jeton', async () => {
    await errorsOf(6, () => h.identity(WRONG));
    h.consumed.mockClear();
    expect(await h.identity(RIGHT)).toEqual({ success: false, error: 'rate_limited' });
    expect(h.consumed).not.toHaveBeenCalled();
    expect(h.sent).toEqual([]);
  });

  it('les codes envoyés se comptent ensemble, premier envoi et renvois', async () => {
    expect((await h.identity(RIGHT)).success).toBe(true);
    h.state.step = 'CODE_PENDING';
    expect(await errorsOf(6, h.resend)).toEqual([undefined, undefined, undefined, undefined, 'rate_limited', 'rate_limited']);
    expect(h.sent).toHaveLength(5);

    h.clock.seconds = HOUR + 1;
    expect(refusedFrom(await errorsOf(7, h.resend))).toBe(5);
    h.clock.seconds = 2 * HOUR + 2;
    expect((await h.resend()).error).toBe('rate_limited');
    expect(h.sent).toHaveLength(10);
  });

  it('le compte est tenu par numéro ET par compte : changer l’un ne rend aucun essai', async () => {
    await errorsOf(6, () => h.identity(WRONG));

    h.state.account = { id: 'user-1', phoneNumber: '+33699999999' };
    expect((await h.identity(WRONG)).error).toBe('rate_limited');
    h.state.account = { id: 'user-2', phoneNumber: '+33612345678' };
    expect((await h.identity(WRONG)).error).toBe('rate_limited');
    h.state.account = { id: 'user-3', phoneNumber: '+33688888888' };
    expect((await h.identity(WRONG)).error).toBe('identity_mismatch');
  });

  it('un cache en panne refuse, et aucun SMS ne part', async () => {
    h.clock.down = true;
    expect(await h.identity(RIGHT)).toEqual({ success: false, error: 'rate_limited' });
    h.state.step = 'CODE_PENDING';
    expect(await h.resend()).toEqual({ success: false, error: 'rate_limited' });
    expect(h.sent).toEqual([]);
  });

  it('aucune clé ne porte le numéro en clair', async () => {
    await h.identity(RIGHT);
    expect(h.keys().length).toBeGreaterThan(0);
    expect(h.keys().filter((key) => key.includes('612345678'))).toEqual([]);
  });
});

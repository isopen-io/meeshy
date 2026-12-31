/**
 * Les SMS de reprise d'un numéro se comptent par NUMÉRO, à l'heure et au jour, et
 * chaque demandeur n'en prend qu'une part (#26845).
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

import { PhoneTransferService } from '../../../../services/PhoneTransferService';

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NUMBER = '+33612345678';

/** Un cache qui garde l'heure : chaque clé y expire quand son TTL est écoulé. */
function clockedCache() {
  const clock = { seconds: 0, down: false };
  const entries = new Map<string, { readonly value: string; readonly until: number }>();
  const read = async (key: string) => {
    const entry = entries.get(key);
    return entry && entry.until > clock.seconds ? entry.value : null;
  };
  const write = async (key: string, value: string, ttl: number) => { entries.set(key, { value, until: clock.seconds + ttl }); };
  const claim = async (key: string, value: string, ttl: number) => {
    if ((await read(key)) !== null) return false;
    await write(key, value, ttl);
    return true;
  };
  const cache = {
    get: read,
    set: write,
    del: async (key: string) => { entries.delete(key); },
    setnx: claim,
    setnxStrict: async (key: string, value: string, ttl: number) => {
      if (clock.down) throw new Error('cache indisponible');
      return claim(key, value, ttl);
    },
  };
  return { clock, cache, keys: () => [...entries.keys()] };
}

function world() {
  const store = clockedCache();
  const sent: string[] = [];
  const provider = { up: true };
  const sms = {
    sendPhoneTransferCode: async (to: string) => {
      if (!provider.up) return { success: false, error: 'All SMS providers failed' };
      sent.push(to);
      return { success: true, provider: 'test' };
    },
  };
  const holder = { id: 'titulaire', displayName: 'Alice Smith', username: 'alice2025', email: 'alice@example.com' };
  const prisma = { user: { findFirst: async () => holder }, securityEvent: { create: async () => ({}) } };
  const service = new PhoneTransferService(prisma as never, store.cache as never, sms as never);
  return {
    ...store, sent, provider,
    fromAccount: (newUserId: string, phoneNumber = NUMBER) => service.initiateTransfer({
      phoneNumber, phoneCountryCode: 'FR', newUserId, language: 'fr', ipAddress: '198.51.100.1', userAgent: 'test',
    }),
    fromSignup: (ipAddress: string) => service.initiateTransferForRegistration({
      phoneNumber: NUMBER, phoneCountryCode: 'FR', pendingUsername: 'nouveau', pendingEmail: 'nouveau@example.com',
      language: 'fr', ipAddress, userAgent: 'test',
    }),
    resend: (transferId: string) => service.resendCode(transferId, '198.51.100.9'),
  };
}

const outcomes = async <T extends { error?: string }>(times: number, act: (index: number) => Promise<T>) => {
  const errors: (string | undefined)[] = [];
  for (let index = 0; index < times; index += 1) errors.push((await act(index)).error);
  return errors;
};
const LIMITED = 'rate_limited';

describe('les SMS de reprise d’un numéro', () => {
  it('un numéro en reçoit au plus six dans l’heure et dix dans la journée, quel que soit le demandeur', async () => {
    const w = world();
    expect(await outcomes(7, (index) => w.fromAccount(`compte-${index}`))).toEqual([...Array(6).fill(undefined), LIMITED]);

    w.clock.seconds = HOUR + 1;
    expect(await outcomes(5, (index) => w.fromSignup(`198.51.100.${index}`))).toEqual([...Array(4).fill(undefined), LIMITED]);
    expect(w.sent).toHaveLength(10);
  });

  it('un demandeur en prend au plus quatre dans la journée, et un autre en reçoit encore', async () => {
    const w = world();
    expect(await outcomes(5, () => w.fromAccount('compte-1'))).toEqual([...Array(4).fill(undefined), LIMITED]);
    expect((await w.fromSignup('198.51.100.2')).success).toBe(true);
  });

  it('un renvoi compte comme une demande, pour le même demandeur', async () => {
    const w = world();
    const { transferId } = await w.fromSignup('198.51.100.2');
    const resent = await outcomes(3, () => { w.clock.seconds += MINUTE + 1; return w.resend(transferId!); });

    expect(resent).toEqual([undefined, undefined, undefined]);
    expect((await w.fromSignup('198.51.100.2')).error).toBe(LIMITED);
    expect((await w.fromSignup('198.51.100.3')).success).toBe(true);
  });

  it('une demande refusée ne prolonge rien : un jour après les premiers envois, le numéro en reçoit de nouveau', async () => {
    const w = world();
    await outcomes(6, (index) => w.fromAccount(`premier-${index}`));
    w.clock.seconds = HOUR + 1;
    await outcomes(4, (index) => w.fromAccount(`second-${index}`));
    const refused = await outcomes(20, (index) => {
      w.clock.seconds = (index + 2) * HOUR + 2;
      return w.fromAccount(`refuse-${index}`);
    });
    expect(refused).toEqual(Array(20).fill(LIMITED));

    w.clock.seconds = DAY + 1;
    expect(await outcomes(6, (index) => w.fromAccount(`refuse-${index}`))).toEqual(Array(6).fill(undefined));
  });

  it('un autre numéro garde tous les siens', async () => {
    const w = world();
    await outcomes(5, () => w.fromAccount('compte-1'));

    expect((await w.fromAccount('compte-1', '+33612345679')).success).toBe(true);
  });

  it('un SMS qui n’est pas parti ne compte pas', async () => {
    const w = world();
    w.provider.up = false;
    expect(await outcomes(6, () => w.fromAccount('compte-1'))).toEqual(Array(6).fill('sms_send_failed'));

    w.provider.up = true;
    expect(await outcomes(4, () => w.fromAccount('compte-1'))).toEqual(Array(4).fill(undefined));
  });

  it('rien ne part quand le compte des envois est illisible', async () => {
    const w = world();
    w.clock.down = true;

    expect((await w.fromAccount('compte-1')).success).toBe(false);
    expect((await w.fromSignup('198.51.100.2')).success).toBe(false);
    expect(w.sent).toEqual([]);
  });

  it('les places de la récupération par téléphone restent entières, et le numéro ne se lit dans aucune clé', async () => {
    const w = world();
    await outcomes(5, () => w.fromAccount('compte-1'));

    expect(w.keys().filter((key) => key.startsWith('ratelimit:phone-reset:'))).toEqual([]);
    expect(w.keys().filter((key) => key.includes('612345678'))).toEqual([]);
  });
});

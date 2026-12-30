import { describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest } from './http';
import { createPhoneRecoveryClient } from './phone-recovery';

function stubTransport(replies: readonly unknown[]) {
  const calls: HttpRequest[] = [];
  const request = async <T,>(req: HttpRequest): Promise<ApiResult<T>> => {
    calls.push(req);
    return replies[calls.length - 1] as ApiResult<T>;
  };
  return { transport: { request }, calls };
}

/**
 * LA RÉCUPÉRATION PAR TÉLÉPHONE (#6650) — les quatre appels déjà servis par la
 * passerelle (`password-reset.ts:597-918`), dans un client à part, chargé
 * avec l'écran : il ne reçoit aucun magasin, aucun d’eux n’authentifie personne.
 */
describe('récupération par téléphone (#6650) — lookup, identité, code, renvoi', () => {
  test('lookup ⇒ POST lookup avec { phoneNumber, countryCode }, data enveloppé rendu tel quel', async () => {
    const { transport, calls } = stubTransport([
      {
        ok: true,
        status: 200,
        data: {
          tokenId: 'tok-1',
          maskedUserInfo: { displayName: 'Ada Lovelace', username: 'a******e', email: 'a...e@x***io', hasAvatar: false },
        },
      },
    ]);
    const client = createPhoneRecoveryClient({ transport });

    const result = await client.lookup({ phoneNumber: '612345678', countryCode: 'FR' });

    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/api/v1/auth/forgot-password/phone/lookup',
      body: { phoneNumber: '612345678', countryCode: 'FR' },
    });
    expect(result.ok && result.data.tokenId).toBe('tok-1');
    expect(result.ok && result.data.maskedUserInfo.username).toBe('a******e');
  });

  test('verifyIdentity ⇒ POST verify-identity avec tokenId + identité complète', async () => {
    const { transport, calls } = stubTransport([{ ok: true, status: 200, data: { codeSent: true } }]);
    const client = createPhoneRecoveryClient({ transport });

    const result = await client.verifyIdentity({ tokenId: 'tok-1', fullUsername: 'ada', fullEmail: 'ada@x.io' });

    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/api/v1/auth/forgot-password/phone/verify-identity',
      body: { tokenId: 'tok-1', fullUsername: 'ada', fullEmail: 'ada@x.io' },
    });
    expect(result.ok && result.data.codeSent).toBe(true);
  });

  test('verifyCode ⇒ POST verify-code avec tokenId + code à 6 chiffres, resetToken rendu', async () => {
    const { transport, calls } = stubTransport([{ ok: true, status: 200, data: { resetToken: 'reset-token-1' } }]);
    const client = createPhoneRecoveryClient({ transport });

    const result = await client.verifyCode({ tokenId: 'tok-1', code: '123456' });

    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/api/v1/auth/forgot-password/phone/verify-code',
      body: { tokenId: 'tok-1', code: '123456' },
    });
    expect(result.ok && result.data.resetToken).toBe('reset-token-1');
  });

  test('resendCode ⇒ POST resend avec tokenId seul', async () => {
    const { transport, calls } = stubTransport([{ ok: true, status: 200, data: undefined }]);
    const client = createPhoneRecoveryClient({ transport });

    const result = await client.resendCode('tok-1');

    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/api/v1/auth/forgot-password/phone/resend',
      body: { tokenId: 'tok-1' },
    });
    expect(result.ok).toBe(true);
  });

  test('un refus téléphone (400 user_not_found) ⇒ transmis tel quel, magasin intact', async () => {
    const { transport } = stubTransport([{ ok: false, status: 400, error: 'user_not_found' }]);
    const client = createPhoneRecoveryClient({ transport });

    const result = await client.lookup({ phoneNumber: '612345678', countryCode: 'FR' });

    expect(result).toEqual({ ok: false, status: 400, error: 'user_not_found' });
  });
});

/**
 * REPRENDRE UN NUMÉRO RATTACHÉ À L’INSCRIPTION (#6650) — `initiate-registration`
 * puis `verify-registration` (`phone-transfer.ts:368-500`), puis le jeton
 * rejoué dans `register`. Aucun de ces appels n’ouvre de session.
 */
describe('transfert de numéro à l’inscription (#6650)', () => {
  test('initiateTransfer ⇒ POST initiate-registration, transferId rendu', async () => {
    const { transport, calls } = stubTransport([{ ok: true, status: 200, data: { transferId: 'transfer-1' } }]);
    const client = createPhoneRecoveryClient({ transport });

    const result = await client.initiateTransfer({
      phoneNumber: '612345678',
      phoneCountryCode: 'FR',
      pendingUsername: 'nova',
      pendingEmail: 'nova@x.io',
    });

    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/api/v1/auth/phone-transfer/initiate-registration',
      body: { phoneNumber: '612345678', phoneCountryCode: 'FR', pendingUsername: 'nova', pendingEmail: 'nova@x.io' },
    });
    expect(result.ok && result.data.transferId).toBe('transfer-1');
  });

  test('verifyTransfer ⇒ POST verify-registration, verified + transferToken rendus', async () => {
    const { transport, calls } = stubTransport([
      { ok: true, status: 200, data: { verified: true, transferToken: 'transfer-token-1' } },
    ]);
    const client = createPhoneRecoveryClient({ transport });

    const result = await client.verifyTransfer({ transferId: 'transfer-1', code: '123456' });

    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/api/v1/auth/phone-transfer/verify-registration',
      body: { transferId: 'transfer-1', code: '123456' },
    });
    expect(result.ok && result.data.verified).toBe(true);
    expect(result.ok && result.data.transferToken).toBe('transfer-token-1');
  });
});

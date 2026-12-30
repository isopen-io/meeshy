import { beforeAll, describe, expect, test } from 'bun:test';

import type { ApiFailure, ApiResult } from '../api/http';
import { loadPhoneRecoveryCatalog } from '../i18n-phone-recovery-catalog';
import { resolvePhoneRecovery } from './phone-recovery-feedback';

/**
 * LA RÉCUPÉRATION PAR TÉLÉPHONE (#6650) — la passerelle ne sert que le jeton
 * machine dans `error` (`sendBadRequest(reply, result.error)`, aucun `code`,
 * et le compteur d'essais du service ne passe pas). Le résolveur rend
 * donc un KIND + un texte traduit, jamais le jeton brut : l'écran ne sait pas
 * écrire une phrase, il pose celle-ci.
 */
beforeAll(async () => {
  await loadPhoneRecoveryCatalog('fr');
  await loadPhoneRecoveryCatalog('en');
});

type PhoneResetData = Readonly<Record<string, unknown>>;

function phoneOk(data: PhoneResetData): ApiResult<PhoneResetData> {
  return { ok: true, status: 200, data };
}

function phoneFailure(error: string, overrides: Partial<ApiFailure> = {}): ApiResult<PhoneResetData> {
  return { ok: false, status: 400, error, ...overrides } as ApiResult<PhoneResetData>;
}

describe('resolvePhoneRecovery — les succès avancent d’une étape', () => {
  test('lookup ⇒ identité à confirmer, tokenId et traits masqués conservés', () => {
    const outcome = resolvePhoneRecovery(
      phoneOk({
        tokenId: 'tok-1',
        maskedUserInfo: { displayName: 'Ada Lovelace', username: 'a******e', email: 'a...e@x***io', hasAvatar: false },
      }),
      'fr',
    );
    expect(outcome.kind).toBe('identity');
    expect((outcome as { readonly tokenId?: string }).tokenId).toBe('tok-1');
  });

  test('identité vérifiée ⇒ code SMS attendu', () => {
    expect(resolvePhoneRecovery(phoneOk({ codeSent: true }), 'fr').kind).toBe('code');
  });

  test('code vérifié ⇒ resetToken rendu à l’écran, jamais avalé', () => {
    const outcome = resolvePhoneRecovery(phoneOk({ resetToken: 'reset-token-1' }), 'fr');
    expect(outcome.kind).toBe('reset-token');
    expect((outcome as { readonly resetToken?: string }).resetToken).toBe('reset-token-1');
  });
});

describe('resolvePhoneRecovery — lookup : un seul refus, sans révéler l’existence du compte', () => {
  test('user_not_found, phone_not_verified et invalid_phone rendent LE MÊME kind', () => {
    const kinds = ['user_not_found', 'phone_not_verified', 'invalid_phone'].map(
      (error) => resolvePhoneRecovery(phoneFailure(error), 'fr').kind,
    );
    expect(kinds).toEqual(['not-found', 'not-found', 'not-found']);
  });

  test('le texte est traduit (fr ≠ en) et ne contient jamais le jeton machine', () => {
    const fr = resolvePhoneRecovery(phoneFailure('user_not_found'), 'fr');
    const en = resolvePhoneRecovery(phoneFailure('user_not_found'), 'en');
    expect(fr.kind).toBe('not-found');
    expect((fr as { message: string }).message.length).toBeGreaterThan(0);
    expect((fr as { message: string }).message).not.toContain('user_not_found');
    expect((en as { message: string }).message).not.toContain('user_not_found');
    expect((en as { message: string }).message).not.toBe((fr as { message: string }).message);
  });
});

describe('resolvePhoneRecovery — identité fausse', () => {
  test('identity_mismatch ⇒ kind dédié, texte traduit fr ≠ en, jamais le jeton machine', () => {
    const fr = resolvePhoneRecovery(phoneFailure('identity_mismatch'), 'fr');
    const en = resolvePhoneRecovery(phoneFailure('identity_mismatch'), 'en');
    expect(fr.kind).toBe('identity-mismatch');
    expect((en as { message: string }).message).not.toBe((fr as { message: string }).message);
  });

  test('max_attempts_exceeded ⇒ essais épuisés, distinct d’un simple écart', () => {
    expect(resolvePhoneRecovery(phoneFailure('max_attempts_exceeded'), 'fr').kind).toBe('attempts-exhausted');
  });
});

describe('resolvePhoneRecovery — code SMS', () => {
  test('invalid_code et code_expired rendent le même kind', () => {
    expect(resolvePhoneRecovery(phoneFailure('invalid_code'), 'fr').kind).toBe('invalid-code');
    expect(resolvePhoneRecovery(phoneFailure('code_expired'), 'fr').kind).toBe('invalid-code');
  });

  test('un code porté par `code` (passerelle plus récente) tranche aussi', () => {
    expect(resolvePhoneRecovery(phoneFailure('Code invalide', { code: 'invalid_code' }), 'fr').kind).toBe('invalid-code');
  });
});

describe('resolvePhoneRecovery — session expirée : retour au choix, état vidé', () => {
  test('invalid_token, token_expired et invalid_step rendent le même kind', () => {
    for (const error of ['invalid_token', 'token_expired', 'invalid_step']) {
      expect(resolvePhoneRecovery(phoneFailure(error), 'fr').kind).toBe('session-expired');
    }
  });
});

describe('resolvePhoneRecovery — débit, hors ligne, panne', () => {
  test('429 ⇒ rate-limited, jamais le jeton machine', () => {
    const outcome = resolvePhoneRecovery(phoneFailure('rate_limited', { status: 429 }), 'fr');
    expect(outcome.kind).toBe('rate-limited');
    expect((outcome as { message: string }).message).not.toContain('rate_limited');
  });

  test('status 0 ⇒ offline', () => {
    expect(resolvePhoneRecovery(phoneFailure('Failed to fetch', { status: 0 }), 'fr').kind).toBe('offline');
  });

  test('sms_send_failed et internal_error ⇒ échec générique traduit, jamais le jeton brut', () => {
    for (const error of ['sms_send_failed', 'internal_error']) {
      const outcome = resolvePhoneRecovery(phoneFailure(error, { status: 500 }), 'fr');
      expect(outcome.kind).toBe('failed');
      expect((outcome as { message: string }).message).not.toContain(error);
    }
  });
});

describe('resolvePhoneRecovery — reprise d’un numéro à l’inscription', () => {
  test('transferId ⇒ code attendu ; transferToken ⇒ jeton rendu', () => {
    expect(resolvePhoneRecovery(phoneOk({ transferId: 'transfer-1' }), 'fr')).toEqual({ kind: 'transfer', transferId: 'transfer-1' });
    expect(resolvePhoneRecovery(phoneOk({ verified: true, transferToken: 'jeton' }), 'fr')).toEqual({ kind: 'transfer-token', transferToken: 'jeton' });
  });

  test('un transfert expiré ramène au début ; un débit servi en 400 reste un débit', () => {
    expect(resolvePhoneRecovery(phoneFailure('transfer_expired'), 'fr').kind).toBe('session-expired');
    expect(resolvePhoneRecovery(phoneFailure('rate_limited'), 'fr').kind).toBe('rate-limited');
  });

  test('un succès illisible n’avance pas', () => {
    expect(resolvePhoneRecovery(phoneOk({ tokenId: '' }), 'fr').kind).toBe('failed');
    expect(resolvePhoneRecovery(phoneOk({}), 'fr').kind).toBe('failed');
  });
});

describe('resolvePhoneRecovery — l’attente se dit', () => {
  const words = (error: string, extra: Partial<ApiFailure> = {}) => {
    const outcome = resolvePhoneRecovery(phoneFailure(error, extra), 'fr');
    return 'message' in outcome ? outcome.message.replace(/\s/g, ' ') : '';
  };

  test('la durée servie, en mots', () => {
    expect(words('max_attempts_exceeded', { retryAfter: 1500 })).toBe('Trop d’essais. Attendez 25 minutes avant de recommencer.');
    expect(words('rate_limited', { retryAfter: 45 })).toBe('Trop d’essais. Attendez 45 secondes avant de recommencer.');
  });

  test('essais épuisés sans durée servie : la vie d’un code, dix minutes', () => {
    expect(words('max_attempts_exceeded')).toBe('Trop d’essais. Attendez 10 minutes avant de recommencer.');
  });
});

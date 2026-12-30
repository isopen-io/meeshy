import type { ApiFailure, ApiResult } from '../api/http';
import type { MaskedAccount } from '../api/phone-recovery';
import { translatePhoneRecovery, type PhoneRecoveryCatalogKey } from '../i18n-phone-recovery-catalog';
import type { InterfaceLanguage } from '../interface-language';
import { withheldRetryDelay } from './membership-withheld';

/**
 * **CE QUE RÉPOND LA VOIE TÉLÉPHONE, EN ÉTAPES ET EN PHRASES** (#6650).
 *
 * La passerelle ne sert qu'un jeton machine dans `error` (`invalid_code`, `token_expired`…) : il est lu ici, une fois,
 * et jamais montré. Un numéro inconnu, non vérifié ou mal formé rend LE MÊME refus : l'écran ne dit pas lequel. Un
 * succès sans ce qui ouvre l'étape suivante n'avance pas.
 */

export type PhoneRecoveryRefusalKind =
  | 'not-found'
  | 'identity-mismatch'
  | 'attempts-exhausted'
  | 'invalid-code'
  | 'session-expired'
  | 'rate-limited'
  | 'offline'
  | 'failed';

export type PhoneRecoveryRefusal = { readonly kind: PhoneRecoveryRefusalKind; readonly message: string };

export type PhoneRecoveryOutcome =
  | { readonly kind: 'identity'; readonly tokenId: string; readonly account: MaskedAccount }
  | { readonly kind: 'code' }
  | { readonly kind: 'reset-token'; readonly resetToken: string }
  | { readonly kind: 'transfer'; readonly transferId: string }
  | { readonly kind: 'transfer-token'; readonly transferToken: string }
  | PhoneRecoveryRefusal;

const KINDS: Readonly<Record<string, PhoneRecoveryRefusalKind>> = {
  user_not_found: 'not-found',
  phone_not_verified: 'not-found',
  phone_not_found: 'not-found',
  invalid_phone: 'not-found',
  identity_mismatch: 'identity-mismatch',
  max_attempts_exceeded: 'attempts-exhausted',
  invalid_code: 'invalid-code',
  code_expired: 'invalid-code',
  invalid_token: 'session-expired',
  token_expired: 'session-expired',
  invalid_step: 'session-expired',
  transfer_expired: 'session-expired',
  invalid_transfer_type: 'session-expired',
  rate_limited: 'rate-limited',
};

const TEXTS = {
  'not-found': 'phoneRecovery.error.notFound',
  'identity-mismatch': 'phoneRecovery.error.mismatch',
  'attempts-exhausted': 'phoneRecovery.error.exhausted',
  'invalid-code': 'phoneRecovery.error.code',
  'session-expired': 'phoneRecovery.error.expired',
  'rate-limited': 'phoneRecovery.error.rateLimited',
  offline: 'phoneRecovery.error.offline',
  failed: 'phoneRecovery.error.failed',
} as const satisfies Readonly<Record<PhoneRecoveryRefusalKind, PhoneRecoveryCatalogKey>>;

const kindOf = (failure: ApiFailure): PhoneRecoveryRefusalKind => {
  if (failure.status === 0) return 'offline';
  if (failure.status === 429) return 'rate-limited';
  return KINDS[failure.code ?? ''] ?? KINDS[failure.error] ?? 'failed';
};

/** Essais épuisés sans durée servie : la vie d'un code (`CODE_EXPIRY_MINUTES`). */
const CODE_LIFETIME_SECONDS = 600;

const waitOf = (kind: PhoneRecoveryRefusalKind, retryAfter: number | undefined): number | undefined =>
  kind === 'attempts-exhausted' ? (retryAfter ?? CODE_LIFETIME_SECONDS) : kind === 'rate-limited' ? retryAfter : undefined;

export function phoneRecoveryRefusal(kind: PhoneRecoveryRefusalKind, language: InterfaceLanguage, retryAfter?: number): PhoneRecoveryRefusal {
  const delay = withheldRetryDelay(language, waitOf(kind, retryAfter));
  if (delay !== null) return { kind, message: translatePhoneRecovery(language, 'phoneRecovery.error.exhausted', { delay }) };
  return { kind, message: translatePhoneRecovery(language, kind === 'attempts-exhausted' ? TEXTS['rate-limited'] : TEXTS[kind]) };
}

const textAt = (data: Readonly<Record<string, unknown>>, key: string): string | null => {
  const value = data[key];
  return typeof value === 'string' && value !== '' ? value : null;
};

const accountOf = (value: unknown): MaskedAccount => {
  if (value === null || typeof value !== 'object') return {};
  return Object.fromEntries(['displayName', 'username', 'email'].flatMap((key) => {
    const text = textAt(value as Readonly<Record<string, unknown>>, key);
    return text === null ? [] : [[key, text]];
  }));
};

export function resolvePhoneRecovery(result: ApiResult<unknown>, language: InterfaceLanguage): PhoneRecoveryOutcome {
  if (!result.ok) return phoneRecoveryRefusal(kindOf(result), language, result.retryAfter);
  const data = (result.data ?? {}) as Readonly<Record<string, unknown>>;
  const tokenId = textAt(data, 'tokenId');
  if (tokenId !== null) return { kind: 'identity', tokenId, account: accountOf(data.maskedUserInfo) };
  const resetToken = textAt(data, 'resetToken');
  if (resetToken !== null) return { kind: 'reset-token', resetToken };
  const transferToken = textAt(data, 'transferToken');
  if (transferToken !== null) return { kind: 'transfer-token', transferToken };
  const transferId = textAt(data, 'transferId');
  if (transferId !== null) return { kind: 'transfer', transferId };
  return data.codeSent === true ? { kind: 'code' } : phoneRecoveryRefusal('failed', language);
}

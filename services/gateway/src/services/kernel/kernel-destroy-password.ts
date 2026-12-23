/**
 * La garde du mot de passe devant TOUT effacement demandé par une personne
 * (#26091) : depuis l'app, les réglages ou le courriel.
 *
 * - Chaque essai RÉSERVE sa place avant la vérification : des requêtes
 *   simultanées ne passent pas le plafond. Un mot de passe juste la rend.
 * - Un seau par COMPTE, propre à cet effacement : l'épuiser exige une session de
 *   ce compte et ne ferme ni la connexion, ni l'ouverture du Kernel.
 * - Compteur illisible ⇒ refus : l'effacement est irréversible, il attend.
 * - Un compte sans mot de passe et un champ vide ne devinent rien : ils ne
 *   comptent pas.
 *
 * Jamais 401 : les clients y lisent une session de compte expirée.
 */
import type { Redis } from 'ioredis';
import { verifyPassword } from '../../utils/password-hash.js';
import { createCustomRateLimiter, rateLimitDisabled, type RateLimiter } from '../../utils/rate-limiter';

export const KERNEL_DESTROY_MAX_PASSWORD_ATTEMPTS = 5;
const WINDOW_MS = 60 * 60 * 1000;

export type KernelDestroyRefusal = {
  readonly status: 400 | 404 | 409 | 429 | 503;
  readonly code: 'PASSWORD_REQUIRED' | 'INVALID_PASSWORD' | 'ACCOUNT_NOT_FOUND' | 'PASSWORD_NOT_SET' | 'RATE_LIMIT_EXCEEDED' | 'KERNEL_DESTROY_UNAVAILABLE';
  readonly error: string;
  /** Secondes avant le prochain essai (429). */
  readonly retryAfter?: number;
  /** Ce mot de passe faux était le dernier essai de la fenêtre : à journaliser, une seule fois. */
  readonly attemptsExhausted?: boolean;
};

export type KernelDestroyAccount = { readonly password: string | null };

export function createKernelDestroyAttempts(redis?: Redis): RateLimiter {
  return createCustomRateLimiter(
    { max: KERNEL_DESTROY_MAX_PASSWORD_ATTEMPTS, windowMs: WINDOW_MS, keyPrefix: 'kernel:destroy-password' },
    redis
  );
}

/** `null` : le mot de passe est juste, l'effacement peut avoir lieu. */
export async function kernelDestroyRefusal(
  attempts: RateLimiter,
  input: { readonly userId: string; readonly account: KernelDestroyAccount | null; readonly password: string }
): Promise<KernelDestroyRefusal | null> {
  const { userId, account, password } = input;
  if (!account) return { status: 404, code: 'ACCOUNT_NOT_FOUND', error: 'Account not found' };
  if (!account.password) return { status: 409, code: 'PASSWORD_NOT_SET', error: 'This account has no password yet' };
  if (!password) return { status: 400, code: 'PASSWORD_REQUIRED', error: 'Account password required' };

  const place = await attempts.consume(userId, 1);
  if (!place && !rateLimitDisabled()) {
    return { status: 503, code: 'KERNEL_DESTROY_UNAVAILABLE', error: 'Erasing is not available right now' };
  }
  if (place?.retryAfter !== undefined) {
    return { status: 429, code: 'RATE_LIMIT_EXCEEDED', error: 'Too many password attempts', retryAfter: Math.max(1, place.retryAfter) };
  }
  if (!(await verifyPassword(password, account.password))) {
    return { status: 400, code: 'INVALID_PASSWORD', error: 'Invalid password', attemptsExhausted: place?.remaining === 0 };
  }
  await attempts.refund(userId);
  return null;
}

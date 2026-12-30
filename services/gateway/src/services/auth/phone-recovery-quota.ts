/**
 * Ce que la récupération par téléphone peut dépenser (#26845), par NUMÉRO et par
 * COMPTE, à l'heure et au jour : les essais d'identité et les codes envoyés.
 *
 * Une place se prend AVANT de comparer ou d'envoyer, par `SET NX`
 * (`claimAttempt`) : deux demandes simultanées ne prennent jamais la même. Un
 * cache en panne refuse, comme `verifierPlafondValeurCible`.
 */
import { createHash } from 'crypto';
import { claimAttempt } from '../../utils/attempt-slots';
import { enhancedLogger } from '../../utils/logger-enhanced';
import type { CacheStore } from '../CacheStore';

const logger = enhancedLogger.child({ module: 'PhoneRecoveryQuota' });

const HOUR_SECONDS = 60 * 60;

/** Un parcours entier prend au plus 3 essais d'identité, et 4 SMS (l'envoi et ses 3 renvois). */
const QUOTAS = {
  identity: [{ max: 6, seconds: HOUR_SECONDS }, { max: 12, seconds: 24 * HOUR_SECONDS }],
  sms: [{ max: 5, seconds: HOUR_SECONDS }, { max: 10, seconds: 24 * HOUR_SECONDS }],
} as const;

export async function claimPhoneRecovery(
  cache: Pick<CacheStore, 'setnxStrict'>,
  action: keyof typeof QUOTAS,
  account: { readonly userId: string; readonly phoneNumber: string | null },
): Promise<boolean> {
  const store = { setnx: (key: string, value: string, ttlSeconds: number) => cache.setnxStrict(key, value, ttlSeconds) };
  const subjects = [
    `account:${account.userId}`,
    ...(account.phoneNumber ? [`phone:${createHash('sha256').update(account.phoneNumber).digest('hex')}`] : []),
  ];
  try {
    for (const { max, seconds } of QUOTAS[action]) {
      for (const subject of subjects) {
        const scope = `ratelimit:phone-reset:${action}:${seconds}:${subject}`;
        if ((await claimAttempt(store, scope, max, seconds)) === null) return false;
      }
    }
    return true;
  } catch (error) {
    logger.error('plafond de récupération illisible : la demande est refusée', error as Error);
    return false;
  }
}

/**
 * Ce que la récupération par téléphone peut dépenser (#26845), par NUMÉRO et par
 * COMPTE, à l'heure et au jour : les essais d'identité et les codes envoyés.
 *
 * Une place se prend AVANT de comparer ou d'envoyer, par `SET NX`
 * (`claimAttempt`) : deux demandes simultanées ne prennent jamais la même. Un
 * essai d'identité JUSTE rend la sienne, et une demande refusée n'en garde
 * aucune : seuls se comptent les essais ratés et les codes partis. Un cache en
 * panne refuse, comme `verifierPlafondValeurCible`.
 */
import { createHash } from 'crypto';
import { claimAttempt, releaseAttempt } from '../../utils/attempt-slots';
import { enhancedLogger } from '../../utils/logger-enhanced';
import type { CacheStore } from '../CacheStore';

const logger = enhancedLogger.child({ module: 'PhoneRecoveryQuota' });

const HOUR_SECONDS = 60 * 60;
const DAY_SECONDS = 24 * HOUR_SECONDS;

/** Un parcours entier prend au plus 3 essais d'identité, et 4 SMS (l'envoi et ses 3 renvois). */
const QUOTAS = {
  identity: [{ max: 6, seconds: HOUR_SECONDS }, { max: 12, seconds: DAY_SECONDS }],
  sms: [{ max: 5, seconds: HOUR_SECONDS }, { max: 10, seconds: DAY_SECONDS }],
} as const;

type RecoveryClaim = {
  readonly admitted: boolean;
  /** La dernière place du jour vient d'être prise, ou il n'en restait aucune. */
  readonly dayReached: boolean;
  /** Rend les places prises : l'essai ne comptait pas. */
  readonly release: () => Promise<void>;
};

type TakenPlace = { readonly scope: string; readonly rank: number };

export async function claimPhoneRecovery(
  cache: Pick<CacheStore, 'setnxStrict' | 'del'>,
  action: keyof typeof QUOTAS,
  account: { readonly userId: string; readonly phoneNumber: string | null },
): Promise<RecoveryClaim> {
  const store = { setnx: (key: string, value: string, ttlSeconds: number) => cache.setnxStrict(key, value, ttlSeconds) };
  const subjects = [
    `account:${account.userId}`,
    ...(account.phoneNumber ? [`phone:${createHash('sha256').update(account.phoneNumber).digest('hex')}`] : []),
  ];
  const taken: TakenPlace[] = [];
  const release = async () => {
    const outcomes = await Promise.allSettled(taken.map(({ scope, rank }) => releaseAttempt(cache, scope, rank)));
    if (outcomes.some(({ status }) => status === 'rejected')) logger.warn('places de récupération non rendues, elles expireront seules');
  };
  const refuse = async (dayReached: boolean): Promise<RecoveryClaim> => {
    await release();
    return { admitted: false, dayReached, release: async () => undefined };
  };

  let dayReached = false;
  try {
    for (const { max, seconds } of QUOTAS[action]) {
      for (const subject of subjects) {
        const scope = `ratelimit:phone-reset:${action}:${seconds}:${subject}`;
        const rank = await claimAttempt(store, scope, max, seconds);
        if (rank === null) return await refuse(seconds === DAY_SECONDS);
        taken.push({ scope, rank });
        dayReached = dayReached || (seconds === DAY_SECONDS && rank === max);
      }
    }
    return { admitted: true, dayReached, release };
  } catch (error) {
    logger.error('plafond de récupération illisible : la demande est refusée', error as Error);
    return refuse(false);
  }
}

/**
 * Ce que la récupération par téléphone peut dépenser (#26845), par NUMÉRO et par
 * COMPTE, à l'heure et au jour : les essais d'identité et les codes envoyés.
 *
 * Une place se prend AVANT de comparer ou d'envoyer, par `SET NX`
 * (`claimEveryAttempt`) : deux demandes simultanées ne prennent jamais la même. Un
 * essai d'identité JUSTE rend la sienne, et une demande refusée n'en garde
 * aucune : seuls se comptent les essais ratés et les codes partis. Un cache en
 * panne refuse, comme `verifierPlafondValeurCible`.
 */
import { createHash } from 'crypto';
import { claimEveryAttempt } from '../../utils/attempt-slots';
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

export async function claimPhoneRecovery(
  cache: Pick<CacheStore, 'setnxStrict' | 'del'>,
  action: keyof typeof QUOTAS,
  account: { readonly userId: string; readonly phoneNumber: string | null },
): Promise<RecoveryClaim> {
  const subjects = [
    `account:${account.userId}`,
    ...(account.phoneNumber ? [`phone:${createHash('sha256').update(account.phoneNumber).digest('hex')}`] : []),
  ];
  const limits = QUOTAS[action].flatMap(({ max, seconds }) =>
    subjects.map((subject) => ({ scope: `ratelimit:phone-reset:${action}:${seconds}:${subject}`, max, ttlSeconds: seconds })));
  try {
    const { admitted, exhausted, release } = await claimEveryAttempt(cache, limits);
    return { admitted, dayReached: exhausted.some(({ ttlSeconds }) => ttlSeconds === DAY_SECONDS), release };
  } catch (error) {
    logger.error('plafond de récupération illisible : la demande est refusée', error as Error);
    return { admitted: false, dayReached: false, release: async () => undefined };
  }
}

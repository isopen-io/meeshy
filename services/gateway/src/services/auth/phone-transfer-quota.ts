/**
 * Combien de SMS la reprise d'un numéro peut envoyer (#26845), demandes et renvois
 * ensemble : par NUMÉRO, à l'heure et au jour, et par demandeur pour ce numéro.
 *
 * Un demandeur n'a qu'une part de ce que le numéro reçoit, et une demande refusée
 * ne prend ni ne prolonge aucune place : chacune expire seule. Ces places ne sont
 * pas celles de la récupération par téléphone (`phone-recovery-quota`), qui reste
 * entière pour le titulaire.
 */
import { createHash } from 'crypto';
import { claimEveryAttempt } from '../../utils/attempt-slots';
import type { CacheStore } from '../CacheStore';

const HOUR_SECONDS = 60 * 60;
const DAY_SECONDS = 24 * HOUR_SECONDS;

/** Une reprise entière prend au plus 4 SMS : l'envoi et ses 3 renvois. */
const PER_REQUESTER_DAY = 4;
const PER_NUMBER_HOUR = 6;
const PER_NUMBER_DAY = 10;

/** Le compte qui reçoit le numéro, ou l'adresse IP d'une inscription. */
export type TransferRequester = { readonly toUserId?: string; readonly ipAddress: string };

const digest = (value: string) => createHash('sha256').update(value).digest('hex');

/** Une place par SMS, prise avant l'envoi et rendue s'il ne part pas. */
export const claimTransferSms = (cache: Pick<CacheStore, 'setnxStrict' | 'del'>, phoneNumber: string, requester: TransferRequester) => {
  const number = `ratelimit:phone-transfer:sms:${digest(phoneNumber)}`;
  const origin = requester.toUserId ? `account:${requester.toUserId}` : `ip:${digest(requester.ipAddress)}`;
  return claimEveryAttempt(cache, [
    { scope: `${number}:day:${origin}`, max: PER_REQUESTER_DAY, ttlSeconds: DAY_SECONDS },
    { scope: `${number}:hour`, max: PER_NUMBER_HOUR, ttlSeconds: HOUR_SECONDS },
    { scope: `${number}:day`, max: PER_NUMBER_DAY, ttlSeconds: DAY_SECONDS },
  ]);
};

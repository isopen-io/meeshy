/**
 * QUI VOIT LE SOMMEIL DÉDUIT de qui (#18740, TEL-04) — la loi commune des états d'appareil
 * (`relations/emitterFeatureAccess.ts`) appliquée à `device.sleep` : dès Proche, équipe #16623
 * comprise, et seul un accord STOCKÉ pour la personne ouvre — au Proche comme au Sang, sans défaut
 * ouvert ni verrou du Sang.
 *
 * Son interrupteur global est l'ACCORD explicite et versionné PROPRE au sommeil
 * (`User.sleepSharingConsentedAt` + `sleepSharingConsentVersion`, jamais celui de la chute), jugé
 * comme garde LÉGALE (`legallyBlocked`, art. 9 RGPD par inférence) : sans lui à la version COURANTE,
 * ou sous `SLEEP_CONSENT_MINIMUM_AGE` ans DÉCLARÉS, le sommeil est fermé pour tous, collecte comprise.
 */
import type { RelationLevel } from '@meeshy/shared/types/relation';
import { SLEEP_CONSENT_MINIMUM_AGE } from '@meeshy/shared/types/sleep';
import { ageInFullYearsUtc } from '@meeshy/shared/utils/age';
import { isSleepConsentCurrent } from '@meeshy/shared/utils/sleep';
import { comptesAuMoins, liensStockesAuMoins } from '../friendship';
import { emitterFeatureAllowedAmong, type EmitterFeatureDb, type EmitterFeatureParams, type EmitterSwitch } from '../relations/emitterFeatureAccess';
import { teamAccountIds, teamPeerCandidates } from '../relations/teamPeers';
import { ACCOUNT_STATE_SELECT, isUsableAccount, type AccountState } from '../relations/usableAccount';

export type SleepDb = EmitterFeatureDb;

/** Le niveau dès lequel le sommeil peut être partagé — la loi le redit (`MIN_LEVEL['device.sleep']`). */
const SLEEP_FLOOR: RelationLevel = 'CLOSE';

/** Au-delà, l'éventail s'arrête aux liens les plus proches. */
export const SLEEP_AUDIENCE_LIMIT = 1000;

const SLEEP_EMITTER_SELECT = { sleepSharingConsentedAt: true, sleepSharingConsentVersion: true, birthDate: true } as const;
const SLEEP_COLLECTOR_SELECT = { ...SLEEP_EMITTER_SELECT, ...ACCOUNT_STATE_SELECT } as const;

const asDate = (value: unknown): Date | null => (value instanceof Date ? value : null);
const asText = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** Le sommeil est-il FERMÉ par la ligne de son émetteur ? Accord absent ou périmé, ou moins de 15 ans déclarés. */
export function sleepEmitterOff(row: Readonly<Record<string, unknown>>, now: Date): boolean {
  if (!isSleepConsentCurrent({ consentedAt: asDate(row.sleepSharingConsentedAt), version: asText(row.sleepSharingConsentVersion) })) return true;
  const birthDate = asDate(row.birthDate);
  return birthDate !== null && ageInFullYearsUtc(birthDate, now) < SLEEP_CONSENT_MINIMUM_AGE;
}

const SLEEP_SWITCH: EmitterSwitch = { select: SLEEP_EMITTER_SELECT, off: sleepEmitterOff, nature: 'legal' };

/** Les personnes parmi `otherIds` à qui la loi ET l'accord de l'émetteur ouvrent le sommeil. */
export function sleepAllowedAmong(prisma: SleepDb, params: EmitterFeatureParams): Promise<ReadonlySet<string>> {
  return emitterFeatureAllowedAmong(prisma, { feature: 'device.sleep', emitterSwitch: SLEEP_SWITCH }, params);
}

/** L'accord de la personne vaut-il, sur un compte utilisable ? Sans lui, rien n'est collecté ni servi. */
export async function sleepConsentGiven(prisma: Pick<SleepDb, 'user'>, userId: string, now: Date): Promise<boolean> {
  const row = (await prisma.user.findUnique({ where: { id: userId }, select: SLEEP_COLLECTOR_SELECT })) as (AccountState & Readonly<Record<string, unknown>>) | null;
  return isUsableAccount(row) && !sleepEmitterOff(row, now);
}

/** Les CANDIDATS : les Proches et Sangs du sujet, et ses collègues s'il est de l'équipe (#16623). */
export async function sleepCandidatesOf(prisma: SleepDb, subjectId: string): Promise<readonly string[]> {
  const [linked, team] = await Promise.all([
    comptesAuMoins(prisma, subjectId, SLEEP_FLOOR, { limit: SLEEP_AUDIENCE_LIMIT }),
    teamPeerCandidates(prisma, subjectId),
  ]);
  return [...new Set([...linked.map((link) => link.id), ...team])].filter((id) => id !== subjectId);
}

/**
 * Ceux qui ont PU voir le sommeil de `userId`, ou dont il a pu voir le sommeil : les liens stockés dès
 * Ami (un lien tombé sous Proche y reste) et l'équipe, en entier.
 */
export async function sleepFormerPeersOf(prisma: SleepDb, userId: string): Promise<readonly string[]> {
  const [linked, team] = await Promise.all([liensStockesAuMoins(prisma, userId, 'FRIEND'), teamAccountIds(prisma)]);
  return [...new Set([...linked, ...team])].filter((id) => id !== userId);
}

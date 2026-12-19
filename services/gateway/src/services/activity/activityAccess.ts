/**
 * QUI VOIT MES PAS DU JOUR (#18750, SAN-04) — la loi commune des états d'appareil
 * (`relations/emitterFeatureAccess.ts`) appliquée à `health.activity` : les Sangs, servis par DÉFAUT une
 * fois l'accord global donné, chacun excluable (`activityShared` tri-état) ; ni pacte ni verrou du Sang.
 * Un collègue de l'équipe sans lien n'est servi que par un accord STOCKÉ (G2) ; un émetteur mineur
 * protégé, de même (C7).
 *
 * Son interrupteur global est l'ACCORD explicite, versionné et PROPRE à l'activité
 * (`User.activitySharingConsentedAt` + `activitySharingConsentVersion`, jamais celui de la chute, du
 * sommeil ni du malaise), jugé comme garde LÉGALE (art. 9 RGPD par inférence) : sans lui à la version
 * COURANTE, ou sous `ACTIVITY_CONSENT_MINIMUM_AGE` ans DÉCLARÉS, rien n'est collecté ni servi.
 */
import { ACTIVITY_CONSENT_MINIMUM_AGE } from '@meeshy/shared/types/activity';
import { ageInFullYearsUtc } from '@meeshy/shared/utils/age';
import { isActivityConsentCurrent } from '@meeshy/shared/utils/activity';
import { emitterFeatureAllowedAmong, type EmitterFeatureDb, type EmitterFeatureParams, type EmitterSwitch } from '../relations/emitterFeatureAccess';
import { ACCOUNT_STATE_SELECT, isUsableAccount, type AccountState } from '../relations/usableAccount';

export type ActivityDb = EmitterFeatureDb;

const ACTIVITY_EMITTER_SELECT = { activitySharingConsentedAt: true, activitySharingConsentVersion: true, birthDate: true } as const;
const ACTIVITY_COLLECTOR_SELECT = { ...ACTIVITY_EMITTER_SELECT, ...ACCOUNT_STATE_SELECT } as const;

const asDate = (value: unknown): Date | null => (value instanceof Date ? value : null);
const asText = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** L'activité est-elle FERMÉE par la ligne de son émetteur ? Accord absent ou périmé, ou moins de 15 ans déclarés. */
export function activityEmitterOff(row: Readonly<Record<string, unknown>>, now: Date): boolean {
  if (!isActivityConsentCurrent({ consentedAt: asDate(row.activitySharingConsentedAt), version: asText(row.activitySharingConsentVersion) })) return true;
  const birthDate = asDate(row.birthDate);
  return birthDate !== null && ageInFullYearsUtc(birthDate, now) < ACTIVITY_CONSENT_MINIMUM_AGE;
}

const ACTIVITY_SWITCH: EmitterSwitch = { select: ACTIVITY_EMITTER_SELECT, off: activityEmitterOff, nature: 'legal' };

/** Les personnes parmi `otherIds` à qui la loi ET l'accord de l'émetteur ouvrent ses pas du jour. */
export function activityAllowedAmong(prisma: ActivityDb, params: EmitterFeatureParams): Promise<ReadonlySet<string>> {
  return emitterFeatureAllowedAmong(prisma, { feature: 'health.activity', emitterSwitch: ACTIVITY_SWITCH }, params);
}

/** L'accord de la personne vaut-il, sur un compte utilisable ? Sans lui, rien n'est rangé ni servi. */
export async function activityConsentGiven(prisma: Pick<ActivityDb, 'user'>, userId: string, now: Date): Promise<boolean> {
  const row = (await prisma.user.findUnique({ where: { id: userId }, select: ACTIVITY_COLLECTOR_SELECT })) as (AccountState & Readonly<Record<string, unknown>>) | null;
  return isUsableAccount(row) && !activityEmitterOff(row, now);
}

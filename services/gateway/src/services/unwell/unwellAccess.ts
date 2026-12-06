/**
 * QUI EST PRÉVENU d'un malaise déclaré de qui (#18749, SAN-02) — la loi commune des états d'appareil
 * (`relations/emitterFeatureAccess.ts`) appliquée à `health.unwell` : les Sangs, servis par DÉFAUT une
 * fois l'accord global donné, chacun excluable (`unwellShared` tri-état) ; ni pacte ni verrou du Sang.
 * Un collègue de l'équipe sans lien n'est servi que par un accord STOCKÉ (G2) ; un émetteur mineur
 * protégé, de même (C7).
 *
 * Son interrupteur global est l'ACCORD explicite, versionné et PROPRE au malaise
 * (`User.unwellAlertConsentedAt` + `unwellAlertConsentVersion`, jamais celui de la chute ni du sommeil),
 * jugé comme garde LÉGALE (art. 9 RGPD) : sans lui à la version COURANTE, ou sous
 * `UNWELL_CONSENT_MINIMUM_AGE` ans DÉCLARÉS, rien n'est collecté ni servi.
 */
import { UNWELL_CONSENT_MINIMUM_AGE } from '@meeshy/shared/types/unwell';
import { ageInFullYearsUtc } from '@meeshy/shared/utils/age';
import { isUnwellConsentCurrent } from '@meeshy/shared/utils/unwell';
import { emitterFeatureAllowedAmong, type EmitterFeatureDb, type EmitterFeatureParams, type EmitterSwitch } from '../relations/emitterFeatureAccess';
import { ACCOUNT_STATE_SELECT, isUsableAccount, type AccountState } from '../relations/usableAccount';

export type UnwellDb = EmitterFeatureDb;

const UNWELL_EMITTER_SELECT = { unwellAlertConsentedAt: true, unwellAlertConsentVersion: true, birthDate: true } as const;
const UNWELL_COLLECTOR_SELECT = { ...UNWELL_EMITTER_SELECT, ...ACCOUNT_STATE_SELECT } as const;

const asDate = (value: unknown): Date | null => (value instanceof Date ? value : null);
const asText = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** Le malaise est-il FERMÉ par la ligne de son émetteur ? Accord absent ou périmé, ou moins de 15 ans déclarés. */
export function unwellEmitterOff(row: Readonly<Record<string, unknown>>, now: Date): boolean {
  if (!isUnwellConsentCurrent({ consentedAt: asDate(row.unwellAlertConsentedAt), version: asText(row.unwellAlertConsentVersion) })) return true;
  const birthDate = asDate(row.birthDate);
  return birthDate !== null && ageInFullYearsUtc(birthDate, now) < UNWELL_CONSENT_MINIMUM_AGE;
}

const UNWELL_SWITCH: EmitterSwitch = { select: UNWELL_EMITTER_SELECT, off: unwellEmitterOff, nature: 'legal' };

/** Les personnes parmi `otherIds` à qui la loi ET l'accord de l'émetteur ouvrent le malaise. */
export function unwellAllowedAmong(prisma: UnwellDb, params: EmitterFeatureParams): Promise<ReadonlySet<string>> {
  return emitterFeatureAllowedAmong(prisma, { feature: 'health.unwell', emitterSwitch: UNWELL_SWITCH }, params);
}

/** L'accord de la personne vaut-il, sur un compte utilisable ? Sans lui, rien n'est rangé ni servi. */
export async function unwellConsentGiven(prisma: Pick<UnwellDb, 'user'>, userId: string, now: Date): Promise<boolean> {
  const row = (await prisma.user.findUnique({ where: { id: userId }, select: UNWELL_COLLECTOR_SELECT })) as (AccountState & Readonly<Record<string, unknown>>) | null;
  return isUsableAccount(row) && !unwellEmitterOff(row, now);
}

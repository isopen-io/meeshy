/**
 * LES RÉGLAGES « JE NE ME SENS PAS BIEN » (#18749) — le seul site qui ÉCRIT leurs colonnes : l'ACCORD
 * EXPLICITE PROPRE au malaise (`User.unwellAlertConsentedAt` + `unwellAlertConsentVersion`, jamais posé
 * par défaut, jamais celui de la chute ni du sommeil) et l'accord tri-état par personne (`unwellShared`
 * + `unwellWithdrawnAt`). Ce qui est LU par personne est l'effet de la loi (`unwellAllowedAmong`) : un
 * Sang est servi par défaut une fois l'accord global donné.
 *
 * L'accord n'est accepté que sur la version COURANTE du texte (`UNWELL_CONSENT_VERSION`), et jamais sous
 * `UNWELL_CONSENT_MINIMUM_AGE` ans DÉCLARÉS ; une date de naissance absente ne bloque pas.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { UNWELL_CONSENT_MINIMUM_AGE, UNWELL_CONSENT_VERSION, type UnwellConsentSettings, type UnwellConsentUpdate, type UnwellPersonSettings } from '@meeshy/shared/types/unwell';
import { ageInFullYearsUtc } from '@meeshy/shared/utils/age';
import { unwellAllowedAmong, type UnwellDb } from './unwellAccess';

export type UnwellSettingsDb = UnwellDb & Pick<PrismaClient, 'user' | 'relationFeatureSetting'>;

export type UnwellConsentWrite =
  | { readonly kind: 'saved'; readonly settings: UnwellConsentSettings }
  | { readonly kind: 'minor' }
  | { readonly kind: 'stale-version' };

type Pair = { readonly ownerId: string; readonly otherId: string };
type ConsentRow = { readonly unwellAlertConsentedAt?: Date | null; readonly unwellAlertConsentVersion?: string | null; readonly birthDate?: Date | null };

const settingsOf = (row: ConsentRow | null): UnwellConsentSettings => {
  const consentedAt = row?.unwellAlertConsentedAt ?? null;
  return { consentedAt: consentedAt ? consentedAt.toISOString() : null, consentVersion: consentedAt ? row?.unwellAlertConsentVersion ?? null : null, currentVersion: UNWELL_CONSENT_VERSION };
};

export async function readUnwellConsentSettings(prisma: Pick<PrismaClient, 'user'>, userId: string): Promise<UnwellConsentSettings> {
  const row = (await prisma.user.findUnique({ where: { id: userId }, select: { unwellAlertConsentedAt: true, unwellAlertConsentVersion: true } })) as ConsentRow | null;
  return settingsOf(row);
}

/** Le retrait est toujours possible et toujours rangé ; l'accord exige la version courante et l'âge. */
export async function writeUnwellConsent(
  prisma: Pick<PrismaClient, 'user'>,
  params: { readonly userId: string; readonly update: UnwellConsentUpdate; readonly now: Date },
): Promise<UnwellConsentWrite> {
  if (!params.update.consented) {
    await prisma.user.update({ where: { id: params.userId }, data: { unwellAlertConsentedAt: null, unwellAlertConsentVersion: null } });
    return { kind: 'saved', settings: settingsOf(null) };
  }
  if (params.update.version !== UNWELL_CONSENT_VERSION) return { kind: 'stale-version' };
  const row = (await prisma.user.findUnique({ where: { id: params.userId }, select: { birthDate: true } })) as ConsentRow | null;
  if (row?.birthDate && ageInFullYearsUtc(row.birthDate, params.now) < UNWELL_CONSENT_MINIMUM_AGE) return { kind: 'minor' };
  await prisma.user.update({ where: { id: params.userId }, data: { unwellAlertConsentedAt: params.now, unwellAlertConsentVersion: UNWELL_CONSENT_VERSION } });
  return { kind: 'saved', settings: settingsOf({ unwellAlertConsentedAt: params.now, unwellAlertConsentVersion: UNWELL_CONSENT_VERSION }) };
}

export async function readUnwellPersonSettings(prisma: UnwellSettingsDb, params: Pair & { readonly now: Date }): Promise<UnwellPersonSettings> {
  const allowed = await unwellAllowedAmong(prisma, { subjectId: params.ownerId, otherIds: [params.otherId], subjectIs: 'target', now: params.now });
  return { userId: params.otherId, shared: allowed.has(params.otherId) };
}

export async function writeUnwellPersonSettings(
  prisma: UnwellSettingsDb,
  params: Pair & { readonly update: { readonly shared: boolean }; readonly now: Date },
): Promise<UnwellPersonSettings> {
  const data = { unwellShared: params.update.shared, unwellWithdrawnAt: params.update.shared ? null : params.now };
  await prisma.relationFeatureSetting.upsert({
    where: { ownerId_otherId: { ownerId: params.ownerId, otherId: params.otherId } },
    create: { ownerId: params.ownerId, otherId: params.otherId, ...data },
    update: data,
  });
  return readUnwellPersonSettings(prisma, params);
}

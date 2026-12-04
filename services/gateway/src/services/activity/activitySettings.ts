/**
 * LES RÉGLAGES DE MES PAS DU JOUR (#18750) — le seul site qui ÉCRIT leurs colonnes : l'ACCORD EXPLICITE
 * PROPRE à l'activité (`User.activitySharingConsentedAt` + `activitySharingConsentVersion`, jamais posé par
 * défaut, jamais celui de la chute, du sommeil ni du malaise) et l'accord tri-état par personne
 * (`activityShared` + `activityWithdrawnAt`). Ce qui est LU par personne est l'effet de la loi
 * (`activityAllowedAmong`) : un Sang est servi par défaut une fois l'accord global donné.
 *
 * L'accord n'est accepté que sur la version COURANTE du texte (`ACTIVITY_CONSENT_VERSION`), et jamais sous
 * `ACTIVITY_CONSENT_MINIMUM_AGE` ans DÉCLARÉS ; une date de naissance absente ne bloque pas.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ACTIVITY_CONSENT_MINIMUM_AGE, ACTIVITY_CONSENT_VERSION, type ActivityConsentSettings, type ActivityConsentUpdate, type ActivityPersonSettings } from '@meeshy/shared/types/activity';
import { ageInFullYearsUtc } from '@meeshy/shared/utils/age';
import { activityAllowedAmong, type ActivityDb } from './activityAccess';

export type ActivitySettingsDb = ActivityDb & Pick<PrismaClient, 'user' | 'relationFeatureSetting'>;

export type ActivityConsentWrite =
  | { readonly kind: 'saved'; readonly settings: ActivityConsentSettings }
  | { readonly kind: 'minor' }
  | { readonly kind: 'stale-version' };

type Pair = { readonly ownerId: string; readonly otherId: string };
type ConsentRow = { readonly activitySharingConsentedAt?: Date | null; readonly activitySharingConsentVersion?: string | null; readonly birthDate?: Date | null };

const settingsOf = (row: ConsentRow | null): ActivityConsentSettings => {
  const consentedAt = row?.activitySharingConsentedAt ?? null;
  return { consentedAt: consentedAt ? consentedAt.toISOString() : null, consentVersion: consentedAt ? row?.activitySharingConsentVersion ?? null : null, currentVersion: ACTIVITY_CONSENT_VERSION };
};

export async function readActivityConsentSettings(prisma: Pick<PrismaClient, 'user'>, userId: string): Promise<ActivityConsentSettings> {
  const row = (await prisma.user.findUnique({ where: { id: userId }, select: { activitySharingConsentedAt: true, activitySharingConsentVersion: true } })) as ConsentRow | null;
  return settingsOf(row);
}

/** Le retrait est toujours possible et toujours rangé ; l'accord exige la version courante et l'âge. */
export async function writeActivityConsent(
  prisma: Pick<PrismaClient, 'user'>,
  params: { readonly userId: string; readonly update: ActivityConsentUpdate; readonly now: Date },
): Promise<ActivityConsentWrite> {
  if (!params.update.consented) {
    await prisma.user.update({ where: { id: params.userId }, data: { activitySharingConsentedAt: null, activitySharingConsentVersion: null } });
    return { kind: 'saved', settings: settingsOf(null) };
  }
  if (params.update.version !== ACTIVITY_CONSENT_VERSION) return { kind: 'stale-version' };
  const row = (await prisma.user.findUnique({ where: { id: params.userId }, select: { birthDate: true } })) as ConsentRow | null;
  if (row?.birthDate && ageInFullYearsUtc(row.birthDate, params.now) < ACTIVITY_CONSENT_MINIMUM_AGE) return { kind: 'minor' };
  await prisma.user.update({ where: { id: params.userId }, data: { activitySharingConsentedAt: params.now, activitySharingConsentVersion: ACTIVITY_CONSENT_VERSION } });
  return { kind: 'saved', settings: settingsOf({ activitySharingConsentedAt: params.now, activitySharingConsentVersion: ACTIVITY_CONSENT_VERSION }) };
}

export async function readActivityPersonSettings(prisma: ActivitySettingsDb, params: Pair & { readonly now: Date }): Promise<ActivityPersonSettings> {
  const allowed = await activityAllowedAmong(prisma, { subjectId: params.ownerId, otherIds: [params.otherId], subjectIs: 'target', now: params.now });
  return { userId: params.otherId, shared: allowed.has(params.otherId) };
}

export async function writeActivityPersonSettings(
  prisma: ActivitySettingsDb,
  params: Pair & { readonly update: { readonly shared: boolean }; readonly now: Date },
): Promise<ActivityPersonSettings> {
  const data = { activityShared: params.update.shared, activityWithdrawnAt: params.update.shared ? null : params.now };
  await prisma.relationFeatureSetting.upsert({
    where: { ownerId_otherId: { ownerId: params.ownerId, otherId: params.otherId } },
    create: { ownerId: params.ownerId, otherId: params.otherId, ...data },
    update: data,
  });
  return readActivityPersonSettings(prisma, params);
}

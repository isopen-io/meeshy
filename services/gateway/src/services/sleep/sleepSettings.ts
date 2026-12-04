/**
 * LES RÉGLAGES DU SOMMEIL DÉDUIT (#18740) — le seul site qui ÉCRIT ses colonnes : l'ACCORD EXPLICITE
 * PROPRE au sommeil (`User.sleepSharingConsentedAt` + `sleepSharingConsentVersion`, jamais posé par
 * défaut, jamais celui de la chute) et l'accord tri-état par personne (`sleepShared` +
 * `sleepWithdrawnAt`). Ce qui est LU par personne est l'effet de la loi (`sleepAllowedAmong`).
 *
 * L'accord n'est accepté que sur la version COURANTE du texte (`SLEEP_CONSENT_VERSION`), et jamais
 * sous `SLEEP_CONSENT_MINIMUM_AGE` ans DÉCLARÉS ; une date de naissance absente ne bloque pas.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { SLEEP_CONSENT_MINIMUM_AGE, SLEEP_CONSENT_VERSION, type SleepConsentSettings, type SleepConsentUpdate, type SleepPersonSettings } from '@meeshy/shared/types/sleep';
import { ageInFullYearsUtc } from '@meeshy/shared/utils/age';
import { sleepAllowedAmong, type SleepDb } from './sleepAccess';

export type SleepSettingsDb = SleepDb & Pick<PrismaClient, 'user' | 'relationFeatureSetting'>;

export type SleepConsentWrite =
  | { readonly kind: 'saved'; readonly settings: SleepConsentSettings }
  | { readonly kind: 'minor' }
  | { readonly kind: 'stale-version' };

type Pair = { readonly ownerId: string; readonly otherId: string };
type ConsentRow = { readonly sleepSharingConsentedAt?: Date | null; readonly sleepSharingConsentVersion?: string | null; readonly birthDate?: Date | null };

const settingsOf = (row: ConsentRow | null): SleepConsentSettings => {
  const consentedAt = row?.sleepSharingConsentedAt ?? null;
  return { consentedAt: consentedAt ? consentedAt.toISOString() : null, consentVersion: consentedAt ? row?.sleepSharingConsentVersion ?? null : null, currentVersion: SLEEP_CONSENT_VERSION };
};

export async function readSleepConsentSettings(prisma: Pick<PrismaClient, 'user'>, userId: string): Promise<SleepConsentSettings> {
  const row = (await prisma.user.findUnique({ where: { id: userId }, select: { sleepSharingConsentedAt: true, sleepSharingConsentVersion: true } })) as ConsentRow | null;
  return settingsOf(row);
}

/** Le retrait est toujours possible et toujours rangé ; l'accord exige la version courante et l'âge. */
export async function writeSleepConsent(
  prisma: Pick<PrismaClient, 'user'>,
  params: { readonly userId: string; readonly update: SleepConsentUpdate; readonly now: Date },
): Promise<SleepConsentWrite> {
  if (!params.update.consented) {
    await prisma.user.update({ where: { id: params.userId }, data: { sleepSharingConsentedAt: null, sleepSharingConsentVersion: null } });
    return { kind: 'saved', settings: settingsOf(null) };
  }
  if (params.update.version !== SLEEP_CONSENT_VERSION) return { kind: 'stale-version' };
  const row = (await prisma.user.findUnique({ where: { id: params.userId }, select: { birthDate: true } })) as ConsentRow | null;
  if (row?.birthDate && ageInFullYearsUtc(row.birthDate, params.now) < SLEEP_CONSENT_MINIMUM_AGE) return { kind: 'minor' };
  await prisma.user.update({ where: { id: params.userId }, data: { sleepSharingConsentedAt: params.now, sleepSharingConsentVersion: SLEEP_CONSENT_VERSION } });
  return { kind: 'saved', settings: settingsOf({ sleepSharingConsentedAt: params.now, sleepSharingConsentVersion: SLEEP_CONSENT_VERSION }) };
}

export async function readSleepPersonSettings(prisma: SleepSettingsDb, params: Pair & { readonly now: Date }): Promise<SleepPersonSettings> {
  const allowed = await sleepAllowedAmong(prisma, { subjectId: params.ownerId, otherIds: [params.otherId], subjectIs: 'target', now: params.now });
  return { userId: params.otherId, shared: allowed.has(params.otherId) };
}

export async function writeSleepPersonSettings(
  prisma: SleepSettingsDb,
  params: Pair & { readonly update: { readonly shared: boolean }; readonly now: Date },
): Promise<SleepPersonSettings> {
  const data = { sleepShared: params.update.shared, sleepWithdrawnAt: params.update.shared ? null : params.now };
  await prisma.relationFeatureSetting.upsert({
    where: { ownerId_otherId: { ownerId: params.ownerId, otherId: params.otherId } },
    create: { ownerId: params.ownerId, otherId: params.otherId, ...data },
    update: data,
  });
  return readSleepPersonSettings(prisma, params);
}

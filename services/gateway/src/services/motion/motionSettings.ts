/**
 * LES RÉGLAGES DU MODE DE DÉPLACEMENT (#18742) — le seul site qui ÉCRIT ses colonnes : la coupure
 * globale (`User.motionSharingDisabledAt`) et le consentement tri-état par personne (`motionShared` +
 * `motionWithdrawnAt`). Ce qui est LU par personne est l'effet de la loi (`motionAllowedAmong`).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { MotionEmitterSettings, MotionPersonSettings } from '@meeshy/shared/types/motion';
import { motionAllowedAmong, type MotionDb } from './motionAccess';

export type MotionSettingsDb = MotionDb & Pick<PrismaClient, 'user' | 'relationFeatureSetting'>;

type Pair = { readonly ownerId: string; readonly otherId: string };

export async function readMotionEmitterSettings(prisma: Pick<PrismaClient, 'user'>, userId: string): Promise<MotionEmitterSettings> {
  const row = (await prisma.user.findUnique({ where: { id: userId }, select: { motionSharingDisabledAt: true } })) as { readonly motionSharingDisabledAt?: Date | null } | null;
  return { sharingEnabled: (row?.motionSharingDisabledAt ?? null) === null };
}

export async function writeMotionEmitterSettings(
  prisma: Pick<PrismaClient, 'user'>,
  params: { readonly userId: string; readonly update: MotionEmitterSettings; readonly now: Date },
): Promise<MotionEmitterSettings> {
  await prisma.user.update({ where: { id: params.userId }, data: { motionSharingDisabledAt: params.update.sharingEnabled ? null : params.now } });
  return { sharingEnabled: params.update.sharingEnabled };
}

export async function readMotionPersonSettings(prisma: MotionSettingsDb, params: Pair & { readonly now: Date }): Promise<MotionPersonSettings> {
  const allowed = await motionAllowedAmong(prisma, { subjectId: params.ownerId, otherIds: [params.otherId], subjectIs: 'target', now: params.now });
  return { userId: params.otherId, shared: allowed.has(params.otherId) };
}

export async function writeMotionPersonSettings(
  prisma: MotionSettingsDb,
  params: Pair & { readonly update: { readonly shared: boolean }; readonly now: Date },
): Promise<MotionPersonSettings> {
  const data = { motionShared: params.update.shared, motionWithdrawnAt: params.update.shared ? null : params.now };
  await prisma.relationFeatureSetting.upsert({
    where: { ownerId_otherId: { ownerId: params.ownerId, otherId: params.otherId } },
    create: { ownerId: params.ownerId, otherId: params.otherId, ...data },
    update: data,
  });
  return readMotionPersonSettings(prisma, params);
}

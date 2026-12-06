/**
 * LE RÉGLAGE PAR PERSONNE de « dispo pour un appel » (#18743) — le seul site qui ÉCRIT
 * `RelationFeatureSetting.callAvailabilityShared` : `false` exclut cette personne ; « oui » efface l'exclusion
 * (`null`, le défaut du niveau : servi dès Ami), jamais un `true` stocké qui survivrait à une baisse de lien.
 * Ce qui est LU est l'effet de la loi (`callAvailabilityAllowedAmong`), mode fantôme compris.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { CallAvailabilityPersonSettings } from '@meeshy/shared/types/call-availability';
import { callAvailabilityAllowedAmong, type CallAvailabilityDb } from './callAvailabilityAccess';

export type CallAvailabilitySettingsDb = CallAvailabilityDb & Pick<PrismaClient, 'relationFeatureSetting'>;

type Pair = { readonly ownerId: string; readonly otherId: string };

export async function readCallAvailabilityPersonSettings(prisma: CallAvailabilitySettingsDb, params: Pair & { readonly now: Date }): Promise<CallAvailabilityPersonSettings> {
  const allowed = await callAvailabilityAllowedAmong(prisma, { subjectId: params.ownerId, otherIds: [params.otherId], subjectIs: 'target', now: params.now });
  return { userId: params.otherId, shared: allowed.has(params.otherId) };
}

export async function writeCallAvailabilityPersonSettings(
  prisma: CallAvailabilitySettingsDb,
  params: Pair & { readonly update: { readonly shared: boolean }; readonly now: Date },
): Promise<CallAvailabilityPersonSettings> {
  const data = { callAvailabilityShared: params.update.shared ? null : false };
  await prisma.relationFeatureSetting.upsert({
    where: { ownerId_otherId: { ownerId: params.ownerId, otherId: params.otherId } },
    create: { ownerId: params.ownerId, otherId: params.otherId, ...data },
    update: data,
  });
  return readCallAvailabilityPersonSettings(prisma, params);
}

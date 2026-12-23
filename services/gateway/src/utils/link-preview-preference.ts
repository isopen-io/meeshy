import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MessagePreferenceSchema } from '@meeshy/shared/types/preferences';

const linkPreviewPreferenceShape = MessagePreferenceSchema.pick({ linkPreviewEnabled: true });

/**
 * Le lecteur veut-il des aperçus de liens ? Jamais réglé : le défaut du schéma
 * partagé. Une valeur illisible vaut refus, car un aperçu fait sortir une requête.
 */
export async function loadLinkPreviewEnabled(prisma: Pick<PrismaClient, 'userPreferences'>, userId: string): Promise<boolean> {
  const row = await prisma.userPreferences.findUnique({ where: { userId }, select: { message: true } });
  const parsed = linkPreviewPreferenceShape.safeParse(row?.message ?? {});
  return parsed.success && parsed.data.linkPreviewEnabled;
}

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { ServedProfileDecor } from '@meeshy/shared/types/profile-decor';
import { PROFILE_DECOR_COLUMNS, servedProfileDecor, servedProfileDecorJsonSchema } from '../../services/appearance/profileDecor';
import { startupPackIndex } from '../../services/packs/PackIndex';

/**
 * La décoration équipée, rendue à son PROPRIÉTAIRE par chaque réponse qui ouvre
 * ou prolonge sa session (#25992) : les clients tiennent cette réponse pour le
 * compte courant, et une clé absente y effaçait le contour déjà affiché. Une
 * panne de lecture n'affirme rien : la clé manque, jamais un décor vide, et la
 * session s'ouvre quand même. À n'appeler qu'une fois la session accordée.
 */
export async function loadOwnProfileDecor(
  prisma: PrismaClient,
  userId: string,
): Promise<{ readonly profileDecor?: ServedProfileDecor }> {
  try {
    const row = await prisma.user.findUnique({ where: { id: userId }, select: PROFILE_DECOR_COLUMNS });
    return row ? { profileDecor: servedProfileDecor(startupPackIndex(), row) } : {};
  } catch {
    return {};
  }
}

export const ownProfileDecorJsonSchemaProperties = {
  profileDecor: {
    ...servedProfileDecorJsonSchema,
    description: 'Equipped avatar ring, banner and banner frame of the session owner (#25992). Absent = not read, never "none".',
  },
} as const;

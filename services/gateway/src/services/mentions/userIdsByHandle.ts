/**
 * Les comptes que nomment ces pseudos, sans égard à la casse (#26474).
 *
 * Écrite avec `mode: 'insensitive'`, la même question devient une expression
 * régulière qu'aucun index ne sert : chaque page de messages portant une mention
 * parcourait tous les comptes. Elle se pose ici sous la collation de l'index
 * `User_username_ci` (migration `2026-12-26-mention-and-reaction-indexes`) ;
 * sans l'index, elle parcourt encore la collection et rend la même réponse.
 *
 * Seuls des identifiants sortent d'ici : chaque lecture relit les comptes sous
 * sa propre règle (`isActive`, `deletedAt`).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';

const CASE_BLIND = { locale: 'en', strength: 2 } as const;

type NamedAccount = { readonly _id: { readonly $oid: string }; readonly username: string };

export async function userIdsByHandle(prisma: Pick<PrismaClient, 'user'>, handles: readonly string[]): Promise<string[]> {
  const wanted = new Set(handles.map((handle) => handle.toLowerCase()));
  if (wanted.size === 0) return [];
  const accounts = (await prisma.user.aggregateRaw({
    pipeline: [{ $match: { username: { $in: [...wanted] } } }, { $project: { username: 1 } }],
    options: { collation: CASE_BLIND },
  })) as unknown as readonly NamedAccount[];
  // La collation rapproche aussi des formes que la casse seule ne rapproche pas (pleine chasse).
  return accounts.filter(({ username }) => wanted.has(username.toLowerCase())).map(({ _id }) => _id.$oid);
}

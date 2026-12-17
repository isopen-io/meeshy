import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { z } from 'zod';
import { undiscoverableAmong } from '../profile-discoverability';

/**
 * LA RECHERCHE SUR LA CARTE DES PUBLICATIONS (#24047) — le paramètre `q` de
 * `GET /social/posts?scope=nearby` et de son alias `GET /posts/nearby`.
 *
 * `q` RESTREINT ce que la carte sert déjà, il ne l'élargit jamais : la clause
 * rendue ici se pose en `$and` À CÔTÉ des gardes de `$geoNear` (PUBLIC, non
 * supprimé, non expiré, auteurs séparés), jamais à leur place.
 *
 * Elle apparie le texte (`content`), le nom du lieu (`metadata.location.name`),
 * la ville d'origine (`originCity`) et l'auteur (pseudo ou nom affiché). Les
 * trois premiers sont des champs que la liste sert en entier à ce lecteur ; le
 * dernier est une résolution nom → compte, donc il passe par la loi de
 * découvrabilité (`profile-discoverability.ts`, #8104) : un compte qui ne veut
 * pas être trouvé ne l'est pas par son nom, ses publications ne sortant alors
 * que par leur texte.
 *
 * L'entrée n'atteint `$regex` qu'ÉCHAPPÉE : c'est un littéral, sans retour
 * arrière possible.
 */

export const NEARBY_SEARCH_MAX_LENGTH = 80;
const MATCHING_AUTHORS_CAP = 200;
const OBJECT_ID_HEX = /^[0-9a-f]{24}$/i;

const blankAsAbsent = (value: unknown): unknown => (typeof value === 'string' && value.trim() === '' ? undefined : value);

/** `q` absent, vide ou blanc : pas de recherche. Sinon 1 à 80 caractères, bords rognés, forme NFC. */
export const nearbySearchQuerySchema = z.preprocess(
  blankAsAbsent,
  z.string().trim().min(1).max(NEARBY_SEARCH_MAX_LENGTH).transform((value) => value.normalize('NFC')).optional(),
);

export function literalPattern(needle: string): string {
  return needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const containsRaw = (needle: string) => ({ $regex: literalPattern(needle), $options: 'i' });

/** La restriction de recherche, à poser dans `$geoNear.query` sous `$and`. */
export function nearbySearchRawClause(needle: string, authorIds: readonly string[]): Record<string, unknown> {
  const authors = authorIds.filter((id) => OBJECT_ID_HEX.test(id)).map((id) => ({ $oid: id }));
  return {
    $or: [
      { content: containsRaw(needle) },
      { 'metadata.location.name': containsRaw(needle) },
      { originCity: containsRaw(needle) },
      ...(authors.length > 0 ? [{ authorId: { $in: authors } }] : []),
    ],
  };
}

/** Les comptes dont le pseudo ou le nom affiché contient `needle`, et que le lecteur a le droit de trouver. */
export async function searchableAuthorIds(prisma: PrismaClient, viewerId: string | undefined, needle: string): Promise<string[]> {
  const rows = await prisma.user.findMany({
    where: { OR: [{ username: { contains: needle, mode: 'insensitive' } }, { displayName: { contains: needle, mode: 'insensitive' } }] },
    select: { id: true },
    take: MATCHING_AUTHORS_CAP,
  });
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const hidden = await undiscoverableAmong(prisma, viewerId ?? '', ids);
  return ids.filter((id) => !hidden.has(id));
}

type SearchablePublication = {
  readonly content?: unknown;
  readonly originCity?: unknown;
  readonly metadata?: unknown;
  readonly author?: unknown;
};

const field = (holder: unknown, key: string): unknown =>
  holder && typeof holder === 'object' && !Array.isArray(holder) ? (holder as Record<string, unknown>)[key] : undefined;

/** La même restriction, en mémoire, pour les publications posées du lecteur (lues hors de `$geoNear`). */
export function publicationContains(post: SearchablePublication, needle: string): boolean {
  const wanted = needle.toLowerCase();
  return [
    post.content,
    post.originCity,
    field(field(post.metadata, 'location'), 'name'),
    field(post.author, 'username'),
    field(post.author, 'displayName'),
  ].some((text) => typeof text === 'string' && text.toLowerCase().includes(wanted));
}

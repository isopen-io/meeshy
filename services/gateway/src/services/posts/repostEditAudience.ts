import type { PostVisibility, PrismaClient } from '@meeshy/shared/prisma/client';
import { isRepostVisibilityAllowed, repostVisibilityInheritsAudienceList } from '@meeshy/shared/utils/repost-audience';
import { copiesAnotherOnesWork } from './copyMarker';

/**
 * **LA LOI D'AUDIENCE DES REPUBLICATIONS, À LA PORTE D'ÉDITION** (#7422).
 *
 * `createPost` et `repostPost` l'appliquent à la création : même audience que
 * la source ou plus restreinte, et la liste d'`EXCEPT`/`ONLY` ne dépasse jamais
 * celle de la source (`repostAudienceList`, partagée par les trois portes).
 * Une édition ne rend pas ce que la création refuse.
 *
 * Quand la source ne se lit plus (statut balayé, `detachReposts`), son audience
 * n'est plus connue : le plafond est l'audience ACTUELLE de la republication,
 * que la création avait déjà jugée. Une source supprimée ne laisse que PRIVATE.
 */

export type EditedPublication = {
  readonly authorId: string;
  readonly visibility: PostVisibility;
  readonly repostOfId?: string | null;
  readonly snapshotAuthorId?: string | null;
};

type SourceAudience = {
  readonly visibility: PostVisibility;
  readonly visibilityUserIds?: readonly string[] | null;
  readonly deletedAt?: Date | null;
};

/** Republication vivante, ou copie du contenu d'un autre dont la source a disparu. */
export const carriesAnotherAudience = (post: EditedPublication): boolean =>
  Boolean(post.repostOfId) || copiesAnotherOnesWork(post);

export function repostEditWidens(post: EditedPublication, source: SourceAudience | null, requested: PostVisibility): boolean {
  if (requested === 'PRIVATE' || !carriesAnotherAudience(post)) return false;
  if (source === null) return requested !== post.visibility && !isRepostVisibilityAllowed(post.visibility, requested);
  if (source.deletedAt) return true;
  return !isRepostVisibilityAllowed(source.visibility, requested);
}

export class RepostAudienceWideningError extends Error {
  readonly statusCode = 403;
  readonly code = 'REPOST_AUDIENCE_WIDENING';
  constructor(requested: PostVisibility) {
    super(`Repost audience ${requested} is broader than its source`);
  }
}

/**
 * La liste à écrire pour une audience `effective` bornée par `source` (déjà
 * jugée par `isRepostVisibilityAllowed`) :
 *
 * - source `PUBLIC` : elle ne nomme personne, toute liste du republieur resserre ;
 * - source `EXCEPT` : ses exclusions, plus celles du republieur ;
 * - source `ONLY` : ses choisis, jamais un de plus.
 *
 * Une liste ne se lit que sous SON audience : des choisis `ONLY` relus comme des
 * exclusions ouvriraient la publication à tous les autres. Et `EXCEPT` sans
 * aucune exclusion est « tout le monde » : refusé, jamais écrit en silence.
 */
export function repostAudienceList(
  source: SourceAudience,
  effective: PostVisibility,
  asked: readonly string[] | null | undefined,
): string[] {
  if (!repostVisibilityInheritsAudienceList(effective)) return [...(asked ?? [])];
  const inherited = source.visibility === effective ? source.visibilityUserIds ?? [] : [];
  const list = source.visibility === effective && effective === 'ONLY' ? [...inherited] : [...new Set([...inherited, ...(asked ?? [])])];
  if (effective === 'EXCEPT' && list.length === 0) throw new RepostAudienceWideningError(effective);
  return list;
}

/** Les choisis viennent-ils d'un AUTRE ? Alors le republieur n'en a choisi aucun (#14105). */
export const inheritsAnotherOnesChoice = (source: SourceAudience & { readonly authorId: string }, authorId: string): boolean =>
  source.visibility === 'ONLY' && source.authorId !== authorId;

type AudienceEdit = { readonly visibility?: PostVisibility; readonly visibilityUserIds?: readonly string[] };
type EditedRow = EditedPublication & { readonly visibilityUserIds?: readonly string[] | null };

/**
 * La liste d'audience à ÉCRIRE pour cette édition (absente = inchangée). Lève
 * `REPOST_AUDIENCE_WIDENING` quand l'audience demandée dépasse la source.
 */
export async function editedAudience(
  prisma: Pick<PrismaClient, 'post'>,
  post: EditedRow,
  edit: AudienceEdit,
): Promise<{ readonly list?: string[]; readonly chosenByAnother: boolean }> {
  const asked = edit.visibilityUserIds === undefined ? {} : { list: [...edit.visibilityUserIds] };
  const untouched = edit.visibility === undefined && edit.visibilityUserIds === undefined;
  if (untouched || !carriesAnotherAudience(post)) return { ...asked, chosenByAnother: false };

  const source = post.repostOfId
    ? await prisma.post.findFirst({
        where: { id: post.repostOfId },
        select: { authorId: true, visibility: true, visibilityUserIds: true, deletedAt: true },
      })
    : null;
  if (edit.visibility !== undefined && repostEditWidens(post, source, edit.visibility)) {
    throw new RepostAudienceWideningError(edit.visibility);
  }

  const effective = edit.visibility ?? post.visibility;
  if (!repostVisibilityInheritsAudienceList(effective)) return { ...asked, chosenByAnother: false };
  // Source disparue, ou passée à une audience qui ne contient plus celle-ci : la
  // republication se borne à elle-même.
  const bounding = source !== null && !source.deletedAt && isRepostVisibilityAllowed(source.visibility, effective) ? source : null;
  const kept = post.visibility === effective ? post.visibilityUserIds : [];
  return {
    list: repostAudienceList(bounding ?? post, effective, edit.visibilityUserIds ?? kept),
    chosenByAnother: bounding !== null && inheritsAnotherOnesChoice(bounding, post.authorId),
  };
}

/** `editedAudience`, sous la forme du `data` Prisma à écrire. */
export async function editedAudienceList(
  prisma: Pick<PrismaClient, 'post'>,
  post: EditedRow,
  edit: AudienceEdit,
): Promise<{ visibilityUserIds?: string[] }> {
  const { list } = await editedAudience(prisma, post, edit);
  return list === undefined ? {} : { visibilityUserIds: list };
}

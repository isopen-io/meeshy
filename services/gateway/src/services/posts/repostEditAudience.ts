import type { PostVisibility, PrismaClient } from '@meeshy/shared/prisma/client';
import { isRepostVisibilityAllowed, repostVisibilityInheritsAudienceList } from '@meeshy/shared/utils/repost-audience';
import { copiesAnotherOnesAudience, copiesAnotherOnesWork } from './copyMarker';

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

/**
 * Ce qui dit qu'une publication en republie une autre. OBLIGATOIRES : une
 * marque que l'appelant n'a pas lue se lirait « originale », et ouvrirait.
 */
export type RepostMarks = {
  readonly authorId: string;
  readonly repostOfId: string | null;
  readonly originalRepostOfId: string | null;
  readonly snapshotAuthorId: string | null;
  readonly audienceAuthorId: string | null;
};

export type EditedPublication = RepostMarks & { readonly visibility: PostVisibility };

type SourceAudience = {
  readonly visibility: PostVisibility;
  readonly visibilityUserIds?: readonly string[] | null;
  readonly deletedAt?: Date | null;
};

/** Republication vivante, ou copie du contenu ou de l'audience d'un autre dont la source a disparu. */
export const carriesAnotherAudience = (post: RepostMarks): boolean =>
  Boolean(post.repostOfId) || Boolean(post.originalRepostOfId) || copiesAnotherOnesWork(post) || copiesAnotherOnesAudience(post);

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

/** `EXCEPT`/`ONLY` demandée sans que personne ne soit nommé, ni par la requête ni par la ligne. */
export class AudienceListRequiredError extends Error {
  readonly statusCode = 400;
  readonly code = 'AUDIENCE_LIST_REQUIRED';
  constructor(requested: PostVisibility) {
    super(`${requested} visibility requires at least one userId in visibilityUserIds`);
  }
}

/** La source d'une republication, avec tout ce qui dit de QUI vient sa liste. */
export type ListSource = SourceAudience & RepostMarks;

/**
 * La source est-elle une publication ORIGINALE du republieur ? Lui seul en a
 * alors écrit la liste. Une source « à lui » qui en republie une autre porte
 * les choisis d'un tiers, qu'il ne peut pas lire (#7407) : la lui laisser
 * resserrer lui dirait, nom par nom, qui y figure.
 */
const isOwnOriginal = (source: ListSource, authorId: string): boolean =>
  source.authorId === authorId && !carriesAnotherAudience(source);

/** Les choisis viennent-ils d'un AUTRE ? Alors le republieur n'en a choisi aucun (#14105). */
export const inheritsAnotherOnesChoice = (source: ListSource, authorId: string): boolean =>
  source.visibility === 'ONLY' && !isOwnOriginal(source, authorId);

/**
 * L'auteur d'ORIGINE qu'une copie éphémère doit garder. Une source elle-même
 * republiée avant que la trace existe ne la porte pas : on la lit sur la racine,
 * sinon la copie se dirait l'œuvre du relayeur une fois tout détaché.
 */
export async function originAuthorId(prisma: Pick<PrismaClient, 'post'>, source: RepostMarks): Promise<string> {
  const rootId = source.originalRepostOfId ?? source.repostOfId;
  if (source.snapshotAuthorId || !rootId) return source.snapshotAuthorId ?? source.authorId;
  const root = await prisma.post.findFirst({ where: { id: rootId }, select: { authorId: true, snapshotAuthorId: true } });
  return root?.snapshotAuthorId ?? root?.authorId ?? source.authorId;
}

/**
 * L'auteur de l'AUDIENCE qu'une republication reprend : celui de la source
 * immédiate. Republier sa propre republication hérite de l'auteur d'audience
 * qu'elle portait ; inconnu (écrite avant ce champ), il le reste et ferme.
 */
export const audienceAuthorOf = (source: RepostMarks, reposterId: string): string | null => {
  if (source.authorId !== reposterId) return source.authorId;
  return carriesAnotherAudience(source) ? source.audienceAuthorId ?? null : reposterId;
};

/** Ses propres choisis, resserrés : retirer une personne la retire, personne n'y entre. */
function narrowedChoice(inherited: readonly string[], asked: readonly string[]): string[] {
  const wanted = new Set(asked);
  const list = inherited.filter((id) => wanted.has(id));
  if (list.length === 0) throw new RepostAudienceWideningError('ONLY');
  return list;
}

/**
 * La liste à écrire à la CRÉATION d'une republication d'audience `effective`
 * bornée par `source` (déjà jugée par `isRepostVisibilityAllowed`) :
 *
 * - source `PUBLIC` : elle ne nomme personne, toute liste du republieur resserre ;
 * - source `EXCEPT` : ses exclusions, plus celles du republieur ;
 * - source `ONLY` ORIGINALE du republieur : ses choisis, ou ceux qu'il en garde ;
 * - toute autre source `ONLY` : ses choisis, que le republieur ne peut pas lire.
 *   Ce qu'il nomme n'y change rien, et rien ne le lui dit.
 *
 * Une liste ne se lit que sous SON audience : des choisis `ONLY` relus comme des
 * exclusions ouvriraient la publication à tous les autres. Et `EXCEPT` sans
 * aucune exclusion est « tout le monde » : refusé, jamais écrit en silence.
 */
export function repostAudienceList(
  source: ListSource,
  effective: PostVisibility,
  asked: readonly string[] | null | undefined,
  authorId: string,
): string[] {
  if (!repostVisibilityInheritsAudienceList(effective)) return [...(asked ?? [])];
  const inherited = source.visibility === effective ? source.visibilityUserIds ?? [] : [];
  if (effective === 'ONLY' && source.visibility === 'ONLY') {
    return asked?.length && !inheritsAnotherOnesChoice(source, authorId) ? narrowedChoice(inherited, asked) : [...inherited];
  }
  const list = [...new Set([...inherited, ...(asked ?? [])])];
  if (effective === 'EXCEPT' && list.length === 0) throw new RepostAudienceWideningError(effective);
  return list;
}

type AudienceEdit = { readonly visibility?: PostVisibility; readonly visibilityUserIds?: readonly string[] };
type EditedRow = EditedPublication & { readonly visibilityUserIds?: readonly string[] | null };

type EditedAudience = {
  readonly list?: string[];
  readonly chosenByAnother: boolean;
  /** La liste déjà écrite peut être celle d'un autre : rien ne doit en dire le contenu, pas même un décompte. */
  readonly storedMayBeInherited: boolean;
};

/**
 * La liste `ONLY` d'une republication éditée. Le republieur ne peut pas la lire
 * (#7407), ce qui fixe les deux cas où il ne la nomme pas ou mal :
 *
 * - une liste vide ou absente ne dit rien : ce qui est écrit reste, borné par
 *   la source ;
 * - une liste nommée sur les choisis d'un AUTRE est refusée d'une seule voix.
 *   L'intersecter dirait, par un refus ou une acceptation, si telle personne y
 *   figure ; l'ignorer rendrait un succès qui n'a rien changé.
 */
function editedChoice(post: EditedRow, bounding: ListSource | null, asked: readonly string[] | undefined, chosenByAnother: boolean): string[] {
  const kept = post.visibility === 'ONLY' ? post.visibilityUserIds ?? [] : null;
  const ceiling = bounding ?? post;
  const named = asked?.length ? asked : null;
  if (ceiling.visibility !== 'ONLY') return [...new Set(named ?? kept ?? [])];
  const inherited = ceiling.visibilityUserIds ?? [];
  if (named === null) return kept === null ? [...inherited] : inherited.filter((id) => kept.includes(id));
  if (chosenByAnother) throw new RepostAudienceWideningError('ONLY');
  return narrowedChoice(inherited, named);
}

/**
 * La liste d'audience à ÉCRIRE pour cette édition (absente = inchangée). Lève
 * `REPOST_AUDIENCE_WIDENING` quand l'audience demandée dépasse la source, et
 * `AUDIENCE_LIST_REQUIRED` quand une audience nominative ne nomme personne : la
 * route ne peut pas en juger, elle ne sait pas si la ligne est une republication.
 */
export async function editedAudience(
  prisma: Pick<PrismaClient, 'post'>,
  post: EditedRow,
  edit: AudienceEdit,
): Promise<EditedAudience> {
  const asked = edit.visibilityUserIds === undefined ? {} : { list: [...edit.visibilityUserIds] };
  const untouched = edit.visibility === undefined && edit.visibilityUserIds === undefined;
  const nominative = edit.visibility !== undefined && repostVisibilityInheritsAudienceList(edit.visibility) ? edit.visibility : null;
  if (untouched || !carriesAnotherAudience(post)) {
    if (nominative !== null && !edit.visibilityUserIds?.length) throw new AudienceListRequiredError(nominative);
    return { ...asked, chosenByAnother: false, storedMayBeInherited: false };
  }

  const source: ListSource | null = post.repostOfId
    ? await prisma.post.findFirst({
        where: { id: post.repostOfId },
        select: { authorId: true, repostOfId: true, originalRepostOfId: true, snapshotAuthorId: true, audienceAuthorId: true, visibility: true, visibilityUserIds: true, deletedAt: true },
      })
    : null;
  if (edit.visibility !== undefined && repostEditWidens(post, source, edit.visibility)) {
    throw new RepostAudienceWideningError(edit.visibility);
  }

  const effective = edit.visibility ?? post.visibility;
  const storedMayBeInherited = source === null || !isOwnOriginal(source, post.authorId);
  if (!repostVisibilityInheritsAudienceList(effective)) return { ...asked, chosenByAnother: false, storedMayBeInherited };
  // Source disparue, ou passée à une audience qui ne contient plus celle-ci : la
  // republication se borne à elle-même.
  const bounding = source !== null && !source.deletedAt && isRepostVisibilityAllowed(source.visibility, effective) ? source : null;
  if (effective === 'ONLY') {
    const chosenByAnother = (bounding ?? post).visibility === 'ONLY' && storedMayBeInherited;
    const list = editedChoice(post, bounding, edit.visibilityUserIds, chosenByAnother);
    if (nominative !== null && list.length === 0 && (bounding ?? post).visibility !== 'ONLY') throw new AudienceListRequiredError(nominative);
    return { list, chosenByAnother, storedMayBeInherited };
  }
  const kept = post.visibility === effective ? post.visibilityUserIds : [];
  return { list: repostAudienceList(bounding ?? post, effective, edit.visibilityUserIds ?? kept, post.authorId), chosenByAnother: false, storedMayBeInherited };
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

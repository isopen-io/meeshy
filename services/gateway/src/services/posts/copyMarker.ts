/**
 * LA COPIE D'UNE SOURCE ÉPHÉMÈRE SE DIT, SANS NOMMER SON AUTEUR D'ORIGINE.
 *
 * `PostService.repostPost` recopie les octets entiers des médias et la scène
 * d'une story sous l'auteur qui republie, et note l'auteur d'origine dans
 * `snapshotAuthorId`. `detachReposts` efface ensuite `repostOfId` : sans
 * marqueur, la copie a la forme d'une œuvre propre de celui qui a republié, et
 * un client qui ouvre les fichiers bruts d'une scène à son seul auteur (le
 * Kernel) les ouvrait au relayeur.
 *
 * Le fil reçoit donc un BOOLÉEN, `copiesEphemeralSource`, posé seulement quand
 * il est vrai : absent vaut faux, pour les anciens clients comme pour les
 * anciennes lignes. L'identifiant ne part jamais au premier niveau ; dans
 * `repostOf`, il reste la colonne de décision du blocage, que
 * `withoutSeparatedCompanions` (ou `emitPostToAudience` pour une diffusion)
 * retire à son heure.
 */

type CopyRow = { readonly snapshotAuthorId?: unknown; readonly authorId?: unknown; readonly author?: unknown };

const authorOf = (row: CopyRow): string | undefined => {
  if (typeof row.authorId === 'string') return row.authorId;
  const author = row.author;
  return author !== null && typeof author === 'object' && typeof (author as { id?: unknown }).id === 'string'
    ? (author as { id: string }).id
    : undefined;
};

/**
 * Une copie l'est d'un AUTRE : republier sa propre story pose aussi
 * `snapshotAuthorId`, sur soi-même, et l'œuvre reste la sienne. Un auteur
 * inconnu de la ligne garde le marqueur : le doute ferme.
 */
export const copiesAnotherOnesWork = (row: CopyRow): boolean =>
  typeof row.snapshotAuthorId === 'string' && row.snapshotAuthorId.length > 0 && row.snapshotAuthorId !== authorOf(row);

function flagged<T extends object>(row: T): T {
  return copiesAnotherOnesWork(row as CopyRow) ? { ...row, copiesEphemeralSource: true } : row;
}

export function withCopyMarkers<T extends object>(post: T): T {
  const source = (post as { repostOf?: unknown }).repostOf;
  const withSource = source !== null && typeof source === 'object'
    ? { ...post, repostOf: flagged(source) }
    : post;
  if (!('snapshotAuthorId' in withSource)) return withSource;
  const { snapshotAuthorId: _decision, ...served } = flagged(withSource) as T & CopyRow;
  return served as T;
}

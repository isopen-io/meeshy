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

type CopyRow = { readonly snapshotAuthorId?: unknown; readonly audienceAuthorId?: unknown; readonly authorId?: unknown; readonly author?: unknown };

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

const isSet = (value: unknown): boolean => value !== null && value !== undefined && value !== '';

/**
 * L'AUDIENCE d'une copie vient-elle d'un autre ? Question distincte de l'œuvre
 * (#7422) : Bob qui republie la republication qu'Alice a faite de SON humeur
 * retrouve son œuvre, mais sous les choisis et les mots d'Alice. C'est
 * `audienceAuthorId`, l'auteur de la source IMMÉDIATE, qui le dit. Une copie
 * écrite avant ce champ ne le porte pas : le doute ferme. Une publication sans
 * aucune trace de copie est originale, jamais visée.
 */
export const copiesAnotherOnesAudience = (row: CopyRow): boolean =>
  (isSet(row.snapshotAuthorId) || isSet(row.audienceAuthorId)) && (!isSet(row.audienceAuthorId) || row.audienceAuthorId !== authorOf(row));

function flagged<T extends object>(row: T): T {
  return copiesAnotherOnesWork(row as CopyRow) ? { ...row, copiesEphemeralSource: true } : row;
}

/**
 * Le premier niveau perd ses colonnes de décision. La liste d'audience choisie
 * par un autre part avec elles : une fois ces colonnes retirées, plus rien ne
 * dirait qu'elle n'est pas à l'auteur. Une DIFFUSION en a encore besoin pour
 * trouver ses destinataires : elle la garde, avec le verdict
 * `audienceChosenByAnother`, que `emitPostToAudience` lit puis retire.
 */
export function withCopyMarkers<T extends object>(post: T, options: { readonly routesAudience?: boolean } = {}): T {
  const source = (post as { repostOf?: unknown }).repostOf;
  const withSource = source !== null && typeof source === 'object'
    ? { ...post, repostOf: flagged(source) }
    : post;
  if (!('snapshotAuthorId' in withSource) && !('audienceAuthorId' in withSource)) return withSource;
  const { snapshotAuthorId: _work, audienceAuthorId: _audience, ...served } = flagged(withSource) as T & CopyRow;
  if (!copiesAnotherOnesAudience(withSource as CopyRow)) return served as T;
  if (options.routesAudience) return { ...served, audienceChosenByAnother: true } as unknown as T;
  const { visibilityUserIds: _list, ...listless } = served as { visibilityUserIds?: unknown };
  return listless as T;
}

export function withoutAudienceVerdict<T extends object>(post: T): T {
  if (!('audienceChosenByAnother' in post)) return post;
  const { audienceChosenByAnother: _verdict, ...served } = post as T & { audienceChosenByAnother?: unknown };
  return served as T;
}

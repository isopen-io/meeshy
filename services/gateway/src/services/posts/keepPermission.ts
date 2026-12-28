/**
 * La permission de sortie de l'AUTEUR (#22821) : un autre peut garder dans son
 * Kernel le RENDU de sa publication ou de sa story, jamais les fichiers source.
 *
 * Elle se donne, elle ne se déduit pas : absente, elle vaut refus. Une
 * republication n'est que l'enveloppe de l'œuvre d'un autre : elle n'en porte
 * aucune, et le client lit celle de l'original (`repostOf.allowKeeping`).
 */
export function keepingWritten(
  choice: boolean | null | undefined,
  repostOfId: string | null | undefined
): { allowKeeping?: boolean } {
  if (typeof choice !== 'boolean') return {};
  return { allowKeeping: choice && !repostOfId };
}

/**
 * Donner ou retirer la permission ne modifie pas la publication : elle ne se
 * dit « modifiée » que si autre chose change avec elle.
 */
export function editMark(change: object): { isEdited?: true } {
  const keys = Object.entries(change).filter(([, value]) => value !== undefined).map(([key]) => key);
  return keys.length === 1 && keys[0] === 'allowKeeping' ? {} : { isEdited: true };
}

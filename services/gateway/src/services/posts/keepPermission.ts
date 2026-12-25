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

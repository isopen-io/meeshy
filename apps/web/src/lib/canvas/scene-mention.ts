/**
 * **LA PERSONNE QU'UN TEXTE POSÉ MENTIONNE** (#26805, miroir
 * `SceneMentionReaderOverlay.person(of:)`) — l'identité est dite par la charge
 * (`referenceUserId`), jamais devinée du texte : une mention dont l'auteur a
 * changé les mots mène encore à la même personne, et un « @pseudo » écrit à la
 * main reste un texte. `username` est le pseudo que le texte dit, s'il en dit un.
 */
const HANDLE = /^@([\w.-]+)$/;

export type SceneMention = { readonly userId: string; readonly username: string | null };

/** Le pseudo qu'un texte dit à lui seul : « @amani » ⇒ `amani`. */
export const handleOf = (text: string): string | null => HANDLE.exec(text.trim())?.[1] ?? null;

export function sceneMentionOf(payload: Readonly<Record<string, unknown>>): SceneMention | null {
  const userId = payload.referenceUserId;
  if (typeof userId !== 'string' || userId === '') return null;
  return { userId, username: typeof payload.text === 'string' ? handleOf(payload.text) : null };
}

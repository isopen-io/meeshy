import type { WebInterlocutorRevalidationParams } from './interlocutor-revalidation-live';

/**
 * LA RELECTURE DES INTERLOCUTEURS, MONTÉE AVEC LA CONNEXION (#23311) — le
 * module qui relit et repeint (`interlocutor-revalidation.ts`, le transport de
 * `users.identities`) est chargé EN `import()` : le chunk `realtime` est au
 * plafond de `budgets.json` (motif `bindOwnProfileLiveLazily`). La liaison
 * relit dès l'arrivée du module, ce qui rattrape une authentification passée
 * avant lui. Défaite avant son arrivée, elle ne s'abonne pas.
 */
export function bindInterlocutorRevalidationLazily(params: WebInterlocutorRevalidationParams): () => void {
  let live = true;
  let stop: (() => void) | null = null;
  void import('./interlocutor-revalidation-live').then(
    ({ bindWebInterlocutorRevalidation }) => {
      if (live) stop = bindWebInterlocutorRevalidation(params);
    },
    () => undefined,
  );
  return () => {
    live = false;
    stop?.();
    stop = null;
  };
}

/**
 * **UN GLISSEMENT QUI SUIT LE DOIGT** (#22715, miroir de `UnifiedMapPull` d'iOS, directive des gestes progressifs de
 * `apps/ios/CLAUDE.md`) : ce qu'on tire bouge pendant le geste, et relâché avant les trois quarts de sa course de 80 il
 * revient sans effet. Seul un geste surtout vertical tire : un balayage horizontal appartient à la rangée de fiches.
 * Pur : des décalages en pixels, aucun DOM.
 */

export const PULL_TRAVEL = 80;
export const PULL_COMMIT_SHARE = 0.75;

/** Le décalage que le doigt donne dans le sens du geste ; à rebours ou surtout de côté, rien. */
export const pullOffset = ({ dx, dy }: { readonly dx: number; readonly dy: number }): number => (dy > 0 && dy > Math.abs(dx) ? dy : 0);

/** L'avancement, de 0 à 1 sur la course. */
export const pullProgress = (offset: number): number => Math.min(1, Math.max(0, offset / PULL_TRAVEL));

/** Le geste ne vaut qu'aux trois quarts de sa course. */
export const pullCommits = (offset: number): boolean => offset >= PULL_TRAVEL * PULL_COMMIT_SHARE;

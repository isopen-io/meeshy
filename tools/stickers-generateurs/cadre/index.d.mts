/**
 * Les types du module voisin — motif des `.d.mts` d'`apps/web/scripts` (voir
 * `apps/web/scripts/lib/institutional-routes.d.mts`) : `index.mjs` tourne sous
 * plusieurs runtimes (bun, node), seul `tsc` lit ce fichier.
 */
export type FilmIndexEntry = Readonly<{
  readonly sha: string;
  readonly box: readonly [number, number, number, number] | null;
}>;

export declare const REPO: string;
/** Les dossiers des films animés, relatifs à la racine du dépôt : le catalogue, ses films sans donnée, Mee et Meo. */
export declare const FILM_ROOTS: readonly string[];
export declare const INDEX: string;
/** Un pixel de la toile de mesure (1/128, arrondi comme les boîtes) : un bord lissé qui touche le cadre n'en sort pas. */
export declare const TOLERANCE: number;
export declare function filmDigest(bytes: Uint8Array): string;
/** Vrai quand la boîte que le film couvre sur toute son animation, en fraction de sa toile, en sort. */
export declare function outside(box: readonly [number, number, number, number] | null): boolean;
/** Chaque film animé du dépôt, en chemin relatif à sa racine. */
export declare function repoFilms(): string[];

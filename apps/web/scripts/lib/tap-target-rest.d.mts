/**
 * Les types du module voisin — même motif que `reach-at-rest.d.mts` : trois
 * runtimes consomment le `.mjs`, seul `tsc` lit ces déclarations.
 */

/** Une ligne qui compare une géométrie relevée au plancher de 44. */
export type MesureDeCible = {
  readonly ligne: number;
  readonly texte: string;
};

/**
 * Le verdict d'un garde. `MESURE SANS ATTENDRE` est le seul défaut ; les deux
 * autres formes de conformité sont l'attente et la raison écrite.
 */
export type VerdictGarde = {
  readonly chemin: string;
  readonly mesures: number;
  readonly verdict: 'ne mesure aucune cible' | 'attend le repos' | 'déclare sa raison' | 'MESURE SANS ATTENDRE';
  readonly lignes?: readonly number[];
};

export type VerdictCopie = {
  readonly chemin: string;
  readonly verdict: "n'interroge pas le mouvement" | 'déclare sa raison' | 'COPIE LOCALE DE LA LOI DU REPOS';
};

/** Les commentaires retirés : une prose qui cite `auRepos` n'attend rien. */
export declare function sansCommentaires(source: string): string;

export declare function mesuresDeCible(source: string): readonly MesureDeCible[];

export declare function classerGarde(garde: { readonly chemin: string; readonly source: string }): VerdictGarde;

/** Les gardes en défaut, sous la forme `chemin:lignes` — triés, et rien d'autre. */
export declare function resumeGardes(gardes: readonly VerdictGarde[]): readonly string[];

export declare function classerCopieDuRepos(garde: { readonly chemin: string; readonly source: string }): VerdictCopie;

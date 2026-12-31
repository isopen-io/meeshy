/**
 * Les types du module voisin — même motif que `gate-server.d.mts` et
 * `browser.d.mts` : trois runtimes consomment le `.mjs` (Vite, bun, node),
 * seul `tsc` lit ces déclarations.
 */
import type { Page } from '@playwright/test';

/**
 * Un cadre qui ÉCRÊTE — le rectangle d'un ancêtre en `overflow` non visible,
 * et les axes sur lesquels un GESTE ramène ce qui en sort. Un écrêteur qui ne
 * défile pas n'excuse rien : ce qu'il perd est perdu.
 */
export type Ecran = {
  readonly nom: string;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly defileX: boolean;
  readonly defileY: boolean;
};

/**
 * Le FAIT relevé dans la page — jamais un verdict. `declare` porte ce que
 * l'AUTEUR a déclaré (`inert`, `aria-hidden`, `hidden`, `visibility:hidden`),
 * jamais une déduction.
 */
export type FaitAtteinte = {
  readonly nom: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly toucher: 'lui-même' | 'un autre' | 'rien';
  readonly par: string;
  readonly declare: string | null;
  readonly ecrans: readonly Ecran[];
  readonly cadre: { readonly largeur: number; readonly hauteur: number };
};

/** Écarté, sous une raison ÉCRITE — jamais par un tableau vide. */
export type Ecarte = {
  readonly exclu: true;
  readonly nom: string;
  readonly raison: string;
};

/** Mesuré. `raison` vaut `atteint`, `volé` ou `hors viewport`. */
export type Mesure = {
  readonly exclu: false;
  readonly nom: string;
  readonly ok: boolean;
  readonly par: string;
  readonly hauteur: number;
  readonly raison: 'atteint' | 'volé' | 'hors viewport';
};

export declare function classerAtteinte(fait: FaitAtteinte): Ecarte | Mesure;

/**
 * Le sélecteur de CE QUI ENTRE — `dialog` et toute couche qui se déclare en
 * mouvement (`data-layer-motion`). Exporté pour être sous témoin : une règle
 * écrite pour un sélecteur ne couvre pas la propriété, et c'est ce qui a laissé
 * la seconde famille dehors (#24558).
 */
export declare const EN_MOUVEMENT: string;

/**
 * LE PRÉDICAT DU REPOS, tel qu'il part dans la page — il ne lit que des globales,
 * ce qui le rend jouable sur un `document` simulé. Exporté pour être sous témoin.
 */
export declare function pageAuRepos(selecteur: string): boolean;

/**
 * Attend que plus rien n'ENTRE — aucune animation FINIE en cours sur un `dialog`
 * ou une couche déclarée, et aucun fantôme de modale. Une animation INFINIE
 * (pulsation) est au repos : elle ne finira pas. `selecteur` restreint ce qui
 * compte comme en mouvement, pour un garde qui n'attend qu'une famille de couches.
 */
export declare function auRepos(
  page: Page,
  options?: { readonly selecteur?: string; readonly timeout?: number },
): Promise<void>;

/** Ce qu'un gate LIT des mesures — la forme qu'il lisait déjà, plus `raison`. */
export type Atteinte = Omit<Mesure, 'exclu'>;

export type ReleveAtteinte = {
  readonly controls: readonly Atteinte[];
  readonly texts: readonly Atteinte[];
  readonly exclus: readonly { readonly quoi: string; readonly nom: string; readonly raison: string }[];
};

/** Le décompte des écartés, groupé par raison — destiné au JOURNAL du gate. */
export declare function resumeExclusions(releve: ReleveAtteinte): string;

export declare function reachAtRest(
  page: Page,
  options: {
    /** Les contrôles à mesurer. */
    readonly controls: string;
    /** Les textes à mesurer. Absent ⇒ aucun. */
    readonly texts?: string;
    /**
     * Élargit la cible du toucher des TEXTES — et d'eux seuls — à l'ancêtre le
     * plus proche qui correspond : `check-notifications` juge qu'un texte de
     * rangée est atteint dès que le point retombe sur SA RANGÉE, pas sur le
     * `<span>` exact. Un contrôle se juge toujours sur lui-même.
     */
    readonly porteeTextes?: string;
  },
): Promise<ReleveAtteinte>;

/**
 * Le plancher de la loi des 44 pt, et la tolérance qui absorbe le bruit
 * sous-pixel de la boîte rendue (#18607). Exportés pour que la composition
 * `auRepos` + rect + tolérance vive à UN endroit (#24563).
 */
export declare const TAP_FLOOR: 44;
export declare const TOLERANCE_SOUS_PIXEL: 0.5;

/**
 * Les DEUX boîtes d'une cible. `rendue` est ce que le doigt touche — la boîte
 * transformée ; `miseEnPage` est `offsetHeight`, aveugle aux transformations.
 * La seconde ne décide rien : elle NOMME la cause quand la première est en
 * défaut.
 */
export type FaitCible = {
  readonly nom: string;
  readonly rendue: number;
  readonly miseEnPage: number;
  readonly plancher?: number;
};

export type VerdictCible = {
  readonly nom: string;
  readonly ok: boolean;
  readonly rendue: number;
  readonly miseEnPage: number;
  readonly raison: 'atteinte' | 'réduite par une transformation' | 'trop courte';
};

export declare function classerCible(fait: FaitCible): VerdictCible;

/**
 * Les cibles d'un sélecteur, mesurées APRÈS `auRepos` sur la boîte RENDUE.
 * Un sélecteur sans correspondance rend `[]` : le plancher de comptage reste
 * au gate.
 */
export declare function ciblesAuRepos(
  page: Page,
  selecteur: string,
  options?: { readonly plancher?: number },
): Promise<readonly VerdictCible[]>;

/** Ce qu'un gate met dans son message : la hauteur rendue, et la cause si défaut. */
export declare function resumeCibles(cibles: readonly VerdictCible[]): string;

/** Une puce relevée par un gate, dans sa boîte rendue. */
export type PuceRelevee = { readonly id: string; readonly label: string; readonly width: number; readonly height: number };

/** Les puces trop petites, dans l'ordre du relevé (#18606). */
export declare function pucesSousPlancher<Puce extends PuceRelevee>(chips: readonly Puce[], plancher?: number): readonly Puce[];

/** Quelle puce, à quelle hauteur × largeur ; « rangée instable » quand rien n'a pu être relevé. */
export declare function resumePucesSousPlancher(chips: readonly PuceRelevee[], plancher?: number): string;

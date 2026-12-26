/**
 * LE RYTHME DE LA RANGÉE PLATE — le site UNIQUE des cotes verticales d'une
 * rangée de message en Script et en Focal (#25144, décision porteur
 * 2026-12-20) : « Script = lecture dense, Focal = lecture aérée ».
 *
 * La densité était CALCULÉE par l'hôte de la liste (`readingMode == script`) et
 * transmise à la rangée, qui ne la lisait pas : les deux modes portaient le
 * même fil resserré (#24725, #24827). Elle est désormais LUE — par la rangée,
 * et par la géométrie d'élection du Focal qui en dépend (un bloc de contenu se
 * situe à `paddingVertical` + `groupTopPadding` du haut de sa cellule).
 *
 *   - `script` : les cotes du fil resserré, inchangées (2 / 4 / 2) ;
 *   - `focal`  : l'air d'avant le resserrement (3 / 8 / 3), tête de suite plus
 *     marquée — une suite se détache de la suivante sans rien ajouter à l'écran.
 *
 * Contrainte (gardée par les tests natifs) : `flagLineTuck` ne dépasse jamais
 * `paddingVertical` — la cible tactile de la ligne de drapeaux déborde dans les
 * marges verticales de la rangée, jamais au-delà.
 *
 * OÙ `flagLineTuck` S'APPLIQUE n'est pas encore dit par la loi (#26618) : seul le
 * web le LIT — il ajoute la cote à l'air AU-DESSUS de la ligne de drapeaux
 * (`paddingVertical + flagLineTuck` : 4 px en Script, ce que valait son ancien
 * `pt-1`, et 6 px en Focal). iOS et Android le portent sans le lire : leur écart
 * au-dessus de la ligne vaut `paddingVertical`, et leur marge basse reste entière
 * quelle que soit la ligne qui ferme la rangée. Aucune plateforme ne rend la cote
 * à la marge basse : Script y perdrait 2 dp que le fil d'avant #25144 avait.
 *
 * Miroirs — toute évolution touche les TROIS plateformes :
 *   - iOS : `FocalMetrics.Rhythm` (`apps/ios/Meeshy/Features/Focal/Core/FocalMetrics.swift`),
 *     lu par `FocalRow` (`input.density`) et `FocalScrollPerspective` ;
 *   - Android : `FocalRowRhythm` (`:core:model`, `reading/focal/`), lu par `FocalFlatRow` ;
 *   - web : `rowRhythmOf` (`apps/web/src/lib/reading-mode/metrics.ts`).
 * Vecteurs communs : `fixtures/reading-modes/row-rhythm.vectors.json`.
 */

export type RowDensity = 'script' | 'focal';

export type RowRhythm = {
  /** Marge haute ET basse de la rangée — elle joue deux fois entre deux rangées d'une suite. */
  readonly paddingVertical: number;
  /** Respiration ajoutée en tête de suite (premier message d'un auteur). */
  readonly groupTopPadding: number;
  /** Ce que la ligne de drapeaux rend à la rangée : son dessin est plus petit que sa cible. */
  readonly flagLineTuck: number;
};

export const ROW_RHYTHM: Readonly<Record<RowDensity, RowRhythm>> = {
  script: { paddingVertical: 2, groupTopPadding: 4, flagLineTuck: 2 },
  focal: { paddingVertical: 3, groupTopPadding: 8, flagLineTuck: 3 },
};

export const rowRhythm = (density: RowDensity): RowRhythm => ROW_RHYTHM[density];

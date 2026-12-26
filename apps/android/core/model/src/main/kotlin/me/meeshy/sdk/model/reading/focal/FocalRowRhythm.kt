package me.meeshy.sdk.model.reading.focal

import me.meeshy.sdk.model.reading.mode.ConversationReadingMode

/**
 * La densité de la rangée plate (#25144, décision porteur 2026-12-20) : Script est la lecture DENSE, Focal la
 * lecture AÉRÉE. [wire] est le mot des vecteurs communs (`row-rhythm.vectors.json`).
 */
enum class FocalRowDensity(val wire: String) {
    SCRIPT("script"),
    FOCAL("focal"),
    ;

    companion object {
        fun fromWire(raw: String?): FocalRowDensity? = entries.firstOrNull { it.wire == raw }

        /**
         * La densité d'un mode rendu en rangée plate : Focal est le seul aéré. Tout autre mode — Script, et le
         * mode inconnu d'un fil dont le contrôleur est absent — garde le fil resserré, le rendu historique.
         */
        fun of(mode: ConversationReadingMode?): FocalRowDensity =
            if (mode == ConversationReadingMode.FOCAL) FOCAL else SCRIPT
    }
}

/**
 * LE RYTHME VERTICAL DE LA RANGÉE PLATE — le miroir Kotlin de `row-rhythm.ts` (`packages/shared/utils/`), le site
 * UNIQUE des cotes verticales d'une rangée en Script et en Focal (#25144). Vecteurs communs :
 * `fixtures/reading-modes/row-rhythm.vectors.json`, rejoués par `FocalRowRhythmVectorsTest`.
 *
 * La densité était CALCULÉE par l'hôte de la liste et transmise à la rangée, qui ne la lisait pas : les deux
 * modes portaient le même fil resserré (#24725, #24827). Elle est désormais LUE — par la rangée plate
 * (`FocalFlatRow`) et par la géométrie d'élection du Focal (`FocalScrollPerspective`), qui en dépend : un bloc de
 * contenu se situe à [paddingVertical] plus [groupTopPadding] du haut de sa cellule.
 *
 *  - [script] : les cotes du fil resserré, inchangées (`FocalMetrics.Row`, 2 / 4 / 2) ;
 *  - [focal] : l'air d'avant le resserrement (3 / 8 / 3), tête de suite plus marquée.
 *
 * Contrainte (gardée par `FocalRowRhythmVectorsTest`) : [flagLineTuck] ne dépasse jamais [paddingVertical].
 *
 * **Android ne lit PAS [flagLineTuck]**, comme iOS : l'écart entre deux blocs d'une rangée vaut [paddingVertical], ligne
 * de drapeaux comprise, et la marge basse reste entière, la rangée fût-elle fermée par sa ligne de drapeaux — Script
 * garde ainsi exactement la géométrie d'avant #25144. Seul le web ajoute la cote à l'air au-dessus de cette ligne ; leur
 * accord est #26618.
 */
data class FocalRowRhythm(
    /** Marge haute ET basse de la rangée — elle joue deux fois entre deux rangées d'une suite, et sépare les blocs d'une rangée. */
    val paddingVertical: Double,
    /** Respiration ajoutée en tête de suite (premier message d'un auteur). */
    val groupTopPadding: Double,
    /** Porté par la loi pour le web, qui la lit (air au-dessus de la ligne de drapeaux) ; aucun lecteur natif (#26618). */
    val flagLineTuck: Double,
) {

    /** L'air posé AU-DESSUS d'une rangée : la respiration de tête de suite, jamais sur un avis (qui n'est pas une prise de parole). */
    fun headBreathing(isFirstInGroup: Boolean, isSystem: Boolean): Double =
        if (isFirstInGroup && !isSystem) groupTopPadding else 0.0

    companion object {
        /** Le fil resserré : les cotes denses de [FocalMetrics.Row], l'unique source de leurs nombres côté Android. */
        val script: FocalRowRhythm = FocalRowRhythm(
            paddingVertical = FocalMetrics.Row.PADDING_VERTICAL,
            groupTopPadding = FocalMetrics.Row.GROUP_TOP_PADDING,
            flagLineTuck = FocalMetrics.Row.FLAG_LINE_TUCK,
        )

        /** L'air d'avant le resserrement : les cotes aérées de [FocalMetrics.AiredRow]. */
        val focal: FocalRowRhythm = FocalRowRhythm(
            paddingVertical = FocalMetrics.AiredRow.PADDING_VERTICAL,
            groupTopPadding = FocalMetrics.AiredRow.GROUP_TOP_PADDING,
            flagLineTuck = FocalMetrics.AiredRow.FLAG_LINE_TUCK,
        )

        fun of(density: FocalRowDensity): FocalRowRhythm = when (density) {
            FocalRowDensity.SCRIPT -> script
            FocalRowDensity.FOCAL -> focal
        }
    }
}

/**
 * Le repère propre de MES messages en rangée plate (#25144) : un liseré vertical de [WIDTH] au bord d'attaque de la
 * rangée, à la couleur d'accent de la conversation, continu sur toute la suite. Décoratif : il ne dit rien à la voix.
 */
object FocalOwnStripe {

    /** La largeur du liseré, en dp — celle du filet d'une citation. */
    const val WIDTH: Double = FocalMetrics.Quote.RAIL_WIDTH

    /** Seule une PRISE DE PAROLE du lecteur le porte : un avis système (même celui qui le concerne) n'est la voix de personne. */
    fun carries(isOutgoing: Boolean, isSystem: Boolean): Boolean = isOutgoing && !isSystem
}

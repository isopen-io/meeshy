package me.meeshy.sdk.model.composer

import kotlin.math.roundToInt

/**
 * La densité de la Galerie (#25161, iOS `RecentMediaDensity`) : de 1 à 8 images par rangée, au bouton comme au pincement.
 * « Plus d'images » ajoute une colonne, « Moins d'images » en retire une.
 */
object RecentMediaDensity {
    const val STANDARD: Int = 4
    private val RANGE = 1..8
    private const val CIRCLE_SHARE = 0.55f
    private const val CIRCLE_MAX = 44f

    fun clamped(columns: Int): Int = columns.coerceIn(RANGE)

    /** La valeur gardée : `0`, jamais réglée, rend la densité d'origine. */
    fun stored(raw: Int): Int = if (raw == 0) STANDARD else clamped(raw)

    fun more(columns: Int): Int = clamped(columns + 1)

    fun fewer(columns: Int): Int = clamped(columns - 1)

    fun offersMore(columns: Int): Boolean = columns < RANGE.last

    fun offersFewer(columns: Int): Boolean = columns > RANGE.first

    fun offersStandard(columns: Int): Boolean = columns != STANDARD

    /** Écarter les doigts de deux divise les colonnes par deux ; revenu à l'échelle de départ, rien n'a changé. */
    fun columns(base: Int, scale: Float): Int =
        if (scale > 0f && scale.isFinite()) clamped((base / scale).roundToInt()) else clamped(base)

    /** À une image par rangée, une vidéo porte ses contrôles de lecture. */
    fun servesVideoControls(columns: Int, isVideo: Boolean): Boolean = columns == 1 && isVideo

    /** La cible du cercle : 44 dès que la tuile le permet, jamais plus de 55 % de son côté — le corps reste à toucher. */
    fun circleTarget(cell: Float): Float = minOf(CIRCLE_MAX, cell.coerceAtLeast(0f) * CIRCLE_SHARE)
}

/** Quand la bande de la Galerie paraît (#25161, iOS `RecentMediaBandLaw`) : en sélection, ou le panneau agrandi. */
object RecentMediaBandLaw {
    fun shows(selectionActive: Boolean, expanded: Boolean): Boolean = selectionActive || expanded
}

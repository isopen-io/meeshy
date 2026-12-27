package me.meeshy.sdk.model.reading.focal

import kotlin.math.max

/** Une case de la grille : [x] et [y] depuis le coin haut-gauche de la grille, en points CSS (= points iOS = dp). */
data class MediaGridCell(val x: Double, val y: Double, val width: Double, val height: Double)

/** La grille dressée : sa [height] totale et une case par pièce retenue (quatre au plus), dans l'ordre des pièces. */
data class MediaGridFrame(val height: Double, val cells: List<MediaGridCell>)

/**
 * LA GRILLE DE MÉDIAS D'UNE BULLE — le miroir Kotlin de `media-grid.ts` (`packages/shared/utils/`), le site UNIQUE de sa
 * géométrie (#25144, décision porteur 2026-12-20) : « les grilles de médias suivent les ratios de leurs pièces ».
 * Vecteurs communs : `fixtures/reading-modes/media-grid.vectors.json`, rejoués par `MediaGridVectorsTest`.
 *
 * L'ancienne loi posait des HAUTEURS FIXES (180 pour deux pièces, 240 pour trois et quatre) et, sur Android, des cases
 * carrées : un portrait 9:16 y était rogné en paysage, un panorama en carré. Chaque pièce garde désormais le RAPPORT de
 * son média (largeur ÷ hauteur), borné entre [RATIO_MIN] et [RATIO_MAX] — au-delà, un média n'est plus une vignette
 * mais une bande — et [FALLBACK_RATIO] quand il est inconnu. Les cases remplissent leur cadre (rognage minimal : le cadre
 * épouse déjà le média).
 *
 *  - 2 pièces : une rangée JUSTIFIÉE — hauteur commune `(largeur utile) ÷ (r0 + r1)`, largeurs au prorata des rapports,
 *    jamais plus basse que 0,3 × largeur (deux paysages 4/3 se posent côte à côte SANS rognage) ;
 *  - 3 pièces : un héros à gauche (60 % de la largeur utile) dont la hauteur suit son rapport (au moins 0,55 × largeur),
 *    deux cases empilées à droite ;
 *  - 4 pièces et plus : deux rangées justifiées de deux, chacune entre 0,3 et 0,5 × largeur (le même plancher qu'une
 *    paire ; le plafond évite une bulle de quatre portraits haute de deux écrans). Au-delà de quatre, seules les quatre
 *    premières comptent : le « +N » appartient à l'appelant.
 *
 * Une seule pièce, aucune, ou une largeur nulle : `null` — le solo a ses propres lois (`FocalMediaGridLayout.soloImageSlot`,
 * `soloVideoSlot`), il ne se range pas dans une grille. Fonction PURE : aucun arrondi, la plateforme arrondit au pixel
 * qu'elle peint, jamais avant. Seul l'interstice est absolu : les hauteurs plancher et plafond sont des parts de la
 * largeur, si bien que la loi se pose en points comme en pixels.
 */
object MediaGridLayout {

    /** L'interstice entre deux cases, en points. */
    const val SPACING: Double = 2.0

    /** Le rapport d'un média dont les dimensions sont inconnues : celui d'une photo d'appareil. */
    const val FALLBACK_RATIO: Double = 4.0 / 3.0

    const val RATIO_MIN: Double = 0.6
    const val RATIO_MAX: Double = 1.8

    /** Au-delà, les pièces ne se dessinent plus dans la grille (le « +N » est à l'appelant). */
    const val MAX_CELLS: Int = 4

    /** Une rangée n'est jamais plus basse : en dessous, une vignette devient une bande. */
    private const val ROW_MIN_HEIGHT = 0.3
    private const val HERO_SHARE = 0.6
    private const val HERO_MIN_HEIGHT = 0.55
    private const val QUAD_ROW_MAX_HEIGHT = 0.5

    /** Le rapport (largeur ÷ hauteur) que disent des dimensions servies ; `null` quand l'une manque ou n'est pas positive. */
    fun ratioOf(width: Int?, height: Int?): Double? =
        if (width != null && height != null && width > 0 && height > 0) width.toDouble() / height else null

    /** Le rapport retenu pour une pièce : celui du média, borné ; [FALLBACK_RATIO] s'il est inconnu, nul, négatif ou non fini. */
    fun ratio(raw: Double?): Double =
        (raw?.takeIf { it.isFinite() && it > 0.0 } ?: FALLBACK_RATIO).coerceIn(RATIO_MIN, RATIO_MAX)

    /**
     * La grille d'une bulle de 2 pièces ou plus, aux [ratios] de ses pièces (largeur ÷ hauteur, `null` / nul / négatif =
     * inconnu), dans [width] et séparée de [spacing] ; `null` sinon (le solo a ses lois).
     */
    fun of(width: Double, ratios: List<Double?>, spacing: Double = SPACING): MediaGridFrame? {
        if (!(width > 0.0) || ratios.size < 2) return null
        val kept = ratios.take(MAX_CELLS).map(::ratio)
        return when (kept.size) {
            2 -> pair(kept, width, spacing)
            3 -> hero(kept, width, spacing)
            else -> quad(kept, width, spacing)
        }
    }

    private class Row(val height: Double, val first: Double, val second: Double)

    /** Deux pièces sur une rangée : hauteur commune, largeurs au prorata des rapports. */
    private fun justifiedRow(first: Double, second: Double, width: Double, spacing: Double, maxHeightShare: Double): Row {
        val usable = width - spacing
        val firstWidth = usable * first / (first + second)
        return Row(
            height = (usable / (first + second)).coerceIn(ROW_MIN_HEIGHT * width, maxHeightShare * width),
            first = firstWidth,
            second = usable - firstWidth,
        )
    }

    private fun pair(ratios: List<Double>, width: Double, spacing: Double): MediaGridFrame {
        val row = justifiedRow(ratios[0], ratios[1], width, spacing, maxHeightShare = Double.POSITIVE_INFINITY)
        return MediaGridFrame(
            height = row.height,
            cells = listOf(
                MediaGridCell(0.0, 0.0, row.first, row.height),
                MediaGridCell(row.first + spacing, 0.0, row.second, row.height),
            ),
        )
    }

    private fun hero(ratios: List<Double>, width: Double, spacing: Double): MediaGridFrame {
        val usable = width - spacing
        val heroWidth = usable * HERO_SHARE
        val height = max(heroWidth / ratios[0], HERO_MIN_HEIGHT * width)
        val cellHeight = (height - spacing) / 2
        val columnX = heroWidth + spacing
        return MediaGridFrame(
            height = height,
            cells = listOf(
                MediaGridCell(0.0, 0.0, heroWidth, height),
                MediaGridCell(columnX, 0.0, usable - heroWidth, cellHeight),
                MediaGridCell(columnX, cellHeight + spacing, usable - heroWidth, cellHeight),
            ),
        )
    }

    private fun quad(ratios: List<Double>, width: Double, spacing: Double): MediaGridFrame {
        val top = justifiedRow(ratios[0], ratios[1], width, spacing, QUAD_ROW_MAX_HEIGHT)
        val bottom = justifiedRow(ratios[2], ratios[3], width, spacing, QUAD_ROW_MAX_HEIGHT)
        val bottomY = top.height + spacing
        return MediaGridFrame(
            height = bottomY + bottom.height,
            cells = listOf(
                MediaGridCell(0.0, 0.0, top.first, top.height),
                MediaGridCell(top.first + spacing, 0.0, top.second, top.height),
                MediaGridCell(0.0, bottomY, bottom.first, bottom.height),
                MediaGridCell(bottom.first + spacing, bottomY, bottom.second, bottom.height),
            ),
        )
    }
}

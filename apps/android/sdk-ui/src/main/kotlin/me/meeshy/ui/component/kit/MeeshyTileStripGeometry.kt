package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import kotlin.math.ceil
import kotlin.math.floor
import me.meeshy.ui.theme.MeeshyControlSize

/** Le cadre d'une vignette, en dp. */
@Immutable
public data class MeeshyTileFrame(val x: Float, val y: Float, val width: Float, val height: Float)

/**
 * **La géométrie d'une bande**, en distances dp depuis le début de la bande (à gauche en LTR, à droite en RTL). Pure :
 * l'hôte qui peint UNE surface sous les vignettes visibles (`underlay`) la lit, et la bande s'en sert pour dire quelle plage
 * se voit. [offset] et [viewport] disent ce que la bande montre en ce moment (nuls tant qu'on ne mesure pas). Miroir de
 * `MeeshyTileStripGeometry` (iOS), mêmes vecteurs.
 */
@Immutable
public data class MeeshyTileStripGeometry(
    val tileWidth: Float,
    val tileHeight: Float,
    val spacing: Float,
    val inset: Float,
    val count: Int,
    val offset: Float = 0f,
    val viewport: Float = 0f,
) {
    /** La distance d'une vignette à la suivante. */
    public val pitch: Float get() = tileWidth + spacing

    /** La largeur du contenu : la marge des deux côtés, aucun écart de fin. */
    public val contentWidth: Float get() = if (count > 0) inset * 2f + count * pitch - spacing else 0f

    /** Le cadre d'une vignette dans le contenu. */
    public fun frame(index: Int): MeeshyTileFrame = MeeshyTileFrame(inset + index * pitch, 0f, tileWidth, tileHeight)

    /** Le cadre d'une vignette dans la zone visible : le même, décalé du défilement. */
    public fun viewportFrame(index: Int): MeeshyTileFrame = frame(index).let { it.copy(x = it.x - offset) }

    /** Les vignettes dont un pixel se voit, pour un défilement [offset] sur [viewport] dp. Une vignette qui touche juste le bord ne se voit pas. */
    public fun visibleRange(offset: Float, viewport: Float): IntRange? {
        if (count <= 0 || viewport <= 0f || pitch <= 0f) return null
        val first = maxOf(0, floor((offset - inset - tileWidth) / pitch).toInt() + 1)
        val last = minOf(count - 1, ceil((offset + viewport - inset) / pitch).toInt() - 1)
        return if (first <= last) first..last else null
    }

    /** Ce que la bande montre en ce moment. */
    public val visibleRange: IntRange? get() = visibleRange(offset, viewport)

    /** La même géométrie, lue à un autre défilement. */
    public fun scrolled(to: Float, viewport: Float): MeeshyTileStripGeometry = copy(offset = to, viewport = viewport)

    public companion object {
        /** La cellule d'une grille : des colonnes égales, aux proportions de la vignette (largeur, hauteur). */
        public fun gridCell(width: Float, columns: Int, spacing: Float, tileWidth: Float, tileHeight: Float): Pair<Float, Float> {
            if (columns <= 0 || tileWidth <= 0f) return 0f to 0f
            val cellWidth = (width - (columns - 1) * spacing) / columns
            return cellWidth to cellWidth * tileHeight / tileWidth
        }

        /** La cible tactile d'une vignette : au moins 48 dp dans chaque sens, sans rien changer à ce que l'aperçu dessine. */
        public fun target(width: Float, height: Float): Pair<Float, Float> {
            val floor = MeeshyControlSize.minTouchTarget.value
            return maxOf(width, floor) to maxOf(height, floor)
        }
    }
}

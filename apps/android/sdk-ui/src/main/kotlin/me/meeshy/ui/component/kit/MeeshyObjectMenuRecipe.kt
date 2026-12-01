package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import kotlin.math.max
import kotlin.math.min

/**
 * **Les mesures du menu d'objet** (K18), à UN endroit. Les jetons du design system (rayon, retrait, écart, glyphe,
 * couleurs) se lisent là où ils servent ; seul ce que la planche mesure sans jeton s'écrit ici. Les vecteurs de parité
 * (`K18-MeeshyObjectMenu.vectors.json`) la fixent pour iOS, Android et le web. Les mesures sont en dp.
 *
 * La ligne mesure 48 dp, la cible tactile d'Android (46 sur la planche et sur iOS) : la hauteur estimée de la première
 * pose en dépend. Pendant iOS : `MeeshyObjectMenuRecipe`.
 */
public object MeeshyObjectMenuRecipe {
    public const val WIDTH: Float = 236f

    /** Aux grandes polices la largeur monte jusque-là, sans dépasser l'écran moins deux marges. */
    public const val MAXIMUM_WIDTH: Float = 320f
    public const val ROW_HEIGHT: Float = 48f

    /** La hauteur ESTIMÉE d'un en-tête, avant la mesure. */
    public const val HEADER_HEIGHT: Float = 32f

    /** Le bord de fin du menu dépasse celui de sa référence de ce qu'il faut pour reposer sur l'épaule du (…). */
    public const val END_OVERHANG: Float = 11f
    public const val DIVIDER_OPACITY: Float = 0.12f
    public const val ENTER_SCALE: Float = 0.92f
    public const val ENTER_MILLISECONDS: Int = 200
    public const val EXIT_MILLISECONDS: Int = 150
    public const val REDUCED_MILLISECONDS: Int = 150

    /** L'écart du menu à sa référence : `MeeshySpacing.smPlus`. */
    public const val ANCHOR_GAP: Float = 10f

    /** La marge d'écran : `MeeshySpacing.md`. */
    public const val MARGIN: Float = 12f

    /** Au-delà de ce facteur de police, le menu prend la grande largeur. */
    public const val ACCESSIBILITY_FONT_SCALE: Float = 1.5f

    public fun isAccessibilitySize(fontScale: Float): Boolean = fontScale >= ACCESSIBILITY_FONT_SCALE

    public fun width(isAccessibilitySize: Boolean): Float = if (isAccessibilitySize) MAXIMUM_WIDTH else WIDTH

    /** La hauteur de la première pose : l'en-tête et [rowCount] lignes. Aucune ligne, aucun menu, donc aucune hauteur. */
    public fun estimatedHeight(rowCount: Int, hasHeader: Boolean): Float {
        if (rowCount <= 0) return 0f
        return rowCount * ROW_HEIGHT + if (hasHeader) HEADER_HEIGHT else 0f
    }
}

/**
 * **Le mouvement d'entrée et de sortie** : échelle depuis l'ancre avec fondu, 200 ms à l'entrée, 150 ms à la sortie.
 * « Réduire les animations » : fondu seul de 150 ms, sans échelle. Pendant iOS : `MeeshyObjectMenuMotion`, qui entre par
 * un ressort là où Android et le web comptent 200 ms.
 */
@Immutable
public data class MeeshyObjectMenuMotion(
    public val scale: Float,
    public val enterMilliseconds: Int,
    public val exitMilliseconds: Int,
    public val isReduced: Boolean,
) {
    public companion object {
        public fun resolve(reduceMotion: Boolean): MeeshyObjectMenuMotion = MeeshyObjectMenuMotion(
            scale = if (reduceMotion) 1f else MeeshyObjectMenuRecipe.ENTER_SCALE,
            enterMilliseconds = if (reduceMotion) MeeshyObjectMenuRecipe.REDUCED_MILLISECONDS else MeeshyObjectMenuRecipe.ENTER_MILLISECONDS,
            exitMilliseconds = if (reduceMotion) MeeshyObjectMenuRecipe.REDUCED_MILLISECONDS else MeeshyObjectMenuRecipe.EXIT_MILLISECONDS,
            isReduced = reduceMotion,
        )
    }
}

/**
 * **L'ordre des lignes** : les titres vides et les `id` en double sont retirés (la première occurrence d'un `id` reste),
 * les lignes normales gardent l'ordre reçu, PUIS viennent les destructives dans l'ordre reçu. La ligne destructive est
 * derrière les autres sans que l'appelant ait à y penser. Pendant iOS : `MeeshyObjectMenuOrder`.
 */
public object MeeshyObjectMenuOrder {
    public fun resolve(items: List<MeeshyObjectMenuItem>): List<MeeshyObjectMenuItem> {
        val seen = HashSet<String>()
        val kept = items.filter { it.title.isNotBlank() }.filter { seen.add(it.id) }
        val (destructive, normal) = kept.partition { it.role == MeeshyObjectMenuRole.Destructive }
        return normal + destructive
    }
}

/**
 * **Ce que le menu montre autour de ses lignes** (loi 13) : rien sans ligne (et la fermeture est demandée), pas d'en-tête
 * sans titre, un filet ENTRE deux lignes seulement, un voile seulement sur demande. Pendant iOS : `MeeshyObjectMenuChrome`.
 */
@Immutable
public data class MeeshyObjectMenuChrome(
    public val showsMenu: Boolean,
    public val showsHeader: Boolean,
    public val showsScrim: Boolean,
    public val dividerCount: Int,
    public val requestsDismiss: Boolean,
) {
    public companion object {
        public fun resolve(rowCount: Int, header: String?, backdrop: MeeshyObjectMenuBackdrop): MeeshyObjectMenuChrome {
            val hasRows = rowCount > 0
            val hasHeader = !header.isNullOrBlank()
            return MeeshyObjectMenuChrome(
                showsMenu = hasRows,
                showsHeader = hasRows && hasHeader,
                showsScrim = hasRows && backdrop == MeeshyObjectMenuBackdrop.Dim,
                dividerCount = max(0, rowCount - 1),
                requestsDismiss = !hasRows,
            )
        }
    }
}

/**
 * **Quand le menu se ferme sans que personne l'ait demandé** : sa liste est vide (loi 13), ou son ancre DISPARAÎT (objet
 * retiré, pilule rangée). Une ancre qui n'est pas ENCORE publiée (première image, avant que la pose remonte) n'est pas
 * une ancre disparue : le menu attend, il ne se ferme pas. Pendant iOS : `MeeshyObjectMenuDismissal`.
 */
public object MeeshyObjectMenuDismissal {
    public fun isEmpty(isPresented: Boolean, rowCount: Int): Boolean = isPresented && rowCount == 0

    public fun anchorLost(isPresented: Boolean, hadAnchor: Boolean, hasAnchor: Boolean): Boolean =
        isPresented && hadAnchor && !hasAnchor

    /**
     * Échap ferme le menu OUVERT, au relâché de la touche (le site partagé `dismissOnEscape` fait de même) ; tout autre
     * événement passe. Pendant iOS : `dismissOnEscape`, posé sur le menu.
     */
    public fun escapes(isPresented: Boolean, key: Key, type: KeyEventType): Boolean =
        isPresented && key == Key.Escape && type == KeyEventType.KeyUp
}

/**
 * **Le choix d'une ligne**, dans son ordre : le retour haptique, la fermeture, PUIS l'`id` remis à l'hôte, une fois
 * chacun. Pendant iOS : `MeeshyObjectMenuChoice`.
 */
public object MeeshyObjectMenuChoice {
    public fun commit(
        id: String,
        haptic: MeeshyObjectMenuHaptic,
        playHaptic: () -> Unit,
        dismiss: () -> Unit,
        select: (String) -> Unit,
    ) {
        if (haptic == MeeshyObjectMenuHaptic.Light) playHaptic()
        dismiss()
        select(id)
    }
}

/** Les marges de la zone sûre, en dp. */
@Immutable
public data class MeeshyObjectMenuInsets(
    public val top: Float,
    public val left: Float,
    public val bottom: Float,
    public val right: Float,
) {
    public companion object {
        public val Zero: MeeshyObjectMenuInsets = MeeshyObjectMenuInsets(0f, 0f, 0f, 0f)

        /**
         * Ce que la zone sûre de la FENÊTRE retient d'un hôte qui n'en est pas le plein écran : un bord de l'hôte qui ne
         * touche pas le bord de la fenêtre n'en retient que ce qui dépasse la distance qui l'en sépare.
         */
        public fun within(safe: MeeshyObjectMenuInsets, host: Rect, window: Size): MeeshyObjectMenuInsets =
            MeeshyObjectMenuInsets(
                top = max(0f, safe.top - host.top),
                left = max(0f, safe.left - host.left),
                bottom = max(0f, safe.bottom - (window.height - host.bottom)),
                right = max(0f, safe.right - (window.width - host.right)),
            )
    }
}

/**
 * **Où le menu se pose**, en valeurs : le cadre, le bord retenu, l'origine de l'échelle d'entrée (le contrôle projeté sur
 * le bord du menu qui le regarde, 0…1) et si la colonne défile. Pendant iOS : `MeeshyObjectMenuPlacement`.
 *
 * - Largeur : celle demandée, au plus le conteneur moins deux marges.
 * - Vertical : au bord préféré à [MeeshyObjectMenuRecipe.ANCHOR_GAP] de la référence (la surface, sinon le contrôle) s'il
 *   tient entre les marges et la zone sûre, sinon de l'autre bord, sinon dans la place du bord le plus libre, où la
 *   colonne défile ; à moins d'une ligne de place, rabattu dans les marges.
 * - Horizontal : [MeeshyObjectMenuAlignment.End] pose le bord de fin du menu à [MeeshyObjectMenuRecipe.END_OVERHANG]
 *   au-delà de celui de la référence (en miroir en RTL), [MeeshyObjectMenuAlignment.Center] le centre sur le contrôle ;
 *   dans les deux cas rabattu dans les marges.
 */
@Immutable
public data class MeeshyObjectMenuPlacement(
    public val frame: Rect,
    public val edge: MeeshyObjectMenuEdge,
    public val origin: Offset,
    public val scrolls: Boolean,
) {
    public companion object {
        @Suppress("LongParameterList")
        public fun resolve(
            control: Rect,
            menu: Size,
            container: Size,
            surface: Rect? = null,
            insets: MeeshyObjectMenuInsets = MeeshyObjectMenuInsets.Zero,
            preferredEdge: MeeshyObjectMenuEdge = MeeshyObjectMenuEdge.Above,
            alignment: MeeshyObjectMenuAlignment = MeeshyObjectMenuAlignment.End,
            isRightToLeft: Boolean = false,
        ): MeeshyObjectMenuPlacement {
            val margin = MeeshyObjectMenuRecipe.MARGIN
            val xBounds = Bounds(insets.left + margin, container.width - insets.right - margin)
            val yBounds = Bounds(insets.top + margin, container.height - insets.bottom - margin)
            val reference = surface ?: control
            val width = min(max(0f, menu.width), xBounds.span)
            val vertical = Vertical.resolve(reference, max(0f, menu.height), yBounds, preferredEdge)
            val x = horizontal(control, reference, width, xBounds, alignment, isRightToLeft)
            val originX = if (width > 0f) ((control.center.x - x) / width).coerceIn(0f, 1f) else 0.5f
            return MeeshyObjectMenuPlacement(
                frame = Rect(x, vertical.y, x + width, vertical.y + vertical.height),
                edge = vertical.edge,
                origin = Offset(originX, if (vertical.edge == MeeshyObjectMenuEdge.Above) 1f else 0f),
                scrolls = vertical.scrolls,
            )
        }

        private class Bounds(val min: Float, val max: Float) {
            val span: Float get() = max(0f, max - min)
        }

        private class Vertical(val y: Float, val height: Float, val edge: MeeshyObjectMenuEdge, val scrolls: Boolean) {
            companion object {
                fun resolve(reference: Rect, height: Float, bounds: Bounds, preferred: MeeshyObjectMenuEdge): Vertical {
                    val gap = MeeshyObjectMenuRecipe.ANCHOR_GAP
                    val roomAbove = reference.top - gap - bounds.min
                    val roomBelow = bounds.max - (reference.bottom + gap)
                    val other = if (preferred == MeeshyObjectMenuEdge.Above) MeeshyObjectMenuEdge.Below else MeeshyObjectMenuEdge.Above
                    fun room(edge: MeeshyObjectMenuEdge): Float = if (edge == MeeshyObjectMenuEdge.Above) roomAbove else roomBelow
                    val edge = when {
                        room(preferred) >= height -> preferred
                        room(other) >= height -> other
                        room(other) > room(preferred) -> other
                        else -> preferred
                    }
                    val free = max(0f, room(edge))
                    val isAbove = edge == MeeshyObjectMenuEdge.Above
                    val top = if (isAbove) reference.top - gap - height else reference.bottom + gap
                    return when {
                        free >= height -> Vertical(top, height, edge, scrolls = false)
                        free >= MeeshyObjectMenuRecipe.ROW_HEIGHT ->
                            Vertical(if (isAbove) bounds.min else reference.bottom + gap, free, edge, scrolls = true)
                        else -> {
                            val folded = min(height, bounds.span)
                            val foldedTop = if (isAbove) reference.top - gap - folded else reference.bottom + gap
                            val y = foldedTop.coerceAtLeast(bounds.min).coerceAtMost(max(bounds.min, bounds.max - folded))
                            Vertical(y, folded, edge, scrolls = folded < height)
                        }
                    }
                }
            }
        }

        private fun horizontal(
            control: Rect,
            reference: Rect,
            width: Float,
            bounds: Bounds,
            alignment: MeeshyObjectMenuAlignment,
            isRightToLeft: Boolean,
        ): Float {
            val overhang = MeeshyObjectMenuRecipe.END_OVERHANG
            val desired = when (alignment) {
                MeeshyObjectMenuAlignment.Center -> control.center.x - width / 2f
                MeeshyObjectMenuAlignment.End -> if (isRightToLeft) reference.left - overhang else reference.right + overhang - width
            }
            return desired.coerceAtLeast(bounds.min).coerceAtMost(max(bounds.min, bounds.max - width))
        }
    }
}

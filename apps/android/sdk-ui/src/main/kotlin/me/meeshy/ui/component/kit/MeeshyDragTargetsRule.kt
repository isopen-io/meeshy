package me.meeshy.ui.component.kit

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import kotlin.math.hypot
import me.meeshy.ui.theme.MeeshySpacing

/**
 * La loi PURE des cibles : où se posent les disques, et quelle cible le doigt survole. Elle ne connaît que des rectangles,
 * un point et des rayons. Toutes les mesures sont en pixels ; [density] convertit les dp de la recette. Miroir de
 * `MeeshyDragTargetsRule` (iOS), mêmes vecteurs.
 */
public object MeeshyDragTargetsRule {

    /**
     * Où se posent les centres des disques, dans l'espace de la vue.
     *
     * - la duplication s'aligne sur le bord haut de [topSlot] et son milieu horizontal ; sans emplacement, à
     *   `MeeshySpacing.lg` du bord sûr haut ;
     * - la poubelle se centre dans [bottomSlot] ; sans emplacement, à `MeeshySpacing.lg` du bord sûr bas, sur le milieu de la vue ;
     * - un emplacement dont une mesure n'est pas finie est tenu pour absent ;
     * - une cible non offerte n'a pas de centre.
     */
    public fun centers(
        size: Size,
        safeTop: Float,
        safeBottom: Float,
        topSlot: Rect?,
        bottomSlot: Rect?,
        offered: Set<MeeshyDragTarget>,
        density: Float = 1f,
    ): Map<MeeshyDragTarget, Offset> {
        val radius = MeeshyDragTargetsRecipe.DIAMETER_DP / 2f * density
        val margin = MeeshySpacing.lg.value * density
        return buildMap {
            if (MeeshyDragTarget.Duplicate in offered) {
                val slot = usable(topSlot)
                put(
                    MeeshyDragTarget.Duplicate,
                    Offset(slot?.center?.x ?: (size.width / 2f), (slot?.top ?: (safeTop + margin)) + radius),
                )
            }
            if (MeeshyDragTarget.Remove in offered) {
                val slot = usable(bottomSlot)
                put(
                    MeeshyDragTarget.Remove,
                    Offset(slot?.center?.x ?: (size.width / 2f), slot?.center?.y ?: (size.height - safeBottom - margin - radius)),
                )
            }
        }
    }

    /** Les cibles offertes : une cible existe si et seulement si l'hôte passe son rappel, jamais grisée. */
    public fun offered(duplicate: Boolean, remove: Boolean): Set<MeeshyDragTarget> = buildSet {
        if (duplicate) add(MeeshyDragTarget.Duplicate)
        if (remove) add(MeeshyDragTarget.Remove)
    }

    /**
     * La cible survolée. Entrée à [MeeshyDragTargetsRecipe.CAPTURE_RADIUS_DP] ou moins du centre, sortie au-delà de
     * [MeeshyDragTargetsRecipe.RELEASE_RADIUS_DP] : entre les deux, la cible déjà survolée est tenue (aucun battement à la
     * frontière). Un point non fini ne survole rien.
     */
    public fun hovered(
        finger: Offset,
        centers: Map<MeeshyDragTarget, Offset>,
        previous: MeeshyDragTarget?,
        density: Float = 1f,
    ): MeeshyDragTarget? {
        if (!finger.x.isFinite() || !finger.y.isFinite()) return null
        val held = previous?.let { centers[it] }
        if (previous != null && held != null && distance(finger, held) <= MeeshyDragTargetsRecipe.RELEASE_RADIUS_DP * density) {
            return previous
        }
        return MeeshyDragTarget.entries
            .mapNotNull { target -> centers[target]?.let { target to distance(finger, it) } }
            .filter { it.second <= MeeshyDragTargetsRecipe.CAPTURE_RADIUS_DP * density }
            .minByOrNull { it.second }
            ?.first
    }

    /**
     * Ce que la vue recouvre d'un inset de la fenêtre : un inset se compte depuis le bord de la FENÊTRE, la vue peut en
     * être éloignée de [distanceToEdge]. Une vue qui déborde de la fenêtre (distance négative) recouvre l'inset en entier,
     * jamais plus. Une mesure non finie ne recouvre rien.
     */
    public fun overlap(inset: Float, distanceToEdge: Float): Float {
        if (!inset.isFinite() || !distanceToEdge.isFinite()) return 0f
        return (inset - distanceToEdge.coerceAtLeast(0f)).coerceAtLeast(0f)
    }

    public fun distance(first: Offset, second: Offset): Float =
        hypot((first.x - second.x).toDouble(), (first.y - second.y).toDouble()).toFloat()

    private fun usable(slot: Rect?): Rect? {
        if (slot == null) return null
        val measures = listOf(slot.left, slot.top, slot.width, slot.height)
        return slot.takeIf { measures.all { it.isFinite() } }
    }
}

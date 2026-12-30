package me.meeshy.app.stories

import androidx.compose.runtime.Immutable
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.coerceAtLeast
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.appearance.AvatarRingDesign
import me.meeshy.ui.component.avatar.avatarDecoratedSpill
import me.meeshy.ui.theme.MeeshySpacing

/**
 * Les mesures d'un point d'entrée de story, en GRAND — port de `StoryEntryMetrics` (iOS, #10925).
 * Une seule source pour le plateau du fil ET celui de la tête de liste de conversations : deux
 * valeurs pour un même objet était le défaut que cette loi referme.
 *
 * Ce qu'une tuile PORTE sur son avatar (pastille d'humeur, « + » de création, point de présence) n'a pas de cote ici :
 * la loi des ornements le dimensionne et le place sur l'empreinte [avatar] (`AvatarBadgeLayer`).
 */
object StoryEntryMetrics {
    val avatar: Dp = 88.dp
    val ring: Dp = 94.dp
    val ringWidthQuiet: Dp = 0.7.dp
    val ringWidthAccented: Dp = ringWidthQuiet * 2
    val labelWidth: Dp = 96.dp
    const val LABEL_FONT_SP: Float = 10f
    const val LABEL_LINE_HEIGHT_SP: Float = 12f
    val labelSpacing: Dp = 5.dp
    val itemSpacing: Dp = MeeshySpacing.md
    val paddingHorizontal: Dp = MeeshySpacing.lg
    val paddingVertical: Dp = MeeshySpacing.sm

    /**
     * La hauteur TOTALE du rail (iOS `StoryTrayView.trayHeight`, `.frame(height:)`) : marge haute, anneau, intervalle et libellé
     * y tiennent, la marge basse est ce qui reste — l'anneau 94 + 5 + le libellé 12 + 8 = 119 pour 120.
     */
    val height: Dp = 120.dp

    /**
     * La place qu'un contour réserve pour se montrer ENTIER avec les badges posés hors de lui (#26878, iOS `DecorReserve`) :
     * en haut et en bas pour TOUT le rail, pour que les visages et les noms restent alignés ; sur les côtés ([side]) pour la
     * seule entrée qui le porte.
     */
    @Immutable
    data class DecorReserve(val top: Dp, val bottom: Dp, val side: Dp) {
        companion object {
            val None: DecorReserve = DecorReserve(top = 0.dp, bottom = 0.dp, side = 0.dp)
        }
    }

    /** La réserve du rail : celle du contour qui peint le plus loin, rien quand aucune entrée n'en porte. */
    fun railReserve(designs: List<AvatarRingDesign>): DecorReserve {
        val room = designs.maxOfOrNull { avatarDecoratedSpill(it, avatar) } ?: return DecorReserve.None
        val halo = (ring - avatar) / 2
        val lateral = (labelWidth - avatar) / 2 + itemSpacing + (labelWidth - ring) / 2
        return DecorReserve(
            top = (room - halo - paddingVertical).coerceAtLeast(0.dp),
            bottom = (room - halo - labelSpacing).coerceAtLeast(0.dp),
            side = (room - lateral).coerceAtLeast(0.dp),
        )
    }

    /** Au-delà de ce rang, un anneau apparaît sans cascade (iOS `staggerCap`). */
    const val CASCADE_CAP: Int = 10
    const val CASCADE_STEP_MILLIS: Long = 50L

    /** Retard d'apparition de l'anneau [index] ; `null` = pas de cascade (au-delà du plafond). */
    fun cascadeDelayMillis(index: Int): Long? =
        if (index in 0 until CASCADE_CAP) index * CASCADE_STEP_MILLIS else null
}

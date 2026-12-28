package me.meeshy.app.calls

import androidx.compose.foundation.BorderStroke
import androidx.compose.ui.graphics.Color
import me.meeshy.sdk.call.CallSpeakerColor
import me.meeshy.ui.theme.MeeshyBorder
import me.meeshy.ui.theme.hexColor

private const val NEUTRAL_RIM_ALPHA = 0.3f

/**
 * La couleur d'une personne dans un appel (`docs/product/appels-vue-finale.md` loi 4) : la mienne comprise, la même
 * que celle de ses sous-titres, de son halo et de son anneau. Une seule source,
 * [CallSpeakerColor] ; un identifiant inconnu ne fabrique aucune couleur (`null` : l'hôte garde son liseré neutre).
 */
internal object CallTileRim {

    /** Une vignette de la grille de groupe, « moi » compris : sa clé de couleur est l'identifiant du membre. */
    fun groupTile(colorKey: String): String = CallSpeakerColor.hex(colorKey)

    /** Le visage du pair caméra coupée (G4.2) : sa couleur d'auteur, celle de ses sous-titres ; `null` sans identifiant (la marque reste). */
    fun peerFace(peerUserId: String): String? = peerUserId.takeIf { it.isNotBlank() }?.let(CallSpeakerColor::hex)

    /**
     * Le fond d'avatar du pair hors de l'écran d'appel (l'appel réduit) : sa couleur d'AUTEUR, la même que celle de ses
     * sous-titres (P18.4, loi 4) — [CallSpeakerColor] est l'unique palette des appels. L'identifiant prime ; sans lui, le
     * nom sert de clé à la MÊME palette (jamais à une seconde).
     */
    fun peerAvatar(peerUserId: String, peerName: String): String = CallSpeakerColor.hex(peerUserId.ifBlank { peerName })

    /**
     * Le liseré du BANDEAU de l'appel réduit (P18.4) : la couleur de l'autre au trait fort ; sans couleur lisible, un
     * trait blanc et fin. Les petits cadres, eux, n'ont aucun contour (#24304, [callFrameEdgeShadow]).
     */
    fun reducedRim(peerUserId: String, peerName: String): BorderStroke {
        val rim = hexColor(peerAvatar(peerUserId, peerName)).takeIf { it != Color.Unspecified }
        return rim?.let { BorderStroke(MeeshyBorder.strong, it) }
            ?: BorderStroke(MeeshyBorder.regular, Color.White.copy(alpha = NEUTRAL_RIM_ALPHA))
    }
}

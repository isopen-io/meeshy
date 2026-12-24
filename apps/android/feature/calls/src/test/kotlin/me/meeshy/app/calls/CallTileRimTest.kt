package me.meeshy.app.calls

import androidx.compose.foundation.BorderStroke
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.call.CallSpeakerColor
import me.meeshy.ui.theme.MeeshyBorder
import me.meeshy.ui.theme.hexColor
import org.junit.Test

/** Loi 4 (`docs/product/appels-vue-finale.md`) : la couleur d'une personne dans l'appel, d'une seule palette. */
class CallTileRimTest {

    @Test
    fun `une vignette de groupe prend la couleur de la fonction partagee, jamais une seconde palette`() {
        assertThat(CallTileRim.groupTile("u-karim")).isEqualTo(CallSpeakerColor.hex("u-karim"))
    }

    @Test
    fun `l'avatar de l'appel reduit prend la couleur de l'autre dans la palette des appels, celle de ses sous-titres`() {
        assertThat(CallTileRim.peerAvatar(peerUserId = "u-awa", peerName = "Awa")).isEqualTo(CallSpeakerColor.hex("u-awa"))
    }

    @Test
    fun `sans identifiant, l'appel reduit se rabat sur le nom comme cle de la meme palette, jamais sur une seconde`() {
        assertThat(CallTileRim.peerAvatar(peerUserId = "", peerName = "Awa")).isEqualTo(CallSpeakerColor.hex("Awa"))
    }

    @Test
    fun `le lisere du bandeau reduit porte la couleur de l'autre au trait fort`() {
        val colour = hexColor(CallTileRim.peerAvatar(peerUserId = "u-awa", peerName = "Awa"))

        assertThat(CallTileRim.reducedRim(peerUserId = "u-awa", peerName = "Awa"))
            .isEqualTo(BorderStroke(MeeshyBorder.strong, colour))
    }

    @Test
    fun `le visage du pair en caméra coupée prend sa couleur d'auteur, la meme que ses sous-titres`() {
        assertThat(CallTileRim.peerFace("u-awa")).isEqualTo(CallSpeakerColor.hex("u-awa"))
    }

    @Test
    fun `sans identifiant du pair, aucune couleur n'est inventee pour son visage`() {
        assertThat(CallTileRim.peerFace("")).isNull()
        assertThat(CallTileRim.peerFace("  ")).isNull()
    }
}

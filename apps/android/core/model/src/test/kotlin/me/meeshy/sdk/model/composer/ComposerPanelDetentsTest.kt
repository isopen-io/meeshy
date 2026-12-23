package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.composer.ComposerPanelDetent.COMPACT
import me.meeshy.sdk.model.composer.ComposerPanelDetent.LARGE
import me.meeshy.sdk.model.composer.ComposerPanelDetent.MEDIUM
import me.meeshy.sdk.model.composer.ComposerPanelDetent.WHOLE
import org.junit.Test

/** La loi de la poignée (#26142), sur les mesures des témoins d'iOS : hôte 874, haut 62, clavier 336, barre 60. */
class ComposerPanelDetentsTest {
    private fun bar(host: Float = 874f, top: Float = 62f, chrome: Float = 60f, resting: Float = 336f, whole: Boolean = true) =
        ComposerPanelDetents.forComposer(resting, host, chrome, top, whole)

    private fun ComposerPanelDetents.lands(from: ComposerPanelDetent, translation: Float, predicted: Float = translation) =
        when (val settled = settle(from, translation, predicted)) {
            is ComposerPanelSettle.Detent -> settled.detent
            ComposerPanelSettle.Close -> null
        }

    @Test
    fun `les quatre hauteurs - le clavier, la moitié, sous l'en-tête, toute la fenêtre`() {
        val detents = bar()
        assertThat(detents.offered).containsExactly(COMPACT, MEDIUM, LARGE, WHOLE).inOrder()
        assertThat(detents.height(COMPACT)).isEqualTo(336f)
        assertThat(detents.height(MEDIUM)).isEqualTo(437f)
        assertThat(detents.height(LARGE)).isEqualTo(786f - 60f)
        assertThat(detents.height(WHOLE)).isEqualTo(874f - 62f)
    }

    @Test
    fun `un hôte qui ne cède pas la fenêtre garde trois hauteurs`() {
        assertThat(bar(whole = false).offered).containsExactly(COMPACT, MEDIUM, LARGE).inOrder()
        assertThat(bar(whole = false).height(WHOLE)).isEqualTo(336f)
    }

    @Test
    fun `une fenêtre courte n'en garde qu'une, et ne déborde jamais de son hôte`() {
        assertThat(bar(host = 400f, top = 0f, resting = 220f).offered).containsExactly(COMPACT)
        assertThat(bar(host = 200f).height(COMPACT)).isEqualTo(140f)
        assertThat(bar(host = 40f).height(COMPACT)).isEqualTo(0f)
    }

    @Test
    fun `la grande hauteur ne passe pas la barre sous le haut de l'écran`() {
        assertThat(bar(top = 140f, chrome = 100f).height(LARGE)).isEqualTo(874f - 140f - 100f)
    }

    @Test
    fun `tirer vers le haut monte, sans jamais fermer`() {
        assertThat(bar().lands(COMPACT, -101f)).isEqualTo(MEDIUM)
        assertThat(bar().lands(COMPACT, -390f)).isEqualTo(LARGE)
        assertThat(bar().lands(COMPACT, -476f)).isEqualTo(WHOLE)
        assertThat(bar().lands(LARGE, -26f, -90f)).isEqualTo(WHOLE)
        assertThat(bar().lands(WHOLE, -200f, -900f)).isEqualTo(WHOLE)
    }

    @Test
    fun `tirer vers le bas rend la hauteur précédente, puis ferme`() {
        assertThat(bar().lands(WHOLE, 12f, 100f)).isEqualTo(LARGE)
        assertThat(bar().lands(LARGE, 150f, 700f)).isEqualTo(MEDIUM)
        assertThat(bar().lands(MEDIUM, 400f, 900f)).isEqualTo(COMPACT)
        assertThat(bar().lands(COMPACT, 44f)).isNull()
        assertThat(bar().lands(COMPACT, 12f, 100f)).isNull()
    }

    @Test
    fun `un geste court revient, un lancé ne franchit qu'un cran, une vitesse contraire ne compte pas`() {
        assertThat(bar().lands(MEDIUM, -20f, -30f)).isEqualTo(MEDIUM)
        assertThat(bar().lands(COMPACT, 30f, 40f)).isEqualTo(COMPACT)
        assertThat(bar().lands(COMPACT, -30f, -700f)).isEqualTo(MEDIUM)
        assertThat(bar().lands(MEDIUM, 10f, -200f)).isEqualTo(MEDIUM)
        assertThat(bar().lands(MEDIUM, -10f, 200f)).isEqualTo(MEDIUM)
    }

    @Test
    fun `le panneau suit le doigt un pour un, entre une rangée et toute la fenêtre`() {
        val detents = bar()
        assertThat(detents.dragged(336f, -60f)).isEqualTo(396f)
        assertThat(detents.dragged(437f, 50f)).isEqualTo(387f)
        assertThat(detents.dragged(336f, -2000f)).isEqualTo(812f)
        assertThat(detents.dragged(336f, 2000f)).isEqualTo(96f)
    }

    @Test
    fun `le cran le plus haut n'est atteint qu'en montant`() {
        assertThat(bar().reachesTop(LARGE, WHOLE)).isTrue()
        assertThat(bar().reachesTop(MEDIUM, WHOLE)).isTrue()
        assertThat(bar().reachesTop(WHOLE, WHOLE)).isFalse()
        assertThat(bar().reachesTop(WHOLE, LARGE)).isFalse()
        assertThat(bar().reachesTop(MEDIUM, LARGE)).isFalse()
        assertThat(bar(whole = false).reachesTop(MEDIUM, LARGE)).isTrue()
        assertThat(bar(host = 400f, top = 0f, resting = 220f).reachesTop(COMPACT, COMPACT)).isFalse()
    }

    @Test
    fun `le cran voisin s'arrête aux bouts de l'échelle`() {
        assertThat(bar().step(LARGE, up = true)).isEqualTo(WHOLE)
        assertThat(bar().step(WHOLE, up = true)).isEqualTo(WHOLE)
        assertThat(bar().step(WHOLE, up = false)).isEqualTo(LARGE)
        assertThat(bar().step(COMPACT, up = false)).isEqualTo(COMPACT)
        assertThat(bar(whole = false).step(WHOLE, up = false)).isEqualTo(COMPACT)
    }
}

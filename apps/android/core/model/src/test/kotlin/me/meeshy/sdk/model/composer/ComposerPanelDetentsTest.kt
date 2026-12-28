package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.composer.ComposerPanelDetent.COMPACT
import me.meeshy.sdk.model.composer.ComposerPanelDetent.LARGE
import me.meeshy.sdk.model.composer.ComposerPanelDetent.MEDIUM
import me.meeshy.sdk.model.composer.ComposerPanelDetent.WHOLE
import org.junit.Test

/** La loi du doigt (#26155), sur les mesures des témoins d'iOS : hôte 874, haut 62, clavier 336, barre 60. */
class ComposerPanelDetentsTest {
    private val host = 874f

    private fun bar(host: Float = this.host, top: Float = 62f, chrome: Float = 60f, resting: Float = 336f, whole: Boolean = true) =
        ComposerPanelDetents.forComposer(resting, host, chrome, top, whole)

    @Test
    fun `le relâcher garde la hauteur telle quelle, à 37, 61 et 88 pour cent`() {
        listOf(0.37f, 0.61f, 0.88f).forEach { ratio ->
            assertThat(bar().released(host * ratio)).isEqualTo(host * ratio)
        }
        assertThat(bar().released(812f)).isEqualTo(812f)
    }

    @Test
    fun `relâcher sous la moitié de la hauteur du clavier ferme`() {
        assertThat(bar().released(168f)).isEqualTo(168f)
        assertThat(bar().released(167.9f)).isNull()
        assertThat(bar(resting = 200f).released(99f)).isNull()
    }

    @Test
    fun `le panneau suit le doigt un pour un, jusqu'à toute la fenêtre, et assez bas pour se fermer`() {
        val detents = bar()
        assertThat(detents.dragged(336f, -60f)).isEqualTo(396f)
        assertThat(detents.dragged(500.5f, 50f)).isEqualTo(450.5f)
        assertThat(detents.dragged(336f, -2000f)).isEqualTo(812f)
        assertThat(detents.released(detents.dragged(336f, 2000f))).isNull()
        assertThat(bar(whole = false).dragged(336f, -2000f)).isEqualTo(786f - 60f)
    }

    @Test
    fun `une hauteur gardée revient dans les bornes d'une autre fenêtre`() {
        assertThat(bar().kept(533f)).isEqualTo(533f)
        assertThat(bar(host = 400f, top = 0f, resting = 220f).kept(533f)).isEqualTo(400f)
        assertThat(bar().kept(90f)).isEqualTo(168f)
    }

    @Test
    fun `ce qui entoure le panneau cède en continu entre la grande hauteur et toute la fenêtre`() {
        val detents = bar()
        assertThat(detents.cover(336f)).isEqualTo(0f)
        assertThat(detents.cover(726f)).isEqualTo(0f)
        assertThat(detents.cover(769f)).isWithin(0.001f).of(0.5f)
        assertThat(detents.cover(812f)).isEqualTo(1f)
        assertThat(bar(whole = false).cover(726f)).isEqualTo(0f)
    }

    @Test
    fun `le haut n'est atteint qu'en montant`() {
        assertThat(bar().reachesTop(533f, 812f)).isTrue()
        assertThat(bar().reachesTop(812f, 812f)).isFalse()
        assertThat(bar().reachesTop(812f, 533f)).isFalse()
        assertThat(bar().reachesTop(336f, 800f)).isFalse()
        assertThat(bar(whole = false).reachesTop(336f, 726f)).isTrue()
    }

    @Test
    fun `les hauteurs nommées - le clavier, la moitié, sous l'en-tête, toute la fenêtre`() {
        val detents = bar()
        assertThat(detents.offered).containsExactly(COMPACT, MEDIUM, LARGE, WHOLE).inOrder()
        assertThat(detents.offered.map(detents::height)).containsExactly(336f, 437f, 726f, 812f).inOrder()
        assertThat(bar(whole = false).offered).containsExactly(COMPACT, MEDIUM, LARGE).inOrder()
        assertThat(bar(top = 140f, chrome = 100f).height(LARGE)).isEqualTo(874f - 140f - 100f)
    }

    @Test
    fun `une fenêtre courte monte encore jusqu'en haut, et ne déborde jamais de son hôte`() {
        val short = bar(host = 400f, top = 0f, resting = 220f)
        assertThat(short.offered).containsExactly(COMPACT, WHOLE).inOrder()
        assertThat(short.dragged(220f, -900f)).isEqualTo(400f)
        assertThat(bar(host = 200f, top = 0f).compact).isEqualTo(140f)
        assertThat(bar(host = 40f, top = 0f).compact).isEqualTo(0f)
    }

    @Test
    fun `TalkBack va à la hauteur nommée suivante depuis n'importe où`() {
        assertThat(bar().step(533f, up = true)).isEqualTo(LARGE)
        assertThat(bar().step(533f, up = false)).isEqualTo(MEDIUM)
        assertThat(bar().step(726f, up = true)).isEqualTo(WHOLE)
        assertThat(bar().step(812f, up = true)).isNull()
        assertThat(bar().step(336f, up = false)).isNull()
        assertThat(bar().step(200f, up = false)).isNull()
        assertThat(bar().step(200f, up = true)).isEqualTo(COMPACT)
    }

    @Test
    fun `une hauteur quelconque se dit par la plus proche, et seul le haut se dit plein écran`() {
        assertThat(bar().nearest(340f)).isEqualTo(COMPACT)
        assertThat(bar().nearest(500f)).isEqualTo(MEDIUM)
        assertThat(bar().nearest(800f)).isEqualTo(LARGE)
        assertThat(bar().nearest(812f)).isEqualTo(WHOLE)
    }

    @Test
    fun `depuis toute la fenêtre, un dixième de fenêtre vers le bas rend la forme d'attachement, pas avant`() {
        val detents = bar()
        assertThat(detents.carried(812f, 812f - 87f, up = false)).isNull()
        assertThat(detents.carried(812f, 812f - 87.5f, up = false)).isEqualTo(ComposerPanelMorph.ATTACHED)
        assertThat(detents.carried(812f, 812f - 87.5f, up = true)).isNull()
        assertThat(detents.dropped(812f, 770f)).isEqualTo(ComposerPanelMorph.WHOLE)
        assertThat(detents.dropped(812f, 700f)).isEqualTo(ComposerPanelMorph.ATTACHED)
        assertThat(detents.dropped(812f, 812f)).isNull()
    }

    @Test
    fun `en montant, la forme change à 85 pour cent de la fenêtre, barre comprise, et le doigt garde tout ce qui est dessous`() {
        val detents = bar()
        val at = host * 0.85f - 60f
        assertThat(detents.carried(336f, at - 1f, up = true)).isNull()
        assertThat(detents.dropped(336f, at - 1f)).isNull()
        assertThat(detents.carried(336f, at + 0.1f, up = true)).isEqualTo(ComposerPanelMorph.WHOLE)
        assertThat(detents.carried(336f, at + 0.1f, up = false)).isNull()
    }

    @Test
    fun `posé au-dessus du seuil, la course part de là, et le premier pas franc suffit sans la place d'un dixième`() {
        val detents = bar()
        assertThat(detents.carried(660f, 747f, up = true)).isNull()
        assertThat(detents.carried(660f, 748f, up = true)).isEqualTo(ComposerPanelMorph.WHOLE)
        assertThat(detents.carried(740f, 747f, up = true)).isNull()
        assertThat(detents.carried(740f, 748f, up = true)).isEqualTo(ComposerPanelMorph.WHOLE)
        assertThat(detents.carried(808f, 812f, up = true)).isEqualTo(ComposerPanelMorph.WHOLE)
    }

    @Test
    fun `par une page, la course part de la hauteur posée, et un dixième de fenêtre suffit`() {
        val detents = bar()
        assertThat(detents.carried(336f, 423f, up = true, byPage = true)).isNull()
        assertThat(detents.carried(336f, 423.5f, up = true, byPage = true)).isEqualTo(ComposerPanelMorph.WHOLE)
        assertThat(detents.carried(740f, 812f, up = true, byPage = true)).isEqualTo(ComposerPanelMorph.WHOLE)
        assertThat(detents.carried(336f, 423.5f, up = true)).isNull()
        assertThat(bar(whole = false).carried(336f, 726f, up = true, byPage = true)).isNull()
    }

    @Test
    fun `une page tire le panneau posé vers le haut, jamais l'onglet déjà en plein écran`() {
        assertThat(bar().grows(336f)).isTrue()
        assertThat(bar().grows(812f)).isFalse()
        assertThat(bar(whole = false).grows(336f)).isFalse()
    }

    @Test
    fun `un geste qui reprend une redescente en route ne pose rien à mi-chemin`() {
        assertThat(bar().dropped(336f, 780f)).isEqualTo(ComposerPanelMorph.ATTACHED)
    }

    @Test
    fun `un hôte qui ne cède pas la fenêtre ne change jamais de forme`() {
        assertThat(bar(whole = false).carried(336f, 726f, up = true)).isNull()
        assertThat(bar(whole = false).carried(726f, 400f, up = false)).isNull()
        assertThat(bar(whole = false).dropped(726f, 700f)).isNull()
    }
}

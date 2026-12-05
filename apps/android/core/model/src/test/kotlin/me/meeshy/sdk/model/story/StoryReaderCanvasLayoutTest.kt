package me.meeshy.sdk.model.story

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.composer.StoryCanvasFraming
import me.meeshy.sdk.model.composer.StoryCanvasFraming.Presentation
import org.junit.Test

class StoryReaderCanvasLayoutTest {
    private fun framing(
        fullscreen: Boolean,
        chromeVisible: Boolean,
        viewportWidth: Float = 360f,
        viewportHeight: Float = 780f,
        topInset: Float = 24f,
        density: Float = 1f,
        composerReserve: Float? = null,
    ) = StoryReaderCanvasLayout.framing(
        viewportWidth = viewportWidth,
        viewportHeight = viewportHeight,
        topInset = topInset,
        density = density,
        isFullscreenSession = fullscreen,
        chromeVisible = chromeVisible,
        composerReserve = composerReserve,
    )

    @Test
    fun `au repos la scene est une carte arrondie avec son ombre`() {
        val r = framing(fullscreen = false, chromeVisible = true)
        assertThat(StoryReaderCanvasLayout.presentation(false, true)).isEqualTo(Presentation.CARDED)
        assertThat(r.scale).isLessThan(1f)
        assertThat(r.cornerRadius).isEqualTo(22f)
        assertThat(StoryReaderCanvasLayout.shadowAlpha(StoryReaderCanvasLayout.isExpanded(false, true))).isEqualTo(0.4f)
    }

    @Test
    fun `chrome masque la scene passe plein bord sans ombre ni arrondi`() {
        val r = framing(fullscreen = false, chromeVisible = false)
        assertThat(r.scale).isEqualTo(1f)
        assertThat(r.cornerRadius).isEqualTo(0f)
        assertThat(StoryReaderCanvasLayout.isExpanded(false, false)).isTrue()
        assertThat(StoryReaderCanvasLayout.shadowAlpha(true)).isEqualTo(0f)
    }

    @Test
    fun `la session plein ecran ajuste la scene au viewport sans jamais la couvrir`() {
        assertThat(StoryReaderCanvasLayout.presentation(true, false)).isEqualTo(Presentation.IMMERSIVE)
        assertThat(StoryReaderCanvasLayout.isExpanded(true, false)).isTrue()
        listOf(360f to 780f, 800f to 900f, 360f to 640f).forEach { (width, height) ->
            val r = framing(fullscreen = true, chromeVisible = false, viewportWidth = width, viewportHeight = height)
            assertThat(r).isEqualTo(StoryCanvasFraming.Result.IDENTITY)
        }
    }

    @Test
    fun `le plein ecran et l'appui long rendent le meme cadre`() {
        val pleinEcran = framing(fullscreen = true, chromeVisible = false)
        val appuiLong = framing(fullscreen = false, chromeVisible = false)
        assertThat(pleinEcran).isEqualTo(appuiLong)
    }

    @Test
    fun `la saisie d'un commentaire redevient carte meme en plein ecran`() {
        assertThat(StoryReaderCanvasLayout.presentation(true, false, lifted = true)).isEqualTo(Presentation.CARDED)
        val libre = framing(fullscreen = false, chromeVisible = true)
        val leve = framing(fullscreen = false, chromeVisible = true, composerReserve = 300f)
        assertThat(leve.scale).isLessThan(libre.scale)
    }

    @Test
    fun `les retraits du chrome sont des dp, convertis par la densite du viewport en pixels`() {
        // Le même écran 360 x 780 dp, mesuré en pixels à densité 3 : la carte garde la même proportion.
        val dp = framing(fullscreen = false, chromeVisible = true)
        val px = framing(
            fullscreen = false, chromeVisible = true,
            viewportWidth = 1080f, viewportHeight = 2340f, topInset = 72f, density = 3f,
        )
        assertThat(px.scale).isWithin(1e-4f).of(dp.scale)
        assertThat(px.offsetY).isWithin(1e-2f).of(dp.offsetY * 3f)
        assertThat(px.cornerRadius).isEqualTo(66f)
    }

    @Test
    fun `sans conversion la carte d'un ecran dense deborderait sous le chrome`() {
        // Région libre à densité 3 : 2340 - (72 + 72*3) - 64*3 = 1860 px de haut, 1080 - 2*8*3 = 1032 px de large.
        val px = framing(
            fullscreen = false, chromeVisible = true,
            viewportWidth = 1080f, viewportHeight = 2340f, topInset = 72f, density = 3f,
        )
        val cardHeight = 1080f * 16f / 9f * px.scale
        assertThat(cardHeight).isWithin(1e-1f).of(1032f * 16f / 9f)
        val top = 2340f / 2f + px.offsetY - cardHeight / 2f
        assertThat(top).isAtLeast(72f + 72f * 3f)
        assertThat(top + cardHeight).isAtMost(2340f - 64f * 3f)
    }

    @Test
    fun `la marge de saisie suit aussi la densite`() {
        val dp = framing(fullscreen = false, chromeVisible = true, composerReserve = 300f)
        val px = framing(
            fullscreen = false, chromeVisible = true,
            viewportWidth = 1080f, viewportHeight = 2340f, topInset = 72f, density = 3f, composerReserve = 900f,
        )
        assertThat(px.scale).isWithin(1e-4f).of(dp.scale)
        assertThat(px.offsetY).isWithin(1e-2f).of(dp.offsetY * 3f)
    }

    @Test
    fun `les commentaires ouverts floutent la scene`() {
        assertThat(StoryReaderSceneFocus.blurRadius(true)).isEqualTo(6f)
        assertThat(StoryReaderSceneFocus.blurRadius(false)).isEqualTo(0f)
    }
}

package me.meeshy.app.chat.river

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import java.time.ZoneOffset
import java.util.Locale
import me.meeshy.sdk.model.BubbleStickerSpec
import me.meeshy.sdk.model.MessageSticker
import me.meeshy.sdk.model.StickerBoxLaw
import me.meeshy.sdk.model.reading.focal.FocalMetrics
import me.meeshy.sdk.model.sticker.MeeStickerCatalog
import me.meeshy.ui.component.StoryRingState
import me.meeshy.ui.component.bubble.BubbleBlurRevealSpec
import me.meeshy.ui.component.bubble.LocalViewOnceConsumer
import me.meeshy.ui.component.bubble.ViewOnceConsumer
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #14534 — dans la Rivière, un sticker se dessine dans le couloir de sa voix, sans la carte grise du texte. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class RiverStickerRobolectricTest {

    @get:Rule
    val compose = createComposeRule()

    private val title = MeeStickerCatalog.stickerById("mee-coucou")!!.title

    private fun content(veil: BubbleBlurRevealSpec? = null): RiverBubbleContent {
        val bubble = riverBubble(
            "s1", "alice", 0, text = "",
            sticker = BubbleStickerSpec(MessageSticker(templateId = "mee.mee-coucou"), null),
            viewOnce = veil?.isViewOnce == true,
        ).copy(blurReveal = veil)
        return RiverRenderingBuilder.build(
            geometry = RiverThreadMapping.geometry(listOf(bubble)),
            bubbles = listOf(bubble),
            storyRing = { StoryRingState.None },
            zone = ZoneOffset.UTC,
            locale = Locale.FRANCE,
        ).contents.single()
    }

    private fun show(width: Int) = compose.setContent {
        MeeshyTheme { RiverBubble(content = content(), contentWidth = width.dp, actions = RiverBubbleActions()) }
    }

    @Test
    fun `le film se dessine a son cote de rangee, marge comprise, dans un couloir large`() {
        show(width = 320)
        val bounds = compose.onNodeWithContentDescription(title, useUnmergedTree = true).getUnclippedBoundsInRoot()
        assertThat((bounds.right - bounds.left).value)
            .isWithin(0.5f).of(StickerBoxLaw.filmFootprint(FocalMetrics.Sticker.SIDE.toFloat()))
    }

    @Test
    fun `un couloir etroit reduit le film sans que sa marge depasse le couloir`() {
        show(width = 120)
        val bounds = compose.onNodeWithContentDescription(title, useUnmergedTree = true).getUnclippedBoundsInRoot()
        assertThat((bounds.right - bounds.left).value).isAtMost(120.5f)
    }

    private val consumed = mutableListOf<String>()
    private val opened = ViewOnceConsumer { consumed += it }
    private val veil get() = compose.onNodeWithContentDescription("Reveal hidden message")

    /** Ce que le lecteur d'écran entend : l'arbre non fusionné montrerait aussi ce que le voile efface. */
    private val spokenFilm get() = compose.onNodeWithContentDescription(title)
    private val film get() = compose.onNodeWithContentDescription(title, useUnmergedTree = true)

    private fun showVeiled(spec: BubbleBlurRevealSpec) = compose.setContent {
        CompositionLocalProvider(LocalViewOnceConsumer provides opened) {
            MeeshyTheme { RiverBubble(content = content(spec), contentWidth = 320.dp, actions = RiverBubbleActions()) }
        }
    }

    @Test
    @Config(qualifiers = "en")
    fun `#22993 un sticker floute reste sous son voile jusqu'au toucher, sans rien consommer`() {
        showVeiled(BubbleBlurRevealSpec(isViewOnce = false))
        spokenFilm.assertDoesNotExist()
        compose.mainClock.autoAdvance = false
        veil.performClick()
        repeat(10) {
            compose.waitForIdle()
            compose.mainClock.advanceTimeBy(100)
        }
        spokenFilm.assertExists()
        assertThat(consumed).isEmpty()
    }

    @Test
    @Config(qualifiers = "en")
    fun `#22993 un sticker a vue unique se revele au toucher, et le toucher suivant le consomme`() {
        showVeiled(BubbleBlurRevealSpec(isViewOnce = true))
        spokenFilm.assertDoesNotExist()
        veil.performClick()
        compose.waitForIdle()
        spokenFilm.assertExists()
        assertThat(consumed).isEmpty()
        film.performTouchInput { click() }
        compose.waitForIdle()
        spokenFilm.assertDoesNotExist()
        assertThat(consumed).containsExactly("s1")
    }
}

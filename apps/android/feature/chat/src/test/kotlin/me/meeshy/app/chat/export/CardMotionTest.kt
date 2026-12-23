package me.meeshy.app.chat.export

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.imagine.CardClipHandle
import me.meeshy.sdk.model.imagine.CardClipLength
import me.meeshy.sdk.model.imagine.CardClipOutput
import me.meeshy.sdk.model.imagine.CardClipWindow
import me.meeshy.sdk.model.imagine.CardVisualPick
import org.junit.Test

/** #26088 — ce qui joue sur une carte, les sorties qu'il offre et le passage qui part. */
class CardMotionTest {

    private val photo = CardMedia("p1", CardMediaKind.IMAGE, "https://cdn.test/p1.jpg", aspect = 1.0)
    private val film = CardMedia("v1", CardMediaKind.VIDEO, "https://cdn.test/v1.mp4", aspect = 1.0, durationSeconds = 42.0)
    private val voice = CardSound("a1", "https://cdn.test/a1.m4a", durationSeconds = 90.0)

    private fun card(media: List<CardMedia> = emptyList(), sound: CardSound? = null, hero: CardMedia? = null, choices: ImagerChoices = ImagerChoices()) =
        ImagerCards.of(
            CardSubject(quoted = null, reply = CardPart("Awa", "Bonjour"), sentAtMillis = 0L, media = media, sound = sound, hero = hero),
            choices, CardFormat.initial, linkImage = false, backdrop = false,
        )

    private fun outputs(card: ImagerCard, scrolls: Boolean = false, backdropVideo: Boolean = false) =
        CardMotion.outputs(CardMotion.playable(card), scrolls, backdropVideo)

    @Test
    fun `a video offers the three outputs, a sound never a gif, a still card only an image`() {
        assertThat(outputs(card(listOf(photo, film)))).containsExactly(CardOutputKind.IMAGE, CardOutputKind.GIF, CardOutputKind.VIDEO).inOrder()
        assertThat(outputs(card(sound = voice))).containsExactly(CardOutputKind.IMAGE, CardOutputKind.VIDEO).inOrder()
        assertThat(outputs(card(listOf(photo)))).containsExactly(CardOutputKind.IMAGE)
        assertThat(outputs(card(listOf(photo)), scrolls = true)).contains(CardOutputKind.VIDEO)
        assertThat(outputs(card(), backdropVideo = true)).contains(CardOutputKind.VIDEO)
    }

    @Test
    fun `the video of the reply plays before its sound, and the support comes last`() {
        val support = film.copy(id = "h1")
        assertThat(CardMotion.playable(card(listOf(film), voice, support))?.id).isEqualTo("v1")
        assertThat(CardMotion.playable(card(sound = voice, hero = support))?.id).isEqualTo("a1")
        assertThat(CardMotion.playable(card(hero = support))?.id).isEqualTo("h1")
    }

    @Test
    fun `a withdrawn video no longer plays`() {
        val choices = ImagerChoices(pick = CardVisualPick(excluded = listOf("v1")))
        assertThat(CardMotion.playable(card(listOf(photo, film), choices = choices))).isNull()
    }

    @Test
    fun `everything leaves by default, and comes first among the lengths`() {
        val excerpt = CardMotion.excerpt(CardClipOutput.VIDEO, 90.0, choice = null)
        assertThat(excerpt.window).isEqualTo(CardClipWindow(0.0, 90.0))
        assertThat(excerpt.length).isEqualTo(CardClipLength.ALL)
        assertThat(excerpt.lengths.first()).isEqualTo(CardClipLength.ALL)
        assertThat(excerpt.lengths).containsAtLeast(CardClipLength.S5, CardClipLength.S60, CardClipLength.Q1)
    }

    @Test
    fun `a handle moves its edge alone and turns every length off`() {
        val excerpt = CardMotion.excerpt(CardClipOutput.VIDEO, 90.0, choice = null)
        val trimmed = CardMotion.excerpt(CardClipOutput.VIDEO, 90.0, excerpt.trimmed(CardClipHandle.START, 30.0))
        assertThat(trimmed.window).isEqualTo(CardClipWindow(30.0, 60.0))
        assertThat(trimmed.length).isNull()

        val shorter = CardMotion.excerpt(CardClipOutput.VIDEO, 90.0, trimmed.chosen(CardClipLength.S15))
        assertThat(shorter.window).isEqualTo(CardClipWindow(30.0, 15.0))
        assertThat(shorter.length).isEqualTo(CardClipLength.S15)
    }

    @Test
    fun `without a known length nothing is dragged`() {
        val excerpt = CardMotion.excerpt(CardClipOutput.VIDEO, total = null, choice = null)
        assertThat(excerpt.trimmed(CardClipHandle.END, 3.0)).isNull()
        assertThat(excerpt.lengths).isEmpty()
    }

    @Test
    fun `the card lasts as long as the longest of what moves`() {
        val scroll = checkNotNull(CardScrollPlan.of(contentHeight = 4000.0, viewportHeight = 1000.0, speed = CardScrollSpeed.standard))
        val clip = CardClipWindow(10.0, 5.0)
        val both = CardMotionPlan.of(CardClipOutput.VIDEO, clip, scroll, backdropSeconds = null)

        assertThat(both.duration).isEqualTo(scroll.duration)
        assertThat(both.moment(20.0)?.elapsed).isEqualTo(5.0)
        assertThat(both.sourceMillis(2.0)).isEqualTo(12_000L)
        assertThat(both.sourceMillis(20.0)).isEqualTo(15_000L)
        assertThat(CardMotionPlan.of(CardClipOutput.VIDEO, clip, null, 60.0).duration).isEqualTo(5.0)
        assertThat(CardMotionPlan.of(CardClipOutput.VIDEO, null, null, 12.0).duration).isEqualTo(12.0)
    }

    @Test
    fun `a gif plays ten images a second and does not scroll`() {
        val scroll = CardScrollPlan.of(4000.0, 1000.0, CardScrollSpeed.standard)
        val plan = CardMotionPlan.of(CardClipOutput.GIF, CardClipWindow(0.0, 6.0), scroll, null)
        assertThat(plan.frameCount).isEqualTo(60)
        assertThat(plan.offset(1.0)).isNull()
    }

    @Test
    fun `a chosen backdrop loops`() {
        val plan = CardMotionPlan.of(CardClipOutput.VIDEO, CardClipWindow(0.0, 10.0), null, 4.0)
        assertThat(plan.backdropMillis(9.0, total = 4.0)).isEqualTo(1_000L)
    }
}

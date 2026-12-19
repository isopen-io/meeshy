package me.meeshy.ui.component.comments

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.CommentReactionEntry
import me.meeshy.sdk.model.CommentReactionGlyph
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.icons.MeeshyIcons
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Les quatre réactions d'un commentaire, en glyphes du kit (#24721, #24746). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CommentReactionBarTest {

    @get:Rule
    val compose = createComposeRule()

    private val reacted = mutableListOf<String>()

    private fun entries(mine: CommentReactionGlyph? = null, inFlight: CommentReactionGlyph? = null) =
        CommentReactionGlyph.entries.map { glyph ->
            CommentReactionEntry(glyph = glyph, count = if (glyph == CommentReactionGlyph.THUMB_UP) 3 else 0, isMine = glyph == mine, isInFlight = glyph == inFlight)
        }

    private fun show(entries: List<CommentReactionEntry>, reduceMotion: Boolean = false) {
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides reduceMotion) {
                CommentReactionBar(
                    entries = entries,
                    accent = Color.Yellow,
                    countColor = Color.White,
                    likeLabel = "J'aime",
                    unlikeLabel = "Je n'aime plus",
                    onReact = { reacted += it },
                )
            }
        }
    }

    @Test
    fun `chaque reaction se dessine par une icone du kit, jamais par l'emoji`() {
        assertThat(CommentReactionGlyph.HEART.icon()).isEqualTo(MeeshyIcons.HeartFilled)
        assertThat(CommentReactionGlyph.LAUGH.icon()).isEqualTo(MeeshyIcons.LaughFilled)
        assertThat(CommentReactionGlyph.THUMB_UP.icon()).isEqualTo(MeeshyIcons.ThumbUpFilled)
        assertThat(CommentReactionGlyph.THUMB_DOWN.icon()).isEqualTo(MeeshyIcons.ThumbDownFilled)
        assertThat(CommentReactionGlyph.entries.map { it.icon() }.toSet()).hasSize(4)
    }

    @Test
    fun `toucher un glyphe envoie son emoji`() {
        show(entries())

        compose.onNodeWithTag(reactionTag(CommentReactionGlyph.THUMB_DOWN)).performClick()
        compose.onNodeWithContentDescription("J'aime").performClick()

        assertThat(reacted).containsExactly("\uD83D\uDC4E", "❤️").inOrder()
    }

    @Test
    fun `le coeur garde le vocabulaire du j'aime, la mienne est selectionnee, le compte est sa valeur`() {
        show(entries(mine = CommentReactionGlyph.HEART))

        compose.onNodeWithContentDescription("Je n'aime plus").assertIsSelected()
        compose.onNodeWithContentDescription("\uD83E\uDD23").assertIsNotSelected()
        val thumb = compose.onNodeWithTag(reactionTag(CommentReactionGlyph.THUMB_UP)).fetchSemanticsNode()
        assertThat(thumb.config[SemanticsProperties.StateDescription]).isEqualTo("3")
    }

    @Test
    fun `une reaction en vol est verrouillee`() {
        show(entries(inFlight = CommentReactionGlyph.LAUGH))

        compose.onNodeWithTag(reactionTag(CommentReactionGlyph.LAUGH)).performClick()

        assertThat(reacted).isEmpty()
    }

    @Test
    fun `chaque reaction garde une cible de 48 dp`() {
        show(entries())

        val density = compose.density.density
        CommentReactionGlyph.entries.forEach { glyph ->
            val size = compose.onNodeWithTag(reactionTag(glyph)).fetchSemanticsNode().size
            assertThat(size.height / density).isAtLeast(48f)
        }
    }

    @Test
    fun `le rebond monte puis revient, et ne bouge pas quand les animations sont reduites`() {
        assertThat(CommentReactionBounce.peak(reduceMotion = false)).isGreaterThan(1f)
        assertThat(CommentReactionBounce.peak(reduceMotion = true)).isEqualTo(1f)
    }

    @Test
    fun `une reaction que personne n'a posee reste discrete, la mienne et une comptee sont pleines`() {
        val none = CommentReactionEntry(CommentReactionGlyph.LAUGH, count = 0, isMine = false, isInFlight = false)
        assertThat(CommentReactionLook.alpha(none)).isLessThan(1f)
        assertThat(CommentReactionLook.alpha(none.copy(isMine = true))).isEqualTo(1f)
        assertThat(CommentReactionLook.alpha(none.copy(count = 2))).isEqualTo(1f)
    }
}

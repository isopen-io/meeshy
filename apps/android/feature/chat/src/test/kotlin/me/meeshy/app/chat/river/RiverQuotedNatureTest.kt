package me.meeshy.app.chat.river

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import java.time.ZoneOffset
import java.util.Locale
import me.meeshy.ui.component.StoryRingState
import me.meeshy.ui.component.bubble.ReplyMediaKind
import me.meeshy.ui.component.bubble.quotedMediaIconTag
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #26824 — la citation d'une bulle de la Rivière montre la face d'une vidéo et la nature d'un fichier ou d'un vocal. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class RiverQuotedNatureTest {

    @get:Rule
    val compose = createComposeRule()

    private fun show(kind: ReplyMediaKind, text: String, thumbnail: String? = null, deleted: Boolean = false) {
        val bubble = riverBubble("b", "bob", 1, replyToId = "a", replyToSenderName = "Alice", replyToText = text)
            .copy(replyToMediaKind = kind, replyToThumbnailUrl = thumbnail, replyToDeleted = deleted)
        val content = RiverRenderingBuilder.build(
            geometry = RiverThreadMapping.geometry(listOf(bubble)),
            bubbles = listOf(bubble),
            storyRing = { StoryRingState.None },
            zone = ZoneOffset.UTC,
            locale = Locale.ENGLISH,
        ).contents.single()
        compose.setContent { MeeshyTheme { RiverBubble(content = content, contentWidth = 320.dp, actions = RiverBubbleActions()) } }
    }

    private fun says(words: String) = compose.onNodeWithText(words, useUnmergedTree = true)
    private fun icon(kind: ReplyMediaKind) = compose.onNodeWithTag(quotedMediaIconTag(kind), useUnmergedTree = true)
    private val face get() = compose.onNodeWithContentDescription("Open quoted media", useUnmergedTree = true)

    @Test
    fun `un fichier cite porte son icone et son nom`() {
        show(ReplyMediaKind.File, text = "Devis.pdf")

        icon(ReplyMediaKind.File).assertExists()
        says("Alice · Devis.pdf").assertExists()
    }

    @Test
    fun `un vocal sans transcription dit qu'il est un son`() {
        show(ReplyMediaKind.Audio, text = "")

        icon(ReplyMediaKind.Audio).assertExists()
        says("Alice · Audio").assertExists()
    }

    @Test
    fun `une video citee montre son affiche, sans icone en double sur la ligne`() {
        show(ReplyMediaKind.Video, text = "", thumbnail = "https://cdn.example/poster.jpg")

        face.assertExists()
        icon(ReplyMediaKind.Video).assertDoesNotExist()
        says("Alice · Video").assertExists()
    }

    @Test
    fun `une video sans affiche garde son icone`() {
        show(ReplyMediaKind.Video, text = "")

        face.assertDoesNotExist()
        icon(ReplyMediaKind.Video).assertExists()
    }

    @Test
    fun `un message cite supprime le dit, et ne montre rien d'autre`() {
        show(ReplyMediaKind.Image, text = "", thumbnail = "https://cdn.example/x.jpg", deleted = true)

        says("Alice · Message deleted").assertExists()
        face.assertDoesNotExist()
    }
}

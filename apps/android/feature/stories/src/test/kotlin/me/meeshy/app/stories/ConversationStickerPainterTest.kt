package me.meeshy.app.stories

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.ui.component.composer.ComposerStickerPick
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Un sticker touché part, même si le panneau se ferme avant que son image soit peinte (#24440). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ConversationStickerPainterTest {

    @get:Rule
    val compose = createComposeRule()

    private val painter = ConversationStickerPainter()
    private val painting = mutableMapOf<PendingConversationSticker, (ComposerStickerPick?) -> Unit>()
    private val sent = mutableListOf<String>()

    private fun chosen(emoji: String) = PendingConversationSticker(StickerChoiceRoute.Glyph(emoji), sticker = null) { sent += it.file.name }

    private fun pick(name: String) = ComposerStickerPick(File(name), "image/png", sticker = null)

    private val paint: @Composable (PendingConversationSticker, (ComposerStickerPick?) -> Unit) -> Unit = { next, onPainted -> painting[next] = onPainted }

    @Test
    fun `l'onglet parti, le sticker en cours de peinture arrive quand même, une fois`() {
        var tab by mutableStateOf(true)
        val fire = chosen("🔥")
        compose.setContent {
            if (tab) androidx.compose.runtime.LaunchedEffect(Unit) { painter.enqueue(fire) }
            ConversationStickerPainterHost(painter, paint)
        }
        compose.waitForIdle()
        tab = false
        compose.waitForIdle()

        painting.getValue(fire)(pick("feu.png"))
        compose.waitForIdle()
        assertThat(sent).containsExactly("feu.png")
        assertThat(painter.next).isNull()
    }

    @Test
    fun `deux stickers touchés coup sur coup partent dans l'ordre, et celui qui ne se peint pas laisse passer le suivant`() {
        val picks = listOf(chosen("1"), chosen("2"), chosen("3"))
        compose.setContent { ConversationStickerPainterHost(painter, paint) }
        picks.forEach(painter::enqueue)
        compose.waitForIdle()
        assertThat(painting.keys).containsExactly(picks[0])

        painting.getValue(picks[0])(pick("un.png"))
        compose.waitForIdle()
        painting.getValue(picks[1])(null)
        compose.waitForIdle()
        painting.getValue(picks[2])(pick("trois.png"))
        assertThat(sent).containsExactly("un.png", "trois.png").inOrder()
    }
}

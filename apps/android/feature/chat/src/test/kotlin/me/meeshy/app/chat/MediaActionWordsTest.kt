package me.meeshy.app.chat

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.app.chat.piece.pieceActionLabel
import me.meeshy.sdk.model.ConversationClearance
import me.meeshy.sdk.model.PinAction
import me.meeshy.sdk.model.piece.MediaPieceAction
import me.meeshy.sdk.model.piece.MessagePieceTarget
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.BubbleImage
import me.meeshy.ui.component.fullscreen.labelRes
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

/**
 * #25206 — un geste sur un média porte UN mot : le menu du message, celui de la pièce, le rail et le ⋯ du plein écran
 * disent la même chose de la même photo, dans les sept langues.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h846dp-xxhdpi")
class MediaActionWordsTest {

    @get:Rule val compose = createComposeRule()

    private val photo = BubbleContent(
        messageId = "m1", text = "", isOutgoing = false, isTranslated = false, originalText = null, senderName = "Ana",
        showSenderName = false, isEdited = false, isDeleted = false, createdAtIso = null,
        images = listOf(BubbleImage(attachmentId = "p1", url = "https://cdn.meeshy.me/p1.jpg")),
    )

    private fun menuOf(tapped: MutableList<String>, offersKernel: Boolean) {
        compose.setContent {
            MeeshyTheme {
                MessageActionsSheet(
                    bubble = photo, sourceFrame = null, hero = {}, canEdit = false, canDeleteForEveryone = false, pinAction = PinAction.Pin, ownReactions = emptySet(),
                    quickReactions = emptyList(), accentColor = Color.Blue, onReact = {}, onExpandPicker = {}, onEdit = {},
                    onDeleteForEveryone = {}, onDeleteForMe = {}, onReply = { tapped += "reply" }, onForward = { tapped += "forward" },
                    onPin = {}, onStar = {}, onTranslate = {}, onReport = {}, onOpenFile = {}, onDismiss = {},
                    hostedEntries = hostedDetailEntries(showReadReceipts = true, gallerySaveSupported = true),
                    offersKernel = offersKernel, onKeepInKernel = { tapped += "kernel" }, onSaveMedia = { tapped += "save" },
                    signalClearance = ConversationClearance.CLEAR,
                )
            }
        }
        val more = compose.onAllNodesWithText(words("feature/chat", "values").getValue("message_menu_more"))
        if (more.fetchSemanticsNodes().isNotEmpty()) more[0].performScrollTo().performClick()
    }

    private fun word(action: MediaPieceAction): String = words("sdk-ui", "values").getValue(TABLE.getValue(action))

    private fun shown(action: MediaPieceAction): Int = compose.onAllNodesWithText(word(action)).fetchSemanticsNodes().size

    @Test
    fun `le menu d'un message dit d'une photo les mots de la table`() {
        val tapped = mutableListOf<String>()
        menuOf(tapped, offersKernel = true)

        val offered = listOf(MediaPieceAction.REPLY, MediaPieceAction.FORWARD, MediaPieceAction.SAVE, MediaPieceAction.KEEP_IN_KERNEL)
        offered.forEach { assertWithMessage("$it").that(shown(it)).isEqualTo(1) }
        offered.forEach { compose.onAllNodesWithText(word(it))[0].performScrollTo().performClick() }
        assertThat(tapped).containsExactly("reply", "forward", "save", "kernel").inOrder()
        assertThat(shown(MediaPieceAction.SHARE)).isEqualTo(0)
    }

    @Test
    fun `sans Kernel, le menu du message n'en parle pas`() {
        menuOf(mutableListOf(), offersKernel = false)

        assertThat(shown(MediaPieceAction.KEEP_IN_KERNEL)).isEqualTo(0)
        assertThat(shown(MediaPieceAction.SAVE)).isEqualTo(1)
    }

    @Test
    fun `le menu d'une piece et celui du message lisent les mots de la meme table`() {
        val piece = MessagePieceTarget.Action.entries.filter { it.media != null }

        piece.forEach { assertThat(pieceActionLabel(it)).isEqualTo(it.media!!.labelRes) }
        assertThat(MessageAction.entries.mapNotNull { it.media }).containsAtLeastElementsIn(piece.map { it.media })
    }

    @Test
    fun `ce que d'autres ecrans disent encore du meme geste est le meme mot, dans les sept langues`() {
        LANGUAGES.forEach { language ->
            val table = words("sdk-ui", language)
            val said = words("feature/chat", language) + words("feature/feed", language)
            SAID_ELSEWHERE.forEach { (name, action) ->
                assertWithMessage("$name, $language").that(said.getValue(name)).isEqualTo(table.getValue(TABLE.getValue(action)))
            }
        }
    }

    private fun words(module: String, language: String): Map<String, String> =
        generateSequence(File("").absoluteFile) { it.parentFile }.map { it.resolve("$module/src/main/res/$language") }.first { it.isDirectory }
            .listFiles().orEmpty().filter { it.extension == "xml" }
            .flatMap { file -> STRING.findAll(file.readText()).map { it.groupValues[1] to it.groupValues[2] } }
            .toMap()

    private companion object {
        val STRING = Regex("""<string name="([^"]+)"[^>]*>([^<]*)</string>""")
        val LANGUAGES = listOf("values", "values-fr", "values-es", "values-de", "values-pt", "values-it", "values-ar")
        val TABLE = mapOf(
            MediaPieceAction.REPLY to "media_reply_title",
            MediaPieceAction.FORWARD to "a11y_message_actions_forward",
            MediaPieceAction.IMAGER to "media_imager_title",
            MediaPieceAction.SAVE to "viewer_save",
            MediaPieceAction.KEEP_IN_KERNEL to "viewer_keep_in_kernel",
            MediaPieceAction.SHARE to "viewer_share_outside",
        )
        val SAID_ELSEWHERE = mapOf(
            "chat_action_reply" to MediaPieceAction.REPLY,
            "chat_action_forward" to MediaPieceAction.FORWARD,
            "chat_action_save_media" to MediaPieceAction.SAVE,
            "chat_action_keep_in_kernel" to MediaPieceAction.KEEP_IN_KERNEL,
            "share_action_share_out" to MediaPieceAction.SHARE,
            "feed_comment_imagine" to MediaPieceAction.IMAGER,
        )
    }
}

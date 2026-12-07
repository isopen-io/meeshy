package me.meeshy.app.chat

import android.content.Context
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.click
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ConversationClearance
import me.meeshy.sdk.model.PinAction
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import me.meeshy.feature.chat.R as ChatR
import me.meeshy.ui.R as UiR

/**
 * #21925 — l'appui long ouvre la SURCOUCHE d'iOS, pas une feuille du bas : la barre de réactions, la bulle mise en
 * avant à sa place et le menu d'actions compact collé dessous, sur un voile qu'on touche pour fermer.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h846dp-xxhdpi")
class MessageOverlayMenuTest {

    @get:Rule val compose = createComposeRule()
    private val context = ApplicationProvider.getApplicationContext<Context>()

    private val quick = listOf("❤️", "😂", "😮", "😢", "👍", "🙏", "🔥", "🎉", "👏", "😍", "🤔", "😡", "💯", "✨", "👀")

    private fun bubble() = BubbleContent(
        messageId = "m1",
        text = "Salut",
        isOutgoing = false,
        isTranslated = false,
        originalText = null,
        senderName = "Ana",
        showSenderName = false,
        isEdited = false,
        isDeleted = false,
        createdAtIso = null,
    )

    private data class Events(
        val reacted: MutableList<String> = mutableListOf(),
        var expanded: Int = 0,
        var dismissed: Int = 0,
        var replied: Int = 0,
    )

    private fun show(frameDp: Rect = Rect(24f, 400f, 224f, 460f)): Events {
        val events = Events()
        compose.setContent {
            val density = androidx.compose.ui.platform.LocalDensity.current.density
            // Le cadre source arrive en coordonnées de FENÊTRE (`boundsInWindow`) : la racine du test n'est pas à
            // l'origine de la fenêtre, la surcouche doit l'y ramener.
            var windowOrigin by remember { mutableStateOf<Offset?>(null) }
            MeeshyTheme {
                Box(Modifier.fillMaxSize().onGloballyPositioned { windowOrigin = it.positionInWindow() }) {
                val o = windowOrigin ?: return@Box
                MessageActionsSheet(
                    bubble = bubble(),
                    sourceFrame = Rect(frameDp.left * density + o.x, frameDp.top * density + o.y, frameDp.right * density + o.x, frameDp.bottom * density + o.y),
                    hero = { Box(Modifier.size(frameDp.width.dp, frameDp.height.dp)) },
                    canEdit = false,
                    canDeleteForEveryone = false,
                    pinAction = PinAction.Pin,
                    ownReactions = emptySet(),
                    quickReactions = quick,
                    accentColor = Color(0xFF6366F1),
                    onReact = { events.reacted += it },
                    onExpandPicker = { events.expanded++ },
                    onEdit = {},
                    onDeleteForEveryone = {},
                    onDeleteForMe = {},
                    onReply = { events.replied++ },
                    onForward = {},
                    onPin = {},
                    onStar = {},
                    onToggleOriginal = {},
                    onExploreLanguages = {},
                    onReport = {},
                    onOpenFile = {},
                    onShareFile = {},
                    onDismiss = { events.dismissed++ },
                    signalClearance = ConversationClearance.CLEAR,
                )
                }
            }
        }
        compose.waitForIdle()
        return events
    }

    @Test
    fun `le plus reste a portee d'un toucher, fige a droite de la bande`() {
        show()
        val plus = compose.onNodeWithContentDescription(context.getString(UiR.string.emoji_picker_expand))
        plus.assertIsDisplayed()
        assertThat(plus.getBoundsInRoot().right.value).isAtMost(411f - 16f + 0.5f)
    }

    @Test
    fun `toucher le plus ouvre la palette complete`() {
        val events = show()
        compose.onNodeWithContentDescription(context.getString(UiR.string.emoji_picker_expand)).performClick()
        assertThat(events.expanded).isEqualTo(1)
    }

    @Test
    fun `toucher un emoji reagit tout de suite`() {
        val events = show()
        compose.onNodeWithContentDescription(context.getString(UiR.string.emoji_react_with, "❤️")).performClick()
        assertThat(events.reacted).containsExactly("❤️")
    }

    @Test
    fun `une rangee d'action fait 44 dp, comme le menu iOS`() {
        show()
        compose.onNodeWithText(context.getString(ChatR.string.chat_action_reply)).assertHeightIsEqualTo(44.dp)
    }

    @Test
    fun `la bulle mise en avant se pose sur sa cellule et le menu colle 6 dp dessous`() {
        show(frameDp = Rect(24f, 400f, 224f, 460f))
        val hero = compose.onNodeWithTag(MessageOverlayTags.HERO).getBoundsInRoot()
        val menu = compose.onNodeWithTag(MessageOverlayTags.MENU).getBoundsInRoot()
        assertThat(hero.top.value).isWithin(1f).of(400f)
        assertThat(hero.left.value).isWithin(1f).of(24f)
        assertThat((menu.top - hero.bottom).value).isWithin(1f).of(6f)
    }

    @Test
    fun `la barre de reactions se pose au-dessus de la bulle`() {
        show()
        val hero = compose.onNodeWithTag(MessageOverlayTags.HERO).getBoundsInRoot()
        val bar = compose.onNodeWithTag(MessageOverlayTags.EMOJI_BAR).getBoundsInRoot()
        assertThat(bar.bottom.value).isAtMost(hero.top.value)
    }

    @Test
    fun `toucher le voile ferme la surcouche`() {
        val events = show()
        compose.onNodeWithTag(MessageOverlayTags.VEIL).performTouchInput { click(Offset(width / 2f, height * 0.05f)) }
        assertThat(events.dismissed).isEqualTo(1)
    }

    @Test
    fun `une action s'applique d'un toucher`() {
        val events = show()
        compose.onNodeWithText(context.getString(ChatR.string.chat_action_reply)).performClick()
        assertThat(events.replied).isEqualTo(1)
    }

    @Test
    fun `plus ouvre le menu complet en sections, la moderation en dernier, comme MessageMoreSheet`() {
        show()
        compose.onNodeWithText(context.getString(ChatR.string.message_menu_more)).performClick()

        val actions = compose.onNodeWithText(context.getString(ChatR.string.message_more_section_actions)).getBoundsInRoot()
        val moderation = compose.onNodeWithText(context.getString(ChatR.string.message_more_section_moderation)).getBoundsInRoot()
        val report = compose.onNodeWithText(context.getString(ChatR.string.chat_action_report)).getBoundsInRoot()
        val reply = compose.onNodeWithText(context.getString(ChatR.string.chat_action_reply)).getBoundsInRoot()
        assertThat(actions.bottom.value).isAtMost(reply.top.value)
        assertThat(reply.bottom.value).isAtMost(moderation.top.value)
        assertThat(moderation.bottom.value).isAtMost(report.top.value)
    }
}

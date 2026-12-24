package me.meeshy.app.chat

import android.app.Application
import android.content.res.Configuration
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.util.Locale
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.lifetime.MessageLifetimeText
import me.meeshy.sdk.model.relation.TalkieHeaderDelivery
import me.meeshy.sdk.model.relation.TalkieHeaderVoice
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.talkie.TALKIE_HEADER_BAR_TAG
import me.meeshy.ui.component.talkie.TalkieHeaderLive
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Le sablier de l'en-tête (#26334, planche #26338, loi 15) : la durée de vie des messages se lit repliée comme dépliée,
 * son toucher mène aux réglages, et désactivée elle ne se montre nulle part.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr")
class ChatHeaderLifetimeTest {

    @get:Rule
    val compose = createComposeRule()

    private val oneHour = "Durée de vie des messages : 1\u00A0h"
    private var opened = 0

    private fun pill(): SemanticsNodeInteraction = compose.onNodeWithContentDescription(oneHour)

    private fun showCollapsed(seconds: Int?, callSlotWidth: Dp = 0.dp, voice: TalkieHeaderVoice = TalkieHeaderVoice.NONE) {
        val talkie = TalkieHeaderLive(voice, TalkieHeaderDelivery.LIVE, MeeshyPalette.Indigo500, MeeshyPalette.Purple500)
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme {
                    Box {
                        ChatConversationHeaderBand(
                            accentColor = MeeshyPalette.Indigo500,
                            actionsHidden = false,
                            otherUnread = 0,
                            onBack = {},
                            onSearch = {},
                            onToggle = {},
                            callSlot = { Spacer(Modifier.width(callSlotWidth)) },
                            avatar = { Box(Modifier.size(44.dp).testTag("avatar")) },
                            talkieChrome = talkie.chrome,
                            lifetime = chatHeaderLifetime(seconds)?.let { said ->
                                { ChatHeaderLifetimePill(said, MeeshyPalette.Indigo500, onOpen = { opened += 1 }) }
                            },
                        )
                        ChatHeaderTalkieBar(talkie)
                    }
                }
            }
        }
    }

    private fun showExpanded(seconds: Int?) {
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme {
                    ChatConversationExpandedBand(
                        title = "Voyage à Dakar",
                        accentColor = MeeshyPalette.Indigo500,
                        otherUnread = 0,
                        encryption = ChatHeaderEncryptionBadge.SERVER,
                        onBack = {},
                        onToggle = {},
                        onTitleTap = {},
                        subtitle = {},
                        avatar = { Box(Modifier.size(44.dp)) },
                        lifetime = {
                            chatHeaderLifetime(seconds)?.let { said ->
                                ChatHeaderLifetimeChip(said, MeeshyPalette.Indigo500, onOpen = { opened += 1 })
                            }
                        },
                    )
                }
            }
        }
    }

    @Test
    fun `the header reads the lifetime of the open conversation`() {
        val lasting = ApiConversation(id = "c1", type = "group", messageLifetimeSeconds = 3600)

        assertThat(ChatHeaderController.headerStateOf(lasting, 0, "me").messageLifetimeSeconds).isEqualTo(3600)
        assertThat(ChatHeaderController.headerStateOf(lasting.copy(messageLifetimeSeconds = null), 0, "me").messageLifetimeSeconds).isNull()
    }

    @Test
    fun `folded, the hourglass and its value stand right after the back button and open the settings`() {
        showCollapsed(seconds = 3600)

        val back = compose.onNodeWithContentDescription("Retour").getUnclippedBoundsInRoot()
        val shown = pill().assertHasClickAction().getUnclippedBoundsInRoot()
        assertThat(shown.left.value).isAtLeast(back.right.value)
        assertThat((shown.top + shown.bottom).value / 2).isWithin(1f).of((back.top + back.bottom).value / 2)
        compose.onNodeWithText("1\u00A0h", useUnmergedTree = true).assertExists()

        pill().performClick()
        assertThat(opened).isEqualTo(1)
    }

    @Test
    fun `on a full row the hourglass goes below, no action nor the avatar leaves the screen`() {
        showCollapsed(seconds = 3600, callSlotWidth = FULL_ROW)

        val screen = compose.onRoot().getUnclippedBoundsInRoot()
        val back = compose.onNodeWithContentDescription("Retour").getUnclippedBoundsInRoot()
        val avatar = compose.onNodeWithTag("avatar").getUnclippedBoundsInRoot()
        val shown = pill().getUnclippedBoundsInRoot()
        assertThat(shown.top.value).isAtLeast(back.bottom.value)
        assertThat(shown.left.value).isWithin(1f).of(back.left.value)
        assertThat((avatar.right - avatar.left).value).isWithin(1f).of(44f)
        assertThat(avatar.right.value).isAtMost(screen.right.value)
        assertThat((avatar.top + avatar.bottom).value / 2).isWithin(1f).of((back.top + back.bottom).value / 2)

        pill().performClick()
        assertThat(opened).isEqualTo(1)
    }

    @Test
    fun `while the talkie spans the bar the hourglass leaves the screen reader and does not thicken the bar`() {
        showCollapsed(seconds = 3600, callSlotWidth = FULL_ROW, voice = TalkieHeaderVoice.OUTGOING)

        compose.onAllNodesWithContentDescription(oneHour).assertCountEquals(0)
        val bar = compose.onNodeWithTag(TALKIE_HEADER_BAR_TAG).getUnclippedBoundsInRoot()
        assertThat((bar.bottom - bar.top).value).isWithin(1f).of(44f)
    }

    @Test
    fun `unfolded, the same lifetime sits under the name and opens the settings`() {
        showExpanded(seconds = 3600)

        val name = compose.onNodeWithText("Voyage à Dakar").getUnclippedBoundsInRoot()
        assertThat(pill().assertHasClickAction().getUnclippedBoundsInRoot().top.value).isAtLeast(name.bottom.value)

        pill().performClick()
        assertThat(opened).isEqualTo(1)
    }

    @Test
    fun `without a lifetime the folded header shows no hourglass`() {
        showCollapsed(seconds = null)
        compose.onAllNodesWithContentDescription("Durée de vie", substring = true).assertCountEquals(0)
    }

    @Test
    fun `without a lifetime the unfolded header shows no hourglass`() {
        showExpanded(seconds = null)
        compose.onAllNodesWithContentDescription("Durée de vie", substring = true).assertCountEquals(0)
    }

    @Test
    fun `a guest reads the lifetime under the name and has no settings to open`() {
        compose.setContent {
            MeeshyTheme {
                ChatGuestHeaderBar(
                    title = "Voyage à Dakar",
                    avatarUrl = null,
                    shareUrl = null,
                    accentColor = MeeshyPalette.Indigo500,
                    onClose = {},
                    lifetime = chatHeaderLifetime(3600),
                )
            }
        }

        val name = compose.onNodeWithText("Voyage à Dakar").getUnclippedBoundsInRoot()
        assertThat(pill().assertHasNoClickAction().getUnclippedBoundsInRoot().top.value).isAtLeast(name.bottom.value)
    }

    @Test
    fun `the screen reader hears the name of the setting then its value, in the seven languages`() {
        val said = mapOf(
            "fr" to "Durée de vie des messages : 1 h",
            "en" to "Message lifetime: 1 hr",
            "es" to "Duración de los mensajes: 1 h",
            "pt" to "Duração das mensagens: 1 h",
            "de" to "Lebensdauer der Nachrichten: 1 Std.",
            "it" to "Durata dei messaggi: 1 h",
            "ar" to "مدة بقاء الرسائل: 1 س",
        )
        val application = ApplicationProvider.getApplicationContext<Application>()
        said.forEach { (language, sentence) ->
            val configuration = Configuration(application.resources.configuration).apply { setLocale(Locale.forLanguageTag(language)) }
            val spoken = application.createConfigurationContext(configuration)
                .getString(R.string.chat_header_lifetime, MessageLifetimeText.full(3600, language))
            assertWithMessage(language).that(spoken.replace('\u00A0', ' ')).isEqualTo(sentence)
        }
    }

    private companion object {
        /** De quoi remplir la rangée des 320 dp du banc sans que le sablier y tienne. */
        val FULL_ROW = 100.dp
    }
}

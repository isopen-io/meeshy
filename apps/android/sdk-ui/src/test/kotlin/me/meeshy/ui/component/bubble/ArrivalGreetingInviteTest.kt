package me.meeshy.ui.component.bubble

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.JoinNoticePresentation
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** L'arrivée d'un membre porte l'invite « dis-lui salut », en gras, qui écrit son pseudo dans le composeur (#16338). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ArrivalGreetingInviteTest {

    @get:Rule
    val compose = createComposeRule()

    private fun join(greetHandle: String?) = JoinNoticePresentation(
        primaryName = "Awa",
        handle = "awa",
        showsNoAccountBadge = false,
        rules = null,
        participantId = "p1",
        greetHandle = greetHandle,
    )

    private val accent = Color(0xFF10B981)

    private fun show(join: JoinNoticePresentation, onSayHi: (() -> Unit)?) = compose.setContent {
        MeeshyTheme {
            JoinNoticeCard(join = join, createdAtIso = null, onOpenProfile = null, accentColor = accent, onSayHi = onSayHi)
        }
    }

    @Test
    fun `toucher l invite d une arrivee salue l arrivant`() {
        var greeted = 0
        show(join("awa")) { greeted++ }
        compose.onNodeWithText("Say hi").assertExists()
        compose.onNodeWithTag(ARRIVAL_GREETING_INVITE_TAG).performClick()
        assertThat(greeted).isEqualTo(1)
    }

    @Test
    fun `une arrivee sans pseudo a saluer ne porte aucune invite`() {
        show(join(null)) {}
        compose.onAllNodesWithTag(ARRIVAL_GREETING_INVITE_TAG).assertCountEquals(0)
    }

    @Test
    fun `sans droit d ecrire l arrivee ne porte aucune invite`() {
        show(join("awa"), onSayHi = null)
        compose.onAllNodesWithTag(ARRIVAL_GREETING_INVITE_TAG).assertCountEquals(0)
    }

    private fun arrivals(onSayHi: (() -> Unit)?) = compose.setContent {
        MeeshyTheme {
            SystemNoticeLine(
                content = BubbleContent(
                    messageId = "m1",
                    text = "Tom et Awa ont rejoint la conversation — dis-leur salut",
                    isOutgoing = false,
                    isTranslated = false,
                    originalText = null,
                    senderName = null,
                    showSenderName = false,
                    isEdited = false,
                    isDeleted = false,
                    createdAtIso = null,
                    isSystem = true,
                    isArrivalsNotice = true,
                ),
                callbacks = BubbleCallbacks(onSayHi = onSayHi),
                accentColor = accent,
            )
        }
    }

    @Test
    fun `les arrivees groupees se saluent par leur invite seule, jamais par la phrase`() {
        var greeted = 0
        arrivals { greeted++ }
        compose.onNodeWithText("Tom et Awa ont rejoint la conversation").performClick()
        assertThat(greeted).isEqualTo(0)
        compose.onNodeWithTag(ARRIVAL_GREETING_INVITE_TAG).assertTextEquals("dis-leur salut").performClick()
        assertThat(greeted).isEqualTo(1)
    }

    @Test
    fun `sans droit d ecrire les arrivees groupees ne gardent que leur phrase`() {
        arrivals(onSayHi = null)
        compose.onNodeWithText("Tom et Awa ont rejoint la conversation").assertExists()
        compose.onAllNodesWithTag(ARRIVAL_GREETING_INVITE_TAG).assertCountEquals(0)
    }

    @Test
    fun `l invite d une arrivee prend la couleur de la conversation`() {
        assertThat(arrivalGreetingInviteStyle(accent).color).isEqualTo(accent)
        assertThat(arrivalGreetingInviteStyle(accent).fontWeight).isEqualTo(FontWeight.Bold)
    }
}

package me.meeshy.ui.component.feedback

import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.window.Dialog
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.sdk.relation.BringNotice
import me.meeshy.ui.component.FeedbackKind
import me.meeshy.ui.component.bring.bringNoticeSaidByToast
import me.meeshy.ui.component.feedbackAccentColor
import me.meeshy.ui.component.lock.LockPinSheet
import me.meeshy.ui.component.lock.LockPinSheetTexts
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

/** Un refus descend du haut, à la couleur de sa nature, et reste lisible au-dessus d'une feuille (#26116). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class RefusalToastTest {

    @get:Rule
    val compose = createComposeRule()

    private val center = FeedbackToastCenter()

    @Test
    fun `vert, orange et rouge portent chacun leur fond`() {
        assertThat(feedbackAccentColor(FeedbackKind.Success)).isEqualTo(MeeshyPalette.Success)
        assertThat(feedbackAccentColor(FeedbackKind.Warning)).isEqualTo(MeeshyPalette.Orange500)
        assertThat(feedbackAccentColor(FeedbackKind.Error)).isEqualTo(MeeshyPalette.Error)
    }

    @Test
    fun `un code faux se dit une seule fois, en orange, et plus sur le pave`() {
        var error by mutableStateOf<String?>(null)
        compose.setContent {
            CompositionLocalProvider(LocalFeedbackToastCenter provides center) {
                MeeshyTheme {
                    LockPinSheet(LockPinSheetTexts("Code", "", error, "0 / 4", "Effacer"), 0, 4, true, {}, {}, {})
                }
            }
        }
        error = "Code incorrect"
        compose.waitForIdle()
        assertThat(center.current.value?.message).isEqualTo("Code incorrect")
        assertThat(center.current.value?.kind).isEqualTo(FeedbackToastKind.WARNING)
        compose.onNodeWithText("Code incorrect").assertDoesNotExist()
    }

    @Test
    fun `trop d'essais, la duree de l'attente reste sur le pave en plus du toast rouge`() {
        compose.setContent {
            CompositionLocalProvider(LocalFeedbackToastCenter provides center) {
                MeeshyTheme { LockPinSheet(LockPinSheetTexts("Code", "", null, "0 / 4", "Effacer", retryInSeconds = 90), 0, 4, true, {}, {}, {}) }
            }
        }
        compose.waitForIdle()
        val wait = "Too many attempts. Try again in 1 minute, 30 seconds"
        assertThat(center.current.value?.message).isEqualTo(wait)
        assertThat(center.current.value?.kind).isEqualTo(FeedbackToastKind.ERROR)
        compose.onNodeWithText(wait).assertIsDisplayed()
    }

    @Test
    fun `sans pile de toasts, le refus s'ecrit sur le pave`() {
        compose.setContent {
            MeeshyTheme { LockPinSheet(LockPinSheetTexts("Code", "", "Code incorrect", "0 / 4", "Effacer"), 0, 4, true, {}, {}, {}) }
        }
        compose.onNodeWithText("Code incorrect").assertIsDisplayed()
    }

    @Test
    fun `le toast ouvre sa fenetre apres la feuille, donc au-dessus d'elle`() {
        compose.setContent {
            MeeshyTheme {
                Dialog(onDismissRequest = {}) { Text("La feuille") }
                FeedbackToastCenterHost(center)
            }
        }
        compose.waitForIdle()
        val sheet = ShadowDialog.getLatestDialog()
        center.show("Code incorrect", FeedbackToastKind.WARNING)
        compose.waitForIdle()
        compose.onNodeWithText("Code incorrect").assertIsDisplayed()
        assertThat(ShadowDialog.getLatestDialog()).isNotSameInstanceAs(sheet)
    }

    private fun bring(notice: BringNotice, inConversation: Boolean = false): List<String> {
        val opened = mutableListOf<String>()
        compose.setContent {
            CompositionLocalProvider(
                LocalFeedbackToastCenter provides center,
                LocalPersonConversationOpener provides PersonConversationOpener { opened += it },
            ) {
                MeeshyTheme {
                    bringNoticeSaidByToast(notice, "u2", "Awa", inConversation) {}
                    FeedbackToastCenterHost(center)
                }
            }
        }
        compose.waitForIdle()
        return opened
    }

    @Test
    fun `un Bring parti est vert, et le toucher mene a la conversation`() {
        val opened = bring(BringNotice.SENT)
        assertThat(center.current.value?.kind).isEqualTo(FeedbackToastKind.SUCCESS)
        compose.onNodeWithText("Ringing Awa").performClick()
        compose.waitForIdle()
        assertThat(opened).containsExactly("u2")
    }

    @Test
    fun `deja dans la conversation, il ne propose pas d'y aller`() {
        bring(BringNotice.SENT, inConversation = true)
        assertThat(center.current.value?.isTappable).isFalse()
    }

    @Test
    fun `un echec est rouge, sans destination`() {
        bring(BringNotice.FAILED)
        assertThat(center.current.value?.kind).isEqualTo(FeedbackToastKind.ERROR)
        assertThat(center.current.value?.isTappable).isFalse()
    }
}

package me.meeshy.app.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.composer.ComposerOneLineLayout
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #25394 — la barre est petite au repos ; la caméra et le micro sont posés À CÔTÉ du champ (iOS #25386). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w600dp-h900dp")
class ComposerRestAndBesideDoorsTest {

    @get:Rule
    val compose = createComposeRule()

    private var cameraOpened = 0

    private fun row(atRest: Boolean, focused: Boolean = false) = compose.setContent {
        MeeshyTheme(darkTheme = false) {
            Box(Modifier.width(600.dp).testTag("host")) {
                ComposerInputRow(
                    fieldValue = TextFieldValue(""),
                    onFieldChange = {},
                    placement = ComposerOneLineLayout.placement(
                        ComposerOneLineLayout.Context(fieldFocused = focused),
                    ),
                    trailing = emptyList(),
                    showsPlus = true,
                    attachmentTrayOpen = false,
                    sendEnabled = false,
                    accentColor = Color.Blue,
                    atRest = atRest,
                    actions = ComposerLineActions(
                        onToggleTray = {},
                        onRequestVoice = {},
                        onWand = {},
                        onMention = {},
                        onEmojiRail = {},
                        onLargeEmojis = {},
                        onPickLanguage = {},
                        onSend = {},
                        onCamera = { cameraOpened += 1 },
                        onLibrary = {},
                    ),
                )
            }
        }
    }

    private fun fieldShare(): Float {
        compose.waitForIdle()
        val field = compose.onNodeWithTag(COMPOSER_FIELD_TAG).getBoundsInRoot()
        val host = compose.onNodeWithTag("host").getBoundsInRoot()
        return (field.right - field.left).value / (host.right - host.left).value
    }

    @Test
    fun `au repos le champ prend au plus la moitie de la largeur`() {
        row(atRest = true)
        assertThat(fieldShare()).isAtMost(0.5f)
    }

    @Test
    fun `hors du repos le champ s'etend au-dela de la moitie`() {
        row(atRest = false, focused = true)
        assertThat(fieldShare()).isGreaterThan(0.5f)
    }

    private fun assertBesideNotInField() {
        compose.onNode(hasContentDescription("Camera") and hasAnyAncestor(hasTestTag(COMPOSER_BESIDE_TAG))).assertIsDisplayed()
        compose.onNode(hasContentDescription("Record voice message") and hasAnyAncestor(hasTestTag(COMPOSER_BESIDE_TAG))).assertIsDisplayed()
        compose.onNode(hasContentDescription("Camera") and hasAnyAncestor(hasTestTag(COMPOSER_FIELD_TAG))).assertDoesNotExist()
        compose.onNode(hasContentDescription("Record voice message") and hasAnyAncestor(hasTestTag(COMPOSER_FIELD_TAG))).assertDoesNotExist()
    }

    @Test
    fun `au repos la camera et le micro sont a cote du champ, hors de lui`() {
        row(atRest = true)
        assertBesideNotInField()
    }

    @Test
    fun `au focus la camera et le micro restent a cote du champ, hors de lui`() {
        row(atRest = false, focused = true)
        assertBesideNotInField()
    }

    @Test
    fun `toucher la camera posee a cote du champ ouvre la camera`() {
        row(atRest = true)
        compose.onNode(hasContentDescription("Camera") and hasAnyAncestor(hasTestTag(COMPOSER_BESIDE_TAG))).performClick()
        assertThat(cameraOpened).isEqualTo(1)
    }
}

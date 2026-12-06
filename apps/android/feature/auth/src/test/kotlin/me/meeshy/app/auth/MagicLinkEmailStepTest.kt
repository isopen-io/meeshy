package me.meeshy.app.auth

import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * L'étape « adresse » de la connexion par e-mail (iOS `MagicLinkView.emailInputContent`) : la baguette en héros,
 * la colonne posée au tiers haut de la feuille (un ressort au-dessus, deux dessous), le champ qui prend la main.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp")
class MagicLinkEmailStepTest {

    @get:Rule
    val compose = createComposeRule()

    private fun show() {
        compose.setContent {
            MeeshyTheme {
                RecoveryScaffold(title = "Email sign-in", onBack = {}, centered = true) {
                    MagicLinkEmailInput(state = MagicLinkUiState(), onEvent = {})
                }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `the wand hero leads the email step like iOS`() {
        show()

        compose.onNodeWithTag(MAGIC_LINK_HERO_TAG).assertExists()
    }

    @Test
    fun `the email field takes focus on its own, no tap needed`() {
        show()
        compose.mainClock.advanceTimeBy(400)
        compose.waitForIdle()

        compose.onNode(hasSetTextAction()).assertIsFocused()
    }

    @Test
    fun `the content sits in the upper third, not glued to the top with an empty bottom`() {
        show()

        val root = compose.onRoot().getBoundsInRoot()
        val header = compose.onNodeWithTag(RECOVERY_HEADER_TAG).getBoundsInRoot()
        val body = compose.onNodeWithTag(RECOVERY_BODY_TAG).getBoundsInRoot()
        val gapAbove = body.top - header.bottom
        val gapBelow = root.bottom - body.bottom

        assertThat(gapAbove.value).isGreaterThan(48f)
        assertThat(gapBelow.value).isGreaterThan(gapAbove.value * 1.5f)
    }
}

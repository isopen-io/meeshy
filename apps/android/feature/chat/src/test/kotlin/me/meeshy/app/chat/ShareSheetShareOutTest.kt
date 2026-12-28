package me.meeshy.app.chat

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.share.ShareAction
import me.meeshy.sdk.model.share.ShareLimitsReport
import me.meeshy.sdk.model.share.SharePlan
import me.meeshy.sdk.model.share.ShareTitle
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #25206 — Envoyer, c'est dans Meeshy ; Partager, au-dehors : la feuille d'envoi porte les deux, et reste ouverte quand seul le second vaut. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ShareSheetShareOutTest {

    @get:Rule
    val compose = createComposeRule()

    private val plan = SharePlan(
        title = ShareTitle.FORWARD, kept = listOf("m1"), withdrawn = emptyList(), blocked = null,
        actions = listOf(ShareAction.SEND, ShareAction.SHARE_OUT), withheld = emptyList(), grouping = null, caption = null,
        flameMaxDurationSeconds = null, blurInherited = false, encryption = null, limits = ShareLimitsReport(0, 0, 0, 0, 0), canSend = false,
    )

    private fun actions(onShareOut: (() -> Unit)? = null, onKeepInKernel: (() -> Unit)? = null) = ShareSheetActions(
        onQueryChange = {}, onToggle = {}, onCaptionChange = {}, onDurationChange = {}, onSend = {}, onDismiss = {},
        onShareOut = onShareOut, onKeepInKernel = onKeepInKernel,
    )

    private fun sheet(forward: ForwardUiState, actions: ShareSheetActions, leaving: SendSheetShareOut? = null) {
        compose.setContent { MeeshyTheme { ShareSheet(forward, Color.Blue, actions, leaving = leaving) } }
    }

    private val leaveOnly = ForwardUiState(sourceMessageId = "m1", sendsInMeeshy = false)

    @Test
    fun `Partager se tient en tete de la feuille, avant le Kernel, et un toucher suffit`() {
        var shared = 0
        sheet(ForwardUiState(sourceMessageId = "m1", plan = plan), actions(onShareOut = { shared++ }, onKeepInKernel = {}), SendSheetShareOut.Text("Bonjour"))

        val share = compose.onNodeWithText("Share").assertIsDisplayed()
        val kernel = compose.onNodeWithText("Add to Kernel").assertIsDisplayed()
        assertThat(share.fetchSemanticsNode().boundsInRoot.left).isLessThan(kernel.fetchSemanticsNode().boundsInRoot.left)
        compose.onNodeWithText(SEARCH).assertExists()
        compose.onAllNodesWithText("Forward").assertCountEquals(2)
        share.performClick()

        assertThat(shared).isEqualTo(1)
    }

    @Test
    fun `un contenu retenu n'a pas de Partager`() {
        sheet(ForwardUiState(sourceMessageId = "m1", plan = plan), actions())

        compose.onNodeWithText("Share").assertDoesNotExist()
    }

    @Test
    fun `un message qui ne peut que sortir montre ce qui sort, sans destinataire ni Envoyer`() {
        sheet(leaveOnly, actions(onShareOut = {}), SendSheetShareOut.Text("Bonjour"))

        compose.onNodeWithText("Bonjour").assertIsDisplayed()
        compose.onNodeWithText("Share").assertIsDisplayed()
        compose.onAllNodesWithText("Forward").assertCountEquals(1)
        compose.onNodeWithText(SEARCH).assertDoesNotExist()
    }

    @Test
    fun `quand plus rien ne peut sortir, la feuille le dit au lieu de rester vide`() {
        sheet(leaveOnly, actions())

        compose.onNodeWithText("Share").assertDoesNotExist()
        compose.onNodeWithText(UNAVAILABLE).assertIsDisplayed()
    }

    private companion object {
        const val UNAVAILABLE = "The original message is no longer available."
        const val SEARCH = "Search for a person or a group"
    }
}

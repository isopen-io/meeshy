package me.meeshy.app.chat

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.sdk.model.conversationoptions.ConversationTranslationChoice
import me.meeshy.sdk.translation.TranslationDisplaySettings
import me.meeshy.sdk.translation.TranslationEngineDecision
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** L'offre de tout traduire, dans la vraie barre (#26427). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ComposerTranslationOfferBandTest {

    @get:Rule
    val compose = createComposeRule()

    private val scope = CoroutineScope(Dispatchers.Unconfined + Job())
    private val written = mutableListOf<ConversationTranslationChoice>()
    private var draft by mutableStateOf("")
    private var isReadOnly by mutableStateOf(false)

    private val visit = ChatTranslationVisit(scope, object : ChatTranslationVisit.Port {
        private var shown = false
        override fun settings() = TranslationDisplaySettings.Settings()
        override fun wasShown() = shown
        override fun remember() {
            shown = true
        }
        override suspend fun write(choice: ConversationTranslationChoice): Boolean = written.add(choice)
    })

    @After
    fun tearDown() = scope.cancel()

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )

    private fun showComposer() = compose.setContent {
        MeeshyTheme(darkTheme = false) {
            CompositionLocalProvider(LocalChatTranslationVisit provides visit) {
                ChatComposer(
                    draft = draft, draftRevision = draft.length, canSend = draft.isNotBlank(), isEditing = false,
                    affordances = if (isReadOnly) ComposerAffordances.CLOSED else everything,
                    slowMode = SlowModeState.UNTHROTTLED, replyBanner = null,
                    clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
                    onDraftChange = {}, onPickLanguage = {}, onSend = {}, onCancelEdit = {},
                    onCancelReply = {}, onRemoveClipboard = {}, onPickFile = { _, _, _ -> },
                )
            }
        }
    }

    private fun translateTwoSuites() = compose.runOnIdle {
        visit.translated(listOf("a"), TranslationEngineDecision.Meeshy)
        visit.translated(listOf("b"), TranslationEngineDecision.Meeshy)
    }

    @Test
    fun `the offer names the setting and turning it on confirms in the same place`() {
        showComposer()
        translateTwoSuites()
        compose.onNodeWithText("Always translate this conversation", useUnmergedTree = true).assertIsDisplayed()

        compose.onNodeWithTag(COMPOSER_TRANSLATION_OFFER_VERB_TAG).performClick()

        compose.onNodeWithText("This conversation is translated", useUnmergedTree = true).assertIsDisplayed()
        assertThat(written).containsExactly(ConversationTranslationChoice.TRANSLATED)
    }

    @Test
    fun `closing it takes it away and writes nothing`() {
        showComposer()
        translateTwoSuites()
        compose.onNodeWithContentDescription("Close").performClick()
        compose.onNodeWithTag(COMPOSER_TRANSLATION_OFFER_TAG).assertDoesNotExist()
        assertThat(written).isEmpty()
    }

    @Test
    fun `writing takes the offer away`() {
        showComposer()
        translateTwoSuites()
        compose.runOnIdle { draft = "Salut" }
        compose.onNodeWithTag(COMPOSER_TRANSLATION_OFFER_TAG).assertDoesNotExist()
    }

    @Test
    fun `a read-only thread has no band, so the offer is neither shown nor used up`() {
        isReadOnly = true
        showComposer()
        translateTwoSuites()
        compose.onNodeWithTag(COMPOSER_TRANSLATION_OFFER_TAG).assertDoesNotExist()

        compose.runOnIdle { isReadOnly = false }
        compose.runOnIdle { visit.translated(listOf("c"), TranslationEngineDecision.Meeshy) }
        compose.onNodeWithTag(COMPOSER_TRANSLATION_OFFER_TAG).assertIsDisplayed()
    }
}

package me.meeshy.app.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.PendingAttachmentsState
import me.meeshy.sdk.model.media.MediaPresentation
import me.meeshy.sdk.model.navigation.PresentedSurfaceKind
import me.meeshy.sdk.model.navigation.PresentedSurfaceLedger
import me.meeshy.sdk.model.navigation.PresentedSurfaceToken
import me.meeshy.sdk.model.navigation.PresentedSurfaceYield
import me.meeshy.ui.component.surface.LocalPresentedSurfaces
import me.meeshy.ui.component.surface.PresentedSurfaceDeclarations
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #26637 — la conversation demandée (notification, lien, raccourci) est déjà à l'écran, sous une feuille : la feuille part,
 * le message se voit. Le guichet joué est la loi de l'application ([PresentedSurfaceLedger]).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ChatPresentedSurfacesTest {

    @get:Rule
    val compose = createComposeRule()

    private val router = object : PresentedSurfaceDeclarations {
        val ledger = PresentedSurfaceLedger(nowMillis = System::currentTimeMillis)

        override fun declare(kind: PresentedSurfaceKind, answer: () -> PresentedSurfaceYield, close: () -> Unit): PresentedSurfaceToken =
            ledger.declare(kind, answer = answer, close = close)

        override fun retire(token: PresentedSurfaceToken) = ledger.retire(token)
    }

    private val pinnedTitle = ApplicationProvider.getApplicationContext<android.content.Context>().getString(R.string.chat_pinned_sheet_title)
    private var state by mutableStateOf(ChatUiState(showSkeleton = false))
    private var landing by mutableStateOf(ChatLandingState())
    private val sheets = ChatSheetVisibility()
    private val actions = chatHostActions { close -> state = close(state) }

    private fun host() = ChatHostContext(
        state = state,
        composerText = kotlinx.coroutines.flow.MutableStateFlow(ComposerTextState()),
        pending = PendingAttachmentsState(),
        accentColor = MeeshyPalette.Indigo500,
        actions = actions,
        navigation = ChatNavigationActions(
            onBack = {},
            onStartCall = { _, _ -> },
            onRejoinCall = { _, _ -> },
            onCreateShareLink = {},
            hasLocalLiveCall = false,
        ),
        sheets = sheets,
        bubbleFrames = mutableMapOf(),
        landing = landing,
    )

    private fun conversationIsAsked(): Boolean {
        var closed = false
        compose.runOnUiThread { router.ledger.clearForConversation(scope = null) { closed = it } }
        compose.waitForIdle()
        return closed
    }

    private fun change(block: () -> Unit) {
        compose.runOnUiThread(block)
        compose.waitForIdle()
    }

    @Test
    fun `a sheet over the thread leaves the screen when its conversation is asked again`() {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalPresentedSurfaces provides router) { Column { ChatSheetsHost(host()) } }
            }
        }
        change { state = state.copy(isPinnedSheetOpen = true) }
        compose.onNodeWithText(pinnedTitle).assertExists()

        assertThat(conversationIsAsked()).isTrue()

        assertThat(state.isPinnedSheetOpen).isFalse()
        compose.onNodeWithText(pinnedTitle).assertDoesNotExist()
        assertThat(router.ledger.declaredKinds).isEmpty()
    }

    @Test
    fun `every sheet the thread holds declares itself, and leaves when a conversation is asked`() {
        var localOpen by mutableStateOf(false)
        compose.setContent {
            CompositionLocalProvider(LocalPresentedSurfaces provides router) {
                DeclareThreadSheets(host(), polls = null, localOpen = localOpen) { localOpen = false }
            }
        }
        val doors: Map<String, () -> Unit> = mapOf(
            "la photo en plein écran" to { state = state.copy(imageViewer = ConversationGallery(pages = emptyList(), startIndex = 0)) },
            "le menu d'un message" to { state = state.copy(actionMessageId = "m1") },
            "le choix d'une réaction" to { state = state.copy(emojiPickerMessageId = "m1") },
            "les épinglés" to { state = state.copy(isPinnedSheetOpen = true) },
            "le fil des réponses" to { state = state.copy(replyThreadParentId = "m1") },
            "Envoyer" to { state = state.copy(forward = ForwardUiState(sourceMessageId = "m1")) },
            "Signaler" to { state = state.copy(reportForm = ReportMessageForm(messageId = "m1")) },
            "la traduction" to { state = state.copy(translationSheetMessageId = "m1") },
            "la fiche" to { sheets.info = true },
            "les médias" to { sheets.media = true },
            "les membres" to { sheets.members = true },
            "les statistiques" to { sheets.stats = true },
            "les réglages" to { sheets.settings = true },
            "l'apparence" to { sheets.appearance = true },
            "le chiffrement" to { sheets.encryption = true },
            "le numéro de sécurité" to { sheets.securityVerification = true },
            "une feuille de l'hôte" to { localOpen = true },
        )

        doors.forEach { (name, open) ->
            assertThat(router.ledger.declaredKinds).isEmpty()
            change(open)
            assertWithMessage(name).that(router.ledger.declaredKinds).containsExactly(PresentedSurfaceKind.SHEET)

            assertWithMessage(name).that(conversationIsAsked()).isTrue()

            assertWithMessage(name).that(state.hasThreadSheet || sheets.isAnyOpen || localOpen).isFalse()
        }
    }

    @Test
    fun `a message joined by returning to the thread is not left under the sheet the thread kept`() {
        state = state.copy(forward = ForwardUiState(sourceMessageId = "m1"))
        compose.setContent { DeclareThreadSheets(host(), polls = null, localOpen = false, closeLocal = {}) }
        compose.waitForIdle()
        assertThat(state.hasThreadSheet).isTrue()

        change { landing = ChatLandingState(highlightedMessageId = "m2") }

        assertThat(state.hasThreadSheet).isFalse()
    }

    @Test
    fun `a media in full screen leaves when the thread lands on a message, or when its conversation is asked again`() {
        val media = ChatMediaHost(dismissImageViewer = {})
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalPresentedSurfaces provides router) { ChatListHost(host(), media = media) }
            }
        }
        change { media.open(MediaPresentation.Image("m1", 0)) }
        assertThat(router.ledger.declaredKinds).containsExactly(PresentedSurfaceKind.MEDIA_GALLERY)

        change { landing = ChatLandingState(highlightedMessageId = "m2") }

        assertThat(media.active).isNull()
        change { media.open(MediaPresentation.Image("m1", 0)) }

        assertThat(conversationIsAsked()).isTrue()

        assertThat(media.active).isNull()
        assertThat(router.ledger.declaredKinds).isEmpty()
    }
}

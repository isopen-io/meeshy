package me.meeshy.app.conversations

import android.app.Activity
import android.content.Context
import android.view.Window
import android.view.WindowManager
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiConversationPreferences
import me.meeshy.sdk.model.chrome.CollapsibleHeaderMetrics
import me.meeshy.sdk.model.conversationlist.ConversationListScope
import me.meeshy.sdk.model.conversationlist.ConversationPullReveal
import me.meeshy.sdk.model.search.ListMessageSearchState
import me.meeshy.sdk.model.story.PinnedBandReveal
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * iOS `ConversationListView` : le rail de stories puis les filtres sont les premières lignes de la liste, ils
 * défilent avec elle (#13664). L'en-tête, lui, ne cède rien : « Chats » et ses boutons restent affichés et actifs, et
 * la bande épinglée a sa rangée sous eux (#24573). Monte l'ÉCRAN réel (ViewModel simulé) et fait défiler la liste
 * peuplée.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ConversationListScreenScrollTest {

    @get:Rule
    val compose = createComposeRule()

    private fun conversations(count: Int, pinned: Int = 0) =
        (1..count).map {
            ApiConversation(
                id = "c$it",
                title = "Conv $it",
                type = "group",
                userPreferences = listOf(ApiConversationPreferences(isPinned = it <= pinned)),
            )
        }

    private fun string(id: Int) = ApplicationProvider.getApplicationContext<Context>().getString(id)

    private val headerButtons =
        listOf(R.string.conversations_header_friends_map, R.string.conversations_header_friends, R.string.conversations_new)

    private val bandSlot: @Composable (reveal: Float) -> Unit = { reveal ->
        Box(Modifier.fillMaxWidth().height((PinnedBandReveal.BAND_HEIGHT_DP * reveal).dp).testTag(BAND_TAG))
    }

    private fun screen(
        count: Int,
        pinned: Int = 0,
        skeleton: Boolean = false,
        pinnedBand: (@Composable (reveal: Float) -> Unit)? = null,
    ): MutableStateFlow<ConversationListUiState> {
        val state = MutableStateFlow(ConversationListUiState(conversations = conversations(count, pinned), showSkeleton = skeleton))
        val viewModel = mockk<ConversationListViewModel>(relaxed = true) {
            every { this@mockk.state } returns state
            every { rowSignals } returns MutableStateFlow(ConversationRowSignals())
            every { rememberedSections } returns MutableStateFlow<Set<String>?>(null)
            every { messageSearch } returns MutableStateFlow(ListMessageSearchState.Idle)
            every { pullRefreshSucceeded } returns emptyFlow()
            every { openConversation } returns emptyFlow()
            every { dialogs } returns mockk<ConversationListDialogController>(relaxed = true) {
                every { dialog } returns MutableStateFlow(null)
                every { effects } returns emptyFlow()
            }
            every { shelves } returns mockk<ConversationListShelves>(relaxed = true) {
                every { reveal } returns MutableStateFlow(ConversationPullReveal())
                every { notices } returns emptyFlow()
            }
            every { protectedSettings } returns ProtectedChatsSettings(CoroutineScope(Dispatchers.Unconfined), InMemoryConversationLockStore())
        }
        compose.setContent {
            window = (LocalContext.current as Activity).window
            MeeshyTheme {
                ConversationListScreen(
                    onConversationClick = {},
                    onLogout = {},
                    viewModel = viewModel,
                    header = { Box(Modifier.height(120.dp).testTag("rail")) { Text("rail") } },
                    pinnedBand = pinnedBand,
                )
            }
        }
        return state
    }

    private var window: Window? = null

    private fun isOutOfRecents(): Boolean = compose.runOnIdle {
        (checkNotNull(window).attributes.flags and WindowManager.LayoutParams.FLAG_SECURE) != 0
    }

    @Test
    fun `l'etagere des chats proteges reste hors des applications recentes et des captures, et elle seule`() {
        val state = screen(count = 3)
        assertThat(isOutOfRecents()).isFalse()

        state.value = state.value.copy(scope = ConversationListScope(showsProtected = true))
        assertThat(isOutOfRecents()).isTrue()

        state.value = state.value.copy(scope = ConversationListScope())
        assertThat(isOutOfRecents()).isFalse()
    }

    @Test
    fun `liste peuplee le rail et les filtres sont en tete de liste`() {
        screen(count = 40)

        compose.onNodeWithTag("rail").assertIsDisplayed()
    }

    @Test
    fun `liste peuplee faire defiler la liste emporte le rail`() {
        screen(count = 40)

        compose.onNodeWithTag(CONVERSATION_LIST_TAG).performTouchInput { swipeUp() }
        compose.waitForIdle()

        compose.onNodeWithTag("rail").assertDoesNotExist()
    }

    @Test
    fun `liste en sections epingles puis mes conversations le rail defile aussi`() {
        screen(count = 40, pinned = 2)

        compose.onNodeWithTag("rail").assertIsDisplayed()
        compose.onNodeWithTag(CONVERSATION_LIST_TAG).performTouchInput { swipeUp() }
        compose.waitForIdle()

        compose.onNodeWithTag("rail").assertDoesNotExist()
    }

    @Test
    fun `squelette le rail est la premiere ligne de la meme liste, il defile avec elle`() {
        screen(count = 0, skeleton = true)

        compose.onNodeWithTag("rail").assertIsDisplayed()
        compose.onNodeWithTag(CONVERSATION_LIST_TAG).assertIsDisplayed()
    }

    @Test
    fun `liste vide le rail est a la meme place que liste peuplee`() {
        screen(count = 0, skeleton = false)

        compose.onNodeWithTag("rail").assertIsDisplayed()
        compose.onNodeWithTag(CONVERSATION_LIST_TAG).assertIsDisplayed()
    }

    @Test
    fun `pendant que la liste defile sous le doigt, Chats et ses trois boutons restent affiches et actifs (#24573)`() {
        screen(count = 40)

        compose.onNodeWithTag(CONVERSATION_LIST_TAG).performTouchInput {
            down(center)
            repeat(6) { moveBy(Offset(0f, -height * 0.05f)) }
        }
        compose.waitForIdle()

        headerButtons.forEach { label ->
            compose.onNodeWithContentDescription(string(label)).assertIsDisplayed().assertIsEnabled()
        }
        compose.onNodeWithText(string(R.string.conversations_title)).assertIsDisplayed()

        compose.onNodeWithTag(CONVERSATION_LIST_TAG).performTouchInput { up() }
    }

    @Test
    fun `liste defilee, Chats reste lu avec ses boutons et la bande epinglee a sa rangee sous lui, d'un bord a l'autre (#24573)`() {
        screen(count = 40, pinnedBand = bandSlot)

        compose.onNodeWithTag(CONVERSATION_LIST_TAG).performTouchInput { swipeUp() }
        compose.waitForIdle()

        val title = compose.onNodeWithText(string(R.string.conversations_title)).assertIsDisplayed().paintedBoundsInRoot()
        headerButtons.forEach { label ->
            compose.onNodeWithContentDescription(string(label)).assertIsDisplayed().assertIsEnabled()
        }
        val bandNode = compose.onNodeWithTag(BAND_TAG).assertIsDisplayed()
        val band = bandNode.getUnclippedBoundsInRoot()
        val screenWidthDp = ApplicationProvider.getApplicationContext<Context>().resources.configuration.screenWidthDp

        assertThat(title.height).isGreaterThan(0f)
        assertThat(bandNode.paintedBoundsInRoot().top).isAtLeast(title.bottom)
        assertThat(band.left.value).isWithin(PIXEL_DP).of(0f)
        assertThat((band.right - band.left).value).isWithin(PIXEL_DP).of(screenWidthDp.toFloat())
        assertThat((band.bottom - band.top).value).isWithin(PIXEL_DP).of(CollapsibleHeaderMetrics.PINNED_BAND_HEIGHT)
    }

    @Test
    fun `au repos la bande epinglee n'est pas montee et Chats tient la barre`() {
        screen(count = 40, pinnedBand = bandSlot)

        compose.onNodeWithTag(BAND_TAG).assertDoesNotExist()
        compose.onNodeWithText(string(R.string.conversations_title)).assertIsDisplayed()
    }

    /**
     * La boite PEINTE : « Chats » est reduit par un calque quand l'en-tete se replie, et sa boite de mise en page
     * garde la taille d'avant la reduction (#24573).
     */
    private fun SemanticsNodeInteraction.paintedBoundsInRoot() = fetchSemanticsNode().boundsInRoot

    private companion object {
        const val BAND_TAG = "bande-epinglee"
        const val PIXEL_DP = 1f
    }
}

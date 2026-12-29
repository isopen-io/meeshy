package me.meeshy.app.kernel

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import java.io.IOException
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.kept.KernelChatsAnswer
import me.meeshy.core.kernel.kept.KernelChatsConversation
import me.meeshy.core.kernel.kept.KernelChatsHeld
import me.meeshy.core.kernel.kept.KernelKeptAuthor
import me.meeshy.core.kernel.kept.KernelKeptMessage
import me.meeshy.core.kernel.kept.KernelKeptOrigin
import me.meeshy.core.kernel.kept.KernelKeptText
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelKeptContents
import me.meeshy.core.kernel.vault.KernelKeptEntry
import me.meeshy.core.kernel.vault.KernelKeptOpening
import me.meeshy.core.kernel.vault.KernelKeptSummary
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.ConversationFact
import me.meeshy.sdk.model.ConversationFacts
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.MessageApi
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import retrofit2.HttpException
import retrofit2.Response

/** #26055 — « Voir dans la conversation », sous un message gardé (iOS `KernelOpenConversationButton`). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w411dp-h891dp")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KernelChatsDoorViewTest {

    @get:Rule val compose = createComposeRule()

    private val origin = KernelKeptOrigin("c1", "m1", wasE2EE = false)
    private val opened = mutableListOf<KernelKeptOrigin>()
    private val asked = mutableListOf<KernelKeptOrigin>()

    private class App : LifecycleOwner {
        override val lifecycle = LifecycleRegistry(this).apply { currentState = Lifecycle.State.RESUMED }
    }

    private fun reader(app: LifecycleOwner? = null, isPresent: () -> Boolean = { true }, answer: suspend () -> KernelChatsAnswer) {
        val message = KernelKeptMessage(
            keptAt = "2026-12-24T10:00:00.000Z", sentAt = "2026-12-22T09:30:00.000Z", messageType = "text",
            author = KernelKeptAuthor("Awa"), ref = origin, text = KernelKeptText("Un matin", "fr"),
        )
        val contents = mockk<KernelKeptContents> { every { this@mockk.message } returns message }
        val summary = KernelKeptSummary.Message("Awa", 0, "text", "Un matin", pieceCount = 0, conversationId = "c1", conversationTitle = "Famille")
        val actions = KernelKeptActions(
            open = { KernelKeptOpening.Opened(contents) },
            languages = { listOf("fr") },
            chats = { door ->
                asked += door
                answer()
            },
            openConversation = { opened += it },
        )
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true, LocalLifecycleOwner provides (app ?: LocalLifecycleOwner.current)) {
                MeeshyTheme { if (isPresent()) KernelKeptReader(KernelKeptEntry("m1", 0, summary, "client"), actions, onClose = {}, onDelete = null) }
            }
        }
        compose.waitUntil { shows(VIEW) }
    }

    private fun shows(text: String) = compose.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    private fun tap(title: String) {
        compose.onNodeWithText(title).performScrollTo().performClick()
        compose.waitForIdle()
    }

    @Test
    fun `a reachable message opens its conversation`() {
        reader { KernelChatsAnswer.REACHABLE }

        tap(VIEW)

        assertThat(opened).containsExactly(origin)
    }

    @Test
    fun `while it asks, a second tap asks nothing more`() {
        val served = CompletableDeferred<KernelChatsAnswer>()
        reader { served.await() }

        repeat(2) { tap(VIEW) }
        assertThat(asked).hasSize(1)
        assertThat(opened).isEmpty()

        served.complete(KernelChatsAnswer.REACHABLE)
        compose.waitUntil { opened.isNotEmpty() }
        assertThat(opened).containsExactly(origin)
    }

    @Test
    fun `a conversation that is gone is said, and the copy stays`() {
        reader { KernelChatsAnswer.GONE }

        tap(VIEW)

        assertThat(shows("This conversation no longer exists. Your copy stays in the Kernel.")).isTrue()
        assertThat(shows("Un matin")).isTrue()
        assertThat(opened).isEmpty()
    }

    @Test
    fun `a message that is gone is said, then only the conversation is offered`() {
        reader { KernelChatsAnswer.MESSAGE_GONE }

        tap(VIEW)

        assertThat(shows("This message is no longer in the conversation. Your copy stays in the Kernel.")).isTrue()
        assertThat(shows(VIEW)).isFalse()
        assertThat(opened).isEmpty()

        tap("Open conversation")
        assertThat(opened).containsExactly(origin)
        assertThat(asked).hasSize(1)
    }

    @Test
    fun `an outage is said, and can be tried again`() {
        val answers = mutableListOf(KernelChatsAnswer.UNREACHABLE, KernelChatsAnswer.REACHABLE)
        reader { answers.removeAt(0) }

        tap(VIEW)
        assertThat(shows("Couldn't open the conversation. Check your connection.")).isTrue()
        assertThat(opened).isEmpty()

        tap(VIEW)
        assertThat(opened).containsExactly(origin)
    }

    @Test
    fun `a message that was closed takes no one to the chats`() {
        val served = CompletableDeferred<KernelChatsAnswer>()
        var isPresent by mutableStateOf(true)
        reader(isPresent = { isPresent }) { served.await() }
        tap(VIEW)

        isPresent = false
        compose.waitForIdle()
        served.complete(KernelChatsAnswer.REACHABLE)
        compose.waitForIdle()

        assertThat(opened).isEmpty()
    }

    @Test
    fun `an app that was left takes no one to the chats, and the button offers itself again`() {
        val served = CompletableDeferred<KernelChatsAnswer>()
        val app = compose.runOnUiThread { App() }
        reader(app) { served.await() }
        tap(VIEW)

        compose.runOnUiThread { app.lifecycle.handleLifecycleEvent(Lifecycle.Event.ON_STOP) }
        served.complete(KernelChatsAnswer.REACHABLE)
        compose.waitForIdle()
        assertThat(opened).isEmpty()

        compose.runOnUiThread { app.lifecycle.handleLifecycleEvent(Lifecycle.Event.ON_START) }
        compose.waitForIdle()
        tap(VIEW)
        assertThat(opened).containsExactly(origin)
    }

    /** Le seul délai servi, comme sur iPhone : le Kernel est refermé AVANT que la conversation ne s'ouvre. */
    @Test
    fun `the kernel is closed before the conversation opens`() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val gateway = HostGateway()
        val kernel = KernelViewModel(gateway, HostClients(), SilentStateEvents, StillForeground, scope, SystemKernelClock(), memoryPins(), FakeKeepAccount())
        val vault = (kernel.host.first { it is KernelHost.Ready } as KernelHost.Ready).vault
        assertThat(vault.create("246813")).isEqualTo(KernelCreateOutcome.CREATED)
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isTrue()
        val opens = AtomicInteger(0)

        kernel.leaveTo {
            assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
            opens.incrementAndGet()
        }

        assertThat(opens.get()).isEqualTo(1)
        scope.cancel()
    }

    private val conversations = mockk<ConversationRepository>()
    private val messages = mockk<MessageApi>()
    private val chats = KernelChatsReader(conversations, messages)

    private fun message(id: String) = ApiMessage(id = id, conversationId = "c1")

    @Test
    fun `the cache is enough for an active conversation`() = runTest {
        mapOf(ApiConversation(id = "c1") to true, ApiConversation(id = "c1", isActive = true) to true, ApiConversation(id = "c1", isActive = false) to false, null to false)
            .forEach { (cached, expected) ->
                coEvery { conversations.cachedById("c1") } returns cached
                assertWithMessage("$cached").that(chats.isKnown("c1")).isEqualTo(expected)
            }
    }

    @Test
    fun `the gateway settles an unknown conversation`() = runTest {
        val answers = mapOf(
            NetworkResult.Success(activity(true)) to KernelChatsConversation.OPEN,
            NetworkResult.Success(activity(false)) to KernelChatsConversation.GONE,
            NetworkResult.Failure(ApiError("", "CONVERSATION_NOT_FOUND", 404)) to KernelChatsConversation.GONE,
            NetworkResult.Failure(ApiError("", "HTTP_404", 404)) to KernelChatsConversation.UNKNOWN,
            NetworkResult.Failure(ApiError("", null, null)) to KernelChatsConversation.UNKNOWN,
        )
        answers.forEach { (served, expected) ->
            coEvery { conversations.fact("c1", ConversationFact.IS_ACTIVE) } returns served
            assertWithMessage("$served").that(chats.ask("c1")).isEqualTo(expected)
        }
        coVerify(exactly = 0) { conversations.getById(any()) }
    }

    private fun activity(isActive: Boolean) = ConversationFacts(null, null, isActive, null, served = setOf(ConversationFact.IS_ACTIVE))

    /** Un message retiré manque à la page qui l'entoure ; hors ligne, on n'affirme rien ; exclu de la conversation, on l'apprend là. */
    @Test
    fun `a message is held if the page around it carries it, and a refused page says its conversation is gone`() = runTest {
        val pages = mapOf<() -> ApiResponse<List<ApiMessage>>, KernelChatsHeld>(
            { ApiResponse(success = true, data = listOf(message("m0"), message("m1"))) } to KernelChatsHeld.HELD,
            { ApiResponse(success = true, data = listOf(message("m0"))) } to KernelChatsHeld.MISSING,
            { throw IOException() } to KernelChatsHeld.UNKNOWN,
            { throw refusal(404, """{"success":false,"error":"Conversation not found","code":"CONVERSATION_NOT_FOUND"}""") } to KernelChatsHeld.CONVERSATION_GONE,
            { throw refusal(404, "404 page not found") } to KernelChatsHeld.UNKNOWN,
        )
        pages.forEach { (page, expected) ->
            coEvery { messages.listAround("c1", "m1", KernelChatsReader.AROUND) } answers { page() }
            assertThat(chats.holds(origin)).isEqualTo(expected)
        }
        coVerify(exactly = 0) { conversations.getById(any()) }
        coVerify(exactly = 0) { conversations.fact(any(), any()) }
    }

    private fun refusal(status: Int, body: String) = HttpException(Response.error<Any>(status, body.toResponseBody()))

    private companion object {
        const val VIEW = "View in conversation"
    }
}

package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.core.kernel.keep.KernelKeeping
import me.meeshy.core.kernel.kept.KernelKeptRefusal
import me.meeshy.core.kernel.kept.KernelKeptSource
import me.meeshy.sdk.chat.InMemoryLocallyHiddenMessagesStore
import me.meeshy.sdk.chat.RoomStarredSource
import me.meeshy.sdk.conversation.ConversationOpeningMemory
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.conversation.LocalSendState
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageReplyPreview
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageDeletedEvent
import me.meeshy.sdk.model.MessageExpiredEvent
import me.meeshy.sdk.model.PinAction
import me.meeshy.sdk.model.SharedPlace
import me.meeshy.sdk.model.poll.PollReading
import me.meeshy.sdk.model.poll.PollResults
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.poll.PollGateway
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.MessageSocketManager
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.BubbleImage
import org.junit.Test

/**
 * #26055 — garder un message ENTIER depuis son menu ou la feuille « Envoyer » : offert quand le serveur garde des messages
 * et que le fil le juge gardable, figé au geste, relu sur la fiche stockée avant d'être écrit.
 */
class ChatMessageKernelKeepTest {

    private val id = "665f1c2ab3e4d5f6a7b8c9d0"
    private val quotedId = "665f1c2ab3e4d5f6a7b8c9d1"

    private fun bubble(text: String = "On se voit mardi", images: List<BubbleImage> = emptyList(), isBlurred: Boolean = false) = BubbleContent(
        messageId = id, text = text, isOutgoing = false, isTranslated = false, originalText = null, senderName = "Awa", showSenderName = false,
        isEdited = false, isDeleted = false, createdAtIso = null, images = images, isBlurred = isBlurred,
    )

    private fun menu(bubble: BubbleContent, keepsWholeMessage: Boolean, offersKernel: Boolean = true) = MessageActionMenu.actions(
        bubble.actionContext(
            canWrite = true, canEdit = true, pinAction = PinAction.Pin, hostedEntries = MessageAction.entries.toSet(),
            offersKernel = offersKernel, keepsWholeMessage = keepsWholeMessage,
        ),
    )

    @Test
    fun `a text is kept only when the server keeps messages and the Kernel is there`() {
        assertThat(menu(bubble(), keepsWholeMessage = true)).contains(MessageAction.KeepInKernel)
        assertThat(menu(bubble(), keepsWholeMessage = false)).doesNotContain(MessageAction.KeepInKernel)
        assertThat(menu(bubble(), keepsWholeMessage = true, offersKernel = false)).doesNotContain(MessageAction.KeepInKernel)
        assertThat(menu(bubble(isBlurred = true), keepsWholeMessage = true)).doesNotContain(MessageAction.KeepInKernel)
    }

    @Test
    fun `in a crowded menu, keeping a whole message moves to More before any everyday gesture`() {
        val offered = menu(bubble(text = "Regarde https://meeshy.me"), keepsWholeMessage = true)

        val before = MessageActionResolver.split(offered - MessageAction.KeepInKernel).primary
        val tiers = MessageActionResolver.split(offered, kernelYields = true)

        assertThat(tiers.primary).isEqualTo(before)
        assertThat(tiers.more).contains(MessageAction.KeepInKernel)
    }

    @Test
    fun `the send sheet keeps the only message it sends, never a chosen piece nor a selection`() {
        assertThat(ForwardUiState(sourceMessageId = id).wholeMessageId).isEqualTo(id)
        assertThat(ForwardUiState(sourceMessageId = id, pieceAttachmentId = "a1").wholeMessageId).isNull()
        assertThat(ForwardUiState(sourceMessageId = id, additionalSourceMessageIds = listOf(quotedId)).wholeMessageId).isNull()
    }

    private class Keeping : KernelKeeping {
        val kept = mutableListOf<String>()
        override val isAvailable: StateFlow<Boolean> = MutableStateFlow(true)
        override val isPreparing: StateFlow<Boolean> = MutableStateFlow(false)
        override fun keep(requests: List<KernelKeepRequest>) { requests.forEach { kept += it.url } }
        override fun keep(source: KernelKeptSource) { kept += source.message.id }
    }

    @Test
    fun `the gesture keeps the whole message, else its only piece, else nothing`() {
        val keeping = Keeping()
        val piece = KernelKeepRequest("https://gate.meeshy.me/f/a1.jpg", KernelKeepSource.CONVERSATION)

        keeping.keepMessage(checkNotNull(thread(message()).source(id)), piece)
        keeping.keepMessage(null, piece)
        keeping.keepMessage(null, null)

        assertThat(keeping.kept).containsExactly(id, piece.url).inOrder()
    }

    private val awa = ApiMessageSender(id = "p1", userId = "u-awa", displayName = "Awa", type = "user")

    private fun message(change: ApiMessage.() -> ApiMessage = { this }) = ApiMessage(
        id = id, conversationId = "c1", senderId = "p1", content = "On se voit mardi", originalLanguage = "fr",
        createdAt = "2026-12-24T10:00:00.000Z", sender = awa,
    ).change()

    private class FakeHost(
        override val messages: StateFlow<List<LocalMessage>>,
        override val scope: CoroutineScope,
    ) : ChatControllerHost {
        override val conversationId = "c1"
        override val uiState: StateFlow<ChatUiState> = MutableStateFlow(ChatUiState(conversationId = "c1", conversationTitle = "Voyage"))
        override fun reportError(message: String?) = Unit
    }

    private val hidden = InMemoryLocallyHiddenMessagesStore()
    private val stored = mockk<RoomStarredSource>()
    private val deleted = MutableSharedFlow<MessageDeletedEvent>(extraBufferCapacity = 8)
    private val expired = MutableSharedFlow<MessageExpiredEvent>(extraBufferCapacity = 8)
    private val socket = mockk<MessageSocketManager> {
        every { messageDeleted } returns deleted
        every { messageExpired } returns expired
    }
    private val conversation = ApiConversation(id = "c1", type = "group", title = "Voyage")

    private fun thread(
        vararg messages: ApiMessage,
        sendState: LocalSendState = LocalSendState.SYNCED,
        polls: Map<String, PollResults> = emptyMap(),
        scope: CoroutineScope = TestScope(),
        gateway: PollGateway = mockk { every { this@mockk.polls } returns MutableStateFlow(polls) },
    ): ChatKernelKeepController {
        coEvery { stored.message(id) } returns messages.firstOrNull { it.id == id }
        coEvery { stored.conversation("c1") } returns conversation
        val session = mockk<SessionRepository>()
        every { session.currentUser } returns MutableStateFlow(MeeshyUser(id = "u-me", username = "moi", displayName = "Moi", systemLanguage = "fr"))
        val opening = ConversationOpeningMemory().also { it.rememberConversation(conversation) }
        return ChatKernelKeepController(stored, hidden, opening, session, gateway, MeeshyConfig(), socket).also {
            it.attach(FakeHost(MutableStateFlow(messages.map { served -> LocalMessage(served, sendState) }), scope))
        }
    }

    @Test
    fun `the source says who wrote it, where, and what it answers, as the thread knows it`() {
        val quoted = message { copy(id = quotedId, content = "Mardi ou jeudi ?") }
        val poll = PollResults(
            pollId = "p", messageId = id, conversationId = "c1", question = "Quand ?", multipleChoice = false, anonymous = false,
            totalVoters = 0, options = emptyList(),
        )
        val source = checkNotNull(thread(quoted, message { copy(replyTo = ApiMessageReplyPreview(id = quotedId)) }, polls = mapOf(id to poll)).source(id))

        assertThat(source.authorName).isEqualTo("Awa")
        assertThat(source.quoted).isEqualTo(quoted)
        assertThat(source.poll).isEqualTo(poll)
        assertThat(source.conversationTitle).isEqualTo("Voyage")
        assertThat(source.conversationType).isEqualTo("group")
        assertThat(source.wasE2EE).isFalse()
    }

    /** #26612 : ce que l'écran n'a pas encore d'un sondage se relit par la route de sa carte. */
    @Test
    fun `the answers of a poll the thread does not hold are read for this message, in this conversation`() = runTest {
        val gateway = mockk<PollGateway>()
        every { gateway.polls } returns MutableStateFlow(emptyMap())
        coEvery { gateway.read("c1", id) } returns PollReading.Offline

        val source = checkNotNull(thread(message { copy(messageType = "poll") }, gateway = gateway).source(id))

        assertThat(source.poll).isNull()
        assertThat(source.readPoll()).isEqualTo(PollReading.Offline)
    }

    /** Un document du hub vient d'un message que le fil n'a pas chargé : seul le direct dit qu'il est retiré. */
    @Test
    fun `a message removed or expired live is known gone, even one the thread never loaded`() = runTest {
        val controller = thread(scope = backgroundScope)
        runCurrent()

        deleted.emit(MessageDeletedEvent(messageId = "m-ancien", conversationId = "c1"))
        expired.emit(MessageExpiredEvent(messageId = "m-flamme", conversationId = "c1"))
        deleted.emit(MessageDeletedEvent(messageId = "m-ailleurs", conversationId = "c2"))
        runCurrent()

        assertThat(controller.gone.value).containsExactly("m-ancien", "m-flamme")
    }

    @Test
    fun `my own message carries my name`() {
        val mine = message { copy(sender = ApiMessageSender(id = "p2", userId = "u-me")) }

        assertThat(thread(mine).source(id)?.authorName).isEqualTo("Moi")
    }

    @Test
    fun `a message that may not be kept has no source, an unknown type has one so that its refusal says what to do`() {
        val withheld = listOf(
            message { copy(isViewOnce = true) }, message { copy(isBlurred = true) }, message { copy(deletedAt = "2026-12-24T11:00:00.000Z") },
            message { copy(isEncrypted = true) }, message { copy(messageType = "system") },
        )
        withheld.forEach { assertThat(thread(it).source(id)).isNull() }
        assertThat(thread(message(), sendState = LocalSendState.SENDING).source(id)).isNull()
        assertThat(thread(message()).source(quotedId)).isNull()
        assertThat(thread(message { copy(messageType = "hologram") }).source(id)).isNotNull()
    }

    /** #26614 : dans un fil ouvert, `message:new` sert un lieu sans sa fiche ; seule sa sorte dit alors s'il se garde. */
    @Test
    fun `a place that just arrived is kept once it is said fixed, never when it is live or nothing says it`() {
        fun arrived(kind: String?) = message { copy(messageType = "location", location = SharedPlace(4.05, 9.7), locationKind = kind) }

        assertThat(thread(arrived("fixed")).source(id)).isNotNull()
        assertThat(thread(arrived("live")).source(id)).isNull()
        assertThat(thread(arrived(null)).source(id)).isNull()
        val read = arrived(null).copy(metadata = JsonObject(mapOf("location" to JsonObject(emptyMap()))))
        assertThat(thread(read).source(id)).isNotNull()
    }

    @Test
    fun `the recheck reads the stored message, even once the thread is closed`() = runTest {
        val recheck = checkNotNull(thread(message()).source(id)).recheck
        assertThat(recheck()).isNull()

        coEvery { stored.message(id) } returns message { copy(deletedAt = "2026-12-24T11:00:00.000Z") }
        assertThat(recheck()).isEqualTo(KernelKeptRefusal.GONE)
    }

    @Test
    fun `hidden for me, conversation left or unreadable row, nothing is written`() = runTest {
        val recheck = checkNotNull(thread(message()).source(id)).recheck

        coEvery { stored.conversation("c1") } returns null
        assertThat(recheck()).isEqualTo(KernelKeptRefusal.GONE)

        coEvery { stored.conversation("c1") } returns conversation
        coEvery { stored.message(id) } throws IllegalStateException("row")
        assertThat(recheck()).isEqualTo(KernelKeptRefusal.GONE)

        coEvery { stored.message(id) } returns message()
        hidden.hide(id)
        assertThat(recheck()).isEqualTo(KernelKeptRefusal.GONE)
    }
}

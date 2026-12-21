package me.meeshy.app.chat

import androidx.lifecycle.SavedStateHandle
import androidx.work.WorkManager
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.every
import io.mockk.justRun
import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.call.ActiveCallRepository
import me.meeshy.sdk.chat.InMemoryConversationDraftStore
import me.meeshy.sdk.chat.InMemoryLocallyHiddenMessagesStore
import me.meeshy.sdk.chat.InMemoryStarredMessagesStore
import me.meeshy.sdk.chat.LocallyHiddenMessages
import me.meeshy.sdk.conversation.ConversationOpeningMemory
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.media.InMemoryNetworkConditionMonitor
import me.meeshy.sdk.media.MediaUploadQueue
import me.meeshy.sdk.mention.MentionSearch
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.outbox.OutOfThreadAdmission
import me.meeshy.sdk.outbox.OutOfThreadSendGate
import me.meeshy.sdk.privacy.InMemoryPrivacyPreferencesStore
import me.meeshy.sdk.reaction.InMemoryEmojiUsageStore
import me.meeshy.sdk.reaction.OwnReactionWithdrawals
import me.meeshy.sdk.reaction.ReactionRepository
import me.meeshy.sdk.report.ReportRepository
import me.meeshy.sdk.session.InMemoryAnonymousSessionStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.MessageSocketManager
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * #21923 — un fil déjà vu s'ouvre PLEIN : la conversation que la liste a lue fait l'en-tête, la dernière fenêtre
 * montrée fait les bulles, avant toute réponse du disque ou du réseau. Un fil jamais vu s'ouvre sur son
 * squelette — jamais sur « Aucun message pour l'instant », qui ne se dit qu'une fois la fenêtre répondue vide.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatOpeningFromCacheTest {

    private val dispatcher = StandardTestDispatcher()

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private val team = ApiConversation(id = "c1", type = "group", title = "Talkie Team", serverMemberCount = 3)

    private fun thread(vararg texts: String) =
        texts.mapIndexed { i, text -> LocalMessage(ApiMessage(id = "m$i", conversationId = "c1", senderId = "u2", content = text)) }

    @Test
    fun `before the cached window answers, the thread shows its skeleton, never the empty notice`() = runTest(dispatcher) {
        val vm = viewModel(stream = MutableSharedFlow())
        advanceUntilIdle()

        assertThat(vm.state.value.messages).isEmpty()
        assertThat(vm.state.value.loadingPhase().isBlockingSpinnerNeeded).isTrue()
    }

    @Test
    fun `a window answered empty still says there is no message`() = runTest(dispatcher) {
        val vm = viewModel(stream = flowOf(CacheResult.Fresh(emptyList(), ageMillis = 0)))
        advanceUntilIdle()

        assertThat(vm.state.value.loadingPhase().isBlockingSpinnerNeeded).isFalse()
        assertThat(vm.state.value.emptyThreadNotice()).isEqualTo(ChatEmptyThreadNotice.NO_MESSAGES)
    }

    @Test
    fun `the conversation the list read titles the thread at construction, before any stream answers`() {
        val memory = ConversationOpeningMemory().apply { rememberConversations(listOf(team)) }

        val vm = viewModel(stream = MutableSharedFlow(), memory = memory)

        assertThat(vm.state.value.conversationTitle).isEqualTo("Talkie Team")
        assertThat(vm.state.value.isGroup).isTrue()
        assertThat(vm.state.value.memberCount).isEqualTo(3)
    }

    @Test
    fun `the last window shown paints the bubbles at construction`() {
        val memory = ConversationOpeningMemory().apply {
            rememberConversations(listOf(team))
            rememberWindow("c1", thread("Bonjour", "Ça va ?"))
        }

        val vm = viewModel(stream = MutableSharedFlow(), memory = memory)

        assertThat(vm.state.value.messages.map { it.text }).containsExactly("Bonjour", "Ça va ?").inOrder()
        assertThat(vm.state.value.loadingPhase().isBlockingSpinnerNeeded).isFalse()
    }

    @Test
    fun `a message hidden for me stays hidden in the painted window`() {
        val memory = ConversationOpeningMemory().apply {
            rememberConversations(listOf(team))
            rememberWindow("c1", thread("Bonjour", "secret"))
        }

        val vm = viewModel(
            stream = MutableSharedFlow(),
            memory = memory,
            hidden = LocallyHiddenMessages(setOf("m1")),
        )

        assertThat(vm.state.value.messages.map { it.text }).containsExactly("Bonjour")
    }

    @Test
    fun `an end-to-end thread never paints a remembered window`() {
        val memory = ConversationOpeningMemory().apply {
            rememberConversations(listOf(team.copy(encryptionMode = "e2ee")))
            rememberWindow("c1", thread("scellé"))
        }

        val vm = viewModel(stream = MutableSharedFlow(), memory = memory)

        assertThat(vm.state.value.messages).isEmpty()
        assertThat(vm.state.value.loadingPhase().isBlockingSpinnerNeeded).isTrue()
    }

    /** Un répartiteur qui GARDE ses tâches : rien ne tourne sur lui tant que le témoin ne les libère pas. */
    private class HeldDispatcher : kotlinx.coroutines.CoroutineDispatcher() {
        private val held = ArrayDeque<Runnable>()
        override fun dispatch(context: kotlin.coroutines.CoroutineContext, block: Runnable) {
            held.addLast(block)
        }
        fun release() {
            while (held.isNotEmpty()) held.removeFirst().run()
        }
    }

    @Test
    fun `the bubbles of the thread are built on the projection dispatcher, never on the main thread`() = runTest(dispatcher) {
        val projection = HeldDispatcher()
        val vm = viewModel(stream = flowOf(CacheResult.Fresh(thread("Salut", "Ça va ?"), ageMillis = 0)), projection = projection)
        advanceUntilIdle()

        assertThat(vm.state.value.messages).isEmpty()

        repeat(4) {
            projection.release()
            advanceUntilIdle()
        }

        assertThat(vm.state.value.messages.map { it.text }).containsExactly("Salut", "Ça va ?").inOrder()
    }

    @Test
    fun `the window the stream serves is remembered for the next opening`() = runTest(dispatcher) {
        val memory = ConversationOpeningMemory()
        viewModel(stream = flowOf(CacheResult.Fresh(thread("Salut"), ageMillis = 0)), memory = memory)
        advanceUntilIdle()

        assertThat(memory.window("c1")?.map { it.message.content }).containsExactly("Salut")
    }

    @Test
    fun `the header avatar comes from the conversation the list read, before any stream answers`() {
        val memory = ConversationOpeningMemory().apply {
            rememberConversations(listOf(team.copy(avatar = "https://cdn.example/team.png")))
        }
        val conversations = mockk<ConversationRepository>()
        every { conversations.conversationStream("c1") } returns MutableSharedFlow()
        every { conversations.totalUnreadCount() } returns MutableSharedFlow()
        val session = mockk<SessionRepository>()
        every { session.currentUser } returns MutableStateFlow(null)
        val controller = ChatHeaderController(
            conversations,
            session,
            me.meeshy.sdk.world.WorldEntryMemory(mockk(relaxed = true)),
            InMemoryAnonymousSessionStore(null),
            MeeshyConfig(),
            openingMemory = memory,
        )

        controller.attach(HeaderHost(CoroutineScope(dispatcher)))

        assertThat(controller.state.value.avatarUrl).isEqualTo("https://cdn.example/team.png")
    }

    private class HeaderHost(override val scope: CoroutineScope) : ChatControllerHost {
        override val conversationId = "c1"
        override val uiState: StateFlow<ChatUiState> = MutableStateFlow(ChatUiState(conversationId = "c1"))
        override val messages: StateFlow<List<LocalMessage>> = MutableStateFlow(emptyList())
        override fun reportError(message: String?) = Unit
    }

    private fun viewModel(
        stream: Flow<CacheResult<List<LocalMessage>>>,
        memory: ConversationOpeningMemory = ConversationOpeningMemory(),
        hidden: LocallyHiddenMessages = LocallyHiddenMessages(),
        projection: kotlinx.coroutines.CoroutineDispatcher? = null,
    ): ChatViewModel {
        val repo = mockk<MessageRepository>(relaxed = true)
        every { repo.messagesStream(any(), any(), any()) } returns stream
        val conversations = mockk<ConversationRepository>(relaxed = true)
        every { conversations.conversationStream("c1") } returns MutableSharedFlow()
        every { conversations.conversationsStream(any(), any()) } returns
            flowOf(CacheResult.Fresh(emptyList(), ageMillis = 0))
        val session = mockk<SessionRepository>(relaxed = true)
        every { session.currentUser } returns MutableStateFlow(null)
        val activeCalls = mockk<ActiveCallRepository>(relaxed = true)
        coEvery { activeCalls.activeCallFor(any()) } returns null
        val fileDownloader = mockk<FileAttachmentDownloader>(relaxed = true)
        every { fileDownloader.download(any(), any(), any()) } returns emptyFlow()
        return ChatViewModel(
            repo,
            conversations,
            session,
            mockk<ReactionRepository>(relaxed = true),
            InMemoryEmojiUsageStore(),
            InMemoryLocallyHiddenMessagesStore(hidden),
            InMemoryStarredMessagesStore(),
            silentSocket(),
            mockk<WorkManager>(relaxed = true),
            MeeshyConfig(),
            object : CacheClock {
                override fun nowMillis(): Long = 1_000L
            },
            InMemoryConversationDraftStore(),
            activeCalls,
            mockk<ReportRepository>(relaxed = true),
            mockk<MediaUploadQueue>(relaxed = true),
            mockk<MentionSearch>(relaxed = true),
            InMemoryAnonymousSessionStore(null),
            InMemoryPrivacyPreferencesStore(),
            InMemoryNetworkConditionMonitor(),
            fileDownloader,
            SavedStateHandle(mapOf(ChatViewModel.CONVERSATION_ID_ARG to "c1")),
            ownReactionWithdrawals = OwnReactionWithdrawals(),
            outOfThreadSendGate = OutOfThreadSendGate { OutOfThreadAdmission.SEND },
            openConversations = mockk(relaxed = true),
            openingMemory = memory,
            projectionDispatcher = projection ?: Dispatchers.Main.immediate,
        )
    }

    private fun silentSocket(): MessageSocketManager = mockk {
        every { messageReceived } returns MutableSharedFlow()
        every { messageEdited } returns MutableSharedFlow()
        every { messageDeleted } returns MutableSharedFlow()
        every { messageExpired } returns MutableSharedFlow()
        every { messagePinned } returns MutableSharedFlow()
        every { messageUnpinned } returns MutableSharedFlow()
        every { translationReceived } returns MutableSharedFlow()
        every { transcriptionReady } returns MutableSharedFlow()
        every { audioTranslationReady } returns MutableSharedFlow()
        every { typingStarted } returns MutableSharedFlow()
        every { typingStopped } returns MutableSharedFlow()
        every { reactionAdded } returns MutableSharedFlow()
        every { reactionRemoved } returns MutableSharedFlow()
        every { readStatusUpdated } returns MutableSharedFlow()
        every { liveLocationStarted } returns MutableSharedFlow()
        every { liveLocationUpdated } returns MutableSharedFlow()
        every { liveLocationStopped } returns MutableSharedFlow()
        every { userStatus } returns MutableSharedFlow()
        every { presenceSnapshot } returns MutableSharedFlow()
        justRun { emitTypingStart(any()) }
        justRun { emitTypingStop(any()) }
    }
}

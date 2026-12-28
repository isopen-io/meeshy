package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.confirmVerified
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.call.CallActivityGate
import me.meeshy.sdk.category.CategoryRepository
import me.meeshy.sdk.chat.ExplicitUnreadMarks
import me.meeshy.sdk.chat.InMemoryConversationDraftStore
import me.meeshy.sdk.chat.InMemoryStarredMessagesStore
import me.meeshy.sdk.conversation.AppForegroundSignal
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.conversation.ListRefreshCoordinator
import me.meeshy.sdk.lock.ConversationUnlockSessionStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.UserPreferencesConversationUpdatedSocketData
import me.meeshy.sdk.model.UserPreferencesReorderedSocketData
import me.meeshy.sdk.model.conversationlist.ConversationListLoadState
import me.meeshy.sdk.model.net.ClientIdentity
import me.meeshy.sdk.model.sync.SharedPass
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.SessionRefresher
import me.meeshy.sdk.net.SessionTransitionFlags
import me.meeshy.sdk.network.InMemoryNetworkMonitor
import me.meeshy.sdk.notification.ActiveConversationStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.CategorySocketManager
import me.meeshy.sdk.socket.MessageSocketManager
import me.meeshy.sdk.socket.PreferencesSocketManager
import me.meeshy.sdk.socket.RealtimeSocket
import me.meeshy.sdk.socket.SocketManager
import me.meeshy.sdk.status.StatusBarCache
import me.meeshy.sdk.story.StoryRepository
import me.meeshy.sdk.sync.ConversationSyncCompletions
import me.meeshy.sdk.sync.ConversationSyncCoordinator
import me.meeshy.sdk.sync.ConversationSyncRunner
import me.meeshy.sdk.sync.SyncSeqTracker
import org.json.JSONObject
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * #26647 — the list is on screen, the socket drops and comes back: the list is read again ONCE. The real [SocketManager]
 * decides what a reconnection is, the real [ConversationSyncCoordinator] — attached with the session, whatever the screen —
 * answers it through the single lane of the list ([SharedPass]), and the screen follows the pass that lands. A catch-up
 * never joins a pass already flying (#18927), so a screen asking for its own would cost a second one.
 *
 * The transport only ever fires `connect` and `disconnect`: a gateway that announces no capability serves nothing more.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ConversationListReconnectionTest {

    private val dispatcher = StandardTestDispatcher()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private class Transport : RealtimeSocket {
        private val listeners = mutableListOf<Pair<String, (Array<Any>) -> Unit>>()
        private var live = false

        override val isConnected: Boolean get() = live
        override fun on(event: String, listener: (Array<Any>) -> Unit) {
            listeners += event to listener
        }
        override fun removeAllListeners() = listeners.clear()
        override fun connect() = Unit
        override fun disconnect() {
            live = false
        }
        override fun emit(event: String, data: JSONObject) = Unit
        override fun emit(event: String, data: JSONObject, ack: (Array<Any>) -> Unit) = Unit

        fun open() {
            live = true
            fire("connect")
        }

        fun drop() {
            live = false
            fire("disconnect", "transport close")
        }

        private fun fire(event: String, vararg args: Any) =
            listeners.filter { it.first == event }.forEach { (_, listener) -> listener(arrayOf(*args)) }
    }

    private class Session(io: CoroutineDispatcher) {
        /** Reads of the list that reached the network, one second each. */
        var reads = 0
            private set

        private val lane = SharedPass {
            reads += 1
            delay(READ_MILLIS)
        }

        val repository: ConversationRepository = mockk<ConversationRepository>(relaxed = true).also {
            every { it.conversationsStream(any(), any()) } returns
                flowOf(CacheResult.Stale(listOf(ApiConversation(id = "c1")), ageMillis = 60_000))
            coEvery { it.refresh() } coAnswers { lane.join() }
            coEvery { it.syncSilently() } coAnswers { lane.join().let { true } }
            coEvery { it.catchUpSilently() } coAnswers { lane.catchUp().let { true } }
        }

        private val transports = mutableListOf<Transport>()

        /** The transport in use: the socket builds a new one after a suspension. */
        val transport: Transport get() = transports.last()
        val foreground = AppForegroundSignal()
        val completions = ConversationSyncCompletions()
        private val tokens = InMemoryTokenStore(sessionToken = "session")
        val socket = SocketManager(
            config = MeeshyConfig(apiBaseUrl = "http://x", socketUrl = "http://x"),
            tokenStore = tokens,
            factory = { _, _ -> Transport().also { transports += it } },
            clientIdentity = { IDENTITY },
            refresher = SessionRefresher(tokens) { null },
            ioDispatcher = io,
            callGate = CallActivityGate(),
            transition = SessionTransitionFlags(),
        )
        private val coordinator = ConversationSyncCoordinator(
            runner = object : ConversationSyncRunner {
                override suspend fun run(): Boolean = repository.syncSilently()
                override suspend fun catchUp(): Boolean = repository.catchUpSilently()
            },
            foreground = foreground,
            socket = socket,
            seq = SyncSeqTracker(),
            completions = completions,
            io = io,
        )

        /** What the opening of a session does, in its order: the socket, then every binding, the coordinator among them. */
        fun start() {
            socket.connect()
            coordinator.attach()
        }
    }

    private fun openList(session: Session) = ConversationListViewModel(
        repository = session.repository,
        messageRepository = mockk(relaxed = true),
        messageSocketManager = silentMessages(),
        workManager = mockk(relaxed = true),
        draftStore = InMemoryConversationDraftStore(),
        starredStore = InMemoryStarredMessagesStore(),
        categoryRepository = mockk<CategoryRepository> { every { categoriesStream(any(), any()) } returns flowOf(emptyList()) },
        categorySocketManager = mockk<CategorySocketManager> { every { categoryEvents } returns MutableSharedFlow() },
        preferencesSocketManager = mockk<PreferencesSocketManager> {
            every { conversationPreferencesUpdated } returns MutableSharedFlow<UserPreferencesConversationUpdatedSocketData>()
            every { conversationsReordered } returns MutableSharedFlow<UserPreferencesReorderedSocketData>()
        },
        socketManager = session.socket,
        sessionRepository = mockk<SessionRepository> {
            every { currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "me"))
        },
        lockStore = InMemoryConversationLockStore(),
        unlockSession = ConversationUnlockSessionStore(),
        storyRepository = mockk<StoryRepository>(relaxed = true) { every { storiesStream(any(), any()) } returns emptyFlow() },
        statusBarCache = StatusBarCache(object : CacheClock { override fun nowMillis(): Long = 0L }),
        messagePrefetch = mockk(relaxed = true),
        networkMonitor = InMemoryNetworkMonitor(),
        statusRepository = mockk(relaxed = true),
        rowSignalsSource = idleRowSignalsSource(),
        livePatcher = mockk(relaxed = true),
        loadingDeps = ConversationListLoadingDeps(
            refreshCoordinator = ListRefreshCoordinator(emptySet()),
            syncCompletions = session.completions,
            explicitUnreadMarks = ExplicitUnreadMarks(),
            activeConversation = ActiveConversationStore(),
        ),
    )

    private fun silentMessages(): MessageSocketManager = mockk<MessageSocketManager> {
        every { messageReceived } returns MutableSharedFlow()
        every { messageEdited } returns MutableSharedFlow()
        every { messageDeleted } returns MutableSharedFlow()
        every { conversationUpdated } returns MutableSharedFlow()
        every { unreadUpdated } returns MutableSharedFlow()
        every { conversationRestored } returns MutableSharedFlow()
        every { conversationDeleted } returns MutableSharedFlow()
        every { conversationClosed } returns MutableSharedFlow()
        every { conversationObsoleted } returns MutableSharedFlow()
        every { participantLeft } returns MutableSharedFlow()
        every { participantBanned } returns MutableSharedFlow()
        every { participantJoined } returns MutableSharedFlow()
        every { participantUnbanned } returns MutableSharedFlow()
        every { userStatus } returns MutableSharedFlow()
        every { presenceSnapshot } returns MutableSharedFlow()
        every { typingStarted } returns MutableSharedFlow()
        every { typingStopped } returns MutableSharedFlow()
    }

    private fun TestScope.settle() {
        advanceTimeBy(10 * READ_MILLIS)
        runCurrent()
    }

    @Test
    fun `the first connection costs no reread, a reconnection costs one and the open list settles on it`() = runTest(dispatcher) {
        val session = Session(dispatcher).apply { start() }
        val list = openList(session)
        settle()

        session.transport.open()
        settle()
        assertThat(session.reads).isEqualTo(0)
        assertThat(list.loadState.value).isEqualTo(ConversationListLoadState.CachedStale)

        session.transport.drop()
        settle()
        assertThat(session.reads).isEqualTo(0)

        session.transport.open()
        settle()
        assertThat(session.reads).isEqualTo(1)
        assertThat(list.loadState.value).isEqualTo(ConversationListLoadState.Loaded)
        coVerify(exactly = 1) { session.repository.conversationsStream(any(), any()) }
        coVerify(exactly = 1) { session.repository.catchUpSilently() }
        coVerify(exactly = 1) { session.repository.reconcileUnreads(any(), any()) }
        confirmVerified(session.repository)
    }

    @Test
    fun `every reconnection is caught up, once each`() = runTest(dispatcher) {
        val session = Session(dispatcher).apply { start() }
        openList(session)
        session.transport.open()
        settle()

        repeat(2) {
            session.transport.drop()
            settle()
            session.transport.open()
            settle()
        }

        assertThat(session.reads).isEqualTo(2)
    }

    /** Suspended in the background, the socket reopens on return: the foreground leaves the reread to that reconnection. */
    @Test
    fun `coming back to the app with the list open reads it once`() = runTest(dispatcher) {
        val session = Session(dispatcher).apply { start() }
        openList(session)
        session.transport.open()
        settle()
        session.socket.suspendForBackground()
        settle()

        session.socket.resumeFromBackground()
        session.foreground.notifyEntered()
        advanceTimeBy(READ_MILLIS)
        session.transport.open()
        settle()

        assertThat(session.reads).isEqualTo(1)
    }

    /** #18927 — a pass built before the socket came back missed the same events: the catch-up starts after the reconnection. */
    @Test
    fun `a pass already flying when the socket returns is followed by one more, never two`() = runTest(dispatcher) {
        val session = Session(dispatcher).apply { start() }
        openList(session)
        session.transport.open()
        settle()
        session.transport.drop()
        launch { session.repository.syncSilently() }
        runCurrent()
        assertThat(session.reads).isEqualTo(1)

        session.transport.open()
        runCurrent()
        assertThat(session.reads).isEqualTo(1)
        settle()

        assertThat(session.reads).isEqualTo(2)
    }

    private companion object {
        const val READ_MILLIS = 1_000L

        val IDENTITY = ClientIdentity(
            appVersion = "2.4.0", appBuild = "240", deviceName = "Pixel", osVersion = "Android 15",
            timezone = "Europe/Paris", localeTag = "fr-FR", country = "FR",
        )
    }
}

package me.meeshy.app.contacts

import com.google.common.truth.Truth.assertThat
import io.mockk.clearMocks
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.friend.FriendListRepository
import me.meeshy.sdk.friend.FriendRepository
import me.meeshy.sdk.friend.FriendshipCache
import me.meeshy.sdk.friend.FriendshipPages
import me.meeshy.sdk.model.ContactNameResult
import me.meeshy.sdk.model.FriendRequest
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.PresenceSnapshotEvent
import me.meeshy.sdk.model.StatusEntry
import me.meeshy.sdk.model.UserPresence
import me.meeshy.sdk.model.UserStatusEvent
import me.meeshy.sdk.model.friend.ContactFilter
import me.meeshy.sdk.model.friend.resolvedName
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.PresenceStore
import me.meeshy.sdk.status.StatusBarCache
import me.meeshy.sdk.status.StatusFeedMode
import org.junit.After
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ContactsListViewModelTest {

    private val dispatcher = UnconfinedTestDispatcher()

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private val keptNames = MutableSharedFlow<ContactNameResult>(extraBufferCapacity = 4)
    private val repository: FriendRepository = mockk(relaxed = true) {
        every { contactNames } returns keptNames
    }
    private val listRepository: FriendListRepository = mockk(relaxed = true) {
        coEvery { ticket() } returns null
    }

    private class FixedClock(private val now: Long = 0L) : CacheClock {
        override fun nowMillis(): Long = now
    }

    private fun statusBarCache(vararg entries: Pair<StatusFeedMode, List<StatusEntry>>): StatusBarCache {
        val cache = StatusBarCache(FixedClock())
        entries.forEach { (mode, statuses) -> cache.save(mode, statuses) }
        return cache
    }

    private fun status(userId: String, moodEmoji: String) =
        StatusEntry(id = "status-$userId", userId = userId, moodEmoji = moodEmoji)

    private fun session(id: String? = "me"): SessionRepository =
        mockk<SessionRepository> { every { currentUserId } returns id }

    private val presenceEntries = kotlinx.coroutines.flow.MutableStateFlow<Map<String, UserPresence>>(emptyMap())

    private fun socketManager(): PresenceStore = mockk<PresenceStore> {
        every { entries } returns presenceEntries
        every { entriesNow() } answers { presenceEntries.value }
    }

    private fun user(
        id: String,
        username: String = id,
        displayName: String? = null,
        isOnline: Boolean? = null,
        lastActiveAt: String? = null,
    ) = FriendRequestUser(
        id = id,
        username = username,
        displayName = displayName,
        isOnline = isOnline,
        lastActiveAt = lastActiveAt,
    )

    // Real gateway payloads carry both the id strings and the nested user objects;
    // keep them consistent so the object-based list assembly and the id-based cache
    // hydration agree (as they do in production).
    private fun accepted(id: String, sender: FriendRequestUser? = null, receiver: FriendRequestUser? = null) =
        FriendRequest(
            id = id,
            status = "accepted",
            senderId = sender?.id.orEmpty(),
            receiverId = receiver?.id.orEmpty(),
            sender = sender,
            receiver = receiver,
        )

    private fun viewModel(
        received: List<FriendRequest> = emptyList(),
        sent: List<FriendRequest> = emptyList(),
        cache: FriendshipCache = FriendshipCache(),
        session: SessionRepository = session(),
        cached: List<FriendRequestUser>? = null,
        statuses: StatusBarCache = statusBarCache(),
        socket: PresenceStore = socketManager(),
        userUpdates: MutableSharedFlow<me.meeshy.sdk.model.UserUpdatedEvent>? = null,
    ): ContactsListViewModel {
        coEvery { repository.friendshipGraph(any()) } returns
            NetworkResult.Success(FriendshipPages(sent = sent, received = received))
        coEvery { listRepository.cachedSnapshot() } returns cached
        val messageSocket = userUpdates?.let { flow ->
            mockk<me.meeshy.sdk.socket.MessageSocketManager> { every { userUpdated } returns flow }
        }
        return ContactsListViewModel(
            repository, listRepository, cache, session, statuses, socket, messageSocket = messageSocket,
        )
    }

    @Test
    fun `user updated repaints the row name and persists it without a reload`() = runTest {
        val updates = MutableSharedFlow<me.meeshy.sdk.model.UserUpdatedEvent>(extraBufferCapacity = 4)
        val vm = viewModel(
            received = listOf(accepted("r1", sender = user("alice", displayName = "Alice"))),
            userUpdates = updates,
        )

        updates.tryEmit(
            me.meeshy.sdk.model.UserUpdatedEvent(userId = "alice", displayName = "Alicia", username = "alice", hasNameGroup = true),
        )

        assertThat(vm.state.value.friends.single().displayName).isEqualTo("Alicia")
        coVerify(exactly = 1) { repository.friendshipGraph(any()) }
        coVerify { listRepository.persist(match { it.single().displayName == "Alicia" }, any()) }
    }

    @Test
    fun `a user updated received after an account switch never writes the served roster into the next account (#13560)`() = runTest {
        val ticketOfA = me.meeshy.sdk.session.AccountTicket(ownerId = "a", generation = 1)
        val ticketOfB = me.meeshy.sdk.session.AccountTicket(ownerId = "b", generation = 2)
        coEvery { listRepository.ticket() } returns ticketOfA
        val updates = MutableSharedFlow<me.meeshy.sdk.model.UserUpdatedEvent>(extraBufferCapacity = 4)
        val vm = viewModel(
            received = listOf(accepted("r1", sender = user("alice", displayName = "Alice"))),
            userUpdates = updates,
        )
        coEvery { listRepository.ticket() } returns ticketOfB

        updates.tryEmit(
            me.meeshy.sdk.model.UserUpdatedEvent(userId = "alice", displayName = "Alicia", username = "alice", hasNameGroup = true),
        )

        coVerify(exactly = 0) { listRepository.persist(any(), ticketOfB) }
        coVerify(exactly = 0) { listRepository.persist(match { it.single().displayName == "Alicia" }, any()) }
        assertThat(vm.state.value.friends.single().displayName).isEqualTo("Alice")
    }

    @Test
    fun `a cached roster repainted after an account switch is never written into the next account (#13560)`() = runTest {
        val ticketOfA = me.meeshy.sdk.session.AccountTicket(ownerId = "a", generation = 1)
        val ticketOfB = me.meeshy.sdk.session.AccountTicket(ownerId = "b", generation = 2)
        coEvery { listRepository.ticket() } returns ticketOfA
        val updates = MutableSharedFlow<me.meeshy.sdk.model.UserUpdatedEvent>(extraBufferCapacity = 4)
        coEvery { repository.friendshipGraph(any()) } returns NetworkResult.Failure(ApiError("offline"))
        coEvery { listRepository.cachedSnapshot() } returns listOf(user("alice", displayName = "Alice"))
        val vm = ContactsListViewModel(
            repository, listRepository, FriendshipCache(), session(), statusBarCache(), socketManager(),
            messageSocket = mockk<me.meeshy.sdk.socket.MessageSocketManager> { every { userUpdated } returns updates },
        )
        coEvery { listRepository.ticket() } returns ticketOfB

        updates.tryEmit(
            me.meeshy.sdk.model.UserUpdatedEvent(userId = "alice", displayName = "Alicia", username = "alice", hasNameGroup = true),
        )

        coVerify(exactly = 0) { listRepository.persist(any(), any()) }
        assertThat(vm.state.value.friends.single().displayName).isEqualTo("Alice")
    }

    @Test
    fun `a cross-screen unfriend after an account switch keeps the ticket the roster was loaded under (#13560)`() = runTest {
        val ticketOfA = me.meeshy.sdk.session.AccountTicket(ownerId = "a", generation = 1)
        val ticketOfB = me.meeshy.sdk.session.AccountTicket(ownerId = "b", generation = 2)
        coEvery { listRepository.ticket() } returns ticketOfA
        val cache = FriendshipCache()
        viewModel(
            received = listOf(accepted("r1", sender = user("alice")), accepted("r2", sender = user("bob"))),
            cache = cache,
        )
        coEvery { listRepository.ticket() } returns ticketOfB

        cache.didRemoveFriend("bob")

        coVerify(exactly = 0) { listRepository.persist(any(), ticketOfB) }
        coVerify { listRepository.persist(match { it.map(FriendRequestUser::id) == listOf("alice") }, ticketOfA) }
    }

    @Test
    fun `user updated for a stranger leaves the roster untouched`() = runTest {
        val updates = MutableSharedFlow<me.meeshy.sdk.model.UserUpdatedEvent>(extraBufferCapacity = 4)
        val vm = viewModel(received = listOf(accepted("r1", sender = user("alice", displayName = "Alice"))), userUpdates = updates)

        updates.tryEmit(
            me.meeshy.sdk.model.UserUpdatedEvent(userId = "zed", displayName = "Z", username = "z", hasNameGroup = true),
        )

        assertThat(vm.state.value.friends.single().displayName).isEqualTo("Alice")
    }

    @Test
    fun `a live presence entry updates the friend's presence without a full reload`() = runTest {
        val vm = viewModel(received = listOf(accepted("r1", sender = user("alice", isOnline = false))))
        assertThat(vm.state.value.friends.single().isOnline).isFalse()

        presenceEntries.value = mapOf("alice" to UserPresence(true, "2026-08-11T20:00:00.000Z"))

        assertThat(vm.state.value.friends.single().isOnline).isTrue()
        assertThat(vm.state.value.friends.single().lastActiveAt).isEqualTo("2026-08-11T20:00:00.000Z")
        coVerify(exactly = 1) { repository.friendshipGraph(any()) }
    }

    @Test
    fun `a presence the map retires leaves the contact book and its filters, back on what the server served`() = runTest {
        val vm = viewModel(received = listOf(accepted("r1", sender = user("u1", isOnline = false, lastActiveAt = "2026-01-01T00:00:00.000Z"))))
        presenceEntries.value = mapOf("u1" to UserPresence(true, "2026-08-11T20:00:00.000Z"))
        assertThat(vm.state.value.filterCounts.online).isEqualTo(1)

        presenceEntries.value = emptyMap()

        val friend = vm.state.value.friends.single()
        assertThat(friend.isOnline).isFalse()
        assertThat(friend.lastActiveAt).isEqualTo("2026-01-01T00:00:00.000Z")
        assertThat(vm.state.value.filterCounts.online).isEqualTo(0)
        assertThat(vm.state.value.filterCounts.offline).isEqualTo(1)
        vm.setFilter(me.meeshy.sdk.model.friend.ContactFilter.Online)
        assertThat(vm.state.value.visibleFriends).isEmpty()
        vm.setFilter(me.meeshy.sdk.model.friend.ContactFilter.Offline)
        assertThat(vm.state.value.visibleFriends.map { it.id }).containsExactly("u1")
    }

    @Test
    fun `a live presence is never written to the cache - only the list the server served`() = runTest {
        val written = mutableListOf<List<FriendRequestUser>>()
        coEvery { listRepository.persist(capture(written), any()) } returns Unit
        val cache = FriendshipCache()
        val vm = viewModel(
            received = listOf(
                accepted("r1", sender = user("u1", isOnline = false, lastActiveAt = "2026-01-01T00:00:00.000Z")),
                accepted("r2", sender = user("u2", isOnline = false)),
            ),
            cache = cache,
        )
        presenceEntries.value = mapOf("u1" to UserPresence(true, "2026-08-11T20:00:00.000Z"))
        assertThat(vm.state.value.friends.first { it.id == "u1" }.isOnline).isTrue()

        cache.didRemoveFriend("u2")
        presenceEntries.value = emptyMap()

        assertThat(written).isNotEmpty()
        written.forEach { roster ->
            val u1 = roster.first { it.id == "u1" }
            assertThat(u1.isOnline).isFalse()
            assertThat(u1.lastActiveAt).isEqualTo("2026-01-01T00:00:00.000Z")
        }
        assertThat(written.last().map { it.id }).containsExactly("u1")
    }

    @Test
    fun `after a restart the cold paint does not bring back a presence the map had retired`() = runTest {
        val written = mutableListOf<List<FriendRequestUser>>()
        coEvery { listRepository.persist(capture(written), any()) } returns Unit
        val cache = FriendshipCache()
        viewModel(
            received = listOf(
                accepted("r1", sender = user("u1", isOnline = false, lastActiveAt = "2026-01-01T00:00:00.000Z")),
                accepted("r2", sender = user("u2", isOnline = false)),
            ),
            cache = cache,
        )
        presenceEntries.value = mapOf("u1" to UserPresence(true, "2026-08-11T20:00:00.000Z"))
        cache.didRemoveFriend("u2")
        presenceEntries.value = emptyMap()
        val persisted = written.last()

        coEvery { repository.friendshipGraph(any()) } returns NetworkResult.Failure(ApiError("boom"))
        coEvery { listRepository.cachedSnapshot() } returns persisted
        val restarted = ContactsListViewModel(repository, listRepository, FriendshipCache(), session(), statusBarCache(), socketManager())

        val friend = restarted.state.value.friends.single()
        assertThat(friend.isOnline).isFalse()
        assertThat(friend.lastActiveAt).isEqualTo("2026-01-01T00:00:00.000Z")
    }

    @Test
    fun `a roster loaded AFTER the snapshot already carries the live presence`() = runTest {
        presenceEntries.value = mapOf("alice" to UserPresence(true, null))

        val vm = viewModel(received = listOf(accepted("r1", sender = user("alice", isOnline = false))))

        assertThat(vm.state.value.friends.single().isOnline).isTrue()
    }

    @Test
    fun `an entry for a user not in the roster is a no-op`() = runTest {
        val vm = viewModel(received = listOf(accepted("r1", sender = user("alice", isOnline = false))))

        presenceEntries.value = mapOf("ghost" to UserPresence(true, null))

        assertThat(vm.state.value.friends.single().isOnline).isFalse()
    }

    @Test
    fun `pull to refresh re-reads the friend graph from the network and settles`() = runTest {
        val vm = viewModel(received = listOf(accepted("r1", sender = user("alice"))))
        coEvery { repository.friendshipGraph(any()) } returns NetworkResult.Success(
            FriendshipPages(sent = emptyList(), received = listOf(accepted("r1", sender = user("alice")), accepted("r2", sender = user("bob")))),
        )

        vm.refresh()

        assertThat(vm.state.value.friends.map { it.id }).containsExactly("alice", "bob")
        assertThat(vm.state.value.isRefreshing).isFalse()
        coVerify(exactly = 2) { repository.friendshipGraph(any()) }
    }

    @Test
    fun `loads accepted friends online-first on init`() = runTest {
        val vm = viewModel(
            received = listOf(
                accepted("r1", sender = user("offline", isOnline = false)),
                accepted("r2", sender = user("online", isOnline = true)),
            ),
        )

        assertThat(vm.state.value.friends.map { it.id }).containsExactly("online", "offline").inOrder()
        assertThat(vm.state.value.isLoading).isFalse()
        assertThat(vm.state.value.errorMessage).isNull()
    }

    @Test
    fun `excludes the current user from their own friend list`() = runTest {
        val vm = viewModel(
            received = listOf(accepted("r1", sender = user("me"), receiver = user("alice"))),
            session = session("me"),
        )

        assertThat(vm.state.value.friends.map { it.id }).containsExactly("alice")
    }

    @Suppress("DEPRECATION")
    @Test
    fun `lists an accepted friend whose request the user RECEIVED, read from the accepted listing`() = runTest {
        val cache = FriendshipCache()
        val vm = viewModel(
            received = listOf(accepted("in", sender = user("alice"), receiver = user("me"))),
            sent = listOf(accepted("out", sender = user("me"), receiver = user("bob"))),
            cache = cache,
            session = session("me"),
        )

        assertThat(vm.state.value.friends.map { it.id }).containsExactly("alice", "bob")
        assertThat(cache.currentFriendIds).containsExactly("alice", "bob")
        coVerify(exactly = 1) { repository.friendshipGraph("me") }
        coVerify(exactly = 0) { repository.receivedRequests(any(), any()) }
        coVerify(exactly = 0) { repository.sentRequests(any(), any()) }
    }

    @Test
    fun `hydrates the friendship cache from the fetched requests`() = runTest {
        val cache = FriendshipCache()
        viewModel(received = listOf(accepted("r1", sender = user("alice"))), cache = cache)

        assertThat(cache.isFriend("alice")).isTrue()
    }

    @Test
    fun `the friend read failing on a cold list surfaces the error`() = runTest {
        coEvery { repository.friendshipGraph(any()) } returns NetworkResult.Failure(ApiError("boom"))
        coEvery { listRepository.cachedSnapshot() } returns null

        val vm = ContactsListViewModel(repository, listRepository, FriendshipCache(), session(), statusBarCache(), socketManager())

        assertThat(vm.state.value.friends).isEmpty()
        assertThat(vm.state.value.errorMessage).isEqualTo("boom")
        assertThat(vm.state.value.isLoading).isFalse()
    }

    @Test
    fun `setFilter narrows the visible friends without touching the roster`() = runTest {
        val vm = viewModel(
            received = listOf(
                accepted("r1", sender = user("online", isOnline = true)),
                accepted("r2", sender = user("offline", isOnline = false)),
            ),
        )

        vm.setFilter(ContactFilter.Online)

        assertThat(vm.state.value.filter).isEqualTo(ContactFilter.Online)
        assertThat(vm.state.value.visibleFriends.map { it.id }).containsExactly("online")
        assertThat(vm.state.value.friends).hasSize(2)
    }

    @Test
    fun `search narrows the visible friends`() = runTest {
        val vm = viewModel(
            received = listOf(
                accepted("r1", sender = user("alice", username = "alice")),
                accepted("r2", sender = user("bob", username = "bobby")),
            ),
        )

        vm.search("bob")

        assertThat(vm.state.value.visibleFriends.map { it.id }).containsExactly("bob")
    }

    @Test
    fun `filterCounts reflects the roster and shrinks with the search query`() = runTest {
        val vm = viewModel(
            received = listOf(
                accepted("r1", sender = user("online", username = "online", isOnline = true)),
                accepted("r2", sender = user("offline", username = "offline", isOnline = false)),
            ),
        )

        assertThat(vm.state.value.filterCounts.all).isEqualTo(2)
        assertThat(vm.state.value.filterCounts.online).isEqualTo(1)
        assertThat(vm.state.value.filterCounts.offline).isEqualTo(1)

        vm.search("online")

        assertThat(vm.state.value.filterCounts.all).isEqualTo(1)
        assertThat(vm.state.value.filterCounts.online).isEqualTo(1)
        assertThat(vm.state.value.filterCounts.offline).isEqualTo(0)
    }

    @Test
    fun `dismissError clears the error message`() = runTest {
        coEvery { repository.friendshipGraph(any()) } returns NetworkResult.Failure(ApiError("boom"))
        coEvery { listRepository.cachedSnapshot() } returns null
        val vm = ContactsListViewModel(repository, listRepository, FriendshipCache(), session(), statusBarCache(), socketManager())

        vm.dismissError()

        assertThat(vm.state.value.errorMessage).isNull()
    }

    @Test
    fun `paints the cached roster instantly before the network answers`() = runTest {
        val gate = CompletableDeferred<NetworkResult<FriendshipPages>>()
        coEvery { listRepository.cachedSnapshot() } returns listOf(user("cachedFriend"))
        coEvery { repository.friendshipGraph(any()) } coAnswers { gate.await() }

        val vm = ContactsListViewModel(repository, listRepository, FriendshipCache(), session(), statusBarCache(), socketManager())

        // The Room cache painted at once; the network fetch is still suspended, so
        // there is no cold spinner while a stale-but-present roster is on screen.
        assertThat(vm.state.value.friends.map { it.id }).containsExactly("cachedFriend")
        assertThat(vm.state.value.isLoading).isFalse()

        gate.complete(NetworkResult.Success(FriendshipPages(sent = emptyList(), received = listOf(accepted("r1", sender = user("networkFriend"))))))

        assertThat(vm.state.value.friends.map { it.id }).containsExactly("networkFriend")
    }

    @Test
    fun `keeps the cached roster and shows no error when the refresh fails`() = runTest {
        coEvery { listRepository.cachedSnapshot() } returns listOf(user("alice"), user("bob"))
        coEvery { repository.friendshipGraph(any()) } returns NetworkResult.Failure(ApiError("offline"))

        val vm = ContactsListViewModel(repository, listRepository, FriendshipCache(), session(), statusBarCache(), socketManager())

        assertThat(vm.state.value.friends.map { it.id }).containsExactly("alice", "bob").inOrder()
        assertThat(vm.state.value.errorMessage).isNull()
        assertThat(vm.state.value.isLoading).isFalse()
    }

    @Test
    fun `a cold empty cache shows the skeleton until the network answers`() = runTest {
        val gate = CompletableDeferred<NetworkResult<FriendshipPages>>()
        coEvery { listRepository.cachedSnapshot() } returns null
        coEvery { repository.friendshipGraph(any()) } coAnswers { gate.await() }

        val vm = ContactsListViewModel(repository, listRepository, FriendshipCache(), session(), statusBarCache(), socketManager())

        assertThat(vm.state.value.friends).isEmpty()
        assertThat(vm.state.value.showSkeleton).isTrue()

        gate.complete(NetworkResult.Success(FriendshipPages(sent = emptyList(), received = emptyList())))

        assertThat(vm.state.value.showSkeleton).isFalse()
    }

    @Test
    fun `persists the assembled roster after a successful load`() = runTest {
        viewModel(
            received = listOf(
                accepted("r1", sender = user("online", isOnline = true)),
                accepted("r2", sender = user("offline", isOnline = false)),
            ),
        )

        coVerify {
            listRepository.persist(match { it.map(FriendRequestUser::id) == listOf("online", "offline") }, any())
        }
    }

    @Test
    fun `a cross-screen unfriend keeps the pruned roster under the account it happened in (#13560)`() = runTest {
        val ticketOfA = me.meeshy.sdk.session.AccountTicket(ownerId = "me", generation = 1)
        coEvery { listRepository.ticket() } returns ticketOfA
        val cache = FriendshipCache()
        viewModel(
            received = listOf(
                accepted("r1", sender = user("alice")),
                accepted("r2", sender = user("bob")),
            ),
            cache = cache,
        )

        cache.didRemoveFriend("bob")

        coVerify { listRepository.persist(match { it.map(FriendRequestUser::id) == listOf("alice") }, ticketOfA) }
    }

    @Test
    fun `a cross-screen unfriend writes the pruned roster through to the cache without a refetch`() = runTest {
        val cache = FriendshipCache()
        val vm = viewModel(
            received = listOf(
                accepted("r1", sender = user("alice")),
                accepted("r2", sender = user("bob")),
            ),
            cache = cache,
        )

        cache.didRemoveFriend("bob")

        assertThat(vm.state.value.friends.map { it.id }).containsExactly("alice")
        coVerify { listRepository.persist(match { it.map(FriendRequestUser::id) == listOf("alice") }, any()) }
        coVerify(exactly = 1) { repository.friendshipGraph(any()) }
    }

    @Test
    fun `a cross-screen unfriend removes the contact locally without refetching`() = runTest {
        val cache = FriendshipCache()
        val vm = viewModel(
            received = listOf(
                accepted("r1", sender = user("alice")),
                accepted("r2", sender = user("bob")),
            ),
            cache = cache,
        )
        assertThat(vm.state.value.friends.map { it.id }).containsExactly("alice", "bob")

        cache.didRemoveFriend("bob")

        assertThat(vm.state.value.friends.map { it.id }).containsExactly("alice")
        coVerify(exactly = 1) { repository.friendshipGraph(any()) }
    }

    @Test
    fun `a cross-screen new friend the list cannot render triggers exactly one silent refetch`() = runTest {
        val cache = FriendshipCache()
        val vm = viewModel(received = listOf(accepted("r1", sender = user("alice"))), cache = cache)
        assertThat(vm.state.value.friends.map { it.id }).containsExactly("alice")

        cache.didAcceptRequest("bob")

        // bob has no user record in the (unchanged) fetch, so the list stays alice-only,
        // but the addition provoked one—and only one—background refetch.
        assertThat(vm.state.value.friends.map { it.id }).containsExactly("alice")
        coVerify(exactly = 2) { repository.friendshipGraph(any()) }
    }

    @Test
    fun `showSkeleton is true only on a cold loading state`() {
        assertThat(ContactsListUiState(isLoading = true).showSkeleton).isTrue()
        assertThat(ContactsListUiState(isLoading = true, friends = listOf(user("a"))).showSkeleton).isFalse()
        assertThat(ContactsListUiState(isLoading = false).showSkeleton).isFalse()
    }

    @Test
    fun `isFilteredEmpty distinguishes a narrowed-to-nothing roster from a cold-empty one`() {
        val populated = ContactsListUiState(friends = listOf(user("alice")), query = "zzz")
        assertThat(populated.isFilteredEmpty).isTrue()
        assertThat(populated.isEmpty).isFalse()

        val cold = ContactsListUiState()
        assertThat(cold.isFilteredEmpty).isFalse()
        assertThat(cold.isEmpty).isTrue()
    }

    // --- mood-emoji presence (parity §J "Contacts list ... + mood-emoji") -------

    @Test
    fun `moodEmojiFor resolves the live mood emoji from moodStatuses`() {
        val state = ContactsListUiState(
            moodStatuses = listOf(status("alice", "🔥"), status("bob", "")),
        )

        assertThat(state.moodEmojiFor("alice")).isEqualTo("🔥")
        assertThat(state.moodEmojiFor("bob")).isNull() // blank moodEmoji never surfaces
        assertThat(state.moodEmojiFor("nobody")).isNull()
    }

    @Test
    fun `a friend with a live status paints its mood emoji from the shared FRIENDS status cache`() = runTest {
        val vm = viewModel(
            received = listOf(accepted("r1", sender = user("alice"))),
            statuses = statusBarCache(StatusFeedMode.FRIENDS to listOf(status("alice", "🔥"))),
        )

        assertThat(vm.state.value.moodEmojiFor("alice")).isEqualTo("🔥")
    }

    @Test
    fun `a friend with no live status has no mood emoji`() = runTest {
        val vm = viewModel(received = listOf(accepted("r1", sender = user("alice"))))

        assertThat(vm.state.value.moodEmojiFor("alice")).isNull()
    }

    @Test
    fun `the DISCOVER status cache never leaks into a Contacts row's mood emoji`() = runTest {
        val vm = viewModel(
            received = listOf(accepted("r1", sender = user("alice"))),
            statuses = statusBarCache(StatusFeedMode.DISCOVER to listOf(status("alice", "🎉"))),
        )

        assertThat(vm.state.value.moodEmojiFor("alice")).isNull()
    }

    @Test
    fun `renaming a friend repaints the row at once, before the gateway answers`() = runTest {
        val answer = CompletableDeferred<NetworkResult<ContactNameResult>>()
        coEvery { repository.setContactName("alice", "Maman") } coAnswers { answer.await() }
        val vm = viewModel(received = listOf(accepted("r1", sender = user("alice", displayName = "Alice"))))

        vm.rename("alice", "  Maman ")

        assertThat(vm.state.value.friends.single().contactName).isEqualTo("Maman")
        assertThat(vm.state.value.friends.single().resolvedName).isEqualTo("Maman")
        coVerify(exactly = 0) { listRepository.persist(match { it.single().contactName == "Maman" }, any()) }

        answer.complete(NetworkResult.Success(ContactNameResult(userId = "alice", contactName = "Maman")))

        assertThat(vm.state.value.friends.single().contactName).isEqualTo("Maman")
        coVerify(exactly = 1) { listRepository.persist(match { it.single().contactName == "Maman" }, any()) }
    }

    @Test
    fun `the name the gateway kept replaces the name that was typed`() = runTest {
        coEvery { repository.setContactName("alice", "Maman") } returns
            NetworkResult.Success(ContactNameResult(userId = "alice", contactName = "Maman chérie"))
        val vm = viewModel(received = listOf(accepted("r1", sender = user("alice", displayName = "Alice"))))

        vm.rename("alice", "Maman")

        assertThat(vm.state.value.friends.single().contactName).isEqualTo("Maman chérie")
    }

    @Test
    fun `a rename the gateway refuses puts the previous name back and reports the failure`() = runTest {
        val answer = CompletableDeferred<NetworkResult<ContactNameResult>>()
        coEvery { repository.setContactName("alice", "Maman") } coAnswers { answer.await() }
        val vm = viewModel(
            received = listOf(accepted("r1", sender = user("alice", displayName = "Alice").copy(contactName = "Tata"))),
        )
        val failures = mutableListOf<Unit>()
        val collecting = backgroundScope.launch(dispatcher) { vm.renameFailures.collect { failures += it } }

        vm.rename("alice", "Maman")
        assertThat(vm.state.value.friends.single().contactName).isEqualTo("Maman")

        answer.complete(NetworkResult.Failure(ApiError("offline")))

        assertThat(vm.state.value.friends.single().contactName).isEqualTo("Tata")
        assertThat(vm.state.value.friends.single().resolvedName).isEqualTo("Tata")
        assertThat(failures).hasSize(1)
        coVerify(exactly = 0) { listRepository.persist(match { it.single().contactName == "Maman" }, any()) }
        collecting.cancel()
    }

    @Test
    fun `validating an empty name clears it and the profile name comes back`() = runTest {
        coEvery { repository.setContactName("alice", null) } returns
            NetworkResult.Success(ContactNameResult(userId = "alice", contactName = null))
        val vm = viewModel(
            received = listOf(accepted("r1", sender = user("alice", displayName = "Alice").copy(contactName = "Maman"))),
        )

        vm.rename("alice", "   ")

        assertThat(vm.state.value.friends.single().contactName).isNull()
        assertThat(vm.state.value.friends.single().resolvedName).isEqualTo("Alice")
        coVerify(exactly = 1) { repository.setContactName("alice", null) }
    }

    @Test
    fun `a clear the gateway refuses puts the contact name back`() = runTest {
        coEvery { repository.setContactName("alice", null) } returns NetworkResult.Failure(ApiError("offline"))
        val vm = viewModel(
            received = listOf(accepted("r1", sender = user("alice", displayName = "Alice").copy(contactName = "Maman"))),
        )

        vm.rename("alice", "")

        assertThat(vm.state.value.friends.single().contactName).isEqualTo("Maman")
    }

    @Test
    fun `validating the name already shown, or renaming a stranger, sends nothing`() = runTest {
        val vm = viewModel(
            received = listOf(accepted("r1", sender = user("alice", displayName = "Alice").copy(contactName = "Maman"))),
        )

        vm.rename("alice", " Maman ")
        vm.rename("nobody", "X")

        coVerify(exactly = 0) { repository.setContactName(any(), any()) }
        assertThat(vm.state.value.friends.single().contactName).isEqualTo("Maman")
    }

    @Test
    fun `a late refusal never undoes the rename that followed it`() = runTest {
        val first = CompletableDeferred<NetworkResult<ContactNameResult>>()
        coEvery { repository.setContactName("alice", "Maman") } coAnswers { first.await() }
        coEvery { repository.setContactName("alice", "Mamie") } returns
            NetworkResult.Success(ContactNameResult(userId = "alice", contactName = "Mamie"))
        val vm = viewModel(received = listOf(accepted("r1", sender = user("alice", displayName = "Alice"))))

        vm.rename("alice", "Maman")
        vm.rename("alice", "Mamie")
        first.complete(NetworkResult.Failure(ApiError("offline")))

        assertThat(vm.state.value.friends.single().contactName).isEqualTo("Mamie")
    }

    @Test
    fun `a name kept from another surface repaints the row and the stored roster`() = runTest {
        val vm = viewModel(received = listOf(accepted("r1", sender = user("alice", displayName = "Alice"))))

        keptNames.tryEmit(ContactNameResult(userId = "alice", contactName = "Maman"))

        assertThat(vm.state.value.friends.single().resolvedName).isEqualTo("Maman")
        coVerify(exactly = 1) { listRepository.persist(match { it.single().contactName == "Maman" }, any()) }

        keptNames.tryEmit(ContactNameResult(userId = "alice", contactName = null))

        assertThat(vm.state.value.friends.single().resolvedName).isEqualTo("Alice")
    }

    @Test
    fun `a kept name already shown, or naming a stranger, writes nothing`() = runTest {
        val vm = viewModel(
            received = listOf(accepted("r1", sender = user("alice", displayName = "Alice").copy(contactName = "Maman"))),
        )

        clearMocks(listRepository, answers = false)

        keptNames.tryEmit(ContactNameResult(userId = "alice", contactName = "Maman"))
        keptNames.tryEmit(ContactNameResult(userId = "nobody", contactName = "X"))

        assertThat(vm.state.value.friends.single().contactName).isEqualTo("Maman")
        coVerify(exactly = 0) { listRepository.persist(any(), any()) }
    }
}

package me.meeshy.app.stories

import androidx.work.OneTimeWorkRequest
import androidx.work.WorkManager
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.PostAuthorDecor
import me.meeshy.sdk.model.PostServedRing
import me.meeshy.sdk.model.ServedProfileDecor
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.runsWithoutReplay
import me.meeshy.sdk.model.SocketPostRepostedData
import me.meeshy.sdk.model.SocketStoryCreatedData
import me.meeshy.sdk.model.SocketStoryDeletedData
import me.meeshy.sdk.model.SocketStoryUpdatedData
import me.meeshy.sdk.model.SocketStoryViewedData
import me.meeshy.sdk.model.SocketStoryReactedData
import me.meeshy.sdk.model.SocketStoryUnreactedData
import me.meeshy.sdk.model.SocketCommentAddedData
import me.meeshy.sdk.model.SocketCommentDeletedData
import me.meeshy.sdk.model.SocketPostTranslationUpdatedData
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocialSocketManager
import me.meeshy.sdk.story.FailedStoryPublish
import me.meeshy.sdk.story.PendingStoryPublish
import me.meeshy.sdk.story.StoryPublishQueue
import me.meeshy.sdk.publication.PublicationOutbox
import me.meeshy.sdk.story.StoryRepository
import org.junit.After
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class StoriesViewModelTest {

    private val dispatcher = StandardTestDispatcher()

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    // A freshly-created story: live for the 21h fallback window, so the tray
    // builder (which drops fully-expired groups against the wall clock) keeps it.
    private fun story(id: String, authorId: String, name: String, viewed: Boolean = false) =
        ApiPost(
            id = id,
            type = "STORY",
            createdAt = java.time.Instant.now().toString(),
            author = ApiAuthor(id = authorId, username = name),
            isViewedByMe = viewed,
        )

    // A freshly-enqueued publish: stamped now so its synthetic story stays live.
    private fun pendingPublish(tempId: String, content: String) =
        PendingStoryPublish(
            tempId = tempId,
            content = content,
            visibility = "PUBLIC",
            originalLanguage = "fr",
            createdAtMillis = System.currentTimeMillis(),
        )

    private fun failedPublish(cmid: String, tempId: String, content: String = "oops") =
        FailedStoryPublish(
            cmid = cmid,
            tempId = tempId,
            content = content,
            visibility = "PUBLIC",
            originalLanguage = "fr",
            createdAtMillis = System.currentTimeMillis(),
            failedAtMillis = System.currentTimeMillis(),
        )

    private fun session(userId: String? = "me"): SessionRepository {
        val user = userId?.let { MeeshyUser(id = it, username = "self") }
        return mockk<SessionRepository>(relaxed = true).also {
            every { it.currentUser } returns MutableStateFlow(user)
            every { it.currentUserId } returns userId
        }
    }

    private val workManager: WorkManager = mockk(relaxed = true)

    private val publications: PublicationOutbox = mockk(relaxed = true)

    private val storyDeletedFlow = MutableSharedFlow<SocketStoryDeletedData>(extraBufferCapacity = 8)
    private val storyUpdatedFlow = MutableSharedFlow<SocketStoryUpdatedData>(extraBufferCapacity = 8)
    private val storyCreatedFlow = MutableSharedFlow<SocketStoryCreatedData>(extraBufferCapacity = 8)
    private val postRepostedFlow = MutableSharedFlow<SocketPostRepostedData>(extraBufferCapacity = 8)

    private val storyViewedFlow = MutableSharedFlow<SocketStoryViewedData>(extraBufferCapacity = 8)
    private val storyReactedFlow = MutableSharedFlow<SocketStoryReactedData>(extraBufferCapacity = 8)
    private val storyUnreactedFlow = MutableSharedFlow<SocketStoryUnreactedData>(extraBufferCapacity = 8)
    private val commentAddedFlow = MutableSharedFlow<SocketCommentAddedData>(extraBufferCapacity = 8)
    private val commentDeletedFlow = MutableSharedFlow<SocketCommentDeletedData>(extraBufferCapacity = 8)
    private val translationFlow = MutableSharedFlow<SocketPostTranslationUpdatedData>(extraBufferCapacity = 8)
    private val reconnectedFlow = MutableSharedFlow<Unit>(extraBufferCapacity = 8)

    private fun socialSocket(): SocialSocketManager =
        mockk<SocialSocketManager>(relaxed = true).also {
            every { it.storyDeleted } returns storyDeletedFlow
            every { it.storyUpdated } returns storyUpdatedFlow
            every { it.storyCreated } returns storyCreatedFlow
            every { it.postReposted } returns postRepostedFlow
            every { it.storyViewed } returns storyViewedFlow
            every { it.storyReacted } returns storyReactedFlow
            every { it.storyUnreacted } returns storyUnreactedFlow
            every { it.commentAdded } returns commentAddedFlow
            every { it.commentDeleted } returns commentDeletedFlow
            every { it.postTranslationUpdated } returns translationFlow
            every { it.reconnected } returns reconnectedFlow
        }

    private fun queueOf(
        pending: List<PendingStoryPublish> = emptyList(),
        failed: List<FailedStoryPublish> = emptyList(),
    ) = StoryPublishQueue(pending = pending, failed = failed)

    private fun repositoryReturning(
        stream: Flow<CacheResult<List<ApiPost>>>,
        queue: Flow<StoryPublishQueue> = flowOf(queueOf()),
    ): StoryRepository =
        mockk<StoryRepository>(relaxed = true).also {
            every { it.storiesStream(any(), any()) } returns stream
            every { it.publishQueue() } returns queue
        }

    private fun viewModel(
        repo: StoryRepository,
        session: SessionRepository = session(),
        social: SocialSocketManager = socialSocket(),
    ) = StoriesViewModel(repo, session, MeeshyConfig(), workManager, social, publications)

    private fun wearing(item: String?) = MeeshyUser(
        id = "me",
        username = "self",
        profileDecor = ServedProfileDecor(avatarRing = item?.let { ServedProfileDecorItem(pack = "contours", item = it) }),
    )

    private suspend fun TestScope.ownRing(user: MeeshyUser, served: String?): String? {
        val mine = story("s1", "me", "self").let { post ->
            post.copy(author = post.author?.copy(profileDecor = served?.let { PostAuthorDecor(PostServedRing(pack = "contours", item = it)) }))
        }
        val session = session().also { every { it.currentUser } returns MutableStateFlow(user) }
        val vm = viewModel(repositoryReturning(flowOf(CacheResult.Fresh(listOf(mine), 0))), session)
        advanceUntilIdle()
        return requireNotNull(vm.state.value.tray.self).style.equipped?.item
    }

    @Test
    fun `mon contour vient de mon compte, pas de la derniere story servie (#26878)`() = runTest(dispatcher) {
        assertThat(ownRing(wearing("neuf"), served = "ancien")).isEqualTo("neuf")
        assertThat(ownRing(wearing("neuf"), served = null)).isEqualTo("neuf")
        assertThat(ownRing(wearing(null), served = "ancien")).isNull()
    }

    @Test
    fun `sans decor lu, mes stories gardent le contour qu'elles servent`() = runTest(dispatcher) {
        assertThat(ownRing(MeeshyUser(id = "me", username = "self"), served = "ancien")).isEqualTo("ancien")
    }

    @Test
    fun `cold empty cache shows the skeleton with no tray`() = runTest(dispatcher) {
        val vm = viewModel(repositoryReturning(flowOf(CacheResult.Empty)))
        advanceUntilIdle()

        assertThat(vm.state.value.showSkeleton).isTrue()
        assertThat(vm.state.value.isSyncing).isFalse()
        assertThat(vm.state.value.tray.isEmpty).isTrue()
    }

    @Test
    fun `fresh cache builds the tray and clears the skeleton`() = runTest(dispatcher) {
        val vm = viewModel(
            repositoryReturning(
                flowOf(CacheResult.Fresh(listOf(story("s1", "u1", "alice")), ageMillis = 0)),
            ),
        )
        advanceUntilIdle()

        assertThat(vm.state.value.showSkeleton).isFalse()
        assertThat(vm.state.value.isSyncing).isFalse()
        assertThat(vm.state.value.tray.others.map { it.userId }).containsExactly("u1")
    }

    @Test
    fun `the current user's story lands in the self ring`() = runTest(dispatcher) {
        val vm = viewModel(
            repositoryReturning(
                flowOf(CacheResult.Fresh(listOf(story("s1", "me", "self")), ageMillis = 0)),
            ),
            session = session(userId = "me"),
        )
        advanceUntilIdle()

        assertThat(vm.state.value.tray.self?.userId).isEqualTo("me")
        assertThat(vm.state.value.tray.others).isEmpty()
    }

    @Test
    fun `stale cache keeps the tray painted and marks syncing`() = runTest(dispatcher) {
        val vm = viewModel(
            repositoryReturning(
                flowOf(CacheResult.Stale(listOf(story("s1", "u1", "alice")), ageMillis = 0)),
            ),
        )
        advanceUntilIdle()

        assertThat(vm.state.value.tray.others).hasSize(1)
        assertThat(vm.state.value.isSyncing).isTrue()
        assertThat(vm.state.value.showSkeleton).isFalse()
    }

    @Test
    fun `syncing with no cached data shows the skeleton`() = runTest(dispatcher) {
        val vm = viewModel(repositoryReturning(flowOf(CacheResult.Syncing(null))))
        advanceUntilIdle()

        assertThat(vm.state.value.showSkeleton).isTrue()
        assertThat(vm.state.value.isSyncing).isTrue()
    }

    @Test
    fun `a background sync failure clears the cold skeleton`() = runTest(dispatcher) {
        val repo = mockk<StoryRepository>(relaxed = true)
        val onError = slot<(Throwable) -> Unit>()
        every { repo.storiesStream(any(), capture(onError)) } returns flowOf(CacheResult.Empty)
        every { repo.publishQueue() } returns flowOf(queueOf())
        val vm = viewModel(repo)
        advanceUntilIdle()
        assertThat(vm.state.value.showSkeleton).isTrue()

        onError.captured.invoke(RuntimeException("offline"))

        assertThat(vm.state.value.showSkeleton).isFalse()
        assertThat(vm.state.value.isSyncing).isFalse()
    }

    @Test
    fun `a queued publish injects an optimistic self ring`() = runTest(dispatcher) {
        val vm = viewModel(
            repositoryReturning(
                stream = flowOf(CacheResult.Fresh(emptyList(), ageMillis = 0)),
                queue = flowOf(queueOf(pending = listOf(pendingPublish("pending_1", "hello")))),
            ),
            session = session(userId = "me"),
        )
        advanceUntilIdle()

        assertThat(vm.state.value.tray.self?.userId).isEqualTo("me")
        assertThat(vm.state.value.tray.self?.storyCount).isEqualTo(1)
        assertThat(vm.state.value.tray.others).isEmpty()
    }

    @Test
    fun `a queued publish merges with the user's server stories into one self ring`() =
        runTest(dispatcher) {
            val vm = viewModel(
                repositoryReturning(
                    stream = flowOf(CacheResult.Fresh(listOf(story("s1", "me", "self")), ageMillis = 0)),
                    queue = flowOf(queueOf(pending = listOf(pendingPublish("pending_1", "hello")))),
                ),
                session = session(userId = "me"),
            )
            advanceUntilIdle()

            assertThat(vm.state.value.tray.self?.userId).isEqualTo("me")
            assertThat(vm.state.value.tray.self?.storyCount).isEqualTo(2)
        }

    @Test
    fun `a logged-out tray shows nothing optimistic for a pending publish`() = runTest(dispatcher) {
        val vm = viewModel(
            repositoryReturning(
                stream = flowOf(CacheResult.Fresh(emptyList(), ageMillis = 0)),
                queue = flowOf(queueOf(pending = listOf(pendingPublish("pending_1", "hello")))),
            ),
            session = session(userId = null),
        )
        advanceUntilIdle()

        assertThat(vm.state.value.tray.isEmpty).isTrue()
    }

    @Test
    fun `a publish that vanishes from the queue refreshes to hand off to the real story`() =
        runTest(dispatcher) {
            val repo = mockk<StoryRepository>(relaxed = true)
            every { repo.storiesStream(any(), any()) } returns
                flowOf(CacheResult.Fresh(emptyList(), ageMillis = 0))
            every { repo.publishQueue() } returns flowOf(
                queueOf(pending = listOf(pendingPublish("pending_1", "hello"))),
                queueOf(),
            )
            val vm = StoriesViewModel(repo, session(userId = "me"), MeeshyConfig(), workManager, socialSocket(), publications)
            advanceUntilIdle()

            assertThat(vm.state.value.tray.isEmpty).isTrue()
            // A read already under way does not carry the story: the hand-off asks for one that leaves after it.
            coVerify(exactly = 1) { repo.refreshAfterPublish() }
            coVerify(exactly = 0) { repo.refresh() }
        }

    @Test
    fun `a still-pending publish does not trigger a refresh`() = runTest(dispatcher) {
        val repo = mockk<StoryRepository>(relaxed = true)
        every { repo.storiesStream(any(), any()) } returns
            flowOf(CacheResult.Fresh(emptyList(), ageMillis = 0))
        every { repo.publishQueue() } returns
            flowOf(queueOf(pending = listOf(pendingPublish("pending_1", "hello"))))
        val vm = StoriesViewModel(repo, session(userId = "me"), MeeshyConfig(), workManager, socialSocket(), publications)
        advanceUntilIdle()

        assertThat(vm.state.value.tray.self?.storyCount).isEqualTo(1)
        coVerify(exactly = 0) { repo.refresh() }
        coVerify(exactly = 0) { repo.refreshAfterPublish() }
    }

    @Test
    fun `an exhausted publish surfaces as a failed item with no spurious refresh`() =
        runTest(dispatcher) {
            val repo = mockk<StoryRepository>(relaxed = true)
            every { repo.storiesStream(any(), any()) } returns
                flowOf(CacheResult.Fresh(emptyList(), ageMillis = 0))
            // One atomic transition: the publish leaves `pending` and enters `failed`
            // in the SAME snapshot — so it is never seen in neither set (no false delivery).
            every { repo.publishQueue() } returns flowOf(
                queueOf(pending = listOf(pendingPublish("pending_1", "hello"))),
                queueOf(failed = listOf(failedPublish("c1", "pending_1", "hello"))),
            )
            val vm = StoriesViewModel(repo, session(userId = "me"), MeeshyConfig(), workManager, socialSocket(), publications)
            advanceUntilIdle()

            assertThat(vm.state.value.failedPublishes.map { it.cmid }).containsExactly("c1")
            assertThat(vm.state.value.tray.isEmpty).isTrue()
            // A failed publish is NOT a delivery: it must not provoke a hand-off refresh.
            coVerify(exactly = 0) { repo.refresh() }
            coVerify(exactly = 0) { repo.refreshAfterPublish() }
        }

    @Test
    fun `retryPublish revives the row and kicks the drain worker`() = runTest(dispatcher) {
        val repo = repositoryReturning(
            stream = flowOf(CacheResult.Fresh(emptyList(), ageMillis = 0)),
            queue = flowOf(queueOf(failed = listOf(failedPublish("c1", "pending_1")))),
        )
        coEvery { repo.retryPublish("c1") } returns true
        val vm = viewModel(repo)
        advanceUntilIdle()

        vm.retryPublish("c1")
        advanceUntilIdle()

        coVerify(exactly = 1) { repo.retryPublish("c1") }
        coVerify(exactly = 1) { workManager.enqueue(any<OneTimeWorkRequest>()) }
    }

    @Test
    fun `retryPublish on a vanished row does not kick the worker`() = runTest(dispatcher) {
        val repo = repositoryReturning(stream = flowOf(CacheResult.Fresh(emptyList(), ageMillis = 0)))
        coEvery { repo.retryPublish("gone") } returns false
        val vm = viewModel(repo)
        advanceUntilIdle()

        vm.retryPublish("gone")
        advanceUntilIdle()

        coVerify(exactly = 1) { repo.retryPublish("gone") }
        coVerify(exactly = 0) { workManager.enqueue(any<OneTimeWorkRequest>()) }
    }

    @Test
    fun `discardPublish drops the failed row with the media it kept on the device`() = runTest(dispatcher) {
        val repo = repositoryReturning(
            stream = flowOf(CacheResult.Fresh(emptyList(), ageMillis = 0)),
            queue = flowOf(queueOf(failed = listOf(failedPublish("c1", "pending_1")))),
        )
        val vm = viewModel(repo)
        advanceUntilIdle()

        vm.discardPublish("c1")
        advanceUntilIdle()

        coVerify(exactly = 1) { publications.discard("c1") }
    }

    @Test
    fun `a realtime story deletion drops the story from the tray`() = runTest(dispatcher) {
        val stream = MutableStateFlow<CacheResult<List<ApiPost>>>(
            CacheResult.Fresh(
                listOf(story("s1", "u1", "alice"), story("s2", "u2", "bob")),
                ageMillis = 0,
            ),
        )
        val repo = mockk<StoryRepository>(relaxed = true)
        every { repo.storiesStream(any(), any()) } returns stream
        every { repo.publishQueue() } returns flowOf(queueOf())
        // The authoritative cache removal: the Room-backed stream re-emits without the row.
        coEvery { repo.removeCachedStory("s1") } answers {
            stream.value = CacheResult.Fresh(listOf(story("s2", "u2", "bob")), ageMillis = 0)
        }
        val vm = viewModel(repo)
        advanceUntilIdle()
        assertThat(vm.state.value.tray.others.map { it.userId }).containsExactly("u1", "u2")

        storyDeletedFlow.emit(SocketStoryDeletedData(storyId = "s1", authorId = "u1"))
        advanceUntilIdle()

        coVerify(exactly = 1) { repo.removeCachedStory("s1") }
        assertThat(vm.state.value.tray.others.map { it.userId }).containsExactly("u2")
    }

    @Test
    fun `a realtime deletion is folded even for the current user's own story`() = runTest(dispatcher) {
        val repo = repositoryReturning(
            flowOf(CacheResult.Fresh(listOf(story("s1", "me", "self")), ageMillis = 0)),
        )
        val vm = viewModel(repo, session = session(userId = "me"))
        advanceUntilIdle()

        // Unlike a reaction (own echo dropped), a deletion purges unconditionally — a
        // story deleted on another device must vanish for its author too (iOS parity).
        storyDeletedFlow.emit(SocketStoryDeletedData(storyId = "s1", authorId = "me"))
        advanceUntilIdle()

        coVerify(exactly = 1) { repo.removeCachedStory("s1") }
    }

    @Test
    fun `a realtime story created by a friend joins the tray cache at once`() = runTest(dispatcher) {
        val repo = repositoryReturning(
            flowOf(CacheResult.Fresh(listOf(story("s1", "u1", "alice")), ageMillis = 0)),
        )
        viewModel(repo, session = session(userId = "me"))
        advanceUntilIdle()

        val fresh = story("s2", "u2", "bob")
        storyCreatedFlow.emit(SocketStoryCreatedData(story = fresh))
        advanceUntilIdle()

        coVerify(exactly = 1) { repo.adoptAnnounced(fresh) }
    }

    @Test
    fun `a friend's repost announced by post-reposted is handed to the tray cache`() = runTest(dispatcher) {
        val repo = repositoryReturning(
            flowOf(CacheResult.Fresh(listOf(story("s1", "u1", "alice")), ageMillis = 0)),
        )
        viewModel(repo, session = session(userId = "me"))
        advanceUntilIdle()

        val repost = story("rp1", "u2", "bob")
        postRepostedFlow.emit(SocketPostRepostedData(originalPostId = "s1", repost = repost))
        advanceUntilIdle()

        coVerify(exactly = 1) { repo.adoptAnnouncedRepost(repost) }
    }

    @Test
    fun `a realtime story update folds the edit with the flag and current user`() = runTest(dispatcher) {
        val repo = repositoryReturning(
            flowOf(CacheResult.Fresh(listOf(story("s1", "u1", "alice")), ageMillis = 0)),
        )
        val vm = viewModel(repo, session = session(userId = "me"))
        advanceUntilIdle()

        val edited = story("s1", "u1", "alice").copy(content = "edited")
        storyUpdatedFlow.emit(SocketStoryUpdatedData(story = edited, engagementReset = true))
        advanceUntilIdle()

        // The VM resolves the reset flag and the current user (the author-seen exception)
        // and forwards the merge to the repository — the merge law lives in the SDK.
        coVerify(exactly = 1) { repo.applyStoryUpdate(edited, true, "me") }
    }

    @Test
    fun `a story update with an absent reset flag folds as a metadata edit`() = runTest(dispatcher) {
        val repo = repositoryReturning(
            flowOf(CacheResult.Fresh(listOf(story("s1", "u1", "alice")), ageMillis = 0)),
        )
        val vm = viewModel(repo, session = session(userId = "me"))
        advanceUntilIdle()

        val edited = story("s1", "u1", "alice").copy(content = "edited")
        // engagementReset absent (null on the wire) → the fold treats it as false.
        storyUpdatedFlow.emit(SocketStoryUpdatedData(story = edited))
        advanceUntilIdle()

        coVerify(exactly = 1) { repo.applyStoryUpdate(edited, false, "me") }
    }

    @Test
    fun `a realtime engagement reset repaints an author's ring back to unviewed`() = runTest(dispatcher) {
        val stream = MutableStateFlow<CacheResult<List<ApiPost>>>(
            CacheResult.Fresh(listOf(story("s1", "u1", "alice", viewed = true)), ageMillis = 0),
        )
        val repo = mockk<StoryRepository>(relaxed = true)
        every { repo.storiesStream(any(), any()) } returns stream
        every { repo.publishQueue() } returns flowOf(queueOf())
        // The authoritative cache merge: the Room-backed stream re-emits the reset story.
        coEvery { repo.applyStoryUpdate(any(), true, any()) } answers {
            stream.value = CacheResult.Fresh(listOf(story("s1", "u1", "alice", viewed = false)), ageMillis = 0)
            true
        }
        val vm = viewModel(repo)
        advanceUntilIdle()
        assertThat(vm.state.value.tray.others.single().hasUnviewed).isFalse()

        val edited = story("s1", "u1", "alice", viewed = false).copy(content = "edited")
        storyUpdatedFlow.emit(SocketStoryUpdatedData(story = edited, engagementReset = true))
        advanceUntilIdle()

        assertThat(vm.state.value.tray.others.single().hasUnviewed).isTrue()
        assertThat(vm.state.value.tray.others.single().unviewedCount).isEqualTo(1)
    }
    @Test
    fun `my cached stories land on my own ring once the session resolves after the cache`() = runTest(dispatcher) {
        val user = MutableStateFlow<MeeshyUser?>(null)
        val session = mockk<SessionRepository>(relaxed = true).also {
            every { it.currentUser } returns user
            every { it.currentUserId } answers { user.value?.id }
        }
        val vm = viewModel(
            repositoryReturning(
                flowOf(CacheResult.Fresh(listOf(story("s1", "me", "demo"), story("s2", "u1", "alice")), ageMillis = 0)),
            ),
            session = session,
        )
        advanceUntilIdle()

        user.value = MeeshyUser(id = "me", username = "demo")
        advanceUntilIdle()

        assertThat(vm.state.value.tray.self?.userId).isEqualTo("me")
        assertThat(vm.state.value.tray.others.map { it.userId }).containsExactly("u1")
    }

    @Test
    fun `a pull to refresh revalidates the stories from the network`() = runTest(dispatcher) {
        val repo = repositoryReturning(
            flowOf(CacheResult.Fresh(listOf(story("s1", "u1", "alice")), ageMillis = 0)),
        )
        val vm = viewModel(repo)
        advanceUntilIdle()

        vm.refresh()
        advanceUntilIdle()

        coVerify(exactly = 1) { repo.refresh() }
    }

    @Test
    fun `a load failure is distinct from an empty tray and Retry clears it`() = runTest(dispatcher) {
        val repo = mockk<StoryRepository>(relaxed = true)
        val onError = slot<(Throwable) -> Unit>()
        every { repo.storiesStream(any(), capture(onError)) } returns flowOf(CacheResult.Empty)
        every { repo.publishQueue() } returns flowOf(queueOf())
        val vm = viewModel(repo)
        advanceUntilIdle()
        assertThat(vm.state.value.loadFailed).isFalse()

        onError.captured.invoke(RuntimeException("offline"))
        assertThat(vm.state.value.loadFailed).isTrue()
        assertThat(vm.state.value.tray.isEmpty).isTrue()

        vm.refresh()
        advanceUntilIdle()
        assertThat(vm.state.value.loadFailed).isFalse()
        coVerify { repo.refresh() }
    }

    @Test
    fun `a failing refresh publishes the failure`() = runTest(dispatcher) {
        val repo = repositoryReturning(flowOf(CacheResult.Empty))
        coEvery { repo.refresh() } throws RuntimeException("boom")
        val vm = viewModel(repo)
        advanceUntilIdle()

        vm.refresh()
        advanceUntilIdle()

        assertThat(vm.state.value.loadFailed).isTrue()
    }

    @Test
    fun `a social reconnection catches the tray up`() = runTest(dispatcher) {
        val repo = repositoryReturning(flowOf(CacheResult.Fresh(emptyList(), ageMillis = 0)))
        viewModel(repo)
        advanceUntilIdle()

        reconnectedFlow.tryEmit(Unit)
        advanceUntilIdle()

        coVerify(exactly = 1) { repo.catchUp() }
    }

    @Test
    fun `a reconnection replays its read only while the tray has nothing to show`() = runTest(dispatcher) {
        val replayable = listOf(
            flowOf(CacheResult.Fresh(emptyList(), ageMillis = 0)),
            flow<CacheResult<List<ApiPost>>> { throw RuntimeException("offline") },
        ).map { stream ->
            var isReplayable: Boolean? = null
            val repo = repositoryReturning(stream)
            coEvery { repo.catchUp() } coAnswers { isReplayable = !runsWithoutReplay }
            viewModel(repo)
            advanceUntilIdle()
            reconnectedFlow.tryEmit(Unit)
            advanceUntilIdle()
            isReplayable
        }

        assertThat(replayable).containsExactly(false, true).inOrder()
    }

    @Test
    fun `a second reconnection is heard while the first outage is still being caught up`() = runTest(dispatcher) {
        val repo = repositoryReturning(flowOf(CacheResult.Fresh(emptyList(), ageMillis = 0)))
        val answer = CompletableDeferred<Unit>()
        coEvery { repo.catchUp() } coAnswers { answer.await() }
        viewModel(repo)
        advanceUntilIdle()

        repeat(2) {
            reconnectedFlow.tryEmit(Unit)
            advanceUntilIdle()
        }

        coVerify(exactly = 2) { repo.catchUp() }
        answer.complete(Unit)
    }

    @Test
    fun `a catch-up that fails keeps the tray without announcing a failure`() = runTest(dispatcher) {
        val repo = repositoryReturning(flowOf(CacheResult.Fresh(listOf(story("s1", "u2", "nora")), ageMillis = 0)))
        coEvery { repo.catchUp() } throws RuntimeException("offline")
        val vm = viewModel(repo)
        advanceUntilIdle()

        reconnectedFlow.tryEmit(Unit)
        advanceUntilIdle()

        assertThat(vm.state.value.tray.others).isNotEmpty()
        assertThat(vm.state.value.loadFailed).isFalse()
    }

    @Test
    fun `a story viewed event reaches the cache with the authoritative total`() = runTest(dispatcher) {
        val repo = repositoryReturning(flowOf(CacheResult.Fresh(emptyList(), ageMillis = 0)))
        viewModel(repo)
        advanceUntilIdle()

        storyViewedFlow.tryEmit(SocketStoryViewedData(storyId = "s1", viewerId = "u2", viewCount = 9))
        advanceUntilIdle()

        coVerify(exactly = 1) { repo.applyStoryViewed("s1", 9) }
    }

    @Test
    fun `reactions fold as plus and minus one against my identity`() = runTest(dispatcher) {
        val repo = repositoryReturning(flowOf(CacheResult.Fresh(emptyList(), ageMillis = 0)))
        viewModel(repo, session = session("me"))
        advanceUntilIdle()

        storyReactedFlow.tryEmit(SocketStoryReactedData(storyId = "s1", userId = "u2", emoji = "🔥"))
        storyUnreactedFlow.tryEmit(SocketStoryUnreactedData(storyId = "s1", userId = "u2", emoji = "🔥"))
        advanceUntilIdle()

        coVerify(exactly = 1) { repo.applyStoryReaction("s1", "🔥", "u2", "me", 1) }
        coVerify(exactly = 1) { repo.applyStoryReaction("s1", "🔥", "u2", "me", -1) }
    }

    @Test
    fun `subscribing twice adds no second subscription`() = runTest(dispatcher) {
        val repo = repositoryReturning(flowOf(CacheResult.Fresh(emptyList(), ageMillis = 0)))
        val vm = viewModel(repo)
        advanceUntilIdle()

        vm.subscribeToSocialEvents()
        advanceUntilIdle()
        storyViewedFlow.tryEmit(SocketStoryViewedData(storyId = "s1", viewerId = "u2", viewCount = 2))
        advanceUntilIdle()

        coVerify(exactly = 1) { repo.applyStoryViewed("s1", 2) }
    }

    @Test
    fun `the expiry sweep asks the repository to drop dead stories`() = runTest(dispatcher) {
        val repo = repositoryReturning(flowOf(CacheResult.Fresh(emptyList(), ageMillis = 0)))
        val vm = viewModel(repo)
        advanceUntilIdle()

        vm.sweepExpired()
        advanceUntilIdle()

        coVerify(exactly = 1) { repo.sweepExpired() }
    }

    @Test
    fun `an optimistic story survives a server overwrite of the cache`() = runTest(dispatcher) {
        val cache = MutableStateFlow<CacheResult<List<ApiPost>>>(CacheResult.Fresh(emptyList(), ageMillis = 0))
        val vm = viewModel(
            repositoryReturning(
                stream = cache,
                queue = flowOf(queueOf(pending = listOf(pendingPublish("pending_1", "hello")))),
            ),
            session = session("me"),
        )
        advanceUntilIdle()

        cache.value = CacheResult.Fresh(listOf(story("s9", "u1", "alice")), ageMillis = 0)
        advanceUntilIdle()

        assertThat(vm.state.value.tray.self?.storyCount).isEqualTo(1)
        assertThat(vm.state.value.tray.others.map { it.userId }).containsExactly("u1")
    }
}

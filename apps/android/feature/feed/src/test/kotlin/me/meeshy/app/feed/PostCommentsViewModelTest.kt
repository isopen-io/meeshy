package me.meeshy.app.feed

import androidx.lifecycle.SavedStateHandle
import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.mention.MentionSearch
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.ApiPostTranslationEntry
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MentionCandidate
import me.meeshy.sdk.model.SocketCommentAddedData
import me.meeshy.sdk.model.SocketCommentDeletedData
import me.meeshy.sdk.model.SocketCommentReactionUpdateData
import me.meeshy.sdk.model.SocketCommentTranslationUpdatedData
import me.meeshy.sdk.model.SocketCommentUpdatedData
import me.meeshy.sdk.model.mention.MentionContext
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.post.InMemoryUnsentCommentStore
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.post.UnsentCommentStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocialSocketManager
import me.meeshy.sdk.translation.AutomaticTranslationRule
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class PostCommentsViewModelTest {

    @get:Rule
    val automaticTranslation = AutomaticTranslationRule(java.util.Locale.JAPANESE)

    private val dispatcher = UnconfinedTestDispatcher()

    @Before fun setUp() { Dispatchers.setMain(dispatcher) }
    @After fun tearDown() { Dispatchers.resetMain() }

    private val repository: PostRepository = mockk(relaxed = true)
    private val session: SessionRepository = mockk(relaxed = true)
    private val socialSocket: SocialSocketManager = mockk(relaxed = true)
    private val commentAdded = MutableSharedFlow<SocketCommentAddedData>(extraBufferCapacity = 64)
    private val commentUpdated = MutableSharedFlow<SocketCommentUpdatedData>(extraBufferCapacity = 64)
    private val commentDeleted = MutableSharedFlow<SocketCommentDeletedData>(extraBufferCapacity = 64)
    private val commentReactionAdded = MutableSharedFlow<SocketCommentReactionUpdateData>(extraBufferCapacity = 64)
    private val commentReactionRemoved = MutableSharedFlow<SocketCommentReactionUpdateData>(extraBufferCapacity = 64)
    private val commentTranslationUpdated =
        MutableSharedFlow<SocketCommentTranslationUpdatedData>(extraBufferCapacity = 64)
    private val config = MeeshyConfig()

    private fun comment(id: String, content: String = "hi", parentId: String? = null) =
        ApiPostComment(id = id, content = content, parentId = parentId)

    private fun page(n: Int) = (1..n).map { comment("s$it") }

    private fun viewModel(
        postId: String? = "p1",
        user: MeeshyUser? = MeeshyUser(id = "me", username = "me"),
        mentionSearch: MentionSearch = FakeMentionSearch(),
        unsent: UnsentCommentStore? = null,
    ): PostCommentsViewModel {
        every { session.currentUser } returns MutableStateFlow(user)
        every { socialSocket.commentAdded } returns commentAdded
        every { socialSocket.commentUpdated } returns commentUpdated
        every { socialSocket.commentDeleted } returns commentDeleted
        every { socialSocket.commentReactionAdded } returns commentReactionAdded
        every { socialSocket.commentReactionRemoved } returns commentReactionRemoved
        every { socialSocket.commentTranslationUpdated } returns commentTranslationUpdated
        val handle = SavedStateHandle(if (postId == null) emptyMap() else mapOf("postId" to postId))
        return PostCommentsViewModel(repository, session, socialSocket, config, mentionSearch, handle, mediaUploader = uploader, unsentComments = unsent)
    }

    private val uploader: CommentMediaUploader = mockk(relaxed = true)

    private fun uploadedMedia(id: String) = me.meeshy.sdk.model.UploadedMedia(id, "https://x/$id.jpg", "image/jpeg", 2, 10, 10, null, null)

    private fun photo(name: String = "a.jpg") = me.meeshy.sdk.media.MediaUploadItem(byteArrayOf(1, 2), name, "image/jpeg")

    /** Fake directory lookup: records the queries it saw, returns a per-query or default candidate list. */
    private class FakeMentionSearch(
        private val byQuery: Map<String, List<MentionCandidate>> = emptyMap(),
        private val default: List<MentionCandidate> = emptyList(),
        private val throwOn: Set<String> = emptySet(),
    ) : MentionSearch {
        val queries = mutableListOf<String>()
        val contexts = mutableListOf<MentionContext?>()

        override suspend fun search(query: String): List<MentionCandidate> {
            queries += query
            if (query in throwOn) throw RuntimeException("directory offline")
            return byQuery[query] ?: default
        }

        override suspend fun suggest(query: String, context: MentionContext?): List<MentionCandidate> {
            contexts += context
            return search(query)
        }
    }

    /** Type [text] into the composer, then send — the composer now owns its draft (autocomplete). */
    private fun PostCommentsViewModel.compose(text: String) {
        onDraftChange(text)
        submit()
    }

    @Test
    fun `loadInitial populates the comment list`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("a"), comment("b")))

        val vm = viewModel()

        vm.state.test {
            val s = awaitItem()
            assertThat(s.comments.map { it.id }).containsExactly("a", "b").inOrder()
            assertThat(s.showSkeleton).isFalse()
            assertThat(s.isEmpty).isFalse()
        }
    }

    @Test
    fun `loadInitial forwards the route postId`() = runTest {
        coEvery { repository.getComments("p42", null, any()) } returns NetworkResult.Success(emptyList())
        viewModel(postId = "p42")
        coVerify(exactly = 1) { repository.getComments("p42", null, any()) }
    }

    @Test
    fun `opening the sheet joins its realtime room`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(emptyList())

        viewModel()

        coVerify(exactly = 1) { socialSocket.joinPostRoom("p1") }
    }

    @Test
    fun `a blank postId never joins a realtime room`() = runTest {
        viewModel(postId = null)

        coVerify(exactly = 0) { socialSocket.joinPostRoom(any()) }
    }

    @Test
    fun `a blank postId never hits the network and shows empty`() = runTest {
        val vm = viewModel(postId = null)
        vm.state.test {
            val s = awaitItem()
            assertThat(s.isEmpty).isTrue()
            assertThat(s.showSkeleton).isFalse()
        }
        coVerify(exactly = 0) { repository.getComments(any(), any(), any()) }
    }

    @Test
    fun `cold load shows a skeleton until comments arrive`() = runTest {
        val gate = CompletableDeferred<NetworkResult<List<ApiPostComment>>>()
        coEvery { repository.getComments("p1", null, any()) } coAnswers { gate.await() }

        val vm = viewModel()

        vm.state.test {
            assertThat(awaitItem().showSkeleton).isTrue()
            gate.complete(NetworkResult.Success(listOf(comment("a"))))
            val settled = awaitItem()
            assertThat(settled.showSkeleton).isFalse()
            assertThat(settled.comments).hasSize(1)
        }
    }

    @Test
    fun `empty result settles to the empty state`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(emptyList())
        val vm = viewModel()
        vm.state.test {
            val s = awaitItem()
            assertThat(s.isEmpty).isTrue()
            assertThat(s.showSkeleton).isFalse()
        }
    }

    @Test
    fun `failure surfaces an error and no skeleton`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Failure(ApiError(message = "boom"))
        val vm = viewModel()
        vm.state.test {
            val s = awaitItem()
            assertThat(s.errorMessage).isEqualTo("boom")
            assertThat(s.showSkeleton).isFalse()
        }
    }

    @Test
    fun `loadInitial is guarded after the first load`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("a")))
        val vm = viewModel()
        vm.loadInitial()
        coVerify(exactly = 1) { repository.getComments("p1", null, any()) }
    }

    @Test
    fun `a full page enables load-more with the last id as cursor`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(page(20))
        val vm = viewModel()
        vm.state.test {
            assertThat(awaitItem().canLoadMore).isTrue()
        }
        coEvery { repository.getComments("p1", "s20", any()) } returns NetworkResult.Success(listOf(comment("x")))
        vm.loadMore()
        coVerify(exactly = 1) { repository.getComments("p1", "s20", any()) }
    }

    @Test
    fun `a short page does not enable load-more`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(page(3))
        val vm = viewModel()
        vm.state.test { assertThat(awaitItem().canLoadMore).isFalse() }
        vm.loadMore()
        coVerify(exactly = 0) { repository.getComments("p1", "s3", any()) }
    }

    @Test
    fun `submit optimistically prepends then confirms with the server row`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("a")))
        coEvery { repository.addComment("p1", "Bonjour", any(), any(), any(), any()) } returns
            NetworkResult.Success(comment("real", content = "Bonjour"))
        val vm = viewModel()
        vm.compose("  Bonjour  ")
        vm.state.test {
            val s = awaitItem()
            assertThat(s.comments.first().id).isEqualTo("real")
            assertThat(s.comments.first().content).isEqualTo("Bonjour")
            assertThat(s.comments.map { it.id }).containsExactly("real", "a").inOrder()
        }
        coVerify(exactly = 1) { repository.addComment("p1", "Bonjour", null, null, any(), any()) }
    }

    @Test
    fun `submit rolls back the optimistic row on failure and surfaces an error`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("a")))
        coEvery { repository.addComment("p1", any(), any(), any(), any(), any()) } returns
            NetworkResult.Failure(ApiError(message = "nope"))
        val vm = viewModel()
        vm.compose("hi")
        vm.state.test {
            val s = awaitItem()
            assertThat(s.comments.map { it.id }).containsExactly("a")
            assertThat(s.errorMessage).isEqualTo("nope")
        }
    }

    @Test
    fun `a photo joined to a comment uploads as a comment and leaves with its id, even without text`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(emptyList())
        coEvery { uploader.upload(any()) } returns NetworkResult.Success(listOf(uploadedMedia("m1")))
        coEvery { repository.addComment("p1", "", any(), any(), any(), any(), listOf("m1")) } returns
            NetworkResult.Success(comment("real", content = ""))
        val vm = viewModel()
        vm.attachMedia(photo())
        assertThat(vm.state.value.attachments.attachmentIds).containsExactly("m1")
        vm.submit()
        coVerify(exactly = 1) { repository.addComment("p1", "", null, null, any(), any(), listOf("m1")) }
        assertThat(vm.state.value.attachments.hasMedia).isFalse()
    }

    @Test
    fun `a retouched piece replaces the old one in place and uploads again, and a failed upload leaves the tray`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(emptyList())
        coEvery { uploader.upload(any()) } returnsMany listOf(
            NetworkResult.Success(listOf(uploadedMedia("m1"))),
            NetworkResult.Success(listOf(uploadedMedia("m2"))),
            NetworkResult.Failure(ApiError(message = "nope")),
        )
        val vm = viewModel()
        vm.attachMedia(photo())
        val id = vm.state.value.attachments.pieces.single().id
        vm.replaceMedia(id, photo("a_retouche.jpg"))
        assertThat(vm.state.value.attachments.pieces.single().item.fileName).isEqualTo("a_retouche.jpg")
        assertThat(vm.state.value.attachments.attachmentIds).containsExactly("m2")
        vm.attachMedia(photo("b.jpg"))
        assertThat(vm.state.value.attachments.pieces.map { it.id }).containsExactly(id)
    }

    @Test
    fun `submit is inert for blank content`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(emptyList())
        val vm = viewModel()
        vm.compose("   ")
        coVerify(exactly = 0) { repository.addComment(any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `submit is inert for a blank postId`() = runTest {
        val vm = viewModel(postId = null)
        vm.compose("hi")
        coVerify(exactly = 0) { repository.addComment(any(), any(), any(), any(), any(), any()) }
    }

    private fun likedComment(id: String) =
        ApiPostComment(id = id, likeCount = 2, currentUserReactions = listOf("❤️"))

    @Test
    fun `a loaded like from the server seeds the liked state`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(likedComment("a"), comment("b")))
        val vm = viewModel()
        vm.state.test {
            val s = awaitItem()
            assertThat(s.comments.single { it.id == "a" }.isLiked).isTrue()
            assertThat(s.comments.single { it.id == "b" }.isLiked).isFalse()
        }
    }

    @Test
    fun `toggleLike optimistically likes an unliked comment and calls likeComment`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("a")))
        coEvery { repository.likeComment("p1", "a") } returns NetworkResult.Success(Unit)
        val vm = viewModel()
        vm.toggleLike("a")
        vm.state.test {
            val s = awaitItem()
            assertThat(s.comments.single { it.id == "a" }.isLiked).isTrue()
        }
        coVerify(exactly = 1) { repository.likeComment("p1", "a") }
        coVerify(exactly = 0) { repository.unlikeComment(any(), any()) }
    }

    @Test
    fun `toggleLike optimistically unlikes a liked comment and calls unlikeComment`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(likedComment("a")))
        coEvery { repository.unlikeComment("p1", "a") } returns NetworkResult.Success(Unit)
        val vm = viewModel()
        vm.toggleLike("a")
        vm.state.test {
            val s = awaitItem()
            assertThat(s.comments.single { it.id == "a" }.isLiked).isFalse()
            assertThat(s.comments.single { it.id == "a" }.likeCount).isEqualTo(1)
        }
        coVerify(exactly = 1) { repository.unlikeComment("p1", "a") }
    }

    @Test
    fun `toggleLike rolls back the optimistic like when the network fails`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("a")))
        coEvery { repository.likeComment("p1", "a") } returns NetworkResult.Failure(ApiError(message = "nope"))
        val vm = viewModel()
        vm.toggleLike("a")
        vm.state.test {
            assertThat(awaitItem().comments.single { it.id == "a" }.isLiked).isFalse()
        }
    }

    @Test
    fun `toggleLike guards a double tap so only one network call fires`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("a")))
        val gate = CompletableDeferred<NetworkResult<Unit>>()
        coEvery { repository.likeComment("p1", "a") } coAnswers { gate.await() }
        val vm = viewModel()
        vm.toggleLike("a")
        vm.toggleLike("a")
        gate.complete(NetworkResult.Success(Unit))
        coVerify(exactly = 1) { repository.likeComment("p1", "a") }
    }

    @Test
    fun `toggleLike is inert for a blank postId`() = runTest {
        val vm = viewModel(postId = null)
        vm.toggleLike("a")
        coVerify(exactly = 0) { repository.likeComment(any(), any()) }
        coVerify(exactly = 0) { repository.unlikeComment(any(), any()) }
    }

    @Test
    fun `toggleLike is inert for a blank commentId`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("a")))
        val vm = viewModel()
        vm.toggleLike("  ")
        coVerify(exactly = 0) { repository.likeComment(any(), any()) }
    }

    // --- Reply threads (1-level) ---

    private fun reply(id: String, parentId: String, content: String = "r") =
        ApiPostComment(id = id, content = content, parentId = parentId)

    @Test
    fun `toggleReplies expands the thread and loads its replies under the parent`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("c1")))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(reply("r1", "c1"), reply("r2", "c1")))
        val vm = viewModel()
        vm.toggleReplies("c1")
        vm.state.test {
            val thread = awaitItem().replyThreads.getValue("c1")
            assertThat(thread.isExpanded).isTrue()
            assertThat(thread.isLoading).isFalse()
            assertThat(thread.replies.map { it.id }).containsExactly("r1", "r2").inOrder()
        }
        coVerify(exactly = 1) { repository.getCommentReplies("p1", "c1", null, any()) }
    }

    @Test
    fun `collapsing an expanded thread falls back to its reply preview`() = runTest {
        // Collapse no longer hides the thread outright — it drops back to the loaded preview
        // (iOS keeps `repliesMap` populated after a collapse). "Hide replies" ⇒ show the taste.
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("c1")))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(reply("r1", "c1"), reply("r2", "c1"), reply("r3", "c1")))
        val vm = viewModel()
        vm.toggleReplies("c1") // expand + load
        vm.toggleReplies("c1") // collapse → preview
        vm.state.test {
            val thread = awaitItem().replyThreads.getValue("c1")
            assertThat(thread.isExpanded).isFalse()
            assertThat(thread.isPreview).isTrue()
            assertThat(thread.replies.map { it.id }).containsExactly("r1", "r2").inOrder()
            assertThat(thread.hiddenReplyCount).isEqualTo(1)
        }
    }

    @Test
    fun `re-expanding a loaded thread does not refetch the replies`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("c1")))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(reply("r1", "c1")))
        val vm = viewModel()
        vm.toggleReplies("c1") // expand + load
        vm.toggleReplies("c1") // collapse
        vm.toggleReplies("c1") // re-expand — should reuse cached replies
        vm.state.test {
            val thread = awaitItem().replyThreads.getValue("c1")
            assertThat(thread.replies.map { it.id }).containsExactly("r1")
        }
        coVerify(exactly = 1) { repository.getCommentReplies("p1", "c1", null, any()) }
    }

    @Test
    fun `a reply-load failure collapses the thread`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("c1")))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Failure(ApiError(message = "boom"))
        val vm = viewModel()
        vm.toggleReplies("c1")
        vm.state.test {
            assertThat(awaitItem().replyThreads).doesNotContainKey("c1")
        }
    }

    @Test
    fun `toggleReplies guards a double tap so only one reply fetch fires`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("c1")))
        val gate = CompletableDeferred<NetworkResult<List<ApiPostComment>>>()
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } coAnswers { gate.await() }
        val vm = viewModel()
        vm.toggleReplies("c1") // expand + begin load
        vm.toggleReplies("c1") // collapse
        vm.toggleReplies("c1") // re-expand while load still in flight → must not refetch
        gate.complete(NetworkResult.Success(listOf(reply("r1", "c1"))))
        coVerify(exactly = 1) { repository.getCommentReplies("p1", "c1", null, any()) }
    }

    @Test
    fun `toggleReplies is inert for a blank commentId`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("c1")))
        val vm = viewModel()
        vm.toggleReplies("  ")
        coVerify(exactly = 0) { repository.getCommentReplies(any(), any(), any(), any()) }
    }

    @Test
    fun `toggleReplies is inert for a blank postId`() = runTest {
        val vm = viewModel(postId = null)
        vm.toggleReplies("c1")
        coVerify(exactly = 0) { repository.getCommentReplies(any(), any(), any(), any()) }
    }

    @Test
    fun `a reply mixed into the top-level page is not rendered as a top-level comment`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("c1"), reply("r1", "c1")))
        val vm = viewModel()
        vm.state.test {
            assertThat(awaitItem().comments.map { it.id }).containsExactly("c1")
        }
    }

    @Test
    fun `toggleLike likes a loaded reply row`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("c1")))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(reply("r1", "c1")))
        coEvery { repository.likeComment("p1", "r1") } returns NetworkResult.Success(Unit)
        val vm = viewModel()
        vm.toggleReplies("c1")
        vm.toggleLike("r1")
        vm.state.test {
            val thread = awaitItem().replyThreads.getValue("c1")
            assertThat(thread.replies.single { it.id == "r1" }.isLiked).isTrue()
        }
        coVerify(exactly = 1) { repository.likeComment("p1", "r1") }
    }

    // --- Reply composition ---

    private fun authored(id: String, parentId: String? = null, name: String = "Alice") =
        ApiPostComment(
            id = id,
            content = "hi",
            parentId = parentId,
            author = ApiAuthor(id = "u_$id", username = name.lowercase(), displayName = name),
        )

    @Test
    fun `beginReply targets a top-level comment with its author name`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(authored("c1")))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns NetworkResult.Success(emptyList())
        val vm = viewModel()
        vm.beginReply("c1")
        vm.state.test {
            val target = awaitItem().replyTarget
            assertThat(target?.parentId).isEqualTo("c1")
            assertThat(target?.authorName).isEqualTo("Alice")
        }
    }

    @Test
    fun `beginReply on a reply row targets the root parent for flat 2-level threading`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(authored("c1")))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(authored("r1", parentId = "c1", name = "Bob")))
        val vm = viewModel()
        vm.toggleReplies("c1")
        vm.beginReply("r1")
        vm.state.test {
            val target = awaitItem().replyTarget
            assertThat(target?.parentId).isEqualTo("c1")
            assertThat(target?.authorName).isEqualTo("Bob")
        }
    }

    @Test
    fun `beginReply remembers the targeted comment id for the scroll anchor`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(authored("c1")))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(authored("r1", parentId = "c1", name = "Bob")))
        val vm = viewModel()
        vm.toggleReplies("c1")
        vm.beginReply("r1")
        vm.state.test { assertThat(awaitItem().replyTarget?.commentId).isEqualTo("r1") }
    }

    @Test
    fun `beginReply expands and loads the parent thread for context`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(authored("c1")))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(reply("r1", "c1")))
        val vm = viewModel()
        vm.beginReply("c1")
        vm.state.test {
            assertThat(awaitItem().replyThreads).containsKey("c1")
        }
        coVerify(exactly = 1) { repository.getCommentReplies("p1", "c1", null, any()) }
    }

    @Test
    fun `beginReply does not refetch an already-loaded thread`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(authored("c1")))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(reply("r1", "c1")))
        val vm = viewModel()
        vm.toggleReplies("c1")
        vm.beginReply("c1")
        coVerify(exactly = 1) { repository.getCommentReplies("p1", "c1", null, any()) }
    }

    @Test
    fun `beginReply on a reply row prefills the composer with the author's handle`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(authored("c1")))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(authored("r1", parentId = "c1", name = "Bob")))
        val vm = viewModel()
        vm.toggleReplies("c1")

        vm.beginReply("r1")

        assertThat(vm.state.value.draft).isEqualTo("@bob ")
    }

    @Test
    fun `beginReply on a top-level comment does not prefill a mention`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(authored("c1")))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns NetworkResult.Success(emptyList())
        val vm = viewModel()

        vm.beginReply("c1")

        assertThat(vm.state.value.draft).isEqualTo("")
    }

    @Test
    fun `beginReply on a new reply-to-reply target replaces the previous prefill`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(authored("c1")))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(
                listOf(
                    authored("r1", parentId = "c1", name = "Bob"),
                    authored("r2", parentId = "c1", name = "Carol"),
                ),
            )
        val vm = viewModel()
        vm.toggleReplies("c1")
        vm.beginReply("r1")

        vm.beginReply("r2")

        assertThat(vm.state.value.draft).isEqualTo("@carol ")
    }

    @Test
    fun `beginReply is inert for a blank commentId`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(authored("c1")))
        val vm = viewModel()
        vm.beginReply("  ")
        vm.state.test { assertThat(awaitItem().replyTarget).isNull() }
    }

    @Test
    fun `beginReply is inert for a blank postId`() = runTest {
        val vm = viewModel(postId = null)
        vm.beginReply("c1")
        vm.state.test { assertThat(awaitItem().replyTarget).isNull() }
        coVerify(exactly = 0) { repository.getCommentReplies(any(), any(), any(), any()) }
    }

    @Test
    fun `cancelReply clears the reply target`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(authored("c1")))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns NetworkResult.Success(emptyList())
        val vm = viewModel()
        vm.beginReply("c1")
        vm.cancelReply()
        vm.state.test { assertThat(awaitItem().replyTarget).isNull() }
    }

    @Test
    fun `submit with a reply target sends a reply under the parent and clears the target`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(authored("c1")))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns NetworkResult.Success(emptyList())
        coEvery { repository.addComment("p1", "Salut", "c1", any(), any(), any()) } returns
            NetworkResult.Success(reply("real", "c1", content = "Salut"))
        val vm = viewModel()
        vm.beginReply("c1")
        vm.compose("  Salut  ")
        vm.state.test {
            val s = awaitItem()
            assertThat(s.replyTarget).isNull()
            assertThat(s.replyThreads.getValue("c1").replies.map { it.id }).containsExactly("real")
        }
        coVerify(exactly = 1) { repository.addComment("p1", "Salut", "c1", null, any(), any()) }
        coVerify(exactly = 0) { repository.addComment("p1", any(), null, any(), any(), any()) }
    }

    @Test
    fun `a reply appears optimistically in the parent thread before the server confirms`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(authored("c1")))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns NetworkResult.Success(emptyList())
        val gate = CompletableDeferred<NetworkResult<ApiPostComment>>()
        coEvery { repository.addComment("p1", "Hey", "c1", any(), any(), any()) } coAnswers { gate.await() }
        val vm = viewModel()
        vm.beginReply("c1")
        vm.compose("Hey")
        vm.state.test {
            val pending = awaitItem().replyThreads.getValue("c1").replies.single()
            assertThat(pending.content).isEqualTo("Hey")
            assertThat(pending.isPending).isTrue()
            gate.complete(NetworkResult.Success(reply("real", "c1", content = "Hey")))
            val confirmed = awaitItem().replyThreads.getValue("c1").replies.single()
            assertThat(confirmed.id).isEqualTo("real")
            assertThat(confirmed.isPending).isFalse()
        }
    }

    @Test
    fun `sending a reply bumps the parent reply count optimistically`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(authored("c1").copy(replyCount = 2)))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns NetworkResult.Success(emptyList())
        coEvery { repository.addComment("p1", "Hey", "c1", any(), any(), any()) } returns
            NetworkResult.Success(reply("real", "c1"))
        val vm = viewModel()
        vm.beginReply("c1")
        vm.compose("Hey")
        vm.state.test {
            assertThat(awaitItem().comments.single { it.id == "c1" }.replyCount).isEqualTo(3)
        }
    }

    @Test
    fun `a reply send failure rolls back the optimistic reply and its count and surfaces an error`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(authored("c1").copy(replyCount = 2)))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns NetworkResult.Success(emptyList())
        coEvery { repository.addComment("p1", "Hey", "c1", any(), any(), any()) } returns
            NetworkResult.Failure(ApiError(message = "nope"))
        val vm = viewModel()
        vm.beginReply("c1")
        vm.compose("Hey")
        vm.state.test {
            val s = awaitItem()
            assertThat(s.replyThreads.getValue("c1").replies).isEmpty()
            assertThat(s.comments.single { it.id == "c1" }.replyCount).isEqualTo(2)
            assertThat(s.errorMessage).isEqualTo("nope")
        }
    }

    @Test
    fun `submit with no reply target still posts a top-level comment`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("a")))
        coEvery { repository.addComment("p1", "Top", null, any(), any(), any()) } returns
            NetworkResult.Success(comment("real", content = "Top"))
        val vm = viewModel()
        vm.compose("Top")
        vm.state.test {
            assertThat(awaitItem().comments.map { it.id }).containsExactly("real", "a").inOrder()
        }
        coVerify(exactly = 1) { repository.addComment("p1", "Top", null, null, any(), any()) }
    }

    // --- Reply previews (auto-preload) ---

    private fun withReplies(id: String, count: Int) = comment(id).copy(replyCount = count)

    @Test
    fun `previews auto-load for a comment that has replies without a tap`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(withReplies("c1", 3)))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(reply("r1", "c1"), reply("r2", "c1"), reply("r3", "c1")))
        val vm = viewModel()
        vm.state.test {
            val thread = awaitItem().replyThreads.getValue("c1")
            assertThat(thread.isPreview).isTrue()
            assertThat(thread.isExpanded).isFalse()
            assertThat(thread.replies.map { it.id }).containsExactly("r1", "r2").inOrder()
            assertThat(thread.hiddenReplyCount).isEqualTo(1)
        }
        coVerify(exactly = 1) { repository.getCommentReplies("p1", "c1", null, any()) }
    }

    @Test
    fun `no preview is loaded for a comment with zero replies`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(withReplies("c1", 0)))
        val vm = viewModel()
        vm.state.test {
            assertThat(awaitItem().replyThreads).doesNotContainKey("c1")
        }
        coVerify(exactly = 0) { repository.getCommentReplies(any(), any(), any(), any()) }
    }

    @Test
    fun `preview preloading is capped to the first five comments with replies`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success((1..6).map { withReplies("c$it", 2) })
        coEvery { repository.getCommentReplies("p1", any(), null, any()) } returns
            NetworkResult.Success(listOf(reply("x", "p")))
        val vm = viewModel()
        vm.state.test {
            val threads = awaitItem().replyThreads
            assertThat(threads.keys).containsExactly("c1", "c2", "c3", "c4", "c5")
        }
        coVerify(exactly = 0) { repository.getCommentReplies("p1", "c6", null, any()) }
    }

    @Test
    fun `expanding a previewed thread shows every reply without refetching`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(withReplies("c1", 3)))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(reply("r1", "c1"), reply("r2", "c1"), reply("r3", "c1")))
        val vm = viewModel()
        vm.toggleReplies("c1") // preview already loaded → this only expands, no second fetch
        vm.state.test {
            val thread = awaitItem().replyThreads.getValue("c1")
            assertThat(thread.isExpanded).isTrue()
            assertThat(thread.replies.map { it.id }).containsExactly("r1", "r2", "r3").inOrder()
        }
        coVerify(exactly = 1) { repository.getCommentReplies("p1", "c1", null, any()) }
    }

    @Test
    fun `a preloaded comment whose replies came back empty shows no preview rows`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(withReplies("c1", 2)))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(emptyList())
        val vm = viewModel()
        vm.state.test {
            val thread = awaitItem().replyThreads.getValue("c1")
            assertThat(thread.isPreview).isFalse()
            assertThat(thread.replies).isEmpty()
            assertThat(thread.hiddenReplyCount).isEqualTo(0)
        }
    }

    // --- Realtime room: live comment:added for the open post ---

    @Test
    fun `a live top-level comment for this post appears at the top`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("a"), comment("b")))
        val vm = viewModel()
        assertThat(vm.state.value.comments.map { it.id }).containsExactly("a", "b").inOrder()

        commentAdded.tryEmit(SocketCommentAddedData(postId = "p1", comment = comment("live")))

        assertThat(vm.state.value.comments.map { it.id }).containsExactly("live", "a", "b").inOrder()
    }

    @Test
    fun `a live comment for a different post is ignored`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("a")))
        val vm = viewModel()

        commentAdded.tryEmit(SocketCommentAddedData(postId = "other", comment = comment("x")))

        assertThat(vm.state.value.comments.map { it.id }).containsExactly("a")
    }

    @Test
    fun `a live comment is ignored when the route postId is blank`() = runTest {
        val vm = viewModel(postId = null)

        commentAdded.tryEmit(SocketCommentAddedData(postId = "", comment = comment("x")))

        assertThat(vm.state.value.comments).isEmpty()
    }

    @Test
    fun `a duplicate live comment does not double-render`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("a")))
        val vm = viewModel()

        commentAdded.tryEmit(SocketCommentAddedData(postId = "p1", comment = comment("a")))

        assertThat(vm.state.value.comments.map { it.id }).containsExactly("a")
    }

    @Test
    fun `a live reply into a previewed thread appears and bumps the parent reply count`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(withReplies("c1", 1)))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(reply("r1", "c1")))
        val vm = viewModel()
        // Auto-preview has loaded c1's replies (collapsed preview) — the thread is visible.
        assertThat(vm.state.value.replyThreads.getValue("c1").replies.map { it.id })
            .containsExactly("r1")

        commentAdded.tryEmit(SocketCommentAddedData(postId = "p1", comment = reply("live", "c1")))

        val s = vm.state.value
        assertThat(s.replyThreads.getValue("c1").replies.map { it.id })
            .containsExactly("live", "r1").inOrder()
        assertThat(s.comments.single { it.id == "c1" }.replyCount).isEqualTo(2)
    }

    @Test
    fun `a live reply into an unloaded thread bumps the count without a visible row`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(withReplies("c1", 0)))
        val vm = viewModel()

        commentAdded.tryEmit(SocketCommentAddedData(postId = "p1", comment = reply("live", "c1")))

        val s = vm.state.value
        assertThat(s.comments.single { it.id == "c1" }.replyCount).isEqualTo(1)
        assertThat(s.replyThreads).doesNotContainKey("c1")
    }

    // --- Realtime room: live comment:deleted for the open post ---

    @Test
    fun `a live deleted top-level comment vanishes from the thread`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("a"), comment("b"), comment("c")))
        val vm = viewModel()
        assertThat(vm.state.value.comments.map { it.id }).containsExactly("a", "b", "c").inOrder()

        commentDeleted.tryEmit(SocketCommentDeletedData(postId = "p1", commentId = "b", commentCount = 2))

        assertThat(vm.state.value.comments.map { it.id }).containsExactly("a", "c").inOrder()
    }

    @Test
    fun `a delete for a different post is ignored`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("a"), comment("b")))
        val vm = viewModel()

        commentDeleted.tryEmit(SocketCommentDeletedData(postId = "other", commentId = "b"))

        assertThat(vm.state.value.comments.map { it.id }).containsExactly("a", "b").inOrder()
    }

    @Test
    fun `a delete is ignored when the route postId is blank`() = runTest {
        val vm = viewModel(postId = null)

        commentDeleted.tryEmit(SocketCommentDeletedData(postId = "", commentId = "x"))

        assertThat(vm.state.value.comments).isEmpty()
    }

    @Test
    fun `a delete for an unknown comment is a no-op`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("a")))
        val vm = viewModel()

        commentDeleted.tryEmit(SocketCommentDeletedData(postId = "p1", commentId = "ghost"))

        assertThat(vm.state.value.comments.map { it.id }).containsExactly("a")
    }

    @Test
    fun `deleting a top-level comment purges its previewed reply thread`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(withReplies("c1", 1)))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(reply("r1", "c1")))
        val vm = viewModel()
        assertThat(vm.state.value.replyThreads).containsKey("c1")

        commentDeleted.tryEmit(SocketCommentDeletedData(postId = "p1", commentId = "c1", commentCount = 0))

        val s = vm.state.value
        assertThat(s.comments).isEmpty()
        assertThat(s.replyThreads).doesNotContainKey("c1")
    }

    @Test
    fun `a live deleted reply vanishes and decrements its parent's reply count`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(withReplies("c1", 2)))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(reply("r1", "c1"), reply("r2", "c1")))
        val vm = viewModel()
        vm.toggleReplies("c1") // expand so both replies are visible
        assertThat(vm.state.value.replyThreads.getValue("c1").replies.map { it.id })
            .containsExactly("r1", "r2").inOrder()

        commentDeleted.tryEmit(SocketCommentDeletedData(postId = "p1", commentId = "r1", commentCount = 2))

        val s = vm.state.value
        assertThat(s.replyThreads.getValue("c1").replies.map { it.id }).containsExactly("r2")
        assertThat(s.comments.single { it.id == "c1" }.replyCount).isEqualTo(1)
    }

    // --- Viewer-initiated delete (own comments only, UI gates on CommentPresentation.isOwn) ---

    @Test
    fun `deleteComment optimistically removes a top-level comment and calls the repository`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("a"), comment("b")))
        coEvery { repository.deleteComment("p1", "a") } returns NetworkResult.Success(Unit)
        val vm = viewModel()

        vm.deleteComment("a")

        assertThat(vm.state.value.comments.map { it.id }).containsExactly("b")
        coVerify(exactly = 1) { repository.deleteComment("p1", "a") }
    }

    @Test
    fun `deleteComment optimistically removes a reply and decrements its parent's reply count`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(withReplies("c1", 2)))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(reply("r1", "c1"), reply("r2", "c1")))
        coEvery { repository.deleteComment("p1", "r1") } returns NetworkResult.Success(Unit)
        val vm = viewModel()
        vm.toggleReplies("c1")

        vm.deleteComment("r1")

        val s = vm.state.value
        assertThat(s.replyThreads.getValue("c1").replies.map { it.id }).containsExactly("r2")
        assertThat(s.comments.single { it.id == "c1" }.replyCount).isEqualTo(1)
        coVerify(exactly = 1) { repository.deleteComment("p1", "r1") }
    }

    @Test
    fun `deleteComment rolls back and surfaces an error on failure`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("a"), comment("b")))
        coEvery { repository.deleteComment("p1", "a") } returns NetworkResult.Failure(ApiError(message = "nope"))
        val vm = viewModel()

        vm.deleteComment("a")

        val s = vm.state.value
        assertThat(s.comments.map { it.id }).containsExactly("a", "b")
        assertThat(s.errorMessage).isEqualTo("nope")
    }

    @Test
    fun `deleteComment is inert for a blank postId`() = runTest {
        val vm = viewModel(postId = null)

        vm.deleteComment("a")

        coVerify(exactly = 0) { repository.deleteComment(any(), any()) }
    }

    @Test
    fun `deleteComment is inert for a blank commentId`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("a")))
        val vm = viewModel()

        vm.deleteComment("  ")

        coVerify(exactly = 0) { repository.deleteComment(any(), any()) }
    }

    @Test
    fun `deleteComment is a no-op for an unknown comment id`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("a")))
        val vm = viewModel()

        vm.deleteComment("ghost")

        assertThat(vm.state.value.comments.map { it.id }).containsExactly("a")
        coVerify(exactly = 0) { repository.deleteComment(any(), any()) }
    }

    // --- Realtime room: live heart reactions for the open post ---

    private fun reaction(commentId: String, userId: String, postId: String = "p1", emoji: String = "❤️") =
        SocketCommentReactionUpdateData(commentId = commentId, postId = postId, userId = userId, emoji = emoji)

    @Test
    fun `an own live heart reaction lights the comment's heart`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("a")))
        val vm = viewModel(user = MeeshyUser(id = "me", username = "me"))
        assertThat(vm.state.value.comments.single { it.id == "a" }.isLiked).isFalse()

        commentReactionAdded.tryEmit(reaction("a", userId = "me"))

        assertThat(vm.state.value.comments.single { it.id == "a" }.isLiked).isTrue()
    }

    @Test
    fun `a third-party live heart reaction bumps the comment's like count`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("a").copy(likeCount = 4)))
        val vm = viewModel(user = MeeshyUser(id = "me", username = "me"))
        assertThat(vm.state.value.comments.single { it.id == "a" }.likeCount).isEqualTo(4)

        commentReactionAdded.tryEmit(reaction("a", userId = "stranger"))

        val row = vm.state.value.comments.single { it.id == "a" }
        assertThat(row.likeCount).isEqualTo(5)
        assertThat(row.isLiked).isFalse()
    }

    @Test
    fun `a third-party live heart un-reaction drops the comment's like count`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("a").copy(likeCount = 4)))
        val vm = viewModel(user = MeeshyUser(id = "me", username = "me"))
        commentReactionAdded.tryEmit(reaction("a", userId = "stranger"))
        assertThat(vm.state.value.comments.single { it.id == "a" }.likeCount).isEqualTo(5)

        commentReactionRemoved.tryEmit(reaction("a", userId = "stranger"))

        assertThat(vm.state.value.comments.single { it.id == "a" }.likeCount).isEqualTo(4)
    }

    @Test
    fun `a live reaction for a different post is ignored`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("a").copy(likeCount = 4)))
        val vm = viewModel()

        commentReactionAdded.tryEmit(reaction("a", userId = "stranger", postId = "other"))

        assertThat(vm.state.value.comments.single { it.id == "a" }.likeCount).isEqualTo(4)
    }

    @Test
    fun `a live non-heart reaction is ignored`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("a").copy(likeCount = 4)))
        val vm = viewModel()

        commentReactionAdded.tryEmit(reaction("a", userId = "stranger", emoji = "🔥"))

        val row = vm.state.value.comments.single { it.id == "a" }
        assertThat(row.likeCount).isEqualTo(4)
        assertThat(row.isLiked).isFalse()
    }

    @Test
    fun `a live reaction is ignored when the route postId is blank`() = runTest {
        val vm = viewModel(postId = null)

        commentReactionAdded.tryEmit(reaction("a", userId = "stranger"))

        assertThat(vm.state.value.comments).isEmpty()
    }

    private fun mentionComment(id: String, username: String, displayName: String?, parentId: String? = null) =
        ApiPostComment(
            id = id,
            content = "hi",
            parentId = parentId,
            author = ApiAuthor(id = "u-$id", username = username, displayName = displayName),
        )

    @Test
    fun `the mention directory resolves display names from top-level comment authors`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(
                listOf(
                    mentionComment("a", "alice", "Alice Wonder"),
                    mentionComment("b", "bob", "bob"),
                ),
            )
        val vm = viewModel()

        vm.state.test {
            // The distinct-name author resolves; the vanity name (== handle) contributes nothing.
            assertThat(awaitItem().mentionDisplayNames).containsExactly("alice", "Alice Wonder")
        }
    }

    @Test
    fun `the mention directory also covers loaded reply authors`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(mentionComment("c1", "alice", "Alice Wonder")))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(mentionComment("r1", "carol", "Carol Q", parentId = "c1")))
        val vm = viewModel()

        vm.toggleReplies("c1")

        vm.state.test {
            assertThat(awaitItem().mentionDisplayNames)
                .containsExactly("alice", "Alice Wonder", "carol", "Carol Q")
        }
    }

    private fun translated(id: String, parentId: String? = null) = ApiPostComment(
        id = id,
        content = "Bonjour",
        originalLanguage = "fr",
        parentId = parentId,
        translations = mapOf(
            "en" to ApiPostTranslationEntry(text = "Hello"),
            "es" to ApiPostTranslationEntry(text = "Hola"),
        ),
    )

    private fun contentOf(vm: PostCommentsViewModel, id: String): String? =
        vm.state.value.comments.firstOrNull { it.id == id }?.content

    @Test
    fun `onCommentFlagTap switches a comment to the tapped language`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(translated("c1")))
        val vm = viewModel(user = MeeshyUser(id = "me", username = "me", systemLanguage = "en"))
        // Default Prisme resolution for an en viewer is the English translation.
        assertThat(contentOf(vm, "c1")).isEqualTo("Hello")

        vm.onCommentFlagTap("c1", "fr") // switch to the original

        assertThat(contentOf(vm, "c1")).isEqualTo("Bonjour")
    }

    @Test
    fun `onCommentFlagTap on the active language reverts to the Prisme default`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(translated("c1")))
        val vm = viewModel(user = MeeshyUser(id = "me", username = "me", systemLanguage = "en"))

        vm.onCommentFlagTap("c1", "fr")
        assertThat(contentOf(vm, "c1")).isEqualTo("Bonjour")

        vm.onCommentFlagTap("c1", "fr") // tapping the active language reverts
        assertThat(contentOf(vm, "c1")).isEqualTo("Hello")
    }

    @Test
    fun `onCommentFlagTap switches only the tapped comment`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(translated("c1"), translated("c2")))
        val vm = viewModel(user = MeeshyUser(id = "me", username = "me", systemLanguage = "en"))

        vm.onCommentFlagTap("c1", "es")

        assertThat(contentOf(vm, "c1")).isEqualTo("Hola")
        assertThat(contentOf(vm, "c2")).isEqualTo("Hello") // untouched
    }

    @Test
    fun `onCommentFlagTap into a content-less language requests it and leaves the display until it lands`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(translated("c1")))
        coEvery { repository.translateComment(any(), "de") } returns null // translation not yet available
        val vm = viewModel(user = MeeshyUser(id = "me", username = "me", systemLanguage = "en"))

        vm.onCommentFlagTap("c1", "de") // no German content yet — the on-demand request arm

        // The display stays on the Prisme default until a translation actually lands.
        assertThat(contentOf(vm, "c1")).isEqualTo("Hello")
        coVerify(exactly = 1) { repository.translateComment(any(), "de") }
    }

    @Test
    fun `onCommentFlagTap ignores a blank or unknown comment id`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(translated("c1")))
        val vm = viewModel(user = MeeshyUser(id = "me", username = "me", systemLanguage = "en"))

        vm.onCommentFlagTap("", "es")
        vm.onCommentFlagTap("ghost", "es")

        assertThat(contentOf(vm, "c1")).isEqualTo("Hello")
    }

    // --- On-demand comment translation (request arm of the flag strip) ---

    /** A fr comment translated to en only — a bilingual (en/es) reader sees es as a translatable chip. */
    private fun frEnOnly(id: String, parentId: String? = null) = ApiPostComment(
        id = id,
        content = "Bonjour",
        originalLanguage = "fr",
        parentId = parentId,
        translations = mapOf("en" to ApiPostTranslationEntry(text = "Hello")),
    )

    private fun bilingual() = MeeshyUser(id = "me", username = "me", systemLanguage = "en", regionalLanguage = "es")

    @Test
    fun `onCommentFlagTap on a translatable language requests it and switches to the merged translation`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(frEnOnly("c1")))
        coEvery { repository.translateComment(any(), "es") } returns
            frEnOnly("c1").copy(
                translations = mapOf(
                    "en" to ApiPostTranslationEntry(text = "Hello"),
                    "es" to ApiPostTranslationEntry(text = "Hola"),
                ),
            )
        val vm = viewModel(user = bilingual())
        assertThat(contentOf(vm, "c1")).isEqualTo("Hello")

        vm.onCommentFlagTap("c1", "es")

        assertThat(contentOf(vm, "c1")).isEqualTo("Hola")
        assertThat(vm.state.value.translatingLanguages).isEmpty()
        coVerify(exactly = 1) { repository.translateComment(any(), "es") }
    }

    @Test
    fun `a failed on-demand comment translation leaves the display unchanged`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(frEnOnly("c1")))
        coEvery { repository.translateComment(any(), "es") } returns null
        val vm = viewModel(user = bilingual())

        vm.onCommentFlagTap("c1", "es")

        assertThat(contentOf(vm, "c1")).isEqualTo("Hello")
        assertThat(vm.state.value.translatingLanguages).isEmpty()
        coVerify(exactly = 1) { repository.translateComment(any(), "es") }
    }

    @Test
    fun `a second in-flight translation tap does not fire a duplicate request`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(frEnOnly("c1")))
        val gate = CompletableDeferred<ApiPostComment?>()
        coEvery { repository.translateComment(any(), "es") } coAnswers { gate.await() }
        val vm = viewModel(user = bilingual())

        vm.onCommentFlagTap("c1", "es")
        assertThat(vm.state.value.translatingLanguages).contains("c1|es")
        vm.onCommentFlagTap("c1", "es") // ignored while the first is in flight

        gate.complete(null)
        coVerify(exactly = 1) { repository.translateComment(any(), "es") }
        assertThat(vm.state.value.translatingLanguages).isEmpty()
    }

    @Test
    fun `onCommentFlagTap translates a reply on demand too`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("c1").copy(replyCount = 1)))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(frEnOnly("r1", parentId = "c1")))
        coEvery { repository.translateComment(any(), "es") } returns
            frEnOnly("r1", parentId = "c1").copy(
                translations = mapOf(
                    "en" to ApiPostTranslationEntry(text = "Hello"),
                    "es" to ApiPostTranslationEntry(text = "Hola"),
                ),
            )
        val vm = viewModel(user = bilingual())
        vm.toggleReplies("c1")
        assertThat(replyContentOf(vm, "c1", "r1")).isEqualTo("Hello")

        vm.onCommentFlagTap("r1", "es")

        assertThat(replyContentOf(vm, "c1", "r1")).isEqualTo("Hola")
        coVerify(exactly = 1) { repository.translateComment(any(), "es") }
    }

    private fun replyContentOf(vm: PostCommentsViewModel, parentId: String, replyId: String): String? =
        vm.state.value.replyThreads[parentId]?.replies?.firstOrNull { it.id == replyId }?.content

    // --- Realtime comment translation merge (`comment:translation-updated`) ---

    private fun translationUpdated(commentId: String, language: String, text: String, postId: String = "p1") =
        SocketCommentTranslationUpdatedData(
            postId = postId,
            commentId = commentId,
            language = language,
            translation = ApiPostTranslationEntry(text = text, translationModel = "nllb", confidenceScore = 0.9),
        )

    @Test
    fun `a pushed comment translation repaints a top-level comment in the reader's language with no tap`() = runTest {
        // An es reader on a fr comment translated to en only: the Prisme falls back to the original.
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(frEnOnly("c1")))
        val vm = viewModel(user = MeeshyUser(id = "me", username = "me", systemLanguage = "es"))
        assertThat(contentOf(vm, "c1")).isEqualTo("Bonjour")

        commentTranslationUpdated.emit(translationUpdated("c1", "es", "Hola"))

        assertThat(contentOf(vm, "c1")).isEqualTo("Hola")
    }

    @Test
    fun `a pushed comment translation repaints a loaded reply too`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("c1").copy(replyCount = 1)))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(frEnOnly("r1", parentId = "c1")))
        val vm = viewModel(user = MeeshyUser(id = "me", username = "me", systemLanguage = "es"))
        vm.toggleReplies("c1")
        assertThat(replyContentOf(vm, "c1", "r1")).isEqualTo("Bonjour")

        commentTranslationUpdated.emit(translationUpdated("r1", "es", "Hola"))

        assertThat(replyContentOf(vm, "c1", "r1")).isEqualTo("Hola")
    }

    @Test
    fun `a pushed comment translation for another post is ignored`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(frEnOnly("c1")))
        val vm = viewModel(user = MeeshyUser(id = "me", username = "me", systemLanguage = "es"))

        commentTranslationUpdated.emit(translationUpdated("c1", "es", "Hola", postId = "other"))

        assertThat(contentOf(vm, "c1")).isEqualTo("Bonjour")
    }

    @Test
    fun `a pushed translation for an unknown comment is inert`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(frEnOnly("c1")))
        val vm = viewModel(user = MeeshyUser(id = "me", username = "me", systemLanguage = "es"))

        commentTranslationUpdated.emit(translationUpdated("ghost", "es", "Hola"))

        assertThat(contentOf(vm, "c1")).isEqualTo("Bonjour")
    }

    // --- Realtime comment edit merge (`comment:updated`) ---

    private fun commentUpdatedEvent(comment: ApiPostComment, postId: String = "p1") =
        SocketCommentUpdatedData(postId = postId, comment = comment)

    @Test
    fun `a pushed comment edit repaints a top-level comment in place with no refetch`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("c1", content = "original")))
        val vm = viewModel()
        assertThat(contentOf(vm, "c1")).isEqualTo("original")

        commentUpdated.emit(commentUpdatedEvent(comment("c1", content = "edited")))

        assertThat(contentOf(vm, "c1")).isEqualTo("edited")
        coVerify(exactly = 1) { repository.getComments("p1", null, any()) } // no refetch
    }

    @Test
    fun `a pushed comment edit repaints a loaded reply in place`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("c1").copy(replyCount = 1)))
        coEvery { repository.getCommentReplies("p1", "c1", null, any()) } returns
            NetworkResult.Success(listOf(comment("r1", content = "original", parentId = "c1")))
        val vm = viewModel()
        vm.toggleReplies("c1")
        assertThat(replyContentOf(vm, "c1", "r1")).isEqualTo("original")

        commentUpdated.emit(commentUpdatedEvent(comment("r1", content = "edited", parentId = "c1")))

        assertThat(replyContentOf(vm, "c1", "r1")).isEqualTo("edited")
    }

    @Test
    fun `a pushed comment edit for another post is ignored`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("c1", content = "original")))
        val vm = viewModel()

        commentUpdated.emit(commentUpdatedEvent(comment("c1", content = "edited"), postId = "other"))

        assertThat(contentOf(vm, "c1")).isEqualTo("original")
    }

    @Test
    fun `a pushed edit for an unknown comment is inert`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("c1", content = "original")))
        val vm = viewModel()

        commentUpdated.emit(commentUpdatedEvent(comment("ghost", content = "edited")))

        assertThat(contentOf(vm, "c1")).isEqualTo("original")
    }

    // --- Composer @-mention autocomplete ---

    @Test
    fun `onDraftChange stores plain text without opening the panel`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(authored("c1")))
        val vm = viewModel()
        vm.onDraftChange("hello world")
        vm.state.test {
            val s = awaitItem()
            assertThat(s.draft).isEqualTo("hello world")
            assertThat(s.mention.isActive).isFalse()
        }
    }

    @Test
    fun `typing an at-fragment opens the panel with matching thread authors`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(authored("c1", name = "Alice"), authored("c2", name = "Bob")))
        val vm = viewModel()
        vm.onDraftChange("hey @al")
        vm.state.test {
            val s = awaitItem()
            assertThat(s.mention.isActive).isTrue()
            assertThat(s.mention.suggestions.map { it.username }).containsExactly("alice")
        }
    }

    @Test
    fun `a bare at shows the whole thread roster`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(authored("c1", name = "Alice"), authored("c2", name = "Bob")))
        val vm = viewModel()
        vm.onDraftChange("@")
        vm.state.test {
            assertThat(awaitItem().mention.suggestions.map { it.username }).containsExactly("alice", "bob").inOrder()
        }
    }

    @Test
    fun `the roster excludes the current user`() = runTest {
        val mine = ApiPostComment(id = "c0", content = "hi", author = ApiAuthor(id = "me", username = "me", displayName = "Me"))
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(mine, authored("c1", name = "Alice")))
        val vm = viewModel(user = MeeshyUser(id = "me", username = "me"))
        vm.onDraftChange("@")
        vm.state.test {
            assertThat(awaitItem().mention.suggestions.map { it.username }).containsExactly("alice")
        }
    }

    @Test
    fun `selecting a candidate inserts the handle and dismisses the panel`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(authored("c1", name = "Alice")))
        val vm = viewModel()
        vm.onDraftChange("hey @al")
        val candidate = vm.state.value.mention.suggestions.single()
        vm.onMentionSelected(candidate)
        vm.state.test {
            val s = awaitItem()
            assertThat(s.draft).isEqualTo("hey @alice ")
            assertThat(s.mention.isActive).isFalse()
        }
    }

    @Test
    fun `submitting clears the draft and the mention panel`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(authored("c1", name = "Alice")))
        coEvery { repository.addComment("p1", "hi @alice", any(), any(), any(), any()) } returns
            NetworkResult.Success(comment("real", content = "hi @alice"))
        val vm = viewModel()
        vm.onDraftChange("hi @al")
        vm.onMentionSelected(vm.state.value.mention.suggestions.single())
        vm.submit()
        vm.state.test {
            val s = awaitItem()
            assertThat(s.draft).isEmpty()
            assertThat(s.mention.isActive).isFalse()
        }
        coVerify(exactly = 1) { repository.addComment("p1", "hi @alice", null, null, any(), any()) }
    }

    @Test
    fun `a realtime comment landing preserves the half-typed draft`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(authored("c1", name = "Alice")))
        val vm = viewModel()
        vm.onDraftChange("hey @al")
        commentAdded.tryEmit(SocketCommentAddedData(postId = "p1", comment = authored("c2", name = "Bob")))
        vm.state.test {
            val s = awaitItem()
            assertThat(s.draft).isEqualTo("hey @al")
            assertThat(s.mention.isActive).isTrue()
        }
    }

    // --- Composer @-mention: remote directory merge ---

    @Test
    fun `a two-character at-fragment with a local match stays on the thread roster`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(authored("c1", name = "Alice")))
        val remote = FakeMentionSearch(default = listOf(MentionCandidate(id = "u9", username = "alex")))
        val vm = viewModel(mentionSearch = remote)
        vm.onDraftChange("hey @al")
        dispatcher.scheduler.advanceUntilIdle()

        assertThat(remote.queries).isEmpty()
        assertThat(vm.state.value.mention.suggestions.map { it.username }).containsExactly("alice")
    }

    @Test
    fun `a three-character at-fragment merges the post suggestions below the local roster`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(authored("c1", name = "Alice")))
        val remote = FakeMentionSearch(
            default = listOf(MentionCandidate(id = "u9", username = "alex", displayName = "Alex R")),
        )
        val vm = viewModel(mentionSearch = remote)
        vm.onDraftChange("hey @ali")
        dispatcher.scheduler.advanceUntilIdle()

        assertThat(vm.state.value.mention.suggestions.map { it.username })
            .containsExactly("alice", "alex").inOrder()
        assertThat(remote.queries).containsExactly("ali")
        assertThat(remote.contexts).containsExactly(MentionContext.post("p1"))
    }

    @Test
    fun `a single-character at-fragment never fires a directory lookup`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(authored("c1", name = "Alice"), authored("c2", name = "Bob")))
        val remote = FakeMentionSearch(default = listOf(MentionCandidate(id = "u9", username = "alex")))
        val vm = viewModel(mentionSearch = remote)
        vm.onDraftChange("hey @a")
        dispatcher.scheduler.advanceUntilIdle()

        assertThat(remote.queries).isEmpty()
        assertThat(vm.state.value.mention.suggestions.map { it.username }).containsExactly("alice")
    }

    @Test
    fun `directory results never offer the signed-in user`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(authored("c1", name = "Alice")))
        val remote = FakeMentionSearch(
            default = listOf(
                MentionCandidate(id = "me", username = "myself", displayName = "Me"),
                MentionCandidate(id = "u9", username = "carol"),
            ),
        )
        val vm = viewModel(user = MeeshyUser(id = "me", username = "me"), mentionSearch = remote)
        vm.onDraftChange("hey @ca")
        dispatcher.scheduler.advanceUntilIdle()

        assertThat(vm.state.value.mention.suggestions.map { it.username }).containsExactly("carol")
    }

    @Test
    fun `a fresh keystroke supersedes the previous directory lookup`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(authored("c1", name = "Alice")))
        val remote = FakeMentionSearch(
            byQuery = mapOf(
                "car" to listOf(MentionCandidate(id = "u9", username = "carol")),
                "dan" to listOf(MentionCandidate(id = "u10", username = "danny")),
            ),
        )
        val vm = viewModel(mentionSearch = remote)
        vm.onDraftChange("hey @car")
        vm.onDraftChange("hey @dan")
        dispatcher.scheduler.advanceUntilIdle()

        assertThat(vm.state.value.mention.suggestions.map { it.username }).containsExactly("danny")
        assertThat(remote.queries).containsExactly("dan")
    }

    @Test
    fun `selecting a candidate cancels the in-flight directory lookup`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(authored("c1", name = "Alice")))
        val remote = FakeMentionSearch(default = listOf(MentionCandidate(id = "u9", username = "alex")))
        val vm = viewModel(mentionSearch = remote)
        vm.onDraftChange("hey @ali")
        vm.onMentionSelected(vm.state.value.mention.suggestions.first())
        dispatcher.scheduler.advanceUntilIdle()

        assertThat(remote.queries).isEmpty()
        assertThat(vm.state.value.draft).isEqualTo("hey @alice ")
    }

    @Test
    fun `a failed directory lookup degrades to the local roster`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(authored("c1", name = "Alice"), authored("c2", name = "Alan")))
        val remote = FakeMentionSearch(throwOn = setOf("ala"))
        val vm = viewModel(mentionSearch = remote)
        vm.onDraftChange("hey @ala")
        dispatcher.scheduler.advanceUntilIdle()

        assertThat(remote.queries).containsExactly("ala")
        assertThat(vm.state.value.mention.suggestions.map { it.username }).containsExactly("alan")
    }

    // --- What the reader sees when the thread fails (iOS FeedCommentsSheet+Loading, toasts) ---

    @Test
    fun `a failed first load draws the error state with a retry`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Failure(ApiError(message = "boom"))
        val vm = viewModel()

        assertThat(vm.state.value.loadFailed).isTrue()
        assertThat(vm.state.value.isEmpty).isFalse()

        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("a")))
        vm.retryLoad()

        assertThat(vm.state.value.loadFailed).isFalse()
        assertThat(vm.state.value.comments.map { it.id }).containsExactly("a")
    }

    @Test
    fun `a failed send says so and gives the text back to the composer`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("a")))
        coEvery { repository.addComment("p1", any(), any(), any(), any(), any()) } returns NetworkResult.Failure(ApiError(message = "nope"))
        val vm = viewModel()

        vm.compose("Mon commentaire")

        assertThat(vm.state.value.notice).isEqualTo(CommentNotice.SEND_FAILED)
        assertThat(vm.state.value.draft).isEqualTo("Mon commentaire")
    }

    @Test
    fun `a failed reply says so and gives the text back to the composer`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(listOf(comment("c1")))
        coEvery { repository.getCommentReplies("p1", "c1", any(), any()) } returns NetworkResult.Success(emptyList())
        coEvery { repository.addComment("p1", any(), "c1", any(), any(), any()) } returns NetworkResult.Failure(ApiError(message = "nope"))
        val vm = viewModel()
        vm.beginReply("c1")

        vm.compose("Ma réponse")

        assertThat(vm.state.value.notice).isEqualTo(CommentNotice.REPLY_FAILED)
        assertThat(vm.state.value.draft).isEqualTo("Ma réponse")
    }

    @Test
    fun `a deleted comment is confirmed, a refused delete is said`() = runTest {
        coEvery { repository.getComments("p1", null, any()) } returns
            NetworkResult.Success(listOf(comment("a"), comment("b")))
        coEvery { repository.deleteComment("p1", "a") } returns NetworkResult.Success(Unit)
        coEvery { repository.deleteComment("p1", "b") } returns NetworkResult.Failure(ApiError(message = "nope"))
        val vm = viewModel()

        vm.deleteComment("a")
        val afterDelete = vm.state.value.notice
        vm.consumeNotice()
        vm.deleteComment("b")

        assertThat(afterDelete).isEqualTo(CommentNotice.DELETED)
        assertThat(vm.state.value.notice).isEqualTo(CommentNotice.DELETE_FAILED)
    }

    @Test
    fun `un commentaire de banniere refuse revient dans le champ de son post a l ouverture`() = runTest {
        val kept = InMemoryUnsentCommentStore().apply {
            keep("p1", "Bravo pour ce post")
            keep("p2", "Autre post")
        }

        val vm = viewModel(unsent = kept)

        assertThat(vm.state.value.draft).isEqualTo("Bravo pour ce post")
        assertThat(kept.peek("p1")).isNull()
        assertThat(kept.peek("p2")).isEqualTo("Autre post")
    }
}

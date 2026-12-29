package me.meeshy.app.feed

import androidx.lifecycle.SavedStateHandle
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
import me.meeshy.sdk.model.ApiCommentRepliesPreview
import me.meeshy.sdk.model.ApiPostComment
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
import me.meeshy.sdk.net.PagedResult
import me.meeshy.sdk.net.runsWithoutReplay
import me.meeshy.sdk.network.InMemoryNetworkMonitor
import me.meeshy.sdk.post.CommentGestureQueue
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocialSocketManager
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * Après une coupure, la tête du fil se relit UNE fois, et ses premières réponses arrivent avec elle (#26655) : ce qui s'est
 * écrit pendant la coupure se montre et se déplie sans une requête de plus.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PostCommentsHeadRereadTest {

    @Before fun setUp() { Dispatchers.setMain(UnconfinedTestDispatcher()) }
    @After fun tearDown() { Dispatchers.resetMain() }

    private val repository: PostRepository = mockk(relaxed = true)
    private val session: SessionRepository = mockk(relaxed = true)
    private val socialSocket: SocialSocketManager = mockk(relaxed = true)
    private val reconnected = MutableSharedFlow<Unit>(extraBufferCapacity = 8)
    private val commentAdded = MutableSharedFlow<SocketCommentAddedData>(extraBufferCapacity = 8)
    private val commentDeleted = MutableSharedFlow<SocketCommentDeletedData>(extraBufferCapacity = 8)
    private val gestures: CommentGestureQueue = mockk(relaxed = true)

    private object NoMentions : MentionSearch {
        override suspend fun search(query: String): List<MentionCandidate> = emptyList()
        override suspend fun suggest(query: String, context: MentionContext?): List<MentionCandidate> = emptyList()
    }

    private fun reply(rank: Int, parentId: String = "c1") =
        ApiPostComment(id = "r$rank", content = "r$rank", parentId = parentId, createdAt = "2026-12-27T09:${rank.toString().padStart(2, '0')}:00.000Z")

    /** Une racine telle que servie : [replies] dans son aperçu, [count] en tout, [next] le curseur de la suite. */
    private fun root(id: String, vararg replies: ApiPostComment, count: Int = replies.size, next: String? = null) =
        ApiPostComment(id = id, content = id, replyCount = count, repliesPreview = ApiCommentRepliesPreview(replies.toList(), next != null, next))

    /** La même racine servie par une passerelle qui ne joint pas les réponses. */
    private fun bareRoot(id: String, count: Int) = ApiPostComment(id = id, content = id, replyCount = count)

    private fun serves(vararg roots: ApiPostComment) {
        coEvery { repository.commentPage("p1", null, any()) } returns servedPage(roots.toList())
    }

    private fun opened(online: Boolean = true): PostCommentsViewModel {
        every { session.currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "me"))
        every { socialSocket.commentAdded } returns commentAdded
        every { socialSocket.commentUpdated } returns MutableSharedFlow<SocketCommentUpdatedData>()
        every { socialSocket.commentDeleted } returns commentDeleted
        every { socialSocket.commentReactionAdded } returns MutableSharedFlow<SocketCommentReactionUpdateData>()
        every { socialSocket.commentReactionRemoved } returns MutableSharedFlow<SocketCommentReactionUpdateData>()
        every { socialSocket.commentTranslationUpdated } returns MutableSharedFlow<SocketCommentTranslationUpdatedData>()
        every { socialSocket.reconnected } returns reconnected
        every { gestures.rollbacks } returns MutableSharedFlow()
        coEvery { gestures.queueDelete("p1", any()) } returns true
        return PostCommentsViewModel(
            repository, session, socialSocket, MeeshyConfig(), NoMentions, SavedStateHandle(mapOf("postId" to "p1")),
            network = InMemoryNetworkMonitor(initialOnline = online),
            gestureQueue = gestures,
        )
    }

    private fun PostCommentsViewModel.repliesUnder(id: String): List<String> =
        state.value.replyThreads[id]?.replies.orEmpty().map { it.id }

    private fun noReplyRead() = coVerify(exactly = 0) { repository.replyPage(any(), any(), any(), any()) }

    @Test
    fun `deplier une racine arrivee pendant la coupure ne demande rien quand son apercu dit tout le fil`() = runTest {
        serves(root("c1"))
        val vm = opened()
        serves(root("c2", reply(1, "c2"), reply(2, "c2")).copy(likeCount = 1, currentUserReactions = listOf("❤️")), root("c1"))

        reconnected.tryEmit(Unit)

        assertThat(vm.state.value.comments.map { it.id }).containsExactly("c2", "c1").inOrder()
        assertThat(vm.state.value.comments.first().isLiked).isTrue()
        assertThat(vm.repliesUnder("c2")).containsExactly("r1", "r2").inOrder()
        assertThat(vm.state.value.replyThreads.getValue("c2").isPreview).isTrue()

        vm.toggleReplies("c2")

        assertThat(vm.repliesUnder("c2")).containsExactly("r1", "r2").inOrder()
        assertThat(vm.state.value.replyThreads.getValue("c2").isExpanded).isTrue()
        noReplyRead()
        coVerify(exactly = 2) { repository.commentPage("p1", null, any()) }
    }

    @Test
    fun `une reponse ecrite pendant la coupure sous une racine deja lue se montre des la reconnexion`() = runTest {
        serves(root("c1", reply(1)))
        val vm = opened()
        serves(root("c1", reply(1), reply(2)))

        reconnected.tryEmit(Unit)

        assertThat(vm.repliesUnder("c1")).containsExactly("r1", "r2").inOrder()
        assertThat(vm.state.value.comments.single().replyCount).isEqualTo(2)
        noReplyRead()
    }

    @Test
    fun `un fil qui a grandi au-dela de son apercu annonce le reste et ne lit que lui`() = runTest {
        serves(root("c1", reply(1)))
        val vm = opened()
        serves(root("c1", reply(1), reply(2), count = 4, next = "after-r2"))
        coEvery { repository.replyPage("p1", "c1", "after-r2", any()) } returns servedPage(listOf(reply(3), reply(4)))

        reconnected.tryEmit(Unit)

        assertThat(vm.state.value.replyThreads.getValue("c1").hiddenReplyCount).isEqualTo(2)
        noReplyRead()

        vm.toggleReplies("c1")

        assertThat(vm.repliesUnder("c1")).containsExactly("r1", "r2", "r3", "r4").inOrder()
        coVerify(exactly = 1) { repository.replyPage(any(), any(), any(), any()) }
    }

    @Test
    fun `une reponse recue pendant la relecture n'est pas effacee par une page partie avant elle`() = runTest {
        serves(root("c1", reply(1)))
        val vm = opened()
        val gate = CompletableDeferred<NetworkResult<PagedResult<List<ApiPostComment>>>>()
        coEvery { repository.commentPage("p1", null, any()) } coAnswers { gate.await() }

        reconnected.tryEmit(Unit)
        commentAdded.tryEmit(SocketCommentAddedData("p1", reply(2)))
        gate.complete(servedPage(listOf(root("c1", reply(1)))))

        assertThat(vm.repliesUnder("c1")).containsExactly("r1", "r2")
        assertThat(vm.state.value.comments.single().replyCount).isEqualTo(2)
    }

    @Test
    fun `la relecture d'un fil affiche ne se rejoue pas, celle d'un ecran vide si`() = runTest {
        val replayable = mutableListOf<Boolean>()
        coEvery { repository.commentPage("p1", null, any()) } returns NetworkResult.Failure(ApiError(message = "offline"))
        opened()
        coEvery { repository.commentPage("p1", null, any()) } coAnswers {
            replayable += !runsWithoutReplay
            servedPage(listOf(root("c1")))
        }

        reconnected.tryEmit(Unit)
        reconnected.tryEmit(Unit)

        assertThat(replayable).containsExactly(true, false).inOrder()
    }

    @Test
    fun `une passerelle qui ne joint pas les reponses garde la lecture au depliage, sans lecture de plus a la reconnexion`() = runTest {
        serves(bareRoot("c1", count = 0))
        coEvery { repository.replyPage("p1", "c2", null, any()) } returns servedPage(listOf(reply(1, "c2"), reply(2, "c2")))
        val vm = opened()
        serves(bareRoot("c2", count = 2), bareRoot("c1", count = 0))

        reconnected.tryEmit(Unit)

        assertThat(vm.state.value.comments.map { it.id }).containsExactly("c2", "c1").inOrder()
        noReplyRead()

        vm.toggleReplies("c2")

        assertThat(vm.repliesUnder("c2")).containsExactly("r1", "r2").inOrder()
        coVerify(exactly = 1) { repository.replyPage(any(), any(), any(), any()) }
    }

    @Test
    fun `une reponse supprimee hors ligne ne revient pas a la reconnexion, avant que sa suppression parte`() = runTest {
        serves(root("c1", reply(1), reply(2)), root("c2", reply(3, "c2")))
        val vm = opened(online = false)
        vm.deleteComment("r1")

        reconnected.tryEmit(Unit)

        assertThat(vm.repliesUnder("c1")).containsExactly("r2")
        assertThat(vm.state.value.comments.first { it.id == "c1" }.replyCount).isEqualTo(1)

        commentDeleted.tryEmit(SocketCommentDeletedData("p1", "r1"))
        serves(root("c1", reply(2), reply(4)), root("c2", reply(3, "c2")))
        reconnected.tryEmit(Unit)

        assertThat(vm.repliesUnder("c1")).containsExactly("r2", "r4").inOrder()
        assertThat(vm.state.value.comments.first { it.id == "c1" }.replyCount).isEqualTo(2)
    }

    @Test
    fun `un commentaire supprime hors ligne ne revient pas non plus`() = runTest {
        serves(root("c1", reply(1)), root("c2"))
        val vm = opened(online = false)
        vm.deleteComment("c1")

        reconnected.tryEmit(Unit)

        assertThat(vm.state.value.comments.map { it.id }).containsExactly("c2")
        assertThat(vm.repliesUnder("c1")).isEmpty()
    }

    @Test
    fun `des reponses toutes supprimees pendant la coupure quittent l'ecran`() = runTest {
        serves(root("c1", reply(1), reply(2)))
        val vm = opened()
        serves(bareRoot("c1", count = 0))

        reconnected.tryEmit(Unit)

        assertThat(vm.repliesUnder("c1")).isEmpty()
        assertThat(vm.state.value.comments.single().replyCount).isEqualTo(0)
        noReplyRead()
    }

    @Test
    fun `un fil ouvert sans reseau se lit a la reconnexion comme a l'ouverture, jusqu'a sa suite`() = runTest {
        coEvery { repository.commentPage("p1", null, any()) } returns NetworkResult.Failure(ApiError(message = "offline"))
        val vm = opened(online = false)
        assertThat(vm.state.value.errorMessage).isNotNull()
        val liked = root("c1", reply(1)).copy(likeCount = 1, currentUserReactions = listOf("❤️"))
        coEvery { repository.commentPage("p1", null, any()) } returns servedPage(listOf(liked), nextCursor = "after-c1")
        coEvery { repository.commentPage("p1", "after-c1", any()) } returns servedPage(listOf(root("c0")))

        reconnected.tryEmit(Unit)

        assertThat(vm.state.value.errorMessage).isNull()
        assertThat(vm.state.value.comments.single().isLiked).isTrue()
        assertThat(vm.repliesUnder("c1")).containsExactly("r1")
        assertThat(vm.state.value.canLoadMore).isTrue()

        vm.loadMore()

        assertThat(vm.state.value.comments.map { it.id }).containsExactly("c1", "c0").inOrder()
        coVerify(exactly = 2) { repository.commentPage("p1", null, any()) }
    }
}

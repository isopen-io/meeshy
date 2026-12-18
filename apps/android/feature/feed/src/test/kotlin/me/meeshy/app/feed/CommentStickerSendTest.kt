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
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.mention.MentionSearch
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageSticker
import me.meeshy.sdk.model.UploadedMedia
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocialSocketManager
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * #22970 — un sticker choisi au composeur d'un commentaire part d'un geste, commentaire à lui seul (web `onSendSticker`,
 * `comment-thread.tsx`) : son image monte comme une pièce de commentaire, puis sa recette `MessageSticker` part avec elle,
 * pour que les autres clients le redessinent. Le texte en cours part AVEC lui, en un seul commentaire (#23512, comme iOS
 * d8218f7078 et le web #23514) : le champ se vide, et le texte revient si l'envoi échoue.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CommentStickerSendTest {

    @Before fun setUp() { Dispatchers.setMain(UnconfinedTestDispatcher()) }
    @After fun tearDown() { Dispatchers.resetMain() }

    private val repository: PostRepository = mockk(relaxed = true)
    private val uploader: CommentMediaUploader = mockk(relaxed = true)
    private val mee = MessageSticker(templateId = "mee.mee-coucou", emoji = "👋")
    private val png = MediaUploadItem(byteArrayOf(1, 2), "sticker.png", "image/png")

    private fun viewModel(comments: List<ApiPostComment> = emptyList()): PostCommentsViewModel {
        val session: SessionRepository = mockk(relaxed = true)
        val socket: SocialSocketManager = mockk(relaxed = true)
        every { session.currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "me", systemLanguage = "fr"))
        every { socket.commentAdded } returns MutableSharedFlow()
        every { socket.commentUpdated } returns MutableSharedFlow()
        every { socket.commentDeleted } returns MutableSharedFlow()
        every { socket.commentReactionAdded } returns MutableSharedFlow()
        every { socket.commentReactionRemoved } returns MutableSharedFlow()
        every { socket.commentTranslationUpdated } returns MutableSharedFlow()
        coEvery { repository.getComments("p1", null, any()) } returns NetworkResult.Success(comments)
        coEvery { repository.getCommentReplies("p1", any(), null, any()) } returns NetworkResult.Success(emptyList())
        coEvery { repository.addComment(any(), any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns
            NetworkResult.Success(ApiPostComment(id = "real", content = ""))
        return PostCommentsViewModel(
            repository, session, socket, MeeshyConfig(), MentionSearch.None, SavedStateHandle(mapOf("postId" to "p1")), mediaUploader = uploader,
        )
    }

    private fun uploads(id: String) {
        coEvery { uploader.upload(png) } returns NetworkResult.Success(listOf(UploadedMedia(id, "https://x/$id.png", "image/png", 2, 512, 512, null, null)))
    }

    @Test fun `le sticker monte comme une piece puis part avec sa recette, sans texte`() = runTest {
        uploads("s1")
        val vm = viewModel()

        vm.sendSticker(png, mee)

        coVerify(exactly = 1) { uploader.upload(png) }
        coVerify(exactly = 1) { repository.addComment("p1", "", null, null, any(), any(), listOf("s1"), null, null, mee) }
        assertThat(vm.state.value.isSubmitting).isFalse()
    }

    @Test fun `le texte en cours part avec le sticker, en un seul commentaire, et le champ se vide`() = runTest {
        uploads("s1")
        val vm = viewModel()
        vm.onDraftChange("  Trop bien  ")

        vm.sendSticker(png, mee)

        coVerify(exactly = 1) { repository.addComment("p1", "Trop bien", null, null, any(), any(), listOf("s1"), null, null, mee) }
        assertThat(vm.state.value.draft).isEmpty()
    }

    @Test fun `le texte revient au champ quand l'envoi du sticker echoue`() = runTest {
        uploads("s1")
        val vm = viewModel()
        coEvery { repository.addComment(any(), any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns
            NetworkResult.Failure(ApiError(message = "refus"))
        vm.onDraftChange("Trop bien")

        vm.sendSticker(png, mee)

        assertThat(vm.state.value.draft).isEqualTo("Trop bien")
    }

    @Test fun `le texte revient au champ quand l'image du sticker ne monte pas`() = runTest {
        coEvery { uploader.upload(png) } returns NetworkResult.Failure(ApiError(message = "nope"))
        val vm = viewModel()
        vm.onDraftChange("Trop bien")

        vm.sendSticker(png, mee)

        assertThat(vm.state.value.draft).isEqualTo("Trop bien")
    }

    @Test fun `vise une reponse, le sticker part sous son parent`() = runTest {
        uploads("s1")
        val vm = viewModel(comments = listOf(ApiPostComment(id = "c1", content = "hi")))
        vm.beginReply("c1")

        vm.sendSticker(png, mee)

        coVerify(exactly = 1) { repository.addComment("p1", "", "c1", null, any(), any(), listOf("s1"), null, null, mee) }
    }

    @Test fun `une image sans recette part seule, sans cle sticker`() = runTest {
        uploads("s2")
        val vm = viewModel()

        vm.sendSticker(png, null)

        coVerify(exactly = 1) { repository.addComment("p1", "", null, null, any(), any(), listOf("s2"), null, null, null) }
    }

    @Test fun `une image qui ne monte pas ne poste rien et le dit`() = runTest {
        coEvery { uploader.upload(png) } returns NetworkResult.Failure(ApiError(message = "nope"))
        val vm = viewModel()

        vm.sendSticker(png, mee)

        coVerify(exactly = 0) { repository.addComment(any(), any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        assertThat(vm.state.value.notice).isEqualTo(CommentNotice.MEDIA_FAILED)
        assertThat(vm.state.value.isSubmitting).isFalse()
    }

    @Test fun `la ligne en attente dessine le sticker avant la reponse du serveur`() = runTest {
        uploads("s1")
        val answer = CompletableDeferred<NetworkResult<ApiPostComment>>()
        val vm = viewModel()
        coEvery { repository.addComment(any(), any(), any(), any(), any(), any(), any(), any(), any(), any()) } coAnswers { answer.await() }

        vm.sendSticker(png, mee)

        val pending = vm.state.value.comments.single()
        assertThat(pending.isPending).isTrue()
        assertThat(pending.sticker?.sticker).isEqualTo(mee)
        answer.complete(NetworkResult.Success(ApiPostComment(id = "real", content = "", sticker = mee)))
    }

    @Test fun `un commentaire ecrit part toujours sans sticker`() = runTest {
        val vm = viewModel()
        vm.onDraftChange("Bravo")

        vm.submit()

        coVerify(exactly = 1) { repository.addComment("p1", "Bravo", null, null, any(), any(), null, null, null, null) }
    }
}

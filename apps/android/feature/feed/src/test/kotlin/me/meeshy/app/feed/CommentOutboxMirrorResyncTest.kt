package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.CommentRepliesState
import me.meeshy.sdk.model.CommentThreadState
import me.meeshy.sdk.outbox.CommentPayload
import me.meeshy.sdk.post.UnsentComment
import me.meeshy.sdk.post.UnsentCommentResult
import me.meeshy.sdk.post.UnsentComments
import me.meeshy.sdk.session.SessionRepository
import org.junit.Test

/** #26655 — seule une ligne LIVRÉE fait relire le fil ; la retirer soi-même n'apprend rien du serveur. */
@OptIn(ExperimentalCoroutinesApi::class)
class CommentOutboxMirrorResyncTest {

    private val queue = MutableStateFlow(listOf(waiting("c1"), waiting("c2")))
    private val unsent = mockk<UnsentComments> { every { observe("p1") } returns queue }
    private val thread = MutableStateFlow(CommentThreadState())
    private var resyncs = 0

    private fun waiting(cmid: String) = UnsentComment(
        cmid = cmid, postId = "p1", payload = CommentPayload(content = "bonjour"), createdAt = 1L, isFailed = false, reason = null, limit = null,
    )

    private fun leave(cmid: String) { queue.value = queue.value.filter { it.cmid != cmid } }

    private fun TestScope.mirror() = CommentOutboxMirror(
        "p1", unsent, thread, MutableStateFlow(CommentRepliesState()),
        mockk<SessionRepository> { every { currentUser } returns MutableStateFlow(null) },
        onGaveUp = {}, onSettled = { resyncs++ },
    ).also { mirror -> backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { mirror.run() } }

    @Test
    fun `annuler ou reprendre un commentaire en attente ne relit pas le fil`() = runTest {
        coEvery { unsent.cancelCreateComment("c1") } coAnswers { leave("c1"); UnsentCommentResult.Done }
        coEvery { unsent.resume("c2") } coAnswers { leave("c2"); "bonjour" }
        val mirror = mirror()

        assertThat(mirror.cancel("c1")).isTrue()
        assertThat(mirror.resume("c2")).isEqualTo("bonjour")

        assertThat(resyncs).isEqualTo(0)
        assertThat(thread.value.comments).isEmpty()
    }

    @Test
    fun `un commentaire livre relit le fil une fois`() = runTest {
        mirror()

        leave("c1")

        assertThat(resyncs).isEqualTo(1)
    }

    @Test
    fun `une annulation arrivee trop tard laisse la livraison relire le fil`() = runTest {
        coEvery { unsent.cancelCreateComment("c1") } returns UnsentCommentResult.Gone
        val mirror = mirror()

        assertThat(mirror.cancel("c1")).isFalse()
        leave("c1")

        assertThat(resyncs).isEqualTo(1)
    }
}

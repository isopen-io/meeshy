package me.meeshy.app.navigation

import android.content.Context
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.app.feed.PublicationVisibilityChange
import me.meeshy.app.feed.publicationVisibilityMessage
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.PublicationVisibilityModeration.Reason
import me.meeshy.sdk.model.StoryVisibility
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.post.PostModerationRepository
import me.meeshy.sdk.post.PostRepository
import org.junit.Test

class PublicationModerationLocalsProviderTest {

    private val moderation: PostModerationRepository = mockk()
    private val posts: PostRepository = mockk(relaxed = true)
    private val toasts = FeedbackToastCenter()
    private val context: Context = mockk { every { getString(any()) } answers { "message ${firstArg<Int>()}" } }
    private val provider = PublicationModerationLocalsProvider(moderation, posts, mockk(relaxed = true), toasts, context)

    private fun answers(result: NetworkResult<Unit>) { coEvery { moderation.setVisibility(any(), any(), any()) } returns result }
    private fun said(reason: Reason.Accepted, applied: Boolean) = "message ${publicationVisibilityMessage(reason, applied)}"

    @Test
    fun `a publication made private leaves the kept feed, and the author is announced notified`() = runTest {
        answers(NetworkResult.Success(Unit))
        val reason = Reason.Accepted("spam")

        assertThat(provider.apply(PublicationVisibilityChange("p1", StoryVisibility.PRIVATE, reason))).isTrue()

        coVerify(exactly = 1) { posts.applyDeletion("p1") }
        assertThat(toasts.current.value?.message).isEqualTo(said(reason, applied = true))
    }

    @Test
    fun `a narrower level keeps the publication`() = runTest {
        answers(NetworkResult.Success(Unit))

        provider.apply(PublicationVisibilityChange("p1", StoryVisibility.CLOSE, Reason.Accepted(null)))

        coVerify(exactly = 0) { posts.applyDeletion(any()) }
        assertThat(toasts.current.value?.message).isEqualTo(said(Reason.Accepted(null), applied = true))
    }

    @Test
    fun `a refusal is said and keeps the publication`() = runTest {
        answers(NetworkResult.Failure(ApiError(message = "no", code = "MODERATION_OUTRANKED")))

        assertThat(provider.apply(PublicationVisibilityChange("p1", StoryVisibility.PRIVATE, Reason.Accepted("spam")))).isFalse()

        coVerify(exactly = 0) { posts.applyDeletion(any()) }
        assertThat(toasts.current.value?.kind).isEqualTo(FeedbackToastKind.ERROR)
    }
}

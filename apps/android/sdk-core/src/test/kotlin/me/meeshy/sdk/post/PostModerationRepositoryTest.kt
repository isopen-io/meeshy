package me.meeshy.sdk.post

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.PublicationModerationReceipt
import me.meeshy.sdk.model.PublicationVisibilityModeration
import me.meeshy.sdk.model.StoryVisibility
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.ContentRemovalBody
import me.meeshy.sdk.net.api.PostApi
import me.meeshy.sdk.net.api.PostGestureReceipt
import me.meeshy.sdk.net.api.PostGestureRequest
import org.junit.Test

class PostModerationRepositoryTest {

    private val api: PostApi = mockk()

    private fun failureCode(result: NetworkResult<Unit>) = (result as NetworkResult.Failure).error.code

    @Test
    fun `un motif trop court est refuse sans appel reseau`() = runTest {
        val result = PostModerationRepository(api).removePost("p1", " ab ")

        assertThat(failureCode(result)).isEqualTo(PostModerationRepository.INVALID_REASON)
        coVerify(exactly = 0) { api.deleteWithReason(any(), any()) }
    }

    @Test
    fun `un motif trop long est refuse sans appel reseau`() = runTest {
        val repository = PostModerationRepository(api)

        assertThat(failureCode(repository.removeComment("p1", "c1", "x".repeat(501))))
            .isEqualTo(PostModerationRepository.INVALID_REASON)
        assertThat(failureCode(repository.makePrivate("p1", "u1", "")))
            .isEqualTo(PostModerationRepository.INVALID_REASON)
        coVerify(exactly = 0) { api.deleteCommentWithReason(any(), any(), any()) }
        coVerify(exactly = 0) { api.moderatePublications(any(), any()) }
    }

    @Test
    fun `le retrait part avec le motif rogne`() = runTest {
        coEvery { api.deleteWithReason("p1", ContentRemovalBody("spam")) } returns ApiResponse(success = true)

        val result = PostModerationRepository(api).removePost("p1", "  spam ")

        assertThat(result).isEqualTo(NetworkResult.Success(Unit))
    }

    @Test
    fun `rendre prive n est accepte que si la passerelle l a applique`() = runTest {
        coEvery { api.moderatePublications("u1", any()) } returns ApiResponse(
            success = true,
            data = PublicationModerationReceipt("make-private", listOf(PublicationModerationReceipt.Result("p1", "outranked"))),
        )

        val result = PostModerationRepository(api).makePrivate("p1", "u1", "hors sujet")

        assertThat(failureCode(result)).isEqualTo(PostModerationRepository.NOT_APPLIED)
    }

    @Test
    fun `rendre prive reussit quand le recu dit updated`() = runTest {
        coEvery { api.moderatePublications("u1", any()) } returns ApiResponse(
            success = true,
            data = PublicationModerationReceipt("make-private", listOf(PublicationModerationReceipt.Result("p1", "updated"))),
        )

        assertThat(PostModerationRepository(api).makePrivate("p1", "u1", "hors sujet")).isEqualTo(NetworkResult.Success(Unit))
    }

    private fun accepted(reason: String? = null) = PublicationVisibilityModeration.Reason.Accepted(reason)

    private fun receipt(visibility: String) =
        ApiResponse(success = true, data = PostGestureReceipt(id = "p1", visibility = visibility))

    @Test
    fun `le niveau choisi se lit avant la reponse, puis l audience ecrite par la passerelle fait foi`() = runTest {
        val answer = CompletableDeferred<ApiResponse<PostGestureReceipt>>()
        coEvery { api.applyPostGesture("p1", PostGestureRequest("set-visibility", "CLOSE", "hors sujet")) } coAnswers { answer.await() }
        val repository = PostModerationRepository(api)

        val change = async(start = CoroutineStart.UNDISPATCHED) { repository.setVisibility("p1", StoryVisibility.CLOSE, accepted("hors sujet")) }
        assertThat(repository.visibilities.value).containsExactly("p1", StoryVisibility.CLOSE)

        answer.complete(receipt("BLOOD"))
        assertThat(change.await()).isEqualTo(NetworkResult.Success(Unit))
        assertThat(repository.visibilities.value).containsExactly("p1", StoryVisibility.BLOOD)
    }

    @Test
    fun `sans raison, aucune raison ne part`() = runTest {
        coEvery { api.applyPostGesture(any(), any()) } returns receipt("PRIVATE")

        PostModerationRepository(api).setVisibility("p1", StoryVisibility.PRIVATE, accepted())

        coVerify(exactly = 1) { api.applyPostGesture("p1", PostGestureRequest("set-visibility", "PRIVATE", null)) }
    }

    @Test
    fun `un refus remet l audience d avant`() = runTest {
        val repository = PostModerationRepository(api)
        coEvery { api.applyPostGesture(any(), any()) } returns receipt("FRIENDS")
        repository.setVisibility("p1", StoryVisibility.FRIENDS, accepted("spam"))
        coEvery { api.applyPostGesture(any(), any()) } returns
            ApiResponse(success = false, error = "no", code = "MODERATION_OUTRANKED")

        assertThat(repository.setVisibility("p1", StoryVisibility.PRIVATE, accepted("spam"))).isInstanceOf(NetworkResult.Failure::class.java)
        assertThat(repository.visibilities.value).containsExactly("p1", StoryVisibility.FRIENDS)

        repository.setVisibility("p2", StoryVisibility.PRIVATE, accepted("spam"))
        assertThat(repository.visibilities.value).doesNotContainKey("p2")
    }
}

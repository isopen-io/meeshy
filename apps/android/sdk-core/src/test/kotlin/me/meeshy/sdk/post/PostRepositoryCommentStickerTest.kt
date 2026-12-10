package me.meeshy.sdk.post

import com.google.common.truth.Truth.assertThat
import io.mockk.CapturingSlot
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import io.mockk.slot
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.MessageSticker
import me.meeshy.sdk.net.api.CreateCommentRequest
import me.meeshy.sdk.net.api.PostApi
import me.meeshy.sdk.net.api.TranslationApi
import me.meeshy.sdk.outbox.OutboxRepository
import org.junit.Test

/** #22970 — la recette d'un sticker posté en commentaire part dans le corps, comme celle d'un message (`parseMessageSticker`). */
class PostRepositoryCommentStickerTest {

    private val api: PostApi = mockk(relaxed = true)

    private fun repo() = PostRepository(api, mockk<TranslationApi>(relaxed = true), mockk<OutboxRepository>(relaxed = true))

    private fun captured(): CapturingSlot<CreateCommentRequest> {
        val body = slot<CreateCommentRequest>()
        coEvery { api.addComment("p1", capture(body), any(), any()) } returns ApiResponse(success = true, data = ApiPostComment(id = "c1"))
        return body
    }

    @Test
    fun `la recette du sticker part avec son image, sans texte`() = runTest {
        val body = captured()
        val mee = MessageSticker(templateId = "mee.mee-coucou", emoji = "👋")

        repo().addComment("p1", "", attachmentIds = listOf("pm1"), sticker = mee)

        assertThat(body.captured.sticker).isEqualTo(mee)
        assertThat(body.captured.attachmentIds).containsExactly("pm1")
        assertThat(body.captured.content).isEmpty()
    }

    @Test
    fun `un sticker sans rien a rendre ne voyage pas`() = runTest {
        val body = captured()

        repo().addComment("p1", "", attachmentIds = listOf("pm1"), sticker = MessageSticker())

        assertThat(body.captured.sticker).isNull()
    }

    @Test
    fun `un commentaire ecrit ne porte aucun sticker`() = runTest {
        val body = captured()

        repo().addComment("p1", "Bravo")

        assertThat(body.captured.sticker).isNull()
        coVerify(exactly = 1) { api.addComment("p1", any(), any(), any()) }
    }
}

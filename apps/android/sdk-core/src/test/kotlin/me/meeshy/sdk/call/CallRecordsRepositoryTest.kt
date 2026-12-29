package me.meeshy.sdk.call

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.call.ActiveCallSession
import me.meeshy.sdk.model.call.CallRecordingLink
import me.meeshy.sdk.model.call.CallRecordingLinkRequest
import me.meeshy.sdk.model.call.CallTranscriptPage
import me.meeshy.sdk.model.call.PersistedTranscriptSegment
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.CallApi
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException

/** Le dépôt des traces d'un appel : session relue, transcription, enregistrement rattaché. */
class CallRecordsRepositoryTest {

    private val api: CallApi = mockk()
    private val repository = CallRecordsRepository(api)

    private val session = ActiveCallSession(id = "call-1", conversationId = "conv-1", mode = "p2p", status = "ended")

    @Test
    fun `details relays the served session`() = runTest {
        coEvery { api.details("call-1") } returns ApiResponse(success = true, data = session)

        assertThat(repository.details("call-1")).isEqualTo(NetworkResult.Success(session))
    }

    @Test
    fun `details propagates a network failure instead of throwing`() = runTest {
        coEvery { api.details("call-1") } throws IOException("offline")

        val result = repository.details("call-1")

        assertThat((result as NetworkResult.Failure).error.code).isEqualTo("NETWORK")
    }

    /** Sans la raison, la passerelle lirait une fin d'appel ordinaire et la refuserait à qui n'a pas rejoint. */
    @Test
    fun `declining says rejected, and a refusal of the gateway is a failure`() = runTest {
        coEvery { api.end("call-1", "rejected") } returns ApiResponse(success = true, data = session)
        val refusal = """{"success":false,"error":"NOT_A_PARTICIPANT"}""".toResponseBody(null)
        coEvery { api.end("call-2", "rejected") } throws HttpException(Response.error<Any>(403, refusal))

        assertThat(repository.decline("call-1")).isEqualTo(NetworkResult.Success(session))
        assertThat((repository.decline("call-2") as NetworkResult.Failure).error.httpStatus).isEqualTo(403)
    }

    @Test
    fun `transcript asks for the requested page`() = runTest {
        val page = CallTranscriptPage(callId = "call-1", conversationId = "conv-1", total = 120, hasMore = true)
        coEvery { api.transcript("call-1", 100, 100) } returns ApiResponse(success = true, data = page)

        val result = repository.transcript("call-1", offset = 100)

        assertThat(result).isEqualTo(NetworkResult.Success(page))
    }

    /** La passerelle plafonne à 100 : le dépôt ne demande jamais plus, ni un rang négatif. */
    @Test
    fun `transcript clamps the page window to what the gateway serves`() = runTest {
        val page = CallTranscriptPage(callId = "call-1", conversationId = "conv-1")
        coEvery { api.transcript("call-1", 0, 100) } returns ApiResponse(success = true, data = page)

        repository.transcript("call-1", offset = -5, limit = 500)

        coVerify(exactly = 1) { api.transcript("call-1", 0, 100) }
    }

    @Test
    fun `a transcript refused to a non participant is a failure carrying the status`() = runTest {
        val refusal = """{"success":false,"error":"NOT_A_PARTICIPANT"}""".toResponseBody(null)
        coEvery { api.transcript(any(), any(), any()) } throws HttpException(Response.error<Any>(403, refusal))

        val result = repository.transcript("call-1")

        assertThat((result as NetworkResult.Failure).error.httpStatus).isEqualTo(403)
    }

    @Test
    fun `a blank call id never reaches the network`() = runTest {
        val result = repository.transcript("  ")

        assertThat((result as NetworkResult.Failure).error.code).isEqualTo(CallRecordsRepository.INVALID_ARGUMENT)
        coVerify(exactly = 0) { api.transcript(any(), any(), any()) }
        coVerify(exactly = 0) { api.details(any()) }
    }

    @Test
    fun `linking a recording posts the attachment id to the recording route`() = runTest {
        val link = CallRecordingLink(recordingId = "r1", messageId = "m1", attachmentId = "a1", kind = "audio")
        coEvery { api.linkRecording("call-1", "r1", CallRecordingLinkRequest("a1")) } returns
            ApiResponse(success = true, data = link)

        val result = repository.linkRecording("call-1", "r1", "a1")

        assertThat(result).isEqualTo(NetworkResult.Success(link))
    }

    @Test
    fun `linking a recording needs all three identifiers`() = runTest {
        val result = repository.linkRecording("call-1", recordingId = "", attachmentId = "a1")

        assertThat(result).isInstanceOf(NetworkResult.Failure::class.java)
        coVerify(exactly = 0) { api.linkRecording(any(), any(), any()) }
    }

    private fun segment(id: String, atMs: Long) =
        PersistedTranscriptSegment(id = id, speakerId = "u2", text = "t-$id", language = "fr", capturedAtMs = atMs)

    private fun page(hasMore: Boolean, vararg segments: PersistedTranscriptSegment) =
        CallTranscriptPage(callId = "call-1", conversationId = "conv-1", hasMore = hasMore, segments = segments.toList())

    /** A1.6 — l'appel se lit EN ENTIER : page après page tant que la passerelle dit `hasMore`, à la suite de ce qu'elle a rendu. */
    @Test
    fun `fullTranscript reads every page while the gateway says more and chains them`() = runTest {
        coEvery { api.transcript("call-1", 0, 100) } returns ApiResponse(success = true, data = page(true, segment("a", 1), segment("b", 2)))
        coEvery { api.transcript("call-1", 2, 100) } returns ApiResponse(success = true, data = page(false, segment("c", 3)))

        val result = repository.fullTranscript("call-1")

        val whole = (result as NetworkResult.Success).data
        assertThat(whole.segments.map { it.id }).containsExactly("a", "b", "c").inOrder()
        assertThat(whole.hasMore).isFalse()
        coVerify(exactly = 1) { api.transcript("call-1", 0, 100) }
        coVerify(exactly = 1) { api.transcript("call-1", 2, 100) }
    }

    /** Un appel à moitié lu ne se range pas comme complet : la page qui échoue fait échouer la lecture. */
    @Test
    fun `fullTranscript fails when a later page fails instead of serving half a call`() = runTest {
        coEvery { api.transcript("call-1", 0, 100) } returns ApiResponse(success = true, data = page(true, segment("a", 1)))
        coEvery { api.transcript("call-1", 1, 100) } throws IOException("offline")

        val result = repository.fullTranscript("call-1")

        assertThat((result as NetworkResult.Failure).error.code).isEqualTo("NETWORK")
    }

    @Test
    fun `fullTranscript does not loop on a gateway that keeps repeating the same page`() = runTest {
        coEvery { api.transcript("call-1", any(), 100) } returns ApiResponse(success = true, data = page(true, segment("a", 1)))

        val result = repository.fullTranscript("call-1")

        assertThat((result as NetworkResult.Success).data.hasMore).isTrue()
        coVerify(exactly = 2) { api.transcript("call-1", any(), 100) }
    }

    @Test
    fun `fullTranscript with a blank call id never reaches the network`() = runTest {
        val result = repository.fullTranscript(" ")

        assertThat((result as NetworkResult.Failure).error.code).isEqualTo(CallRecordsRepository.INVALID_ARGUMENT)
        coVerify(exactly = 0) { api.transcript(any(), any(), any()) }
    }
}

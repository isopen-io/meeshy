package me.meeshy.sdk.sync

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.MarkedCountResult
import me.meeshy.sdk.model.ReceiptWriteRequest
import me.meeshy.sdk.model.ReceiptWriteResult
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.ConversationApi
import me.meeshy.sdk.net.api.ConversationChatRestApi
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response

class DeliveryReceiptSenderTest {

    private val receipts = mockk<ConversationChatRestApi>()
    private val legacy = mockk<ConversationApi> {
        coEvery { markReceived(any()) } returns ApiResponse(success = true, data = MarkedCountResult(1))
    }
    private val sender = DeliveryReceiptSender(receipts, legacy)

    private fun refusal(status: Int, body: String) = HttpException(Response.error<Any>(status, body.toResponseBody()))

    @Test
    fun `la remise s'ecrit dans la collection des accuses, une fois`() = runTest {
        coEvery { receipts.writeReceipt(any(), any()) } returns ApiResponse(success = true, data = ReceiptWriteResult())

        val result = sender.acknowledge("c1")

        assertThat(result).isEqualTo(NetworkResult.Success(Unit))
        coVerify(exactly = 1) { receipts.writeReceipt("c1", ReceiptWriteRequest(type = "received", messageIds = null)) }
        coVerify(exactly = 0) { legacy.markReceived(any()) }
    }

    @Test
    fun `une passerelle sans la collection est servie par l'adresse historique`() = runTest {
        coEvery { receipts.writeReceipt(any(), any()) } throws
            refusal(404, """{"message":"Route POST:/x not found","error":"Not Found","statusCode":404}""")

        val result = sender.acknowledge("c1")

        assertThat(result).isEqualTo(NetworkResult.Success(Unit))
        coVerify(exactly = 1) { legacy.markReceived("c1") }
    }

    @Test
    fun `un refus de la passerelle ne se rejoue pas sur l'adresse historique`() = runTest {
        coEvery { receipts.writeReceipt(any(), any()) } throws
            refusal(403, """{"success":false,"error":"Accès refusé","code":"FORBIDDEN"}""")

        assertThat(sender.acknowledge("c1")).isInstanceOf(NetworkResult.Failure::class.java)
        coVerify(exactly = 0) { legacy.markReceived(any()) }
    }
}

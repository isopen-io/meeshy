package me.meeshy.sdk.call

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.e2ee.InMemoryEndToEndRegimeLedger
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.ConversationFact
import me.meeshy.sdk.model.ConversationFacts
import me.meeshy.sdk.net.api.ConversationApi
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException

class ConversationCallRecordingEncryptionGateTest {

    private val ledger = InMemoryEndToEndRegimeLedger()
    private val api: ConversationApi = mockk()
    private val gate = ConversationCallRecordingEncryptionGate(api, ledger)

    /** Le mode seul (#26658) : aucune fiche n'est demandée tant que la passerelle sait le servir. */
    private fun serves(mode: String?, success: Boolean = true) {
        coEvery { api.facts("conv", "encryptionMode") } returns ApiResponse(
            success = success,
            data = if (success) ConversationFacts(null, mode, null, null, served = setOf(ConversationFact.ENCRYPTION_MODE)) else null,
        )
    }

    private fun servesWhole(mode: String?) {
        coEvery { api.getById("conv") } returns ApiResponse(success = true, data = ApiConversation(id = "conv", encryptionMode = mode))
    }

    private fun refusesTheField() {
        coEvery { api.facts("conv", "encryptionMode") } throws
            HttpException(Response.error<Any>(400, """{"success":false,"code":"UNKNOWN_FIELD"}""".toResponseBody()))
    }

    @Test
    fun `an older gateway that refuses the field gives the same verdict from the whole conversation (#26658)`() = runTest {
        refusesTheField()
        mapOf(null to false, "server" to false, "mls" to true, "e2ee" to true).forEach { (mode, sealed) ->
            servesWhole(mode)
            assertThat(gate.isEndToEnd("conv")).isEqualTo(sealed)
        }
    }

    @Test
    fun `a gateway that answers neither the field nor the conversation leaves the regime unknown (#26658)`() = runTest {
        refusesTheField()
        coEvery { api.getById("conv") } throws IOException("offline")

        assertThat(gate.isEndToEnd("conv")).isNull()
    }

    @Test
    fun `the whole conversation is not read when its mode is served alone (#26658)`() = runTest {
        serves(null)

        assertThat(gate.isEndToEnd("conv")).isFalse()

        coVerify(exactly = 1) { api.facts("conv", "encryptionMode") }
        coVerify(exactly = 0) { api.getById(any()) }
    }

    @Test
    fun `a mode the server reads is clear`() = runTest {
        listOf(null, "server", "hybrid").forEach { mode ->
            serves(mode)
            assertThat(gate.isEndToEnd("conv")).isFalse()
        }
    }

    @Test
    fun `an end to end or unknown protocol mode is sealed`() = runTest {
        listOf("mls", "e2ee").forEach { mode ->
            serves(mode)
            assertThat(gate.isEndToEnd("conv")).isTrue()
        }
    }

    @Test
    fun `a conversation seen end to end stays sealed even served clear`() = runTest {
        serves("e2ee")
        gate.isEndToEnd("conv")
        serves(null)

        assertThat(gate.isEndToEnd("conv")).isTrue()
        assertThat(ledger.isSealed("conv")).isTrue()
    }

    @Test
    fun `only a sealed conversation is remembered end to end, without any read`() {
        ledger.learn("conv")

        assertThat(gate.remembersEndToEnd("conv")).isTrue()
        assertThat(gate.remembersEndToEnd("other")).isFalse()
        assertThat(gate.remembersEndToEnd(null)).isFalse()
    }

    @Test
    fun `no id, a refused answer or a network failure leave the regime unknown`() = runTest {
        assertThat(gate.isEndToEnd(null)).isNull()
        assertThat(gate.isEndToEnd(" ")).isNull()
        serves(null, success = false)
        assertThat(gate.isEndToEnd("conv")).isNull()
        coEvery { api.facts("conv", "encryptionMode") } throws IOException("offline")
        assertThat(gate.isEndToEnd("conv")).isNull()
    }
}

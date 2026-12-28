package me.meeshy.sdk.call

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.e2ee.InMemoryEndToEndRegimeLedger
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.net.api.ConversationApi
import org.junit.Test
import java.io.IOException

class ConversationCallRecordingEncryptionGateTest {

    private val ledger = InMemoryEndToEndRegimeLedger()
    private val api: ConversationApi = mockk()
    private val gate = ConversationCallRecordingEncryptionGate(api, ledger)

    private fun serves(mode: String?, success: Boolean = true) {
        coEvery { api.getById("conv") } returns ApiResponse(
            success = success,
            data = if (success) ApiConversation(id = "conv", encryptionMode = mode) else null,
        )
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
        coEvery { api.getById("conv") } throws IOException("offline")
        assertThat(gate.isEndToEnd("conv")).isNull()
    }
}

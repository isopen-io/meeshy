package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.e2ee.InMemoryEndToEndRegimeLedger
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ConversationFact
import me.meeshy.sdk.model.ConversationFacts
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import org.junit.Test

/** Le régime de la conversation d'un appel : registre, ligne tenue, puis son seul mode au serveur (#26658) ; illisible, il reste inconnu. */
class LedgerCallConversationRegimeTest {

    private val conversations = mockk<ConversationRepository>()
    private val ledger = InMemoryEndToEndRegimeLedger()
    private val regime = LedgerCallConversationRegime(ledger, conversations)

    private fun held(conversation: ApiConversation?) = coEvery { conversations.cachedById("c1") } returns conversation

    private fun answers(result: NetworkResult<ConversationFacts>) =
        coEvery { conversations.fact("c1", ConversationFact.ENCRYPTION_MODE) } returns result

    private fun serves(mode: String?) =
        answers(NetworkResult.Success(ConversationFacts(null, mode, null, null, served = setOf(ConversationFact.ENCRYPTION_MODE))))

    private fun reads(count: Int) = coVerify(exactly = count) { conversations.fact(any(), any()) }

    @Test
    fun `an uncached conversation asks for its mode alone`() = runTest {
        held(null)
        mapOf("e2ee" to true, "server" to false, null to false).forEach { (mode, expected) ->
            serves(mode)
            assertWithMessage("$mode").that(regime.isEndToEnd("c1")).isEqualTo(expected)
        }

        reads(3)
        coVerify(exactly = 0) { conversations.getById(any()) }
    }

    @Test
    fun `a held conversation, a sealed one or a blank id ask nothing`() = runTest {
        held(ApiConversation(id = "c1", encryptionMode = "e2ee"))
        assertThat(regime.isEndToEnd("c1")).isTrue()
        held(ApiConversation(id = "c1"))
        assertThat(regime.isEndToEnd("c1")).isFalse()
        ledger.learn("c1")
        assertThat(regime.isEndToEnd("c1")).isTrue()
        assertThat(regime.isEndToEnd(" ")).isNull()

        reads(0)
    }

    @Test
    fun `a mode that cannot be read stays unknown, never clear`() = runTest {
        held(null)
        answers(NetworkResult.Failure(ApiError("offline")))

        assertThat(regime.isEndToEnd("c1")).isNull()
    }
}

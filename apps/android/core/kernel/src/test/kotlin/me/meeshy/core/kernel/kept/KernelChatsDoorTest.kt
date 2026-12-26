package me.meeshy.core.kernel.kept

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import org.junit.Test

/** #26055 — d'un message gardé à sa conversation : on ne quitte le Kernel qu'une fois sûr qu'elle existe encore (jumeau de `KernelChatsDoorTests` d'iOS). */
class KernelChatsDoorTest {
    private val origin = KernelKeptOrigin("c1", "m1", wasE2EE = false)

    private class Served(
        private val known: Boolean = false,
        private val asked: KernelChatsConversation = KernelChatsConversation.OPEN,
        private val held: suspend () -> KernelChatsHeld = { KernelChatsHeld.HELD },
    ) : KernelChatsSource {
        val questions = mutableListOf<String>()

        override suspend fun isKnown(conversationId: String) = known

        override suspend fun ask(conversationId: String): KernelChatsConversation {
            questions += conversationId
            return asked
        }

        override suspend fun holds(origin: KernelKeptOrigin): KernelChatsHeld {
            questions += origin.messageId
            return held()
        }
    }

    @Test
    fun `une conversation deja connue ne se redemande pas`() = runTest {
        val source = Served(known = true)

        assertThat(KernelChatsDoor(source).answer(origin)).isEqualTo(KernelChatsAnswer.REACHABLE)
        assertThat(source.questions).containsExactly("m1")
    }

    @Test
    fun `sans conversation, le message ne se cherche pas`() = runTest {
        val answers = mapOf(KernelChatsConversation.GONE to KernelChatsAnswer.GONE, KernelChatsConversation.UNKNOWN to KernelChatsAnswer.UNREACHABLE)
        answers.forEach { (served, expected) ->
            val source = Served(asked = served, held = { KernelChatsHeld.MISSING })

            assertThat(KernelChatsDoor(source).answer(origin)).isEqualTo(expected)
            assertThat(source.questions).containsExactly("c1")
        }
    }

    @Test
    fun `un message absent n'est dit disparu que si le serveur le dit`() = runTest {
        val answers = mapOf(
            KernelChatsHeld.HELD to KernelChatsAnswer.REACHABLE,
            KernelChatsHeld.MISSING to KernelChatsAnswer.MESSAGE_GONE,
            KernelChatsHeld.UNKNOWN to KernelChatsAnswer.REACHABLE,
        )
        listOf(true, false).forEach { known ->
            answers.forEach { (held, expected) ->
                assertWithMessage("$known $held").that(KernelChatsDoor(Served(known, held = { held })).answer(origin)).isEqualTo(expected)
            }
        }
    }

    /** Le cache la dit active, mais on n'en fait plus partie : on ne quitte pas le Kernel pour une conversation fermée. */
    @Test
    fun `une conversation connue du cache que la passerelle refuse est disparue`() = runTest {
        listOf(true, false).forEach { known ->
            val door = KernelChatsDoor(Served(known, held = { KernelChatsHeld.CONVERSATION_GONE }))
            assertWithMessage("$known").that(door.answer(origin)).isEqualTo(KernelChatsAnswer.GONE)
        }
    }

    @Test
    fun `un serveur trop lent n'empeche pas d'aller a la conversation`() = runTest {
        val door = KernelChatsDoor(Served(known = true, held = { awaitCancellation() }))

        assertThat(door.answer(origin)).isEqualTo(KernelChatsAnswer.REACHABLE)
        assertThat(currentTime).isEqualTo(KernelChatsDoor.PATIENCE_MS)
    }

    /** Seule la passerelle dit une conversation disparue : un 404 d'un intermédiaire ne prouve rien, une panne se retente. */
    @Test
    fun `seule la passerelle dit une conversation disparue`() {
        val refusals = listOf(
            Triple(404, "CONVERSATION_NOT_FOUND", KernelChatsConversation.GONE),
            Triple(410, "CONVERSATION_CLOSED", KernelChatsConversation.GONE),
            Triple(404, "HTTP_404", KernelChatsConversation.UNKNOWN),
            Triple(404, null, KernelChatsConversation.UNKNOWN),
            Triple(403, "CONVERSATION_ACCESS_DENIED", KernelChatsConversation.GONE),
            Triple(403, "EMAIL_NOT_VERIFIED", KernelChatsConversation.UNKNOWN),
            Triple(403, "HTTP_403", KernelChatsConversation.UNKNOWN),
            Triple(502, "CONVERSATION_NOT_FOUND", KernelChatsConversation.UNKNOWN),
            Triple(null, null, KernelChatsConversation.UNKNOWN),
        )
        refusals.forEach { (status, code, expected) ->
            assertWithMessage("$status $code").that(KernelChatsConversation.refused(status, code)).isEqualTo(expected)
        }
    }

    /** Supprimée pour tous, la passerelle la sert encore, `isActive` à faux. */
    @Test
    fun `une conversation supprimee pour tous est disparue meme si le serveur la sert encore`() {
        assertThat(KernelChatsConversation.served(isActive = false)).isEqualTo(KernelChatsConversation.GONE)
        listOf(true, null).forEach { assertThat(KernelChatsConversation.served(it)).isEqualTo(KernelChatsConversation.OPEN) }
    }
}

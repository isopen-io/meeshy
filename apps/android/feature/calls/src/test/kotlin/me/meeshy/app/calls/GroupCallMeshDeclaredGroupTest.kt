package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.group.GroupCallDirectory
import org.junit.Test

/**
 * #23632 — un appel dont la sonnerie (ou le fil d'où l'on appelle) DIT la conversation de groupe le sait dès sa
 * liaison, sans attendre la sonde asynchrone du maillage : un raccroché immédiat n'envoie aucun `bye` in-band. Rien
 * ne change à la preuve de groupe ([GroupCallMesh.isGroup]) ; une déclaration absente laisse la sonde décider, et une
 * bascule ultérieure de conversation est toujours réévaluée. La déclaration meurt avec l'appel.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class GroupCallMeshDeclaredGroupTest {

    /**
     * Une sonde qui ne répond qu'à la main : tant qu'elle se tait, seule la déclaration parle. Annulable, pour que la
     * fin de l'appel (ou d'un test qui échoue) ne laisse aucune lecture pendante.
     */
    private class SilentProbe : GroupCallNameSource {
        val pending = HashMap<String, CompletableDeferred<Boolean>>()
        override fun directoryFor(conversationId: String, callId: String): Flow<GroupCallDirectory> = emptyFlow()
        override suspend fun isGroupConversation(conversationId: String): Boolean {
            val answer = pending.getOrPut(conversationId) { CompletableDeferred() }
            return answer.await()
        }
    }

    private fun Harness.bindIn(
        scope: CoroutineScope,
        callId: String = CALL,
        conversationId: String = CONVERSATION,
        declared: Boolean,
        isOutgoing: Boolean = false,
    ) = mesh.bind(
        scope, callId, "m", isOutgoing = isOutgoing, primaryUserId = "ada", iceServers = emptyList(),
        sendsAudio = true, sendsVideo = false, conversationId = conversationId, isGroupConversation = declared,
    )

    @Test
    fun `#23632 an incoming call rung as a group is a known group before its probe answers`() =
        runTest(UnconfinedTestDispatcher()) {
            val h = Harness(names = SilentProbe())
            h.bindIn(this, declared = true)

            assertThat(h.mesh.isKnownGroupConversation).isTrue()
            assertThat(h.mesh.isGroup).isFalse()
            h.mesh.teardown()
        }

    @Test
    fun `#23632 an outgoing call placed from a group is a known group before its probe answers`() =
        runTest(UnconfinedTestDispatcher()) {
            val h = Harness(names = SilentProbe())
            h.bindIn(this, declared = true, isOutgoing = true)

            assertThat(h.mesh.isKnownGroupConversation).isTrue()
            assertThat(h.mesh.isGroup).isFalse()
            h.mesh.teardown()
        }

    @Test
    fun `#23632 a probe that fails or answers no never unsays a declared group`() = runTest(UnconfinedTestDispatcher()) {
        val probe = SilentProbe()
        val h = Harness(names = probe)
        h.bindIn(this, declared = true)

        probe.pending.getValue(CONVERSATION).complete(false)

        assertThat(h.mesh.isKnownGroupConversation).isTrue()
        h.mesh.teardown()
    }

    @Test
    fun `#23632 a call without declaration waits for its probe, as before`() = runTest(UnconfinedTestDispatcher()) {
        val probe = SilentProbe()
        val h = Harness(names = probe)
        h.bindIn(this, declared = false)

        assertThat(h.mesh.isKnownGroupConversation).isFalse()
        probe.pending.getValue(CONVERSATION).complete(true)
        assertThat(h.mesh.isKnownGroupConversation).isTrue()
        h.mesh.teardown()
    }

    @Test
    fun `#23632 a call rung as direct and moved into a group conversation is re-evaluated`() =
        runTest(UnconfinedTestDispatcher()) {
            val probe = SilentProbe()
            val h = Harness(names = probe)
            h.bindIn(this, conversationId = "direct-1", declared = false)
            probe.pending.getValue("direct-1").complete(false)

            h.mesh.moveToConversation(CALL, "group-1")
            probe.pending.getValue("group-1").complete(true)

            assertThat(h.mesh.isKnownGroupConversation).isTrue()
            h.mesh.teardown()
        }

    @Test
    fun `#23632 the declaration dies with its call - the next undeclared call waits for its own probe`() =
        runTest(UnconfinedTestDispatcher()) {
            val h = Harness(names = SilentProbe())
            h.bindIn(this, callId = "call-1", conversationId = "group-1", declared = true)
            h.mesh.teardown()

            h.bindIn(this, callId = "call-2", conversationId = "direct-1", declared = false)

            assertThat(h.mesh.isKnownGroupConversation).isFalse()
            h.mesh.teardown()
        }
}

package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import me.meeshy.sdk.model.call.group.GroupCallDirectory
import org.junit.Test

/**
 * #23611 — un appel dans une conversation de GROUPE est un appel de groupe dès le départ, comme iOS
 * (`CallManager+GroupMesh.swift`, `isGroupMeshCall = groupMesh?.isGroupConversation(conversationId)`) : le maillage
 * retient la réponse de la sonde de la conversation, sans rien changer à la preuve de groupe ([GroupCallMesh.isGroup])
 * qui gouverne le routage et les chiens de garde. Une sonde d'un appel fini ne déteint jamais sur le suivant.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class GroupCallMeshKnownGroupTest {

    /** Une sonde qu'on fait répondre à la main, et qui ignore l'annulation comme une lecture de base en cours. */
    private class ProbedNames(private val groups: Set<String> = emptySet()) : GroupCallNameSource {
        val pending = HashMap<String, CompletableDeferred<Boolean>>()
        var manual = false
        override fun directoryFor(conversationId: String, callId: String): Flow<GroupCallDirectory> = emptyFlow()
        override suspend fun isGroupConversation(conversationId: String): Boolean {
            if (!manual) return conversationId in groups
            val answer = pending.getOrPut(conversationId) { CompletableDeferred() }
            return withContext(NonCancellable) { answer.await() }
        }
    }

    private fun Harness.bindIn(scope: CoroutineScope, callId: String = CALL, conversationId: String = CONVERSATION) =
        mesh.bind(
            scope, callId, "m", isOutgoing = false, primaryUserId = "ada", iceServers = emptyList(),
            sendsAudio = true, sendsVideo = false, conversationId = conversationId,
        )

    @Test
    fun `#23611 a call in a group conversation is known as a group before any third member proves it`() =
        runTest(UnconfinedTestDispatcher()) {
            val h = Harness(names = ProbedNames(groups = setOf(CONVERSATION)))
            h.bindIn(this)

            assertThat(h.mesh.isKnownGroupConversation).isTrue()
            assertThat(h.mesh.isGroup).isFalse()
            h.mesh.teardown()
        }

    @Test
    fun `#23611 a call in a direct conversation is not a known group`() = runTest(UnconfinedTestDispatcher()) {
        val h = Harness(names = ProbedNames())
        h.bindIn(this)

        assertThat(h.mesh.isKnownGroupConversation).isFalse()
        h.mesh.teardown()
    }

    @Test
    fun `#23611 a proven group is a known group, whatever its conversation`() = runTest(UnconfinedTestDispatcher()) {
        val h = Harness(names = ProbedNames())
        h.bind(this, isOutgoing = false)
        h.signal("offer", from = "alice")
        h.signal("offer", from = "bob", negotiationId = 4)

        assertThat(h.mesh.isKnownGroupConversation).isTrue()
        h.mesh.teardown()
    }

    @Test
    fun `#23611 the end of the call forgets the group, and the next call in a direct conversation is no group`() =
        runTest(UnconfinedTestDispatcher()) {
            val h = Harness(names = ProbedNames(groups = setOf(CONVERSATION)))
            h.bindIn(this)
            assertThat(h.mesh.isKnownGroupConversation).isTrue()

            h.mesh.teardown()
            assertThat(h.mesh.isKnownGroupConversation).isFalse()

            h.bindIn(this, callId = "call-2", conversationId = "direct-1")
            assertThat(h.mesh.isKnownGroupConversation).isFalse()
            h.mesh.teardown()
        }

    @Test
    fun `#23611 a probe of a finished call answering late never marks the next call as a group`() =
        runTest(UnconfinedTestDispatcher()) {
            val names = ProbedNames().apply { manual = true }
            val h = Harness(names = names)
            h.bindIn(this, callId = "call-1", conversationId = "group-1")
            h.mesh.teardown()
            h.bindIn(this, callId = "call-2", conversationId = "direct-1")

            names.pending.getValue("group-1").complete(true)
            names.pending.getValue("direct-1").complete(false)

            assertThat(h.mesh.isKnownGroupConversation).isFalse()
            h.mesh.teardown()
        }

    @Test
    fun `#23633 a call moved by the server stays a known group whatever the probes answer, late or not`() =
        runTest(UnconfinedTestDispatcher()) {
            val names = ProbedNames().apply { manual = true }
            val h = Harness(names = names)
            h.bindIn(this, conversationId = "group-1")
            h.mesh.moveToConversation(CALL, "direct-1")

            names.pending.getValue("group-1").complete(false)
            val afterTheProbeItLeft = h.mesh.isKnownGroupConversation
            names.pending.getValue("direct-1").complete(false)
            val afterItsOwnProbe = h.mesh.isKnownGroupConversation
            h.mesh.teardown()

            assertThat(afterTheProbeItLeft).isTrue()
            assertThat(afterItsOwnProbe).isTrue()
        }

    @Test
    fun `#23611 a call moved into a group conversation reads that conversation and becomes a known group`() =
        runTest(UnconfinedTestDispatcher()) {
            val h = Harness(names = ProbedNames(groups = setOf("group-1")))
            h.bindIn(this, conversationId = "direct-1")
            assertThat(h.mesh.isKnownGroupConversation).isFalse()

            h.mesh.moveToConversation(CALL, "group-1")

            assertThat(h.mesh.isKnownGroupConversation).isTrue()
            h.mesh.teardown()
        }

    @Test
    fun `#23611 before the probe answers, the call is not yet a known group`() = runTest(UnconfinedTestDispatcher()) {
        val names = ProbedNames().apply { manual = true }
        val h = Harness(names = names)
        h.bindIn(this)

        assertThat(h.mesh.isKnownGroupConversation).isFalse()
        names.pending.getValue(CONVERSATION).complete(true)
        assertThat(h.mesh.isKnownGroupConversation).isTrue()
        h.mesh.teardown()
    }
}

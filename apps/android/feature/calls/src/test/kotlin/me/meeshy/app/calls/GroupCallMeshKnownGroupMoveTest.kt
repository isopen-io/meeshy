package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import me.meeshy.sdk.model.call.group.GroupCallDirectory
import org.junit.Test

/**
 * #23611 — la sonde relancée par `moveToConversation` ne lit jamais deux fois les noms d'une même conversation :
 * la conversation où l'appel arrive est lue UNE fois, qu'une lecture fût déjà en cours ou non, et la preuve du groupe
 * qui suit ne la relit pas.
 *
 * #23633 — la conversation d'arrivée fait foi (iOS `isGroupMeshCall = groupMesh?.isGroupConversation(conversationId)`) :
 * un appel tenu pour un groupe par sa conversation, déclarée ou sondée, ne l'est plus une fois déplacé vers une
 * directe ; la sonde de la conversation d'arrivée le redit si c'est un groupe. La preuve par un tiers ([GroupCallMesh.isGroup])
 * ne dépend d'aucune conversation et survit au déplacement.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class GroupCallMeshKnownGroupMoveTest {

    private class CountingNames(private val groupConversations: Set<String>) : GroupCallNameSource {
        val reads = mutableListOf<Pair<String, String>>()
        private val directories = MutableSharedFlow<GroupCallDirectory>(replay = 0, extraBufferCapacity = 4)
        override fun directoryFor(conversationId: String, callId: String): Flow<GroupCallDirectory> {
            reads += conversationId to callId
            return directories
        }
        override suspend fun isGroupConversation(conversationId: String): Boolean = conversationId in groupConversations
    }

    /** Une sonde qui répond à la main et ignore l'annulation, comme une lecture de base déjà partie. */
    private class StubbornProbe : GroupCallNameSource {
        val pending = HashMap<String, CompletableDeferred<Boolean>>()
        override fun directoryFor(conversationId: String, callId: String): Flow<GroupCallDirectory> = emptyFlow()
        override suspend fun isGroupConversation(conversationId: String): Boolean {
            val answer = pending.getOrPut(conversationId) { CompletableDeferred() }
            return withContext(NonCancellable) { answer.await() }
        }
    }

    @Test
    fun `#23611 a call already reading its group moved into another group reads the new one once`() =
        runTest(UnconfinedTestDispatcher()) {
            val names = CountingNames(groupConversations = setOf(CONVERSATION, "group-1"))
            val h = Harness(names = names)
            h.bind(this, isOutgoing = false)
            assertThat(names.reads).containsExactly(CONVERSATION to CALL)

            h.mesh.moveToConversation(CALL, "group-1")

            assertThat(names.reads).containsExactly(CONVERSATION to CALL, "group-1" to CALL).inOrder()
            assertThat(h.mesh.isKnownGroupConversation).isTrue()
            h.mesh.teardown()
        }

    @Test
    fun `#23611 a call moved from a direct into a group conversation reads it once, and the proof does not read it again`() =
        runTest(UnconfinedTestDispatcher()) {
            val names = CountingNames(groupConversations = setOf("group-1"))
            val h = Harness(names = names)
            h.bind(this, isOutgoing = false)
            assertThat(names.reads).isEmpty()

            h.mesh.moveToConversation(CALL, "group-1")
            h.signal("offer", from = "alice")
            h.signal("offer", from = "bob", negotiationId = 4)

            assertThat(h.mesh.isGroup).isTrue()
            assertThat(names.reads).containsExactly("group-1" to CALL)
            h.mesh.teardown()
        }

    @Test
    fun `#23633 a call rung as a group and moved into a direct conversation is no longer a known group`() =
        runTest(UnconfinedTestDispatcher()) {
            val probe = SilentProbe()
            val h = Harness(names = probe)
            h.bindIn(this, conversationId = "group-1", declared = true)
            assertThat(h.mesh.isKnownGroupConversation).isTrue()

            h.mesh.moveToConversation(CALL, "direct-1")
            assertThat(h.mesh.isKnownGroupConversation).isFalse()

            probe.pending.getValue("direct-1").complete(false)
            assertThat(h.mesh.isKnownGroupConversation).isFalse()
            h.mesh.teardown()
        }

    @Test
    fun `#23633 a call probed as a group and moved into a direct conversation is no longer a known group`() =
        runTest(UnconfinedTestDispatcher()) {
            val h = Harness(names = CountingNames(groupConversations = setOf(CONVERSATION)))
            h.bind(this, isOutgoing = false)
            assertThat(h.mesh.isKnownGroupConversation).isTrue()

            h.mesh.moveToConversation(CALL, "direct-1")

            assertThat(h.mesh.isKnownGroupConversation).isFalse()
            assertThat(h.mesh.isGroup).isFalse()
            h.mesh.teardown()
        }

    @Test
    fun `#23633 a call rung as a group and moved into another group is a known group once its probe answers`() =
        runTest(UnconfinedTestDispatcher()) {
            val probe = SilentProbe()
            val h = Harness(names = probe)
            h.bindIn(this, conversationId = "group-1", declared = true)

            h.mesh.moveToConversation(CALL, "group-2")
            probe.pending.getValue("group-2").complete(true)

            assertThat(h.mesh.isKnownGroupConversation).isTrue()
            h.mesh.teardown()
        }

    @Test
    fun `#23633 a late yes from the probe of the group it left never makes a moved call a known group again`() =
        runTest(UnconfinedTestDispatcher()) {
            val probe = StubbornProbe()
            val h = Harness(names = probe)
            h.bindIn(this, conversationId = "group-1", declared = true)

            h.mesh.moveToConversation(CALL, "direct-1")
            probe.pending.getValue("group-1").complete(true)
            val afterTheLateYes = h.mesh.isKnownGroupConversation
            probe.pending.getValue("direct-1").complete(false)
            val afterItsOwnProbe = h.mesh.isKnownGroupConversation
            h.mesh.teardown()

            assertThat(afterTheLateYes).isFalse()
            assertThat(afterItsOwnProbe).isFalse()
        }

    @Test
    fun `#23633 a group proven by third members stays a group when its call moves into a direct conversation`() =
        runTest(UnconfinedTestDispatcher()) {
            val h = Harness(names = CountingNames(groupConversations = setOf(CONVERSATION)))
            h.bind(this, isOutgoing = false)
            h.signal("offer", from = "alice")
            h.signal("offer", from = "bob", negotiationId = 4)

            h.mesh.moveToConversation(CALL, "direct-1")

            assertThat(h.mesh.isGroup).isTrue()
            assertThat(h.mesh.isKnownGroupConversation).isTrue()
            h.mesh.teardown()
        }
}

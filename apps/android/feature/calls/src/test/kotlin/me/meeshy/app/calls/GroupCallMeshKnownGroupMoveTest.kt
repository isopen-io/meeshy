package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.group.GroupCallDirectory
import org.junit.Test

/**
 * #23611 — la sonde relancée par `moveToConversation` ne lit jamais deux fois les noms d'une même conversation :
 * la conversation où l'appel arrive est lue UNE fois, qu'une lecture fût déjà en cours ou non, et la preuve du groupe
 * qui suit ne la relit pas.
 *
 * #23633, #23728 — un appel que la passerelle rattache à une conversation (`call:conversation-changed`, dont le type
 * est `'group'` par contrat) est un groupe connu dès le mouvement, sans attendre la sonde (iOS `adoptCallConversation`
 * appelle `markGroupConversation` avant de changer de conversation : « l'appel ne cesse jamais d'être de groupe »).
 * La sonde court encore ; sa réponse négative ne dédit pas le mouvement. La preuve par un tiers ([GroupCallMesh.isGroup])
 * survit au déplacement.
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
    fun `#23633 a direct call moved by the server is a known group before its probe answers`() =
        runTest(UnconfinedTestDispatcher()) {
            val probe = SilentProbe()
            val h = Harness(names = probe)
            h.bindIn(this, conversationId = "direct-1", declared = false)
            probe.pending.getValue("direct-1").complete(false)
            assertThat(h.mesh.isKnownGroupConversation).isFalse()

            h.mesh.moveToConversation(CALL, "group-1")

            assertThat(h.mesh.isKnownGroupConversation).isTrue()
            assertThat(h.mesh.isGroup).isFalse()
            h.mesh.teardown()
        }

    @Test
    fun `#23633 a no from the probe of the conversation it arrived in never unsays the move`() =
        runTest(UnconfinedTestDispatcher()) {
            val probe = SilentProbe()
            val h = Harness(names = probe)
            h.bindIn(this, conversationId = "direct-1", declared = false)
            probe.pending.getValue("direct-1").complete(false)

            h.mesh.moveToConversation(CALL, "group-1")
            probe.pending.getValue("group-1").complete(false)

            assertThat(h.mesh.isKnownGroupConversation).isTrue()
            h.mesh.teardown()
        }

    @Test
    fun `#23633 a call rung as a group and moved into another group stays a known group through the whole probe`() =
        runTest(UnconfinedTestDispatcher()) {
            val probe = SilentProbe()
            val h = Harness(names = probe)
            h.bindIn(this, conversationId = "group-1", declared = true)

            h.mesh.moveToConversation(CALL, "group-2")
            assertThat(h.mesh.isKnownGroupConversation).isTrue()

            probe.pending.getValue("group-2").complete(true)
            assertThat(h.mesh.isKnownGroupConversation).isTrue()
            h.mesh.teardown()
        }

    @Test
    fun `#23633 a call probed as a group stays a known group when the server moves it, like iOS`() =
        runTest(UnconfinedTestDispatcher()) {
            val h = Harness(names = CountingNames(groupConversations = setOf(CONVERSATION)))
            h.bind(this, isOutgoing = false)
            assertThat(h.mesh.isKnownGroupConversation).isTrue()

            h.mesh.moveToConversation(CALL, "direct-1")

            assertThat(h.mesh.isKnownGroupConversation).isTrue()
            h.mesh.teardown()
        }

    @Test
    fun `#23633 a call moved by the server reads the names of the conversation it arrived in once, probe or not`() =
        runTest(UnconfinedTestDispatcher()) {
            val names = CountingNames(groupConversations = emptySet())
            val h = Harness(names = names)
            h.bind(this, isOutgoing = false)
            assertThat(names.reads).isEmpty()

            h.mesh.moveToConversation(CALL, "group-1")
            h.signal("offer", from = "alice")
            h.signal("offer", from = "bob", negotiationId = 4)

            assertThat(names.reads).containsExactly("group-1" to CALL)
            h.mesh.teardown()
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

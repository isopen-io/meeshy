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
}

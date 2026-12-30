package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.screen.KernelHomeChip
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.sdk.lock.ConversationUnlockSessionStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.InMemoryOpenAccount
import me.meeshy.sdk.lock.KernelConversations
import me.meeshy.sdk.lock.KernelDoor
import me.meeshy.sdk.lock.KernelOpening
import me.meeshy.sdk.model.ApiConversation
import org.junit.Test

/** #26785 — les chats que le Kernel range : ouverts sans leur code, pour une ouverture ; rendus protégés quand il disparaît. */
class KernelChatShelfTest {

    private val served = MutableStateFlow(true)
    private val locks = InMemoryConversationLockStore(served).apply {
        setMasterPin("123456")
        listOf("c1", "c2", "c3").forEach { setLock(it, "1111") }
        moveToKernel("c1")
        moveToKernel("c2")
    }
    private val session = ConversationUnlockSessionStore()
    private val door = KernelDoor()
    private val fetched = mutableListOf<String>()
    private val cache = mutableMapOf<String, ApiConversation>()
    private val server = mutableMapOf<String, ApiConversation>()
    private val finder = object : KernelChatFinder {
        override val readerId = "me"
        override suspend fun cached(conversationId: String) = cache[conversationId]
        override suspend fun fetch(conversationId: String) = server[conversationId].also { fetched += conversationId }
    }
    private val shelf = KernelChatShelf(locks, KernelConversations(locks, session), door, finder)

    private fun opens(id: String) = session.admits(id, locks.isLocked(id))

    private fun conversation(id: String, at: String) = ApiConversation(id = id, updatedAt = at, createdAt = at)

    @Test
    fun `opened from the list, the Kernel shows its chats`() {
        assertThat(shelf.opensOn).isEqualTo(KernelHomeChip.HOME)

        door.open(KernelOpening.Chats)
        shelf.presented()

        assertThat(shelf.opensOn).isEqualTo(KernelHomeChip.CHATS)
    }

    @Test
    fun `the asked chat is handed over once the Kernel is open, and opens without its own code`() {
        door.open(KernelOpening.Chat("c1"))
        shelf.presented()

        assertThat(shelf.handOver(KernelPhase.Loading)).isNull()
        assertThat(opens("c1")).isFalse()

        assertThat(shelf.handOver(KernelPhase.Open)).isEqualTo("c1")
        assertThat(opens("c1")).isTrue()
        assertThat(opens("c2")).isFalse()
        assertThat(shelf.handOver(KernelPhase.Open)).isNull()
        assertThat(door.awaited.value).isNull()
    }

    @Test
    fun `a Kernel left without its code opens nothing, and forgets the chat it was asked for`() {
        door.open(KernelOpening.Chat("c1"))
        shelf.presented()

        shelf.closed()

        assertThat(door.awaited.value).isNull()
        assertThat(shelf.handOver(KernelPhase.Open)).isNull()
        assertThat(opens("c1")).isFalse()
    }

    @Test
    fun `an erased or never created Kernel gives its chats back, each behind its own code`() {
        door.open(KernelOpening.Chat("c1"))
        shelf.presented()

        assertThat(shelf.handOver(KernelPhase.Intro)).isEqualTo("c1")

        assertThat(opens("c1")).isFalse()
        assertThat(locks.shelter.kernelIds).isEmpty()
        assertThat(locks.shelter.protectedIds).containsExactly("c1", "c2", "c3")
        assertThat(locks.verifyLock("c1", "1111")).isTrue()
    }

    @Test
    fun `a chat another account keeps is neither listed, nor opened, nor given back by this one's Kernel`() = runTest(UnconfinedTestDispatcher()) {
        val account = InMemoryOpenAccount("ada")
        val shared = InMemoryConversationLockStore(served, account = account).apply {
            setLock("c1", "1111")
            moveToKernel("c1")
        }
        account.id = "bob"
        val bobs = KernelChatShelf(shared, KernelConversations(shared, session), door, finder)
        val seen = mutableListOf<List<KernelChatRow>>()
        val reading = backgroundScope.launch { bobs.rows.toList(seen) }
        assertThat(seen.last()).isEmpty()

        door.open(KernelOpening.Chat("c1"))
        bobs.presented()
        assertThat(bobs.handOver(KernelPhase.Open)).isEqualTo("c1")
        assertThat(opens("c1")).isFalse()
        bobs.phaseRead(KernelPhase.Intro)

        account.id = "ada"
        assertThat(seen.last().map { it.id }).containsExactly("c1")
        assertThat(shared.shelter.kernelIds).containsExactly("c1")
        reading.cancel()
    }

    @Test
    fun `a Kernel that does not answer keeps its chats`() {
        listOf(KernelPhase.Loading, KernelPhase.Unavailable, KernelPhase.Open).forEach(shelf::phaseRead)

        assertThat(locks.shelter.kernelIds).containsExactly("c1", "c2")
    }

    @Test
    fun `a chat the Kernel does not keep is never opened from it`() {
        assertThat(shelf.admit("c3")).isFalse()
        assertThat(opens("c3")).isFalse()
    }

    @Test
    fun `taken out, a chat is protected again by its own code`() {
        shelf.admit("c1")

        assertThat(shelf.takeOut("c1")).isTrue()

        assertThat(opens("c1")).isFalse()
        assertThat(locks.shelter.protectedIds).contains("c1")
    }

    @Test
    fun `the cache answers first, the server only fills what is missing, and an unread chat keeps its row`() = runTest(UnconfinedTestDispatcher()) {
        cache["c1"] = conversation("c1", "2026-12-01T10:00:00.000Z")
        val seen = mutableListOf<List<KernelChatRow>>()
        val reading = backgroundScope.launch { shelf.rows.toList(seen) }

        assertThat(seen.first().map { it.id to (it.conversation != null) }).containsExactly("c1" to true, "c2" to false).inOrder()
        assertThat(fetched).containsExactly("c2")

        shelf.takeOut("c2")
        assertThat(seen.last().map { it.id }).containsExactly("c1")
        reading.cancel()
    }

    @Test
    fun `the most recent chat comes first`() {
        val rows = KernelChatShelf.rowsOf(
            setOf("c1", "c2", "gone"),
            listOf(conversation("c1", "2026-12-01T10:00:00.000Z"), conversation("c2", "2026-12-20T10:00:00.000Z"), conversation("other", "2026-12-21T10:00:00.000Z")),
            readerId = "me",
        )

        assertThat(rows.map { it.id }).containsExactly("c2", "c1", "gone").inOrder()
    }
}

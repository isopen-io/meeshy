package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.nameChanges
import me.meeshy.sdk.model.call.group.GroupCallTitle
import me.meeshy.sdk.model.security.InMemorySecureStore
import org.junit.Test

/** #26800 — ce qu'un appel dit de sa conversation, hors d'elle. */
class CallNamePrivacyTest {

    private val group = CallConfig(
        peerId = "", peerName = "Famille", isVideo = false, isOutgoing = true, conversationId = "ranged", isGroupConversation = true,
    )

    @Test
    fun `un groupe range que j appelle n a plus de nom, une personne garde le sien`() {
        val privacy = callNames(kernelLocks())
        assertThat(privacy.onScreen(group).peerName).isEqualTo(NEUTRAL)
        assertThat(privacy.onScreen(group.copy(isGroupConversation = false, peerName = "Alice")).peerName).isEqualTo("Alice")
        assertThat(privacy.onScreen(group.copy(conversationId = "coded")).peerName).isEqualTo("Famille")
    }

    @Test
    fun `un appel qui sonne nomme qui appelle, jamais le groupe d un chat a code`() {
        val privacy = callNames(kernelLocks())
        val ring = group.copy(peerId = "alice", isOutgoing = false, peerName = "Alice", groupTitle = "Famille")
        listOf("ranged", "coded").forEach { id ->
            val shown = privacy.onScreen(ring.copy(conversationId = id))
            assertThat(shown.peerName).isEqualTo("Alice")
            assertThat(shown.groupTitle).isNull()
        }
        assertThat(privacy.onScreen(ring.copy(conversationId = "open")).groupTitle).isEqualTo("Famille")
    }

    @Test
    fun `rejoindre l appel d un groupe range depuis son fil ne le nomme pas`() {
        val rejoined = group.copy(isOutgoing = false, groupTitle = "Famille")
        assertThat(callNames(kernelLocks()).onScreen(rejoined).peerName).isEqualTo(NEUTRAL)
    }

    @Test
    fun `une fois le premier correspondant parti, le groupe range reste sans nom et les personnes gardent le leur`() {
        val privacy = callNames(kernelLocks())
        assertThat(privacy.shown(GroupCallTitle.Group("Famille"), "ranged")).isEqualTo(GroupCallTitle.Group(NEUTRAL))
        assertThat(privacy.shown(GroupCallTitle.Group("Famille"), "coded")).isEqualTo(GroupCallTitle.Group("Famille"))
        val people = GroupCallTitle.Members(listOf("Alice", "Bob"), more = 0)
        assertThat(privacy.shown(people, "ranged")).isEqualTo(people)
    }

    @Test
    fun `hors de l application, un tete-a-tete range se tait aussi`() {
        val privacy = callNames(kernelLocks())
        assertThat(privacy.outsideApp("Alice", "ranged")).isEqualTo(NEUTRAL)
        assertThat(privacy.outsideApp("Alice", "coded")).isEqualTo("Alice")
        assertThat(privacy.outsideApp("Alice", "")).isEqualTo("Alice")
    }

    @Test
    fun `un coffre illisible tait tout hors de l application, et une entree abimee tait son chat partout`() {
        val sealed = InMemorySecureStore(unlistable = true, unreadableKeys = setOf("me.lock_ranged", "me.kernel_ranged"))
        val broken = callNames(InMemoryConversationLockStore(MutableStateFlow(true), sealed))
        assertThat(broken.onScreen(group).peerName).isEqualTo(NEUTRAL)
        assertThat(broken.outsideApp("Alice", "ranged")).isEqualTo(NEUTRAL)

        val lost = InMemorySecureStore(unlistable = true, unreadableKeys = setOf("me.lock_", "me.lock_x"))
        assertThat(callNames(InMemoryConversationLockStore(MutableStateFlow(true), lost)).outsideApp("Alice", "x")).isEqualTo(NEUTRAL)
    }
}

internal const val NEUTRAL = "Conversation protégée"

internal fun callNames(locks: ConversationLockStore) = CallNamePrivacy(locks, locks.nameChanges) { NEUTRAL }

/** « ranged » est dans le Kernel, « coded » porte seulement un code. */
internal fun kernelLocks(): ConversationLockStore = InMemoryConversationLockStore(MutableStateFlow(true)).apply {
    setMasterPin("123456")
    setLock("coded", "1111")
    setLock("ranged", "1111")
    check(moveToKernel("ranged"))
}

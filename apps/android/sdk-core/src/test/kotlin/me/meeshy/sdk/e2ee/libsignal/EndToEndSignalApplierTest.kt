package me.meeshy.sdk.e2ee.libsignal

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.test.runTest
import me.meeshy.core.e2ee.content.E2eeContent
import me.meeshy.core.e2ee.content.E2eeSignal
import me.meeshy.core.e2ee.content.E2eeSignalAction
import me.meeshy.core.e2ee.store.E2eePlaintextEntry
import me.meeshy.core.e2ee.store.E2eeReceivedSignal
import me.meeshy.core.e2ee.wire.E2eeSignalReceipt
import org.junit.Test

/** #14618 — un signal chiffré reçu s'applique une fois, pour qui en a le droit, et se règle (iOS `EndToEndSignalApplier`). */
class EndToEndSignalApplierTest {

    private class FakeSignaling(
        val signals: MutableList<E2eeReceivedSignal>,
        val entries: Map<String, E2eePlaintextEntry>,
    ) : EndToEndSignaling {
        val settled = mutableListOf<String>()
        val erased = mutableListOf<String>()

        /** Les messages dont le coffre RETIENT le clair : l'appareil du signal n'est ni leur auteur ni vérifié. */
        val withheld = mutableSetOf<String>()

        override suspend fun send(userId: String, conversationId: String, peerUserId: String, action: E2eeSignalAction) = E2eeSignalReceipt("s", 1)
        override suspend fun pending(userId: String) = signals.filterNot { it.signalId in settled }
        override suspend fun settle(userId: String, signalIds: Collection<String>) { settled += signalIds }
        override suspend fun eraseDeleted(userId: String, signal: E2eeReceivedSignal): Boolean {
            if (signal.target.orEmpty() in withheld) return false
            erased += signal.target.orEmpty()
            return true
        }
        override suspend fun rememberDeleted(userId: String, conversationId: String, messageId: String) = Unit
        override suspend fun plaintexts(userId: String, messageIds: Collection<String>) = entries.filterKeys { it in messageIds }
    }

    private class FakeStore(val broken: Boolean = false, present: Set<String> = setOf("m1", "hers", "mine")) : EndToEndSignalStore {
        val rows = MutableStateFlow(present)
        val writes = mutableListOf<String>()

        private fun write(line: String) {
            check(!broken) { "database locked" }
            writes += line
        }

        override suspend fun conversationOf(messageId: String): String? = "c1".takeIf { messageId in rows.value }
        override fun arrivals(messageIds: Set<String>) = rows.filter { known -> messageIds.any(known::contains) }.map { }
        override suspend fun markDeleted(messageId: String, conversationId: String, deletedAtIso: String) = write("delete $messageId")
        override suspend fun maskDeleted(messageId: String, conversationId: String, deletedAtIso: String) = write("mask $messageId")
        override suspend fun markViewOnceOpened(messageId: String, conversationId: String, openedBy: String): Boolean {
            write("opened $messageId by $openedBy")
            return messageId in rows.value
        }
        override suspend fun react(messageId: String, conversationId: String, emoji: String, adding: Boolean, userId: String): ReactionWrite {
            if (messageId !in rows.value) return ReactionWrite.NO_ROW
            write("react $messageId $emoji $adding $userId")
            return ReactionWrite.MOVED
        }
        override suspend fun pin(messageId: String, conversationId: String, pinnedAtIso: String?, pinnedBy: String?): Boolean {
            if (messageId !in rows.value) return false
            write("pin $messageId $pinnedBy")
            return true
        }
        override fun typing(conversationId: String, userId: String, active: Boolean) = write("typing $userId $active")
    }

    private fun received(id: String, action: E2eeSignalAction, from: String = "peer", sentAt: Long = NOW, storedAt: Long = NOW) =
        E2eeReceivedSignal(id, "c1", from, 1, E2eeSignal("c1", sentAt, null, null, action), storedAt)

    private fun message(author: String) = E2eePlaintextEntry.Readable(E2eeContent.compose("salut", null, null, "c1", null, 1L), author)

    /** Les contacts dont un changement d'identité n'est pas lu ; [unreadable] : le coffre ne se lit pas. */
    private class FakeStandings(val unsettled: MutableSet<String> = mutableSetOf(), val unreadable: Boolean = false) {
        val asked = mutableListOf<String>()

        fun isUnsettled(sender: String): Boolean {
            asked += sender
            return unreadable || sender in unsettled
        }
    }

    private class Rig(val signaling: FakeSignaling, val store: FakeStore, account: String?, val standings: FakeStandings) {
        val applier = EndToEndSignalApplier(
            signaling, store, { account }, emptyFlow(), emptyFlow(), CoroutineScope(Dispatchers.Unconfined),
            senderUnsettled = { _, sender -> standings.isUnsettled(sender) }, nowMillis = { NOW },
        )
    }

    private fun rig(
        vararg signals: E2eeReceivedSignal,
        entries: Map<String, E2eePlaintextEntry> = emptyMap(),
        store: FakeStore = FakeStore(),
        account: String? = "me",
        standings: FakeStandings = FakeStandings(),
    ) = Rig(FakeSignaling(signals.toMutableList(), entries), store, account, standings)

    @Test
    fun `a peer reaction and a pin reach their message, once`() = runTest {
        val rig = rig(
            received("s1", E2eeSignalAction.Reaction("m1", "❤️", removed = false)),
            received("s2", E2eeSignalAction.Pin("m1", pinned = true)),
            entries = mapOf("m1" to message("me")),
        )

        rig.applier.drain()
        rig.applier.drain()

        assertThat(rig.store.writes).containsExactly("react m1 ❤️ true peer", "pin m1 peer").inOrder()
        assertThat(rig.signaling.settled).containsExactly("s1", "s2")
    }

    @Test
    fun `only the author deletes for everyone`() = runTest {
        val rig = rig(
            received("s1", E2eeSignalAction.DeleteForEveryone("hers")),
            received("s2", E2eeSignalAction.DeleteForEveryone("mine")),
            entries = mapOf("hers" to message("peer"), "mine" to message("me")),
        )

        rig.applier.drain()

        assertThat(rig.store.writes).containsExactly("delete hers")
        assertThat(rig.signaling.erased).containsExactly("hers")
        assertThat(rig.signaling.settled).containsExactly("s1", "s2")
    }

    /** Parité iOS (`EndToEndSignalErasure`) : une clé remplacée ou un appareil ajouté non lus, et la suppression ne détruit rien. */
    @Test
    fun `a deletion from a contact whose identity change is unread masks the row and keeps the plaintext`() = runTest {
        val standings = FakeStandings(unsettled = mutableSetOf("peer"))
        val rig = rig(
            received("s1", E2eeSignalAction.DeleteForEveryone("hers")),
            received("s2", E2eeSignalAction.Pin("hers", pinned = true)),
            entries = mapOf("hers" to message("peer")), standings = standings,
        )

        rig.applier.drain()

        assertThat(rig.store.writes).containsExactly("mask hers")
        assertThat(rig.signaling.erased).isEmpty()
        assertThat(rig.signaling.settled).isEmpty()

        standings.unsettled.clear()
        rig.applier.drain()

        assertThat(rig.store.writes).containsExactly("mask hers", "delete hers", "pin hers peer").inOrder()
        assertThat(rig.signaling.erased).containsExactly("hers")
        assertThat(rig.signaling.settled).containsExactly("s1", "s2")
    }

    /** #24493 — aucune alerte à lire, mais le coffre retient : l'appareil du signal n'a pas écrit ce clair et n'est pas vérifié. */
    @Test
    fun `a deletion the vault withholds masks the row, keeps the signal and its followers, and erases once released`() = runTest {
        val rig = rig(
            received("s1", E2eeSignalAction.DeleteForEveryone("hers")),
            received("s2", E2eeSignalAction.Pin("hers", pinned = true)),
            entries = mapOf("hers" to message("peer")),
        )
        rig.signaling.withheld += "hers"

        rig.applier.drain()

        assertThat(rig.store.writes).containsExactly("mask hers")
        assertThat(rig.signaling.erased).isEmpty()
        assertThat(rig.signaling.settled).isEmpty()

        rig.signaling.withheld.clear()
        rig.applier.drain()

        assertThat(rig.store.writes).containsExactly("mask hers", "delete hers", "pin hers peer").inOrder()
        assertThat(rig.signaling.erased).containsExactly("hers")
        assertThat(rig.signaling.settled).containsExactly("s1", "s2")
    }

    /** Une suppression retenue n'observe pas l'arrivée d'une ligne : la masquer ne relance pas la boucle. */
    @Test
    fun `a withheld deletion does not wait for a row`() = runTest {
        val rig = rig(received("s1", E2eeSignalAction.DeleteForEveryone("hers")), entries = mapOf("hers" to message("peer")))
        rig.signaling.withheld += "hers"
        rig.applier.attach()

        rig.store.rows.value = setOf("hers", "another")

        assertThat(rig.store.writes).containsExactly("mask hers")
        rig.applier.detach()
    }

    @Test
    fun `a deletion from a contact with nothing unread erases the plaintext`() = runTest {
        val rig = rig(received("s1", E2eeSignalAction.DeleteForEveryone("hers")), entries = mapOf("hers" to message("peer")))

        rig.applier.drain()

        assertThat(rig.standings.asked).containsExactly("peer")
        assertThat(rig.store.writes).containsExactly("delete hers")
        assertThat(rig.signaling.erased).containsExactly("hers")
        assertThat(rig.signaling.settled).containsExactly("s1")
    }

    @Test
    fun `a deletion from one of my own devices is never held back, whatever the case of my account`() = runTest {
        val standings = FakeStandings(unsettled = mutableSetOf("ME", "me"), unreadable = true)
        val rig = rig(
            received("s1", E2eeSignalAction.DeleteForEveryone("mine"), from = "ME"),
            entries = mapOf("mine" to message("me")), standings = standings,
        )

        rig.applier.drain()

        assertThat(standings.asked).isEmpty()
        assertThat(rig.store.writes).containsExactly("delete mine")
        assertThat(rig.signaling.erased).containsExactly("mine")
        assertThat(rig.signaling.settled).containsExactly("s1")
    }

    @Test
    fun `a vault that cannot say whether the contact changed keeps the plaintext`() = runTest {
        val rig = rig(
            received("s1", E2eeSignalAction.DeleteForEveryone("hers")),
            entries = mapOf("hers" to message("peer")), standings = FakeStandings(unreadable = true),
        )

        rig.applier.drain()

        assertThat(rig.store.writes).containsExactly("mask hers")
        assertThat(rig.signaling.erased).isEmpty()
        assertThat(rig.signaling.settled).isEmpty()
    }

    /** Passé la rétention, le signal se règle sur la ligne masquée : le clair n'a jamais été détruit sur la parole d'une identité non lue. */
    @Test
    fun `a held deletion is settled after thirty days without ever erasing`() = runTest {
        val rig = rig(
            received("s1", E2eeSignalAction.DeleteForEveryone("hers"), storedAt = NOW - EndToEndSignalApplier.AWAIT_LIMIT_MILLIS - 1),
            entries = mapOf("hers" to message("peer")), standings = FakeStandings(unsettled = mutableSetOf("peer")),
        )

        rig.applier.drain()

        assertThat(rig.store.writes).containsExactly("mask hers")
        assertThat(rig.signaling.erased).isEmpty()
        assertThat(rig.signaling.settled).containsExactly("s1")
    }

    @Test
    fun `a signal ahead of its message waits, thirty days at most`() = runTest {
        val love = E2eeSignalAction.Reaction("later", "❤️", removed = false)
        val rig = rig(received("fresh", love), received("old", love, storedAt = NOW - EndToEndSignalApplier.AWAIT_LIMIT_MILLIS - 1))

        rig.applier.drain()

        assertThat(rig.store.writes).isEmpty()
        assertThat(rig.signaling.settled).containsExactly("old")
    }

    /** Le message et sa réaction reviennent ensemble du rattrapage, avant que le fil ne charge la ligne : rien ne se perd. */
    @Test
    fun `gestures that outrun the row of their message apply in order when it arrives`() = runTest {
        val rig = rig(
            received("s1", E2eeSignalAction.Reaction("m1", "❤️", removed = false)),
            received("s2", E2eeSignalAction.Reaction("m1", "❤️", removed = true)),
            received("s3", E2eeSignalAction.Pin("m1", pinned = true)),
            entries = mapOf("m1" to message("me")), store = FakeStore(present = emptySet()),
        )
        rig.applier.attach()
        assertThat(rig.store.writes).isEmpty()
        assertThat(rig.signaling.settled).isEmpty()

        rig.store.rows.value = setOf("m1")

        assertThat(rig.store.writes).containsExactly("react m1 ❤️ true peer", "react m1 ❤️ false peer", "pin m1 peer").inOrder()
        assertThat(rig.signaling.settled).containsExactly("s1", "s2", "s3")
        rig.applier.detach()
    }

    @Test
    fun `a database that refuses keeps the signal waiting`() = runTest {
        val rig = rig(
            received("s1", E2eeSignalAction.Pin("m1", pinned = true)),
            entries = mapOf("m1" to message("me")), store = FakeStore(broken = true),
        )

        rig.applier.drain()

        assertThat(rig.signaling.settled).isEmpty()
    }

    @Test
    fun `a fresh typing shows, a stale one is settled in silence`() = runTest {
        val rig = rig(
            received("now", E2eeSignalAction.Typing(active = true)),
            received("stale", E2eeSignalAction.Typing(active = true), sentAt = NOW - EndToEndSignalApplier.TYPING_FRESHNESS_MILLIS - 1),
            received("future", E2eeSignalAction.Typing(active = true), sentAt = NOW + 86_400_000L),
        )

        rig.applier.drain()

        assertThat(rig.store.writes).containsExactly("typing peer true")
        assertThat(rig.signaling.settled).containsExactly("now", "stale", "future")
    }

    @Test
    fun `nothing moves without a session`() = runTest {
        val rig = rig(received("s1", E2eeSignalAction.Typing(active = true)), account = null)

        rig.applier.drain()

        assertThat(rig.store.writes).isEmpty()
        assertThat(rig.signaling.settled).isEmpty()
    }

    private companion object {
        const val NOW = 1_797_000_000_000L
    }
}

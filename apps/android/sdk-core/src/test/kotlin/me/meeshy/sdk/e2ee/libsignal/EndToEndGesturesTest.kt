package me.meeshy.sdk.e2ee.libsignal

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import me.meeshy.core.e2ee.content.E2eeSignalAction
import me.meeshy.core.e2ee.signal.E2eeDeletionIntent
import me.meeshy.core.e2ee.store.E2eePlaintextEntry
import me.meeshy.core.e2ee.store.E2eeReceivedSignal
import me.meeshy.core.e2ee.wire.E2eeSignalReceipt
import me.meeshy.sdk.model.ApiMessage
import org.junit.Test

/** #14618 — réagir, épingler, supprimer et écrire dans un tête-à-tête chiffré partent en signaux, ou se reprennent. */
class EndToEndGesturesTest {

    private class FakeSignaling(val offline: Boolean, val network: CompletableDeferred<Unit>) : EndToEndSignaling {
        val sent = mutableListOf<E2eeSignalAction>()
        val remembered = mutableListOf<String>()

        override suspend fun send(userId: String, conversationId: String, peerUserId: String, action: E2eeSignalAction): E2eeSignalReceipt {
            network.await()
            check(!offline) { "no network" }
            sent += action
            return E2eeSignalReceipt("s", 1)
        }
        override suspend fun pending(userId: String): List<E2eeReceivedSignal> = emptyList()
        override suspend fun settle(userId: String, signalIds: Collection<String>) = Unit
        override suspend fun eraseDeleted(userId: String, signal: E2eeReceivedSignal) = Unit
        override suspend fun rememberDeleted(userId: String, conversationId: String, messageId: String) { remembered += messageId }
        override suspend fun plaintexts(userId: String, messageIds: Collection<String>): Map<String, E2eePlaintextEntry> = emptyMap()
    }

    private class FakeStore(val row: ApiMessage?, val reaction: ReactionWrite) : EndToEndGestureStore {
        val writes = mutableListOf<String>()

        override suspend fun acknowledged(messageId: String) = row
        override suspend fun hideAwaitingConfirmation(messageId: String, deletedAtIso: String) { writes += "hide $messageId" }
        override suspend fun restore(snapshot: ApiMessage) { writes += "restore ${snapshot.id}" }
        override suspend fun giveBack(messageId: String) { writes += "give back $messageId" }
        override suspend fun conversationOf(messageId: String): String? = null
        override fun arrivals(messageIds: Set<String>) = emptyFlow<Unit>()
        override suspend fun markDeleted(messageId: String, conversationId: String, deletedAtIso: String) { writes += "delete $messageId" }
        override suspend fun markViewOnceOpened(messageId: String, conversationId: String, openedBy: String): Boolean = writes.add("open $messageId")
        override suspend fun react(messageId: String, conversationId: String, emoji: String, adding: Boolean, userId: String): ReactionWrite {
            writes += "react $messageId $adding"
            return reaction
        }
        override suspend fun pin(messageId: String, conversationId: String, pinnedAtIso: String?, pinnedBy: String?): Boolean =
            writes.add("pin $messageId ${pinnedAtIso != null}")
        override fun typing(conversationId: String, userId: String, active: Boolean) = Unit
    }

    /** Le journal des suppressions en cours ; [trace] reçoit ses écritures quand un témoin lit leur ordre parmi celles de la ligne. */
    private class FakeJournal(left: List<E2eeDeletionIntent>, val sealed: Boolean, val trace: MutableList<String>?) : EndToEndDeletionJournal {
        val intents = left.toMutableList()

        override suspend fun pendingDeletions(userId: String): List<E2eeDeletionIntent> = intents.toList()
        override suspend fun rememberDeletion(userId: String, intent: E2eeDeletionIntent) {
            check(!sealed) { "vault locked" }
            intents += intent
            trace?.add("intend ${intent.messageId}")
        }
        override suspend fun forgetDeletion(userId: String, messageId: String) {
            intents.removeAll { it.messageId == messageId }
            trace?.add("forget $messageId")
        }
    }

    private class Rig(
        offline: Boolean = false,
        row: ApiMessage? = ApiMessage(id = "served", conversationId = "c1", content = "[Encrypted]"),
        reaction: ReactionWrite = ReactionWrite.MOVED,
        val network: CompletableDeferred<Unit> = CompletableDeferred(Unit),
        left: List<E2eeDeletionIntent> = emptyList(),
        sealedVault: Boolean = false,
        traced: Boolean = false,
    ) {
        val signaling = FakeSignaling(offline, network)
        val store = FakeStore(row, reaction)
        val journal = FakeJournal(left, sealedVault, store.writes.takeIf { traced })
        val gestures =
            EndToEndGestures(signaling, store, { "me" }, CoroutineScope(Dispatchers.Unconfined), nowMillis = { NOW }, journal = journal)

        suspend fun perform(gesture: EndToEndGesture): Boolean = gestures.perform("c1", "peer", gesture).await()
    }

    @Test
    fun `a reaction shows at once and names the served message`() = runTest {
        val rig = Rig()

        assertThat(rig.perform(EndToEndGesture.React("cid_1", "❤️", adding = true))).isTrue()

        assertThat(rig.store.writes).containsExactly("react served true")
        assertThat(rig.signaling.sent).containsExactly(E2eeSignalAction.Reaction("served", "❤️", removed = false))
    }

    @Test
    fun `without network every gesture is taken back`() = runTest {
        val rig = Rig(offline = true)

        assertThat(rig.perform(EndToEndGesture.React("m", "❤️", adding = true))).isFalse()
        assertThat(rig.perform(EndToEndGesture.Pin("m", pinned = true))).isFalse()
        assertThat(rig.perform(EndToEndGesture.DeleteForEveryone("m"))).isFalse()

        assertThat(rig.store.writes).containsExactly(
            "react served true", "react served false", "pin served true", "pin served false", "hide served", "restore served",
        ).inOrder()
    }

    @Test
    fun `the plaintext of a deleted message leaves only once the signal is accepted`() = runTest {
        val rig = Rig()

        assertThat(rig.perform(EndToEndGesture.DeleteForEveryone("m"))).isTrue()

        assertThat(rig.store.writes).containsExactly("hide served", "delete served").inOrder()
        assertThat(rig.signaling.remembered).containsExactly("served")
    }

    @Test
    fun `leaving the screen during the sending never leaves a gesture half done`() = runTest {
        val rig = Rig(network = CompletableDeferred())
        val screen = launch(Dispatchers.Unconfined) { rig.perform(EndToEndGesture.DeleteForEveryone("m")) }
        assertThat(rig.store.writes).containsExactly("hide served")

        screen.cancel()
        rig.network.complete(Unit)

        assertThat(rig.signaling.sent).containsExactly(E2eeSignalAction.DeleteForEveryone("served"))
        assertThat(rig.store.writes).containsExactly("hide served", "delete served").inOrder()
    }

    @Test
    fun `a refused reaction that was already mine stays`() = runTest {
        val rig = Rig(offline = true, reaction = ReactionWrite.UNCHANGED)

        assertThat(rig.perform(EndToEndGesture.React("m", "❤️", adding = true))).isFalse()

        assertThat(rig.store.writes).containsExactly("react served true")
    }

    @Test
    fun `an opened view-once message stays opened even when the signal is refused`() = runTest {
        val rig = Rig(offline = true)

        assertThat(rig.perform(EndToEndGesture.ViewOnceOpened("m"))).isFalse()

        assertThat(rig.store.writes).containsExactly("open served")
    }

    @Test
    fun `a message the gateway has not acknowledged cannot be targeted`() = runTest {
        val rig = Rig(row = null)

        assertThat(rig.perform(EndToEndGesture.Pin("cid_1", pinned = true))).isFalse()

        assertThat(rig.signaling.sent).isEmpty()
        assertThat(rig.store.writes).isEmpty()
    }

    // #24343 — l'app tuée entre le masquage et l'envoi : l'intention est au coffre, et se rejoue.

    private fun left(requestedAt: Long = NOW - 60_000L) = E2eeDeletionIntent("m1", "c1", "peer", requestedAt)

    @Test
    fun `a deletion writes its intent before the bubble is hidden, and forgets it once accepted`() = runTest {
        val rig = Rig(traced = true)

        assertThat(rig.perform(EndToEndGesture.DeleteForEveryone("m"))).isTrue()

        assertThat(rig.store.writes).containsExactly("intend served", "hide served", "delete served", "forget served").inOrder()
        assertThat(rig.journal.intents).isEmpty()
    }

    @Test
    fun `the intent of a deletion being sent is in the vault, with its conversation and its peer`() = runTest {
        val rig = Rig(network = CompletableDeferred())
        val screen = launch(Dispatchers.Unconfined) { rig.perform(EndToEndGesture.DeleteForEveryone("m")) }

        assertThat(rig.journal.intents).containsExactly(E2eeDeletionIntent("served", "c1", "peer", NOW))

        rig.network.complete(Unit)
        screen.join()
    }

    @Test
    fun `a deletion the network refuses is given back and its intent forgotten`() = runTest {
        val rig = Rig(offline = true, traced = true)

        assertThat(rig.perform(EndToEndGesture.DeleteForEveryone("m"))).isFalse()

        assertThat(rig.store.writes).containsExactly("intend served", "hide served", "restore served", "forget served").inOrder()
    }

    @Test
    fun `a deletion whose intent cannot be written hides nothing and sends nothing`() = runTest {
        val rig = Rig(sealedVault = true)

        assertThat(rig.perform(EndToEndGesture.DeleteForEveryone("m"))).isFalse()

        assertThat(rig.store.writes).isEmpty()
        assertThat(rig.signaling.sent).isEmpty()
    }

    @Test
    fun `a deletion left by a killed process is sent at the next launch, then its plaintext leaves`() = runTest {
        val rig = Rig(left = listOf(left()), traced = true)

        rig.gestures.resumeDeletions()

        assertThat(rig.signaling.sent).containsExactly(E2eeSignalAction.DeleteForEveryone("m1"))
        assertThat(rig.signaling.remembered).containsExactly("m1")
        assertThat(rig.store.writes).containsExactly("delete m1", "forget m1").inOrder()
        assertThat(rig.journal.intents).isEmpty()
    }

    @Test
    fun `a replayed deletion that still cannot leave keeps its intent and its bubble hidden`() = runTest {
        val rig = Rig(offline = true, left = listOf(left()), traced = true)

        rig.gestures.resumeDeletions()

        assertThat(rig.store.writes).isEmpty()
        assertThat(rig.journal.intents).containsExactly(left())
    }

    @Test
    fun `a deletion that could not leave for thirty days gives the bubble back`() = runTest {
        val old = left(requestedAt = NOW - 31L * 86_400_000L)
        val rig = Rig(offline = true, left = listOf(old), traced = true)

        rig.gestures.resumeDeletions()

        assertThat(rig.store.writes).containsExactly("give back m1", "forget m1").inOrder()
        assertThat(rig.signaling.remembered).isEmpty()
    }

    @Test
    fun `a deletion being sent is not replayed beside itself`() = runTest {
        val rig = Rig(network = CompletableDeferred())
        val screen = launch(Dispatchers.Unconfined) { rig.perform(EndToEndGesture.DeleteForEveryone("m")) }

        rig.gestures.resumeDeletions()
        rig.network.complete(Unit)
        screen.join()

        assertThat(rig.signaling.sent).containsExactly(E2eeSignalAction.DeleteForEveryone("served"))
    }

    private companion object {
        const val NOW = 1_797_000_000_000L
    }
}

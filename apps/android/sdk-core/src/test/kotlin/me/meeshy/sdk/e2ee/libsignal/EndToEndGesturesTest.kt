package me.meeshy.sdk.e2ee.libsignal

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import me.meeshy.core.e2ee.content.E2eeSignalAction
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

    private class Rig(
        offline: Boolean = false,
        row: ApiMessage? = ApiMessage(id = "served", conversationId = "c1", content = "[Encrypted]"),
        reaction: ReactionWrite = ReactionWrite.MOVED,
        val network: CompletableDeferred<Unit> = CompletableDeferred(Unit),
    ) {
        val signaling = FakeSignaling(offline, network)
        val store = FakeStore(row, reaction)
        val gestures = EndToEndGestures(signaling, store, { "me" }, CoroutineScope(Dispatchers.Unconfined), nowMillis = { 1_797_000_000_000L })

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
}

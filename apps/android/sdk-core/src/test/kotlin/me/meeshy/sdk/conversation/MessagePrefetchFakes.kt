package me.meeshy.sdk.conversation

import kotlinx.coroutines.CompletableDeferred
import me.meeshy.sdk.model.chat.HeldMessageWindow
import me.meeshy.sdk.model.chat.PrefetchCandidate

internal fun candidate(id: String, last: String = "m-$id") = PrefetchCandidate(id, last, 1_000L)

internal class FakePrefetchReader(
    private val failing: Set<String> = emptySet(),
    var gate: CompletableDeferred<Unit>? = null,
    private val onRead: (String) -> Unit = {},
) : MessagePrefetchReader {
    val requested = mutableListOf<String>()
    var concurrent = 0
    var maxConcurrent = 0

    override suspend fun preload(conversationId: String) {
        requested += conversationId
        concurrent++
        maxConcurrent = maxOf(maxConcurrent, concurrent)
        try {
            gate?.await()
        } finally {
            concurrent--
        }
        if (conversationId in failing) throw MessageSyncException("hors ligne")
        onRead(conversationId)
    }
}

/** Ce que Room tient de chaque fil ; [hold] y range une fenêtre, comme le fait la lecture d'ouverture. */
internal class FakePrefetchStore(held: Map<String, HeldMessageWindow> = emptyMap()) : MessagePrefetchStore {
    private val held = held.toMutableMap()

    fun hold(conversationId: String, window: HeldMessageWindow) {
        held[conversationId] = window
    }

    override suspend fun heldWindow(conversationId: String, limit: Int) = held[conversationId] ?: HeldMessageWindow.EMPTY
}

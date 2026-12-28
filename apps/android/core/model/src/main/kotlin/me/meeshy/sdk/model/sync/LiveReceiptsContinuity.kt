package me.meeshy.sdk.model.sync

import me.meeshy.sdk.model.ApiMessage

/**
 * #19049 — when a thread may send its validator under `live-receipts` (`@meeshy/shared/types/live-receipts`).
 *
 * Under that capability the gateway validates the message window WITHOUT its receipt counters (`deliveredCount`,
 * `readCount`, `recipientCount`, `deliveredToAllAt`, `readByAllAt`): a receipt alone gives a 304, and a 304 says nothing
 * of them — the socket keeps them (`read-status:updated`). That holds only while the socket hears every receipt. A thread
 * may therefore send `If-None-Match` only once it was read IN FULL (a 200, which carries the counters) during the current
 * connection: every (re)connection — what the socket said while away is lost — makes each thread read in full once
 * more, and a thread never read in full in this process reads in full. A full read whose request left before a
 * reconnection does not count for the new connection.
 *
 * The gateway sometimes sums up a batch by its LAST message alone (« delivered » at once, more than 200 read): the older
 * messages of the batch keep their counts, and a 304 would freeze them. The summaries heard since a thread's last full read
 * are therefore kept ([heardSince]); [ReceiptMark.proves] says when they show that a held count is behind.
 *
 * What it holds is bounded by the threads heard or read in full during the current connection, [MARKS] summaries each.
 */
class LiveReceiptsContinuity {
    private data class Heard(val mark: ReceiptMark, val order: Long)

    private val lock = Any()
    private var connections = 0L
    private var readInFullSince: Set<String> = emptySet()
    private var heardCount = 0L
    private val heard = mutableMapOf<String, LinkedHashMap<String, Heard>>()

    /** The socket connected — the first time or again. */
    fun connected() = synchronized(lock) {
        connections += 1
        readInFullSince = emptySet()
        heard.clear()
    }

    /** A summary arrived: [mark] is what it says of the one message it describes. */
    fun heard(threadId: String, mark: ReceiptMark) = synchronized(lock) {
        val marks = heard.getOrPut(threadId) { LinkedHashMap() }
        heardCount += 1
        val known = marks.remove(mark.messageId)?.mark
        marks[mark.messageId] = Heard(known?.let(mark::atLeast) ?: mark, heardCount)
        if (marks.size > MARKS) marks.remove(marks.keys.first())
        Unit
    }

    fun heardSince(threadId: String): List<ReceiptMark> = synchronized(lock) { heard[threadId]?.values?.map { it.mark }.orEmpty() }

    /** Where the summaries stand, read BEFORE a request: its page answers for those, never for one heard meanwhile. */
    fun heardUpTo(): Long = synchronized(lock) { heardCount }

    /** The connection a revalidation reads BEFORE its request, and hands back to [readInFull] after its 200. */
    fun epoch(): Long = synchronized(lock) { connections }

    fun mayRevalidateConditionally(threadId: String): Boolean = synchronized(lock) { threadId in readInFullSince }

    fun readInFull(threadId: String, epoch: Long, heardUpTo: Long = Long.MAX_VALUE) = synchronized(lock) {
        if (epoch != connections) return@synchronized
        readInFullSince = readInFullSince + threadId
        heard[threadId]?.let { marks ->
            marks.values.removeAll { it.order <= heardUpTo }
            if (marks.isEmpty()) heard.remove(threadId)
        }
    }

    private companion object {
        /** The recent window holds 20 messages: a mark about a message beyond it proves nothing the window could repair. */
        const val MARKS = 50
    }
}

/** What a receipt summary, heard by [reader], said of ONE message. */
data class ReceiptMark(val messageId: String, val reader: String, val deliveredCount: Int, val readCount: Int) {

    fun atLeast(other: ReceiptMark): ReceiptMark =
        copy(deliveredCount = maxOf(deliveredCount, other.deliveredCount), readCount = maxOf(readCount, other.readCount))

    /**
     * [older], written by [reader], counts fewer receipts than this mark proves: whoever received or read [described]
     * received or read it too. When someone else wrote [described], [reader] may be one of its receipts, never one of
     * [older]'s.
     */
    fun proves(described: ApiMessage, older: ApiMessage): Boolean {
        if (described.id != messageId || !older.isWrittenByReader()) return false
        val self = if (described.isWrittenByReader()) 0 else 1
        return older.readCount < readCount - self || older.deliveredCount < deliveredCount - self
    }

    private fun ApiMessage.isWrittenByReader(): Boolean = (sender?.resolvedUserId ?: senderId) == reader
}

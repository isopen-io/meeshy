package me.meeshy.sdk.conversation

import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.outbox.DeletionReadBack

/** What a targeted read of one message by its id proved ([MessageHistoryReader.readBack], #19047). */
internal sealed interface MessageReadBack {
    /** The gateway served the message — [message], as served — and it was merged into Room. */
    data class Served(val message: ApiMessage) : MessageReadBack

    /**
     * The gateway answered without serving it: the message is not served to this reader — which proves nothing of its
     * deletion (a live message under the reader's history floor, #22313, ADR-038: « no longer served is not deleted »).
     */
    data object Absent : MessageReadBack

    /** The read failed, was refused, or its account closed meanwhile: nothing is proved. */
    data object Unknown : MessageReadBack
}

/** What the read proved, in the terms of the refused deletion's rule (`RefusedDeletionSettlement`, `:core:model`, #22341). */
internal val MessageReadBack.deletionReadBack: DeletionReadBack
    get() = when (this) {
        is MessageReadBack.Served -> if (message.deletedAt == null) DeletionReadBack.SERVED_ALIVE else DeletionReadBack.SERVED_DELETED
        MessageReadBack.Absent -> DeletionReadBack.ABSENT
        MessageReadBack.Unknown -> DeletionReadBack.UNKNOWN
    }

package me.meeshy.sdk.outbox

import me.meeshy.core.database.entity.OutboxEntity

/**
 * Audit F1 (#18909) — a terminal row whose effect is NOT yet undone on this device stays in the queue, even past its window:
 * it is still the only trace of what is left to settle (a refused deletion whose settlement is not marked, whose message may
 * be alive on the server yet « deleted » here).
 *
 * The hold belongs to the QUEUE, never to one of its callers: both collectors ask it — the boot recovery's
 * ([OutboxRepository.purgeDiscardableTerminalRows], ten minutes) and the daily retention pass's
 * ([OutboxRepository.collectExhausted], seven days). Held by the boot recovery alone, the row left with the daily pass from
 * its eighth day, and the replay never saw it again (audit 3, constat 2).
 */
public fun interface OutboxTerminalHold {
    public suspend fun holds(row: OutboxEntity, nowMs: Long): Boolean

    public companion object {
        /** Nothing held (tests, previews): every terminal row leaves once its window has passed. */
        public val None: OutboxTerminalHold = OutboxTerminalHold { _, _ -> false }
    }
}

package me.meeshy.sdk.model.syncpill

import me.meeshy.sdk.model.connection.SyncPillEntry
import me.meeshy.sdk.model.game.GameActAdvanceWatch

private data class GameActPillItem(val id: String, val label: String, val expiresAtMs: Long)

/**
 * L'ACTE DU JEU DANS LA PASTILLE (#25340, miroir d'iOS #25336) : une seule avance à la fois, le temps de se lire
 * ([VISIBLE_MS], celui de l'ancienne capsule), jamais rejouée — seule une NOUVELLE avance la rappelle.
 */
class GameActPillAnnouncements private constructor(
    private val item: GameActPillItem?,
    private val seen: Set<String>,
) {
    constructor() : this(null, emptySet())

    fun announce(id: String, label: String, nowMs: Long): GameActPillAnnouncements =
        if (id in seen || label.isBlank()) {
            this
        } else {
            GameActPillAnnouncements(GameActPillItem(id, label, nowMs + VISIBLE_MS), (seen + id).toList().takeLast(SEEN_LIMIT).toSet())
        }

    fun expire(nowMs: Long): GameActPillAnnouncements =
        if (item == null || item.expiresAtMs > nowMs) this else GameActPillAnnouncements(null, seen)

    fun nextExpiryMs(): Long? = item?.expiresAtMs

    fun entries(): List<SyncPillEntry> =
        listOfNotNull(item?.let { SyncPillEntry.forAnnouncement(it.id, it.label, SyncPillGlyph.GAME) })

    override fun equals(other: Any?): Boolean = other is GameActPillAnnouncements && other.item == item && other.seen == seen

    override fun hashCode(): Int = 31 * (item?.hashCode() ?: 0) + seen.hashCode()

    companion object {
        const val VISIBLE_MS: Long = GameActAdvanceWatch.SHOWN_MILLIS

        private const val SEEN_LIMIT = 16
    }
}

package me.meeshy.sdk.model.syncpill

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.connection.ConnectionPill
import me.meeshy.sdk.model.connection.SyncPillEntry
import me.meeshy.sdk.model.sync.OutboxNavigationSource
import me.meeshy.sdk.model.sync.OutboxUiIcon
import me.meeshy.sdk.model.sync.OutboxUiItem
import me.meeshy.sdk.model.sync.OutboxUiKind
import me.meeshy.sdk.model.sync.OutboxUiStatus
import org.junit.Test

/** #25340 — miroir d'iOS `SyncPillCategory` / `SyncPillPreferences` / `SyncPillFilter` (#25336). */
class SyncPillFilterTest {

    private fun operation(id: String, status: OutboxUiStatus = OutboxUiStatus.PENDING) =
        SyncPillEntry.forOperation(OutboxUiItem(id, OutboxUiKind.MESSAGE, null, OutboxUiIcon.TEXT, 0, OutboxNavigationSource.Unknown, status, 0))

    private fun announcement(id: String, glyph: SyncPillGlyph) = SyncPillEntry.forAnnouncement(id, "label $id", glyph)

    private val everything = SyncPillPreferences.DEFAULTS.copy(typingInGroups = true, typingInCommunities = true)

    @Test
    fun `the defaults announce typing in the inbox only, and show every other family`() {
        val defaults = SyncPillPreferences.DEFAULTS

        assertThat(defaults.showsTyping(SyncPillTypingDestination.DIRECT)).isTrue()
        assertThat(defaults.showsTyping(SyncPillTypingDestination.GROUP)).isFalse()
        assertThat(defaults.showsTyping(SyncPillTypingDestination.COMMUNITY)).isFalse()
        SyncPillCategory.entries.forEach { assertThat(defaults.shows(it)).isTrue() }
    }

    @Test
    fun `a failed send and a safety alert can never be silenced`() {
        val silent = SyncPillPreferences(
            showsConnection = false, showsOutbox = false, showsCloseOnes = false, showsGame = false,
            typingInDirect = false, typingInGroups = false, typingInCommunities = false,
        )

        assertThat(SyncPillCategory.OUTBOX_FAILURE.isSilenceable).isFalse()
        assertThat(SyncPillCategory.SAFETY.isSilenceable).isFalse()
        assertThat(silent.shows(SyncPillCategory.OUTBOX_FAILURE)).isTrue()
        assertThat(silent.shows(SyncPillCategory.SAFETY)).isTrue()
        assertThat(silent.shows(SyncPillCategory.TYPING)).isFalse()
    }

    @Test
    fun `the destination of a conversation is read from its type, an unknown type reads as a group`() {
        assertThat(SyncPillTypingDestination.of("direct")).isEqualTo(SyncPillTypingDestination.DIRECT)
        assertThat(SyncPillTypingDestination.of("bot")).isEqualTo(SyncPillTypingDestination.DIRECT)
        assertThat(SyncPillTypingDestination.of("group")).isEqualTo(SyncPillTypingDestination.GROUP)
        listOf("public", "global", "community", "channel", "broadcast").forEach {
            assertThat(SyncPillTypingDestination.of(it)).isEqualTo(SyncPillTypingDestination.COMMUNITY)
        }
        assertThat(SyncPillTypingDestination.of(null)).isEqualTo(SyncPillTypingDestination.GROUP)
        assertThat(SyncPillTypingDestination.of("something-new")).isEqualTo(SyncPillTypingDestination.GROUP)
    }

    @Test
    fun `each entry belongs to one family`() {
        assertThat(operation("a").category).isEqualTo(SyncPillCategory.OUTBOX)
        assertThat(operation("b", OutboxUiStatus.FAILED).category).isEqualTo(SyncPillCategory.OUTBOX_FAILURE)
        assertThat(SyncPillEntry.forTyping("c1", "ana").category).isEqualTo(SyncPillCategory.TYPING)
        assertThat(announcement("f", SyncPillGlyph.FALL).category).isEqualTo(SyncPillCategory.SAFETY)
        assertThat(announcement("u", SyncPillGlyph.UNWELL).category).isEqualTo(SyncPillCategory.SAFETY)
        assertThat(announcement("i", SyncPillGlyph.INACTIVITY).category).isEqualTo(SyncPillCategory.SAFETY)
        assertThat(announcement("g", SyncPillGlyph.GAME).category).isEqualTo(SyncPillCategory.GAME)
        assertThat(announcement("b", SyncPillGlyph.BATTERY).category).isEqualTo(SyncPillCategory.CLOSE_ONES)
        assertThat(announcement("s", SyncPillGlyph.SLEEP).category).isEqualTo(SyncPillCategory.CLOSE_ONES)
    }

    @Test
    fun `typing is kept or dropped by where it happens`() {
        val entries = listOf(
            SyncPillEntry.forTyping("dm", "ana"),
            SyncPillEntry.forTyping("grp", "bob"),
            SyncPillEntry.forTyping("com", "cyd"),
            SyncPillEntry.forTyping("unknown", "dan"),
        )
        val destinations = mapOf(
            "dm" to SyncPillTypingDestination.DIRECT,
            "grp" to SyncPillTypingDestination.GROUP,
            "com" to SyncPillTypingDestination.COMMUNITY,
        )

        val shown = SyncPillFilter.visible(entries, SyncPillPreferences.DEFAULTS, destinations).map { it.id }
        val all = SyncPillFilter.visible(entries, everything, destinations).map { it.id }

        assertThat(shown).containsExactly("typing:dm")
        assertThat(all).containsExactly("typing:dm", "typing:grp", "typing:com", "typing:unknown").inOrder()
    }

    @Test
    fun `a silenced family leaves, a safety alert leads the rotation`() {
        val entries = listOf(
            operation("send"),
            operation("lost", OutboxUiStatus.FAILED),
            announcement("battery", SyncPillGlyph.BATTERY),
            announcement("act", SyncPillGlyph.GAME),
            announcement("fall", SyncPillGlyph.FALL),
        )
        val quiet = SyncPillPreferences.DEFAULTS.copy(showsOutbox = false, showsCloseOnes = false, showsGame = false)

        val ids = SyncPillFilter.visible(entries, quiet, emptyMap()).map { it.id }

        assertThat(ids).containsExactly("fall", "op:lost").inOrder()
    }

    @Test
    fun `the connection row follows its own switch`() {
        val off = SyncPillPreferences.DEFAULTS.copy(showsConnection = false)

        assertThat(SyncPillFilter.connection(ConnectionPill.OFFLINE, off)).isEqualTo(ConnectionPill.HIDDEN)
        assertThat(SyncPillFilter.connection(ConnectionPill.OFFLINE, SyncPillPreferences.DEFAULTS)).isEqualTo(ConnectionPill.OFFLINE)
    }
}

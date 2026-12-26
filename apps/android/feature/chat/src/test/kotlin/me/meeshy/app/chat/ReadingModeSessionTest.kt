package me.meeshy.app.chat

import me.meeshy.sdk.reading.ReadingModeFlags
import me.meeshy.sdk.reading.ReadingModePreferenceStoring
import me.meeshy.sdk.reading.SharedPreferencesReadingModeStore
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.reading.mode.ConversationReadingMode
import me.meeshy.sdk.model.reading.mode.ConversationReadingMode.BUBBLES
import me.meeshy.sdk.model.reading.mode.ConversationReadingMode.FOCAL
import me.meeshy.sdk.model.reading.mode.ConversationReadingMode.SCRIPT
import me.meeshy.sdk.model.reading.mode.ConversationReadingMode.SUMMARY
import me.meeshy.sdk.model.reading.mode.LensUnavailableReason
import me.meeshy.sdk.model.reading.mode.OrchestratorDecision
import me.meeshy.sdk.model.reading.mode.OrchestratorDecisionReason
import me.meeshy.sdk.model.reading.mode.ReadingModeConversationType
import me.meeshy.sdk.model.reading.mode.ReadingModeOrchestrator
import me.meeshy.sdk.model.reading.mode.ReadingModePreferenceScope
import me.meeshy.sdk.model.reading.river.RiverModeGate
import org.junit.Test

class ReadingModeSessionTest {

    private class MemoryStore : ReadingModePreferenceStoring, ReadingModeFlags {
        val modes = mutableMapOf<String, ConversationReadingMode>()
        val opened = mutableMapOf<String, Long>()
        override var isReadingModesEnabled = true
        override var isRiviereModeEnabled = true

        override fun mode(conversationId: String, scope: ReadingModePreferenceScope) =
            modes[ReadingModePreferenceScope.modeKey(scope, conversationId)]

        override fun setMode(mode: ConversationReadingMode?, conversationId: String, scope: ReadingModePreferenceScope) {
            val key = ReadingModePreferenceScope.modeKey(scope, conversationId)
            if (mode == null) modes.remove(key) else modes[key] = mode
        }

        override fun lastOpenedAtMs(conversationId: String, scope: ReadingModePreferenceScope) =
            opened[ReadingModePreferenceScope.lastOpenedKey(scope, conversationId)]

        override fun noteOpened(conversationId: String, scope: ReadingModePreferenceScope, atMs: Long) {
            opened[ReadingModePreferenceScope.lastOpenedKey(scope, conversationId)] = atMs
        }
    }

    private val me = ReadingModePreferenceScope.Registered("u1")
    private val now = 1_000_000_000_000L

    private fun open(
        store: MemoryStore,
        type: String = "direct",
        members: Int = 2,
        unread: Int = 0,
        scope: ReadingModePreferenceScope = me,
        delivered: Set<ConversationReadingMode> = DELIVERED_READING_MODES,
    ) = ReadingModeSession.open("c1", scope, type, members, unread, store, store, { now }, delivered)

    @Test
    fun `Android opens in Script with the AUTO notch, as iOS, once Script is rendered`() {
        val state = open(MemoryStore()).state.value
        assertThat(state.decision).isEqualTo(OrchestratorDecision(SCRIPT, OrchestratorDecisionReason.DEFAULT))
        assertThat(state.isAuto).isTrue()
        assertThat(state.showsChip).isTrue()
        assertThat(state.nextInCycle).isEqualTo(BUBBLES)
    }

    @Test
    fun `while only Bubbles is rendered every decision falls back to Bubbles`() {
        val state = open(MemoryStore(), delivered = setOf(BUBBLES)).state.value
        assertThat(state.decision).isEqualTo(OrchestratorDecision(BUBBLES, OrchestratorDecisionReason.DEFAULT))
        assertThat(state.nextInCycle).isNull()
    }

    @Test
    fun `an empty Living Summary gives way to the thread and writes no choice`() {
        for (sticky in listOf(null, SUMMARY)) {
            val store = MemoryStore().apply { setMode(sticky, "c1", me) }
            val session = open(store, unread = 40)
            assertThat(session.state.value.mode).isEqualTo(SUMMARY)

            session.leaveEmptySummary()

            assertThat(session.state.value.mode).isEqualTo(SCRIPT)
            assertThat(store.mode("c1", me)).isEqualTo(sticky)
        }
    }

    @Test
    fun `leaving an empty Living Summary changes nothing in another mode`() {
        val session = open(MemoryStore().apply { setMode(FOCAL, "c1", me) })
        val before = session.state.value
        session.leaveEmptySummary()
        assertThat(session.state.value).isEqualTo(before)
    }

    @Test
    fun `too many unread messages open in the Living Summary, which is rendered`() {
        val state = open(MemoryStore(), unread = 40).state.value
        assertThat(state.decision).isEqualTo(OrchestratorDecision(SUMMARY, OrchestratorDecisionReason.UNREAD_OVER_CAP))
        assertThat(state.rows.single { it.mode == SUMMARY }.isAvailable).isTrue()
        assertThat(state.nextInCycle).isEqualTo(FOCAL)
    }

    @Test
    fun `a long absence with enough unread opens in the Living Summary, a guest never does`() {
        val store = MemoryStore()
        assertThat(open(store, unread = 12).state.value.decision.mode).isEqualTo(SUMMARY)
        val guest = open(MemoryStore(), unread = 40, scope = ReadingModePreferenceScope.Anonymous("p-1")).state.value
        assertThat(guest.decision).isEqualTo(OrchestratorDecision(SCRIPT, OrchestratorDecisionReason.CLAMPED_UNAVAILABLE))
    }

    @Test
    fun `landing on a message opens the thread, never the Summary`() {
        val state = ReadingModeSession(
            "c1", me, 40, ReadingModeOrchestrator.resolveCapabilities(false, true, true, ReadingModeConversationType.GROUP, 3),
            true, MemoryStore(), { now }, landsOnMessage = true,
        ).state.value
        assertThat(state.decision).isEqualTo(OrchestratorDecision(SCRIPT, OrchestratorDecisionReason.UNREAD_OVER_CAP))
    }

    @Test
    fun `selecting Bubbles is sticky across a reopen, Automatique clears it`() {
        val store = MemoryStore()
        val session = open(store)
        session.select(BUBBLES)
        assertThat(session.state.value.decision).isEqualTo(OrchestratorDecision(BUBBLES, OrchestratorDecisionReason.STICKY))
        assertThat(open(store).state.value.isAuto).isFalse()
        session.resetToAuto()
        assertThat(store.modes).isEmpty()
        assertThat(session.state.value.isAuto).isTrue()
    }

    @Test
    fun `opening notes the visit after deciding, so the absence rule sees the previous one`() {
        val store = MemoryStore()
        val first = open(store, unread = 12, delivered = ConversationReadingMode.entries.toSet())
        assertThat(first.state.value.decision.reason).isEqualTo(OrchestratorDecisionReason.STALE_ABSENCE)
        assertThat(store.opened.values.single()).isEqualTo(now)
        val second = open(store, unread = 12, delivered = ConversationReadingMode.entries.toSet())
        assertThat(second.state.value.decision).isEqualTo(OrchestratorDecision(SCRIPT, OrchestratorDecisionReason.DEFAULT))
    }

    @Test
    fun `the menu lists Summary as available and keeps River's real reason`() {
        val rows = open(MemoryStore()).state.value.rows
        assertThat(rows.map { it.mode }).containsExactly(FOCAL, SCRIPT, BUBBLES, SUMMARY, ConversationReadingMode.RIVER).inOrder()
        assertThat(rows.single { it.mode == BUBBLES }.isAvailable).isTrue()
        assertThat(rows.single { it.mode == FOCAL }.isAvailable).isTrue()
        assertThat(rows.single { it.mode == SUMMARY }.isAvailable).isTrue()
        assertThat(rows.single { it.mode == ConversationReadingMode.RIVER }.unavailableReason).isEqualTo(LensUnavailableReason.RiverNever)
    }

    @Test
    fun `once every view is rendered the session follows iOS - Script by default, tap cycles`() {
        val session = open(MemoryStore(), type = "group", members = 8, delivered = ConversationReadingMode.entries.toSet())
        assertThat(session.state.value.mode).isEqualTo(SCRIPT)
        assertThat(session.state.value.nextInCycle).isEqualTo(BUBBLES)
        session.select(BUBBLES)
        assertThat(session.state.value.nextInCycle).isEqualTo(FOCAL)
        assertThat(session.state.value.rows.single { it.mode == ConversationReadingMode.RIVER }.isAvailable).isTrue()
    }

    @Test
    fun `the River is rendered - a large group offers it, selects it and keeps it instead of clamping to Script`() {
        val store = MemoryStore()
        val session = open(store, type = "group", members = 8)
        assertThat(ConversationReadingMode.RIVER).isIn(DELIVERED_READING_MODES)
        assertThat(session.state.value.rows.single { it.mode == ConversationReadingMode.RIVER }.isAvailable).isTrue()
        session.select(ConversationReadingMode.RIVER)
        assertThat(session.state.value.mode).isEqualTo(ConversationReadingMode.RIVER)
        assertThat(open(store, type = "group", members = 8).state.value.mode).isEqualTo(ConversationReadingMode.RIVER)
    }

    @Test
    fun `the settings switch and small conversations keep the River closed, as the mode gate says`() {
        val off = MemoryStore().apply { isRiviereModeEnabled = false }
        assertThat(RiverModeGate.isSelectable(open(off, type = "group", members = 8).state.value.capabilities)).isFalse()
        assertThat(RiverModeGate.isSelectable(open(MemoryStore(), type = "group", members = 3).state.value.capabilities)).isFalse()
        assertThat(RiverModeGate.isSelectable(open(MemoryStore(), type = "group", members = 8).state.value.capabilities)).isTrue()
    }

    @Test
    fun `a disabled flag hides the chip`() {
        val store = MemoryStore().apply { isReadingModesEnabled = false }
        assertThat(open(store).state.value.showsChip).isFalse()
    }

    @Test
    fun `two readers on one device never share a choice`() {
        val store = MemoryStore()
        open(store).select(BUBBLES)
        val guest = open(store, scope = ReadingModePreferenceScope.Anonymous("p-1"))
        assertThat(guest.state.value.isAuto).isTrue()
    }
}

class ReadingModeForcedOpeningTest {
    private val me = ReadingModePreferenceScope.Registered("u1")

    private class Store : ReadingModePreferenceStoring, ReadingModeFlags {
        val writes = mutableListOf<ConversationReadingMode?>()
        override var isReadingModesEnabled = true
        override var isRiviereModeEnabled = true
        override fun mode(conversationId: String, scope: ReadingModePreferenceScope): ConversationReadingMode? = null
        override fun setMode(mode: ConversationReadingMode?, conversationId: String, scope: ReadingModePreferenceScope) {
            writes += mode
        }
        override fun lastOpenedAtMs(conversationId: String, scope: ReadingModePreferenceScope): Long? = null
        override fun noteOpened(conversationId: String, scope: ReadingModePreferenceScope, atMs: Long) = Unit
    }

    @Test
    fun `un mode forcé décide de l'ouverture sans jamais être écrit`() {
        val store = Store()
        val session = ReadingModeSession.open(
            "c1", me, "group", 8, 0, store, store, { 1L }, forcedMode = ConversationReadingMode.FOCAL,
        )
        assertThat(session.state.value.mode).isEqualTo(ConversationReadingMode.FOCAL)
        assertThat(store.writes).isEmpty()
    }

    @Test
    fun `le premier choix manuel reprend la loi et s'écrit`() {
        val store = Store()
        val session = ReadingModeSession.open(
            "c1", me, "group", 8, 0, store, store, { 1L }, forcedMode = ConversationReadingMode.FOCAL,
        )
        session.resetToAuto()
        assertThat(session.state.value.mode).isEqualTo(ConversationReadingMode.SCRIPT)
        assertThat(store.writes).containsExactly(null)
    }
}

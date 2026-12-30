package me.meeshy.app.ongoing

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.model.ongoing.VoiceRecordingActivityLaw
import me.meeshy.sdk.model.ongoing.VoiceRecordingSnapshot
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class VoiceRecordingOngoingControllerTest {

    private class RecordingSink : OngoingNotificationSink<VoiceRecordingSnapshot> {
        val events = mutableListOf<String>()
        override fun show(snapshot: VoiceRecordingSnapshot) { events += "show:${snapshot.startedAtEpochMs}" }
        override fun conclude(snapshot: VoiceRecordingSnapshot, dismissAfterMs: Long) { events += "conclude" }
        override fun cancel() { events += "cancel" }
    }

    @Test
    fun `the notification lives exactly as long as the take`() = runTest {
        val started = MutableStateFlow<Long?>(null)
        val sink = RecordingSink()
        VoiceRecordingOngoingController(started, sink) { VoiceRecordingActivityLaw.Wording("Recording") }.start(backgroundScope)
        runCurrent()
        assertThat(sink.events).isEmpty()

        started.value = 500L
        runCurrent()
        started.value = null
        runCurrent()

        assertThat(sink.events).containsExactly("show:500", "cancel").inOrder()
    }

    @Test
    fun `the notification carries the conversation title and wakes for the level at most once a second`() = runTest {
        val started = MutableStateFlow<Long?>(null)
        val title = MutableStateFlow("Famille")
        val levels = MutableStateFlow<List<Float>>(emptyList())
        var now = 0L
        val shown = mutableListOf<VoiceRecordingSnapshot>()
        val sink = object : OngoingNotificationSink<VoiceRecordingSnapshot> {
            override fun show(snapshot: VoiceRecordingSnapshot) { shown += snapshot }
            override fun conclude(snapshot: VoiceRecordingSnapshot, dismissAfterMs: Long) = Unit
            override fun cancel() = Unit
        }
        VoiceRecordingOngoingController(started, sink, title, levels, { now }) { VoiceRecordingActivityLaw.Wording("Recording") }
            .start(backgroundScope)
        runCurrent()

        started.value = 500L
        runCurrent()
        now = 400L
        levels.value = listOf(1f)
        runCurrent()
        now = 1_000L
        levels.value = listOf(1f, 1f)
        runCurrent()

        assertThat(shown.map { it.title }.toSet()).containsExactly("Famille")
        assertThat(shown.map { it.level }).containsExactly(0, 4).inOrder()
    }

    /** #26800 — le chat à code n'est pas nommé par la notification de la prise, et un code posé au milieu d'elle s'applique. */
    @Test
    fun `the take of a chat with a code never names it, even when the code comes during the take`() = runTest {
        val locks = InMemoryConversationLockStore().apply { setMasterPin("123456"); setLock("c1", "1234") }
        val bridge = VoiceRecordingActivityBridge()
        val titles = mutableListOf<String>()
        backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { bridge.take.titleUnder(locks) { "Protected" }.collect { titles += it } }
        runCurrent()

        bridge.updateTake("Famille", emptyList(), "c1")
        runCurrent()
        assertThat(titles.last()).isEqualTo("Protected")
        assertThat(titles).doesNotContain("Famille")

        bridge.updateTake("Travail", emptyList(), "c2")
        runCurrent()
        assertThat(titles.last()).isEqualTo("Travail")
        locks.setLock("c2", "1234")
        runCurrent()
        assertThat(titles.last()).isEqualTo("Protected")
    }

    @Test
    fun `a bridge relays the stop button and forgets the take when retired`() = runTest {
        val bridge = VoiceRecordingActivityBridge()
        val stops = mutableListOf<Unit>()
        backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { bridge.stopRequests.collect { stops += it } }
        runCurrent()

        bridge.publish(7L)
        bridge.requestStop()
        runCurrent()
        assertThat(bridge.startedAt.value).isEqualTo(7L)
        assertThat(stops).hasSize(1)

        bridge.updateTake("Famille", listOf(0.5f))
        assertThat(bridge.take.value).isEqualTo(VoiceTake("Famille"))
        bridge.retire()
        assertThat(bridge.startedAt.value).isNull()
        assertThat(bridge.take.value).isEqualTo(VoiceTake())
        assertThat(bridge.levels.value).isEmpty()
    }
}

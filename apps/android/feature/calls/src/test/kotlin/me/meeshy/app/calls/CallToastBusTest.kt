package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallPlaque
import me.meeshy.sdk.model.call.CallPlaqueKind
import me.meeshy.sdk.model.call.CallState
import me.meeshy.ui.component.FeedbackKind
import org.junit.Test

/**
 * Behavioural spec of the toast bus, now the feed of THE PLAQUE (#24220): a toast posted from outside the
 * UI becomes an announcement in the queue, in posting order, waits for a host that is not there yet, a request
 * goes ahead of the announcements that wait, and the same text is not repeated within two seconds.
 */
class CallToastBusTest {

    private var wallMs = 1_763_700_000_000L
    private var monotonicMs = 10_000L
    private val clock = object : CallClock {
        override fun nowMs(): Long = wallMs
        override fun elapsedMs(): Long = monotonicMs
    }

    private fun elapse(ms: Long) {
        wallMs += ms
        monotonicMs += ms
    }

    private fun bus() = CallToastBus(clock)

    @Test
    fun `a posted toast reaches the plaque, in posting order, the failure marked urgent`() {
        val bus = bus()

        bus.post(CallToast("Recording failed", FeedbackKind.Error))
        bus.post(CallToast("Captions on", FeedbackKind.Success))
        bus.post(CallToast("Recording started"))

        assertThat(bus.plaques.value.ids()).containsExactly("toast:Recording failed", "toast:Captions on", "toast:Recording started").inOrder()
        assertThat(bus.plaques.value.current).isEqualTo(CallPlaque("toast:Recording failed", "Recording failed", urgent = true))
        bus.dismiss("toast:Recording failed")
        assertThat(bus.plaques.value.current?.urgent).isFalse()
    }

    @Test
    fun `a toast posted before any host collects is not lost`() {
        val bus = bus()

        bus.error("Screen share unavailable")

        assertThat(bus.plaques.value.current?.text).isEqualTo("Screen share unavailable")
    }

    @Test
    fun `the same text is not repeated within two seconds`() {
        val bus = bus()

        val first = bus.error("Recording failed")
        elapse(1_999)
        val second = bus.error("Recording failed")

        assertThat(first).isTrue()
        assertThat(second).isFalse()
        assertThat(bus.plaques.value.count).isEqualTo(1)
    }

    @Test
    fun `the same text comes back once the window has elapsed, replacing its plaque rather than queueing twice`() {
        val bus = bus()

        bus.error("Recording failed")
        elapse(CallToastBus.DEDUPE_WINDOW_MS)
        val again = bus.error("Recording failed")

        assertThat(again).isTrue()
        assertThat(bus.plaques.value.count).isEqualTo(1)
    }

    @Test
    fun `a wall clock jumping ahead does not let a repeat through within two seconds`() {
        val bus = bus()

        bus.error("Recording failed")
        wallMs += ONE_HOUR_MS
        monotonicMs += 500
        val repeat = bus.error("Recording failed")

        assertThat(repeat).isFalse()
    }

    @Test
    fun `a wall clock jumping back does not silence a text past the window`() {
        val bus = bus()

        bus.error("Recording failed")
        wallMs -= ONE_HOUR_MS
        monotonicMs += CallToastBus.DEDUPE_WINDOW_MS
        val again = bus.error("Recording failed")

        assertThat(again).isTrue()
    }

    @Test
    fun `a different text is never deduplicated against another`() {
        val bus = bus()

        assertThat(bus.post(CallToast("Captions on"))).isTrue()
        assertThat(bus.post(CallToast("Captions off"))).isTrue()
        assertThat(bus.plaques.value.count).isEqualTo(2)
    }

    /** #25690 — iOS `controls.notice`, web `CONTROL_NOTICE_PLAQUE_ID` : le mot d'un contrôle remplace le précédent. */
    @Test
    fun `two control words in a row leave one plaque, the second text`() {
        val bus = bus()

        bus.info("Captions on")
        bus.error("Recording failed")
        bus.success("Screen share started")

        assertThat(bus.plaques.value.ids()).containsExactly(CallToastBus.CONTROL_NOTICE_ID)
        assertThat(bus.plaques.value.current?.text).isEqualTo("Screen share started")
        assertThat(bus.plaques.value.current?.urgent).isFalse()
    }

    /** iOS `FeedbackToastManager.present` : le dernier mot gagne. « Activés, désactivés, activés » en moins de deux secondes laisse « activés ». */
    @Test
    fun `a control word that comes back after another one within the window is shown, never swallowed`() {
        val bus = bus()

        bus.info("Captions on")
        elapse(300)
        bus.info("Captions off")
        elapse(300)
        val back = bus.info("Captions on")

        assertThat(back).isTrue()
        assertThat(bus.plaques.value.ids()).containsExactly(CallToastBus.CONTROL_NOTICE_ID)
        assertThat(bus.plaques.value.current?.text).isEqualTo("Captions on")
    }

    @Test
    fun `a control word does not displace an announcement under its own id`() {
        val bus = bus()
        bus.post(CallToast("Camera: access denied", FeedbackKind.Error, onTap = {}))

        bus.info("Captions on")
        bus.info("Captions off")

        assertThat(bus.plaques.value.ids()).containsExactly("toast:Camera: access denied", CallToastBus.CONTROL_NOTICE_ID).inOrder()
        assertThat(bus.isTappable("toast:Camera: access denied")).isTrue()
        assertThat(bus.isTappable(CallToastBus.CONTROL_NOTICE_ID)).isFalse()
    }

    @Test
    fun `a blank text is not a toast`() {
        val bus = bus()

        assertThat(bus.info("")).isFalse()
        assertThat(bus.info("   ")).isFalse()
        assertThat(bus.plaques.value.count).isEqualTo(0)
    }

    @Test
    fun `a burst without a host stays bounded and keeps the oldest news in order`() {
        val bus = bus()

        repeat(20) { index -> bus.post(CallToast("news $index")) }

        assertThat(bus.plaques.value.count).isEqualTo(CallToastBus.MAX_PENDING)
        assertThat(bus.plaques.value.current?.text).isEqualTo("news 0")
    }

    @Test
    fun `a request goes ahead of the announcements that wait and is never refused by a full queue`() {
        val bus = bus()
        repeat(CallToastBus.MAX_PENDING) { index -> bus.post(CallToast("news $index")) }

        val posted = bus.post(CallPlaque("ask", "Allow?", CallPlaqueKind.Request(accept = "Allow", decline = "Refuse")))

        assertThat(posted).isTrue()
        assertThat(bus.plaques.value.ids()[1]).isEqualTo("ask")
    }

    @Test
    fun `dismissing a plaque brings the next one`() {
        val bus = bus()
        bus.post(CallToast("one"))
        bus.post(CallToast("two"))

        bus.dismiss("toast:one")

        assertThat(bus.plaques.value.current?.text).isEqualTo("two")
    }

    @Test
    fun `a tap runs the action of the plaque once and closes it`() {
        val bus = bus()
        var taps = 0
        bus.post(CallToast("Camera: access denied", FeedbackKind.Error, onTap = { taps++ }))
        bus.info("plain")

        assertThat(bus.activate("toast:Camera: access denied")).isTrue()
        assertThat(bus.activate("toast:Camera: access denied")).isFalse()
        assertThat(bus.activate("toast:plain")).isFalse()
        assertThat(taps).isEqualTo(1)
        assertThat(bus.plaques.value.current?.text).isEqualTo("plain")
    }

    @Test
    fun `a request tells its poster the answer once, then closes`() {
        val bus = bus()
        val heard = mutableListOf<Boolean>()
        bus.post(CallPlaque("ask", "Allow?", CallPlaqueKind.Request(accept = "Allow", decline = "Refuse")), onAnswer = { heard += it })

        bus.answer("ask", accepted = true)
        bus.answer("ask", accepted = false)

        assertThat(heard).containsExactly(true)
        assertThat(bus.plaques.value.count).isEqualTo(0)
    }

    @Test
    fun `a request closed without an answer never answers`() {
        val bus = bus()
        val heard = mutableListOf<Boolean>()
        bus.post(CallPlaque("ask", "Allow?", CallPlaqueKind.Request("Allow", "Refuse")), onAnswer = { heard += it })

        bus.dismiss("ask")
        bus.answer("ask", accepted = true)

        assertThat(heard).isEmpty()
    }

    @Test
    fun `only an announcement with an action is tappable`() {
        val bus = bus()
        bus.post(CallToast("Camera: access denied", FeedbackKind.Error, onTap = {}))
        bus.post(CallToast("plain"))

        assertThat(bus.isTappable("toast:Camera: access denied")).isTrue()
        assertThat(bus.isTappable("toast:plain")).isFalse()
    }

    /** iOS `CallControlsController.callEnded` : la file se vide quand l'appel finit — rien d'un appel ne déborde sur le suivant. */
    @Test
    fun `the plaque empties when the call ends, and a pending request never answers afterwards`() {
        val bus = bus()
        val heard = mutableListOf<Boolean>()
        bus.post(CallToast("Camera: access denied", FeedbackKind.Error, onTap = {}))
        bus.post(CallPlaque("ask", "Allow?", CallPlaqueKind.Request("Allow", "Refuse")), onAnswer = { heard += it })

        bus.onTransition(CallState.Connected, CallState.Ended(CallEndReason.Local), session)

        assertThat(bus.plaques.value.count).isEqualTo(0)
        bus.answer("ask", accepted = true)
        assertThat(heard).isEmpty()
        assertThat(bus.isTappable("toast:Camera: access denied")).isFalse()
    }

    @Test
    fun `a transition inside the call keeps the plaque`() {
        val bus = bus()
        bus.info("Captions on")

        bus.onTransition(CallState.Connecting, CallState.Connected, session)

        assertThat(bus.plaques.value.current?.text).isEqualTo("Captions on")
    }

    /** Le premier rendu de la plaque la voit déjà touchable : l'action est posée AVANT que la file ne l'émette. */
    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun `an announcement with an action is tappable from the moment it shows`() = runTest {
        val bus = bus()
        val seen = mutableListOf<Boolean>()
        backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) {
            bus.plaques.collect { queue -> queue.current?.let { seen += bus.isTappable(it.id) } }
        }

        bus.post(CallToast("Camera: access denied", FeedbackKind.Error, onTap = {}))

        assertThat(seen).containsExactly(true)
    }

    private companion object {
        const val ONE_HOUR_MS = 3_600_000L
        val session = CallSessionInfo(callId = "call-1", config = CallConfig.EMPTY)
    }
}

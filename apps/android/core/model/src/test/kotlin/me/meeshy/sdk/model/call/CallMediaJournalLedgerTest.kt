package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * #24130 — un geste de l'appel n'entre au journal qu'à une TRANSITION réelle (miroir de `mediaChanged`,
 * `services/gateway/src/services/calls/callCaptureJournal.ts`) : le partageur ré-annonce son partage à chaque arrivée,
 * un rejoin ré-annonce micro et caméra, et ces ré-annonces n'écrivent rien. Le micro part ouvert, le partage et
 * l'enregistrement d'écran éteints ; la caméra n'a pas d'état de départ connu, son premier geste s'écrit.
 */
class CallMediaJournalLedgerTest {

    private fun lines(vararg gestures: Triple<String, String, Boolean>): List<CallCaptureKind?> {
        var ledger = CallMediaJournalLedger()
        return gestures.map { (who, media, enabled) ->
            val step = ledger.toggled(who, media, enabled)
            ledger = step.ledger
            step.line
        }
    }

    private fun g(who: String, media: String, enabled: Boolean) = Triple(who, media, enabled)

    @Test
    fun `the mic starts open, so only a real cut and a real return are written`() {
        assertThat(lines(g("awa", "audio", true), g("awa", "audio", false), g("awa", "audio", false), g("awa", "audio", true)))
            .containsExactly(null, CallCaptureKind.AUDIO_OFF, null, CallCaptureKind.AUDIO_ON).inOrder()
    }

    @Test
    fun `a share re-announced at each arrival writes its start once`() {
        assertThat(lines(g("awa", "screen", false), g("awa", "screen", true), g("awa", "screen", true), g("awa", "screen", false)))
            .containsExactly(null, CallCaptureKind.SCREEN_SHARE_STARTED, null, CallCaptureKind.SCREEN_SHARE_STOPPED).inOrder()
    }

    @Test
    fun `the camera has no known start, so its first gesture is written either way`() {
        assertThat(lines(g("awa", "video", false), g("awa", "video", false), g("awa", "video", true)))
            .containsExactly(CallCaptureKind.VIDEO_OFF, null, CallCaptureKind.VIDEO_ON).inOrder()
        assertThat(lines(g("awa", "video", true))).containsExactly(CallCaptureKind.VIDEO_ON)
    }

    @Test
    fun `each person keeps their own state`() {
        assertThat(lines(g("awa", "audio", false), g("karim", "audio", false), g("karim", "audio", false)))
            .containsExactly(CallCaptureKind.AUDIO_OFF, CallCaptureKind.AUDIO_OFF, null).inOrder()
    }

    @Test
    fun `each medium keeps its own state`() {
        assertThat(lines(g("awa", "audio", false), g("awa", "video", false), g("awa", "screen", true)))
            .containsExactly(CallCaptureKind.AUDIO_OFF, CallCaptureKind.VIDEO_OFF, CallCaptureKind.SCREEN_SHARE_STARTED).inOrder()
    }

    @Test
    fun `an unknown medium or an anonymous gesture writes nothing and keeps the ledger`() {
        val ledger = CallMediaJournalLedger()
        val unknown = ledger.toggled("awa", "hologram", false)
        val anonymous = ledger.toggled(" ", "audio", false)

        assertThat(unknown.line).isNull()
        assertThat(unknown.ledger).isEqualTo(ledger)
        assertThat(anonymous.line).isNull()
        assertThat(anonymous.ledger).isEqualTo(ledger)
    }

    @Test
    fun `a screen recording stop is written only after its start, and a running recording is not said twice`() {
        var ledger = CallMediaJournalLedger()
        val said = listOf(
            CallCaptureKind.RECORDING_STOPPED,
            CallCaptureKind.RECORDING,
            CallCaptureKind.RECORDING,
            CallCaptureKind.RECORDING_STOPPED,
            CallCaptureKind.RECORDING_STOPPED,
        ).map { kind ->
            val step = ledger.noting("awa", kind)
            ledger = step.ledger
            step.line
        }

        assertThat(said).containsExactly(null, CallCaptureKind.RECORDING, null, CallCaptureKind.RECORDING_STOPPED, null).inOrder()
    }

    @Test
    fun `a kind outside every family is always written`() {
        val ledger = CallMediaJournalLedger()
        listOf(CallCaptureKind.SCREENSHOT, CallCaptureKind.CALL_RECORDING_STARTED, CallCaptureKind.CALL_RECORDING_STOPPED).forEach {
            val step = ledger.noting("awa", it)
            assertThat(step.line).isEqualTo(it)
            assertThat(step.ledger).isEqualTo(ledger)
        }
    }

    @Test
    fun `a medium names its two journal kinds`() {
        assertThat(CallMediaChannel.fromWire("audio")?.journalKind(enabled = false)).isEqualTo(CallCaptureKind.AUDIO_OFF)
        assertThat(CallMediaChannel.fromWire("audio")?.journalKind(enabled = true)).isEqualTo(CallCaptureKind.AUDIO_ON)
        assertThat(CallMediaChannel.fromWire("video")?.journalKind(enabled = false)).isEqualTo(CallCaptureKind.VIDEO_OFF)
        assertThat(CallMediaChannel.fromWire("video")?.journalKind(enabled = true)).isEqualTo(CallCaptureKind.VIDEO_ON)
        assertThat(CallMediaChannel.fromWire("screen")?.journalKind(enabled = true)).isEqualTo(CallCaptureKind.SCREEN_SHARE_STARTED)
        assertThat(CallMediaChannel.fromWire("screen")?.journalKind(enabled = false)).isEqualTo(CallCaptureKind.SCREEN_SHARE_STOPPED)
        assertThat(CallMediaChannel.fromWire("camera")).isNull()
    }
}

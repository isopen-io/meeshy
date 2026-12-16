package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import org.junit.Test

/**
 * #24130 — le journal de l'appel garde onze sortes (miroir de `CALL_CAPTURE_EVENT_KINDS`, `packages/shared/types/call-capture.ts`) :
 * les sept nouvelles nomment leur auteur, une sorte inconnue ne se devine pas, et la puce ne réagit qu'à la capture et à
 * l'enregistrement d'écran.
 */
class CallCaptureKindTest {

    private val wires = listOf(
        "screenshot",
        "recording",
        "call-recording-started",
        "call-recording-stopped",
        "recording-stopped",
        "screen-share-started",
        "screen-share-stopped",
        "audio-off",
        "audio-on",
        "video-off",
        "video-on",
    )

    @Test
    fun `every wire kind of the shared kit decodes to its own kind`() {
        val decoded = wires.map { CallCaptureKind.fromWire(it) }
        assertThat(decoded).containsExactlyElementsIn(CallCaptureKind.entries).inOrder()
    }

    @Test
    fun `an unknown kind is not guessed`() {
        assertThat(CallCaptureKind.fromWire("hologram")).isNull()
        assertThat(CallCaptureKind.fromWire("")).isNull()
        assertThat(CallCaptureKind.fromWire(null)).isNull()
        assertThat(CallCaptureKind.fromWire("Audio-Off")).isNull()
    }

    @Test
    fun `every kind names its author except the bounds of the consented call recording`() {
        val anonymous = CallCaptureKind.entries.filterNot { it.namesCapturer }
        assertThat(anonymous).containsExactly(CallCaptureKind.CALL_RECORDING_STARTED, CallCaptureKind.CALL_RECORDING_STOPPED)
    }

    @Test
    fun `only a screenshot and a screen recording are screen captures`() {
        val captures = CallCaptureKind.entries.filter { it.raisesCaptureAlert }
        assertThat(captures).containsExactly(CallCaptureKind.SCREENSHOT, CallCaptureKind.RECORDING)
    }

    @Test
    fun `the alert of the chip only ever speaks of a screenshot or a screen recording`() {
        val raws = wires + listOf("hologram", "")
        val alerted = raws.map { CallCaptureKind.ofAlert(it) }.toSet()
        assertThat(alerted).containsExactly(CallCaptureKind.SCREENSHOT, CallCaptureKind.RECORDING)
    }

    @Test
    fun `a media gesture never touches the chip of the screen capture`() {
        val ledger = CallScreenCaptureLedger(recorders = listOf("awa"))
        CallCaptureKind.entries.filterNot { it.raisesCaptureAlert }.forEach { kind ->
            assertThat(ledger.applying(kind, isCapturing = true, capturerId = "karim")).isEqualTo(ledger)
            assertThat(ledger.applying(kind, isCapturing = false, capturerId = "awa")).isEqualTo(ledger)
        }
    }

    @Test
    fun `a persisted journal holding a kind from a newer gateway still decodes`() {
        val raw = """[{"id":"c1","participantId":"p1","userId":"u1","displayName":"Awa","kind":"teleport","offsetMs":5},
            {"id":"c2","participantId":"p1","userId":"u1","displayName":"Awa","kind":"audio-off","offsetMs":9}]"""
        val captures = Json.decodeFromString(ListSerializer(PersistedTranscriptCapture.serializer()), raw)

        assertThat(captures.map { CallCaptureKind.fromWire(it.kind) }).containsExactly(null, CallCaptureKind.AUDIO_OFF).inOrder()
    }
}

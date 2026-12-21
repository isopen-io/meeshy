package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.accessibility.ReadingDirection
import me.meeshy.sdk.model.waveform.VoiceRecordingSession
import org.junit.Test

/** Le micro maintenu (iOS `RecordingGestureTrack`, #21961, #24624 ; Android #24433). */
class RecordingGestureTrackTest {

    private fun held(startX: Float = 300f, rowStart: Float = 0f, rowEnd: Float = 400f): RecordingGestureTrack =
        RecordingGestureTrack().press(startX = startX, rowStart = rowStart, rowEnd = rowEnd).track

    @Test
    fun `poser le doigt sur le micro demarre la prise et tient le doigt`() {
        val step = RecordingGestureTrack().press(startX = 300f, rowStart = 0f, rowEnd = 400f)

        assertThat(step.effect).isEqualTo(RecordingGestureEffect.START)
        assertThat(step.track.phase).isEqualTo(RecordingGesturePhase.HOLDING)
        assertThat(step.track.isFingerDown).isTrue()
    }

    @Test
    fun `le seuil d'annulation se lit jusqu'au bord de fin de la rangee, moins une marge`() {
        assertThat(RecordingGestureTrack.cancelDistance(startX = 100f, trailingEdge = 400f)).isEqualTo(276f)
    }

    @Test
    fun `un doigt parti pres du bord droit doit tout de meme glisser d'un vrai geste`() {
        assertThat(RecordingGestureTrack.cancelDistance(startX = 360f, trailingEdge = 400f))
            .isEqualTo(RecordingGestureTrack.MINIMUM_CANCEL_DISTANCE_DP)
    }

    @Test
    fun `glisser jusqu'au bord droit annule, une seule fois`() {
        val track = held(startX = 100f)

        val crossing = track.drag(dx = 276f, dy = 0f)
        val beyond = crossing.track.drag(dx = 300f, dy = 0f)

        assertThat(crossing.effect).isEqualTo(RecordingGestureEffect.CANCEL)
        assertThat(crossing.track.phase).isEqualTo(RecordingGesturePhase.CANCELLED)
        assertThat(beyond.effect).isNull()
    }

    @Test
    fun `glisser vers la droite sans atteindre le bord n'annule rien et allume l'indice a mesure`() {
        val step = held(startX = 100f).drag(dx = 138f, dy = 0f)

        assertThat(step.effect).isNull()
        assertThat(step.track.phase).isEqualTo(RecordingGesturePhase.HOLDING)
        assertThat(step.track.cancelProgress).isWithin(1e-4f).of(0.5f)
    }

    @Test
    fun `glisser vers la gauche n'allume pas l'indice d'annulation`() {
        assertThat(held().drag(dx = -60f, dy = 0f).track.cancelProgress).isEqualTo(0f)
    }

    @Test
    fun `de gauche a droite, le doigt se lit tel qu'a l'ecran`() {
        assertThat(RecordingGestureTrack.readingX(screenX = 100f, rowStart = 0f, rowEnd = 400f, rtl = false)).isEqualTo(100f)
    }

    @Test
    fun `de droite a gauche, le doigt se lit depuis le bord droit de la rangee`() {
        assertThat(RecordingGestureTrack.readingX(screenX = 360f, rowStart = 0f, rowEnd = 400f, rtl = true)).isEqualTo(40f)
        assertThat(RecordingGestureTrack.readingX(screenX = 150f, rowStart = 50f, rowEnd = 450f, rtl = true)).isEqualTo(350f)
    }

    @Test
    fun `de droite a gauche, glisser jusqu'au bord gauche, celui de fin, annule`() {
        val track = held(startX = RecordingGestureTrack.readingX(screenX = 360f, rowStart = 0f, rowEnd = 400f, rtl = true))

        val step = track.drag(dx = ReadingDirection.readingDelta(-336f, isRtl = true), dy = 0f)

        assertThat(step.effect).isEqualTo(RecordingGestureEffect.CANCEL)
    }

    @Test
    fun `de droite a gauche, glisser vers la droite n'annule rien et n'allume pas l'indice`() {
        val track = held(startX = RecordingGestureTrack.readingX(screenX = 300f, rowStart = 0f, rowEnd = 400f, rtl = true))

        val step = track.drag(dx = ReadingDirection.readingDelta(400f, isRtl = true), dy = 0f)

        assertThat(step.effect).isNull()
        assertThat(step.track.cancelProgress).isEqualTo(0f)
    }

    @Test
    fun `glisser vers le haut verrouille la prise en mains libres`() {
        val step = held().drag(dx = 0f, dy = -RecordingGestureTrack.LOCK_DISTANCE_DP)

        assertThat(step.effect).isEqualTo(RecordingGestureEffect.LOCK)
        assertThat(step.track.phase).isEqualTo(RecordingGesturePhase.LOCKED)
    }

    @Test
    fun `le cadenas se montre a mesure que le doigt monte`() {
        val step = held().drag(dx = 0f, dy = -35f)

        assertThat(step.track.lockProgress).isWithin(1e-4f).of(0.5f)
        assertThat(step.track.fingerX).isEqualTo(300f)
    }

    @Test
    fun `relacher une prise assez longue l'envoie`() {
        val step = held().release(recordedSeconds = VoiceRecordingSession.MINIMUM_SENDABLE_SECONDS)

        assertThat(step.effect).isEqualTo(RecordingGestureEffect.SEND)
        assertThat(step.track.phase).isEqualTo(RecordingGesturePhase.SENT)
        assertThat(step.track.isFingerDown).isFalse()
    }

    @Test
    fun `relacher sous la duree minimale n'envoie rien et garde la prise en mains libres`() {
        val step = held().release(recordedSeconds = 0.2)

        assertThat(step.effect).isEqualTo(RecordingGestureEffect.LOCK)
        assertThat(step.track.phase).isEqualTo(RecordingGesturePhase.LOCKED)
    }

    @Test
    fun `la duree minimale du geste est celle d'un vocal envoyable`() {
        assertThat(RecordingGestureTrack.MINIMUM_HOLD_SECONDS).isEqualTo(VoiceRecordingSession.MINIMUM_SENDABLE_SECONDS)
    }

    @Test
    fun `relacher apres le verrou ne rejoue rien`() {
        val locked = held().drag(dx = 0f, dy = -80f).track

        val step = locked.release(recordedSeconds = 3.0)

        assertThat(step.effect).isNull()
        assertThat(step.track.phase).isEqualTo(RecordingGesturePhase.LOCKED)
        assertThat(step.track.isFingerDown).isFalse()
    }

    @Test
    fun `relacher apres l'annulation rend le repos sans effet`() {
        val cancelled = held(startX = 100f).drag(dx = 400f, dy = 0f).track

        val step = cancelled.release(recordedSeconds = 3.0)

        assertThat(step.effect).isNull()
        assertThat(step.track.phase).isEqualTo(RecordingGesturePhase.IDLE)
    }

    @Test
    fun `un glisse apres le verrou ne fait plus rien`() {
        val locked = held().drag(dx = 0f, dy = -80f).track

        assertThat(locked.drag(dx = 400f, dy = 0f).effect).isNull()
        assertThat(locked.cancelProgress).isEqualTo(0f)
        assertThat(locked.lockProgress).isEqualTo(0f)
    }

    @Test
    fun `le systeme qui reprend le geste garde la prise ouverte plutot que de l'envoyer`() {
        val step = held().interrupt()

        assertThat(step.effect).isEqualTo(RecordingGestureEffect.LOCK)
        assertThat(step.track.phase).isEqualTo(RecordingGesturePhase.LOCKED)
        assertThat(step.track.isFingerDown).isFalse()
    }

    @Test
    fun `une interruption sans doigt pose ne fait rien`() {
        val step = RecordingGestureTrack().interrupt()

        assertThat(step.effect).isNull()
        assertThat(step.track).isEqualTo(RecordingGestureTrack())
    }

    @Test
    fun `la prise finie ailleurs remet le geste au repos quand le doigt est leve`() {
        val locked = held().drag(dx = 0f, dy = -80f).track.release(recordedSeconds = 1.0).track

        assertThat(locked.recordingEnded()).isEqualTo(RecordingGestureTrack())
    }

    @Test
    fun `la prise finie sous un doigt encore pose ne laisse ni envoi ni nouvelle prise au relacher`() {
        val ended = held().recordingEnded()

        assertThat(ended.isFingerDown).isTrue()
        assertThat(ended.phase).isEqualTo(RecordingGesturePhase.IDLE)
        assertThat(ended.release(recordedSeconds = 3.0).effect).isNull()
    }

    @Test
    fun `seul un appui parti du micro hors prise est un maintien`() {
        assertThat(RecordingGestureTrack.claims(startsOnMic = true, isRecording = false)).isTrue()
        assertThat(RecordingGestureTrack.claims(startsOnMic = false, isRecording = false)).isFalse()
        assertThat(RecordingGestureTrack.claims(startsOnMic = true, isRecording = true)).isFalse()
    }
}

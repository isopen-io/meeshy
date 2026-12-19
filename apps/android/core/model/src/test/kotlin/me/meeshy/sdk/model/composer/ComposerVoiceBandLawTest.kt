package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.waveform.VoiceRecordingSession
import org.junit.Test

/** Le vocal vit dans la bande et la ligne reste vivante (iOS `ComposerVoiceBandLaw`, section I ; Android #24433). */
class ComposerVoiceBandLawTest {

    @Test
    fun `I1 un doigt qui tient le micro porte le point rouge`() {
        assertThat(ComposerVoiceBandLaw.mark(fingerDown = true, phase = RecordingGesturePhase.HOLDING))
            .isEqualTo(ComposerVoiceBandLaw.Mark.DOT)
    }

    @Test
    fun `I2 I7 une prise mains libres porte le carre qui arrete et joint`() {
        assertThat(ComposerVoiceBandLaw.mark(fingerDown = false, phase = RecordingGesturePhase.IDLE))
            .isEqualTo(ComposerVoiceBandLaw.Mark.STOP)
        assertThat(ComposerVoiceBandLaw.mark(fingerDown = false, phase = RecordingGesturePhase.LOCKED))
            .isEqualTo(ComposerVoiceBandLaw.Mark.STOP)
        assertThat(ComposerVoiceBandLaw.mark(fingerDown = true, phase = RecordingGesturePhase.LOCKED))
            .isEqualTo(ComposerVoiceBandLaw.Mark.STOP)
    }

    @Test
    fun `la bande a la hauteur d'une cible tactile`() {
        assertThat(ComposerVoiceBandLaw.HEIGHT_DP).isEqualTo(44f)
    }

    @Test
    fun `I11 sous Reduire les animations l'onde est le profil fixe`() {
        assertThat(ComposerVoiceBandLaw.levels(live = listOf(0.9f, 0.1f), reduceMotion = true))
            .isEqualTo(ComposerVoiceBandLaw.STILL_PROFILE)
    }

    @Test
    fun `sans niveau relaye par le micro l'onde est le profil fixe`() {
        assertThat(ComposerVoiceBandLaw.levels(live = emptyList(), reduceMotion = false))
            .isEqualTo(ComposerVoiceBandLaw.STILL_PROFILE)
    }

    @Test
    fun `les niveaux vivants passent tels quels`() {
        assertThat(ComposerVoiceBandLaw.levels(live = listOf(0.9f, 0.1f), reduceMotion = false))
            .containsExactly(0.9f, 0.1f).inOrder()
    }

    @Test
    fun `l'onde est en miroir, le plus recent touche le compteur des deux cotes`() {
        val (leading, trailing) = ComposerVoiceBandLaw.mirrored(listOf(0.1f, 0.5f, 0.9f))

        assertThat(leading).containsExactly(0.1f, 0.5f, 0.9f).inOrder()
        assertThat(trailing).containsExactly(0.9f, 0.5f, 0.1f).inOrder()
    }

    @Test
    fun `#24717 le spectre court d'un bord a l'autre, le plus recent sous le compteur, le plus ancien aux deux bords`() {
        assertThat(ComposerVoiceBandLaw.spanning(listOf(0.1f, 0.5f, 0.9f)))
            .containsExactly(0.1f, 0.5f, 0.9f, 0.9f, 0.5f, 0.1f).inOrder()
        assertThat(ComposerVoiceBandLaw.spanning(emptyList())).isEmpty()
    }

    @Test
    fun `I11 sous la duree minimale rien ne part ni ne se joint`() {
        assertThat(ComposerVoiceBandLaw.outlasts(seconds = 0.2)).isFalse()
        assertThat(ComposerVoiceBandLaw.outlasts(seconds = VoiceRecordingSession.MINIMUM_SENDABLE_SECONDS)).isTrue()
    }

    @Test
    fun `I3 le plus devient la croix qui annule pendant la prise`() {
        assertThat(ComposerVoiceBandLaw.plusCancels(recording = true)).isTrue()
        assertThat(ComposerVoiceBandLaw.plusCancels(recording = false)).isFalse()
    }

    @Test
    fun `I6 Envoyer parait pendant la prise des qu'il y a du texte ou une piece, jamais pour la prise seule`() {
        assertThat(ComposerVoiceBandLaw.sendsWhileRecording(hasText = true, pieces = 0)).isTrue()
        assertThat(ComposerVoiceBandLaw.sendsWhileRecording(hasText = false, pieces = 1)).isTrue()
        assertThat(ComposerVoiceBandLaw.sendsWhileRecording(hasText = false, pieces = 0)).isFalse()
    }

    @Test
    fun `I5 pendant la prise la photo vient de la phototheque`() {
        assertThat(ComposerVoiceBandLaw.photoDoor(recording = true)).isEqualTo(ComposerVoiceBandLaw.PhotoDoor.LIBRARY)
        assertThat(ComposerVoiceBandLaw.photoDoor(recording = false)).isEqualTo(ComposerVoiceBandLaw.PhotoDoor.CAMERA)
    }
}

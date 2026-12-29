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
    fun `I6 Envoyer parait pendant toute la prise, sans attendre un texte ni une piece`() {
        assertThat(ComposerVoiceBandLaw.sendsWhileRecording(recording = true)).isTrue()
        assertThat(ComposerVoiceBandLaw.sendsWhileRecording(recording = false)).isFalse()
    }

    @Test
    fun `I6 Envoyer reste au-dessus du clavier pendant la prise`() {
        val send = listOf(ComposerTrailingSlot.Item.SEND)
        assertThat(ComposerTrailingSlot.visible(send, softwareKeyboardShown = true, hasSticker = true, recording = true))
            .containsExactly(ComposerTrailingSlot.Item.SEND)
        assertThat(ComposerTrailingSlot.visible(send, softwareKeyboardShown = true, hasSticker = true))
            .containsExactly(ComposerTrailingSlot.Item.STICKER)
    }

    @Test
    fun `I5 pendant la prise la photo vient de la phototheque`() {
        assertThat(ComposerVoiceBandLaw.photoDoor(recording = true)).isEqualTo(ComposerVoiceBandLaw.PhotoDoor.LIBRARY)
        assertThat(ComposerVoiceBandLaw.photoDoor(recording = false)).isEqualTo(ComposerVoiceBandLaw.PhotoDoor.CAMERA)
    }

    @Test
    fun `#26781 l'anneau du temps qui reste longe le carre, et se fait plus grand autour du point rouge`() {
        val button = ComposerVoiceBandLaw.ringDiameterDp(ComposerVoiceBandLaw.Mark.STOP)
        val dot = ComposerVoiceBandLaw.ringDiameterDp(ComposerVoiceBandLaw.Mark.DOT)
        assertThat(button).isGreaterThan(ComposerVoiceBandLaw.STOP_DIAMETER_DP)
        assertThat(dot).isGreaterThan(button)
        assertThat(dot).isAtMost(ComposerVoiceBandLaw.HEIGHT_DP)
    }
}

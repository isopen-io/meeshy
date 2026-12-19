package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Le doigt tient le micro : la rangée devient une longue barre de verre (iOS `ComposerHoldCapsuleLaw`, #24624). */
class ComposerHoldCapsuleLawTest {

    private val held = RecordingGestureTrack().press(startX = 300f, rowStart = 0f, rowEnd = 400f).track

    @Test
    fun `la capsule ne vit que pendant le maintien`() {
        assertThat(ComposerHoldCapsuleLaw.morphs(held)).isTrue()
        assertThat(ComposerHoldCapsuleLaw.morphs(RecordingGestureTrack())).isFalse()
        assertThat(ComposerHoldCapsuleLaw.morphs(held.drag(dx = 0f, dy = -80f).track)).isFalse()
        assertThat(ComposerHoldCapsuleLaw.morphs(held.release(recordedSeconds = 2.0).track)).isFalse()
    }

    @Test
    fun `#24717 la plaque attend la prise avant de couvrir la bande`() {
        assertThat(ComposerHoldCapsuleLaw.morphs(held, recording = false)).isFalse()
        assertThat(ComposerHoldCapsuleLaw.morphs(held, recording = true)).isTrue()
        assertThat(ComposerHoldCapsuleLaw.morphs(RecordingGestureTrack(), recording = true)).isFalse()
    }

    @Test
    fun `le reflet se pose sous le doigt, borne aux bords de la capsule`() {
        assertThat(ComposerHoldCapsuleLaw.glowCentre(fingerX = 100f, start = 0f, end = 400f)).isWithin(1e-4f).of(0.25f)
        assertThat(ComposerHoldCapsuleLaw.glowCentre(fingerX = 900f, start = 0f, end = 400f)).isEqualTo(1f)
        assertThat(ComposerHoldCapsuleLaw.glowCentre(fingerX = -50f, start = 0f, end = 400f)).isEqualTo(0f)
    }

    @Test
    fun `une capsule sans largeur pose le reflet au milieu`() {
        assertThat(ComposerHoldCapsuleLaw.glowCentre(fingerX = 10f, start = 0f, end = 0f)).isEqualTo(0.5f)
    }

    @Test
    fun `la capsule nait la ou le doigt s'est pose`() {
        assertThat(ComposerHoldCapsuleLaw.anchor(held)).isWithin(1e-4f).of(0.75f)
    }

    @Test
    fun `la loi lit le doigt dans le sens de la lecture, l'ecran le dessine de gauche a droite`() {
        assertThat(ComposerHoldCapsuleLaw.onScreen(fraction = 0.25f, rtl = false)).isWithin(1e-4f).of(0.25f)
        assertThat(ComposerHoldCapsuleLaw.onScreen(fraction = 0.25f, rtl = true)).isWithin(1e-4f).of(0.75f)
    }

    @Test
    fun `au-dela des trois quarts du chemin l'indice passe a la corbeille`() {
        assertThat(ComposerHoldCapsuleLaw.armed(progress = 0.74f)).isFalse()
        assertThat(ComposerHoldCapsuleLaw.armed(progress = ComposerHoldCapsuleLaw.ARMED_PROGRESS)).isTrue()
    }

    @Test
    fun `l'indice grandit d'au plus quinze pour cent en approchant du bord`() {
        assertThat(ComposerHoldCapsuleLaw.hintScale(progress = 0f)).isEqualTo(1f)
        assertThat(ComposerHoldCapsuleLaw.hintScale(progress = 1f)).isWithin(1e-4f).of(1.15f)
        assertThat(ComposerHoldCapsuleLaw.hintScale(progress = 3f)).isWithin(1e-4f).of(1.15f)
    }
}

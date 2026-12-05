package me.meeshy.sdk.model.waveform

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.media.AudioAvailability
import org.junit.Test

class AudioProgressRingTest {
    @Test fun `l anneau part de midi`() {
        assertThat(AudioProgressRing.START_DEGREES).isEqualTo(-90f)
    }

    @Test fun `le balayage tourne dans le sens horaire de zero a un tour complet`() {
        assertThat(AudioProgressRing.sweepDegrees(0.0)).isEqualTo(0f)
        assertThat(AudioProgressRing.sweepDegrees(0.25)).isEqualTo(90f)
        assertThat(AudioProgressRing.sweepDegrees(0.5)).isEqualTo(180f)
        assertThat(AudioProgressRing.sweepDegrees(1.0)).isEqualTo(360f)
    }

    @Test fun `une fraction hors bornes ou indefinie ne deborde jamais`() {
        assertThat(AudioProgressRing.sweepDegrees(-0.4)).isEqualTo(0f)
        assertThat(AudioProgressRing.sweepDegrees(1.7)).isEqualTo(360f)
        assertThat(AudioProgressRing.sweepDegrees(Double.NaN)).isEqualTo(0f)
        assertThat(AudioProgressRing.percent(Double.NaN)).isEqualTo(0)
        assertThat(AudioProgressRing.percent(2.0)).isEqualTo(100)
    }

    @Test fun `le pourcentage est arrondi comme au cadran du plein ecran`() {
        assertThat(AudioProgressRing.percent(0.42)).isEqualTo(42)
        assertThat(AudioProgressRing.percent(0.994)).isEqualTo(99)
        assertThat(AudioProgressRing.percent(0.996)).isEqualTo(100)
        assertThat(AudioProgressRing.percent(0.004)).isEqualTo(0)
    }

    @Test fun `l anneau deborde le disque de quatre dp de chaque cote`() {
        assertThat(AudioProgressRing.diameterDp(40f)).isEqualTo(48f)
        assertThat(AudioProgressRing.diameterDp(34f)).isEqualTo(42f)
        assertThat(AudioProgressRing.diameterDp(48f)).isEqualTo(56f)
    }

    @Test fun `le trait s epaissit sur un grand disque et son axe reste dans l anneau`() {
        assertThat(AudioProgressRing.strokeDp(40f)).isEqualTo(2.5f)
        assertThat(AudioProgressRing.strokeDp(48f)).isEqualTo(3f)
        assertThat(AudioProgressRing.radiusDp(40f)).isEqualTo(22.75f)
        assertThat(AudioProgressRing.radiusDp(48f)).isEqualTo(26.5f)
    }

    @Test fun `le libelle se pose au dessus de l anneau sans jamais couvrir le disque`() {
        val discTop = AudioProgressRing.DISC_TOP_DP
        assertThat(discTop).isEqualTo(AudioProgressRing.LABEL_HEIGHT_DP + AudioProgressRing.OUTSET_DP)
        assertThat(discTop).isGreaterThan(AudioProgressRing.LABEL_HEIGHT_DP)
        assertThat(AudioProgressRing.stackHeightDp(discDp = 40f)).isEqualTo(AudioProgressRing.LABEL_HEIGHT_DP + 48f)
    }

    @Test fun `le libelle offre une cible plus large que haute qui ne descend pas vers le disque`() {
        assertThat(AudioProgressRing.LABEL_MIN_WIDTH_DP).isAtLeast(32f)
        assertThat(AudioProgressRing.LABEL_HEIGHT_DP).isLessThan(AudioProgressRing.LABEL_MIN_WIDTH_DP)
    }

    @Test fun `l arc est franc en lecture et attenue au repos sur une piste discrete`() {
        assertThat(AudioProgressRing.arcAlpha(isLive = true)).isEqualTo(1f)
        assertThat(AudioProgressRing.arcAlpha(isLive = false)).isEqualTo(0.4f)
        assertThat(AudioProgressRing.TRACK_ALPHA).isEqualTo(0.2f)
    }

    @Test fun `sous l anneau le pourcentage commence hors du cercle a deux dp du trait`() {
        assertThat(AudioProgressRing.percentBelowTopDp(discDp = 40f)).isEqualTo(20f + 4f + 2f)
        assertThat(AudioProgressRing.percentBelowTopDp(discDp = 40f)).isGreaterThan(AudioProgressRing.diameterDp(40f) / 2f)
    }

    @Test fun `le pourcentage pose sous l anneau s ecrit en petit sans pastille`() {
        assertThat(AudioProgressRing.BELOW_LABEL_FONT_SP).isEqualTo(9f)
    }

    @Test fun `l anneau entoure le bouton pret ou a telecharger et laisse la place au transfert en cours`() {
        assertThat(AudioProgressRing.showsPlaybackRing(me.meeshy.sdk.model.media.AudioAvailability.Ready)).isTrue()
        assertThat(AudioProgressRing.showsPlaybackRing(me.meeshy.sdk.model.media.AudioAvailability.NeedsDownload)).isTrue()
        assertThat(AudioProgressRing.showsPlaybackRing(me.meeshy.sdk.model.media.AudioAvailability.Downloading(0.3))).isFalse()
    }

    @Test fun `le compteur a contour se pose au centre de l onde`() {
        assertThat(AudioCounterPlacement.CENTER_FRACTION).isEqualTo(0.5f)
        assertThat(AudioCounterPlacement.OUTLINE_DP).isEqualTo(2f)
        assertThat(AudioCounterPlacement.fontSp(isCompact = false)).isEqualTo(11f)
        assertThat(AudioCounterPlacement.fontSp(isCompact = true)).isEqualTo(10f)
    }

    @Test fun `le pourcentage sous l anneau tient sur une ligne serree, sans creuser de vide avant la suite`() {
        assertThat(AudioProgressRing.BELOW_LABEL_HEIGHT_DP).isLessThan(AudioProgressRing.LABEL_HEIGHT_DP)
        assertThat(AudioProgressRing.BELOW_LABEL_HEIGHT_DP).isAtLeast(AudioProgressRing.BELOW_LABEL_FONT_SP)
    }

    @Test fun `pendant un telechargement qui compte, le pourcentage dit le transfert`() {
        assertThat(AudioProgressRing.shownFraction(AudioAvailability.Downloading(progress = 0.4), isLive = false, playbackFraction = 0.9)).isWithin(1e-9).of(0.4)
    }

    @Test fun `un telechargement encore muet ne montre aucun pourcentage au repos`() {
        assertThat(AudioProgressRing.shownFraction(AudioAvailability.Downloading(progress = 0.0), isLive = false, playbackFraction = 0.9)).isNull()
    }

    @Test fun `en lecture ou en pause, le pourcentage dit la lecture`() {
        assertThat(AudioProgressRing.shownFraction(AudioAvailability.Ready, isLive = true, playbackFraction = 0.25)).isWithin(1e-9).of(0.25)
        assertThat(AudioProgressRing.shownFraction(AudioAvailability.NeedsDownload, isLive = true, playbackFraction = 0.0)).isWithin(1e-9).of(0.0)
    }

    @Test fun `au repos comme a la fin, aucun pourcentage ne s'ecrit`() {
        assertThat(AudioProgressRing.shownFraction(AudioAvailability.Ready, isLive = false, playbackFraction = 0.0)).isNull()
        assertThat(AudioProgressRing.shownFraction(AudioAvailability.Ready, isLive = false, playbackFraction = 1.0)).isNull()
        assertThat(AudioProgressRing.shownFraction(AudioAvailability.NeedsDownload, isLive = false, playbackFraction = 0.4)).isNull()
    }

    @Test fun `le pourcentage se pose dans la marge de la rangee, qui ne s'allonge pas en plus`() {
        val depth = AudioProgressRing.OUTSET_DP + AudioProgressRing.BELOW_LABEL_GAP_DP + AudioProgressRing.BELOW_LABEL_HEIGHT_DP
        assertThat(AudioProgressRing.rowPaddingUnderPercentDp(clearanceDp = 6f)).isEqualTo(0f)
        assertThat(AudioProgressRing.rowPaddingUnderPercentDp(clearanceDp = 12f)).isEqualTo(0f)
        assertThat(AudioProgressRing.rowPaddingUnderPercentDp(clearanceDp = depth + 3f)).isWithin(1e-4f).of(3f)
    }
}

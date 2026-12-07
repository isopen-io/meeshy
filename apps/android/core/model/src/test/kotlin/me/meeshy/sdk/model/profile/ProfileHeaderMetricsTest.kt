package me.meeshy.sdk.model.profile

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.banner.EntityBannerLayout
import me.meeshy.sdk.model.banner.EntityBannerSurface
import org.junit.Test

class ProfileHeaderMetricsTest {
    @Test
    fun `progress is zero at rest and for positive offsets`() {
        assertThat(ProfileHeaderMetrics.progress(0f)).isEqualTo(0f)
        assertThat(ProfileHeaderMetrics.progress(80f)).isEqualTo(0f)
    }

    @Test
    fun `progress reaches one at the collapse distance and stays there`() {
        assertThat(ProfileHeaderMetrics.progress(-120f)).isEqualTo(1f)
        assertThat(ProfileHeaderMetrics.progress(-900f)).isEqualTo(1f)
        assertThat(ProfileHeaderMetrics.progress(-60f)).isEqualTo(0.5f)
    }

    @Test
    fun `progress is monotone`() {
        val values = (0..150 step 10).map { ProfileHeaderMetrics.progress(-it.toFloat()) }
        assertThat(values).isInOrder()
    }

    @Test
    fun `constants match iOS`() {
        assertThat(EntityBannerLayout.height(EntityBannerSurface.CARD, 390f)).isEqualTo(130f)
        assertThat(ProfileHeaderMetrics.COLLAPSED_BAR_DP).isEqualTo(52f)
    }

    @Test
    fun `la banniere passe de 130 a 52 dp et perd 60 pour cent d'opacite`() {
        val expanded = EntityBannerLayout.height(EntityBannerSurface.CARD, 390f)

        assertThat(ProfileHeaderMetrics.bannerHeightDp(0f, expanded)).isEqualTo(130f)
        assertThat(ProfileHeaderMetrics.bannerHeightDp(1f, expanded)).isEqualTo(52f)
        assertThat(ProfileHeaderMetrics.bannerHeightDp(0.5f, expanded)).isEqualTo(91f)
        assertThat(ProfileHeaderMetrics.bannerAlpha(1f)).isWithin(1e-6f).of(0.4f)
        assertThat(ProfileHeaderMetrics.bannerHeightDp(3f, expanded)).isEqualTo(52f)
    }

    @Test
    fun `le repli part de la hauteur que la loi donne a la largeur de la fiche`() {
        val narrow = EntityBannerLayout.height(EntityBannerSurface.CARD, 240f)
        val tablet = EntityBannerLayout.height(EntityBannerSurface.CARD, 840f)

        assertThat(ProfileHeaderMetrics.bannerHeightDp(0f, narrow)).isEqualTo(96f)
        assertThat(ProfileHeaderMetrics.bannerHeightDp(0.5f, narrow)).isEqualTo(74f)
        assertThat(ProfileHeaderMetrics.bannerHeightDp(1f, narrow)).isEqualTo(52f)
        assertThat(ProfileHeaderMetrics.bannerHeightDp(0f, tablet)).isEqualTo(176f)
        assertThat(ProfileHeaderMetrics.bannerHeightDp(1f, tablet)).isEqualTo(52f)
    }

    @Test
    fun `l'identite retrecit de 12 pour cent et s'efface`() {
        assertThat(ProfileHeaderMetrics.identityScale(0f)).isEqualTo(1f)
        assertThat(ProfileHeaderMetrics.identityScale(1f)).isWithin(1e-6f).of(0.88f)
        assertThat(ProfileHeaderMetrics.identityAlpha(1f)).isEqualTo(0f)
        assertThat(ProfileHeaderMetrics.identityAlpha(0.25f)).isEqualTo(0.75f)
    }

    @Test
    fun `les onglets glissent sous la barre compacte`() {
        assertThat(ProfileHeaderMetrics.tabBarTopInsetDp(0f)).isEqualTo(0f)
        assertThat(ProfileHeaderMetrics.tabBarTopInsetDp(1f)).isEqualTo(52f)
    }

    @Test
    fun `la barre compacte ne prend le relais qu'au-dela de la moitie`() {
        assertThat(ProfileHeaderMetrics.compactBarOwnsIdentity(0.5f)).isFalse()
        assertThat(ProfileHeaderMetrics.compactBarOwnsIdentity(0.51f)).isTrue()
    }

    @Test
    fun `un en-tete sorti de l'ecran vaut un repli complet`() {
        assertThat(ProfileHeaderMetrics.scrolledDp(firstVisibleIndex = 0, firstVisibleOffsetDp = 30f)).isEqualTo(30f)
        assertThat(ProfileHeaderMetrics.scrolledDp(firstVisibleIndex = 2, firstVisibleOffsetDp = 0f)).isEqualTo(120f)
        assertThat(ProfileHeaderMetrics.progress(-ProfileHeaderMetrics.scrolledDp(1, 0f))).isEqualTo(1f)
    }
}

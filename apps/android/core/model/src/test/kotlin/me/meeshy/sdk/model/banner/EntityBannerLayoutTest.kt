package me.meeshy.sdk.model.banner

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class EntityBannerLayoutTest {

    private fun height(surface: EntityBannerSurface, widthDp: Float): Float = EntityBannerLayout.height(surface, widthDp)

    @Test
    fun `une fiche prend le tiers de sa largeur`() {
        assertThat(height(EntityBannerSurface.CARD, 390f)).isWithin(TOLERANCE).of(130f)
        assertThat(height(EntityBannerSurface.CARD, 358f)).isWithin(TOLERANCE).of(119.3333f)
        assertThat(height(EntityBannerSurface.CARD, 350f)).isWithin(TOLERANCE).of(116.6667f)
    }

    @Test
    fun `une fiche reste entre ses bornes sur un ecran etroit comme sur une tablette`() {
        assertThat(height(EntityBannerSurface.CARD, 240f)).isEqualTo(96f)
        assertThat(height(EntityBannerSurface.CARD, 840f)).isEqualTo(176f)
    }

    @Test
    fun `l'en-tete d'une petite carte suit sa largeur entre 44 et 64`() {
        assertThat(height(EntityBannerSurface.STRIP, 164f)).isWithin(TOLERANCE).of(54.6667f)
        assertThat(height(EntityBannerSurface.STRIP, 96f)).isEqualTo(44f)
        assertThat(height(EntityBannerSurface.STRIP, 320f)).isEqualTo(64f)
    }

    @Test
    fun `la carte d'une conversation suit sa largeur entre 64 et 96`() {
        assertThat(height(EntityBannerSurface.LINK, 240f)).isEqualTo(80f)
        assertThat(height(EntityBannerSurface.LINK, 284f)).isWithin(TOLERANCE).of(94.6667f)
        assertThat(height(EntityBannerSurface.LINK, 150f)).isEqualTo(64f)
        assertThat(height(EntityBannerSurface.LINK, 390f)).isEqualTo(96f)
    }

    @Test
    fun `le ruban et le heros sont des fonds a hauteur fixe`() {
        listOf(0f, 164f, 390f, 1200f).forEach { width ->
            assertThat(height(EntityBannerSurface.RIBBON, width)).isEqualTo(44f)
            assertThat(height(EntityBannerSurface.HERO, width)).isEqualTo(318f)
        }
    }

    @Test
    fun `une largeur inconnue rend le plancher de la surface`() {
        listOf(0f, -12f, Float.NaN, Float.POSITIVE_INFINITY).forEach { width ->
            assertThat(height(EntityBannerSurface.CARD, width)).isEqualTo(96f)
            assertThat(height(EntityBannerSurface.LINK, width)).isEqualTo(64f)
            assertThat(height(EntityBannerSurface.STRIP, width)).isEqualTo(44f)
        }
    }

    @Test
    fun `les bornes d'une surface se lisent sans largeur`() {
        assertThat(EntityBannerLayout.minHeight(EntityBannerSurface.CARD)).isEqualTo(96f)
        assertThat(EntityBannerLayout.maxHeight(EntityBannerSurface.CARD)).isEqualTo(176f)
        assertThat(EntityBannerLayout.minHeight(EntityBannerSurface.LINK)).isEqualTo(64f)
        assertThat(EntityBannerLayout.maxHeight(EntityBannerSurface.LINK)).isEqualTo(96f)
        assertThat(EntityBannerLayout.minHeight(EntityBannerSurface.HERO)).isEqualTo(EntityBannerLayout.maxHeight(EntityBannerSurface.HERO))
    }

    @Test
    fun `l'avatar mord sur la banniere de la moitie de son empreinte`() {
        mapOf(96f to 48f, 90f to 45f, 80f to 40f, 76f to 38f, 72f to 36f, 64f to 32f, 56f to 28f, 52f to 26f).forEach { (avatar, bite) ->
            assertThat(EntityBannerLayout.avatarOverlap(avatar)).isEqualTo(bite)
        }
    }

    @Test
    fun `un avatar sans empreinte ne mord pas`() {
        listOf(0f, -8f, Float.NaN).forEach { avatar ->
            assertThat(EntityBannerLayout.avatarOverlap(avatar)).isEqualTo(0f)
        }
    }

    @Test
    fun `le rapport du cadre est celui de la loi et du recadrage`() {
        assertThat(EntityBannerLayout.FRAME_ASPECT.toDouble()).isEqualTo(EntityBanner.Law.FRAME_ASPECT)
        assertThat(EntityBannerLayout.FRAME_ASPECT).isEqualTo(3f)
    }

    @Test
    fun `la projection ne s'ecarte jamais de la loi generee`() {
        EntityBannerSurface.entries.forEach { surface ->
            listOf(0f, 96f, 164f, 240f, 320f, 390f, 412f, 600f, 840f, 1280f).forEach { width ->
                val law = EntityBanner.resolve(surface, width.toDouble(), avatar = 80.0)
                assertThat(height(surface, width)).isEqualTo(law.height.toFloat())
                assertThat(EntityBannerLayout.minHeight(surface)).isEqualTo(law.minHeight.toFloat())
                assertThat(EntityBannerLayout.maxHeight(surface)).isEqualTo(law.maxHeight.toFloat())
                assertThat(EntityBannerLayout.avatarOverlap(80f)).isEqualTo(law.avatarOverlap.toFloat())
            }
        }
    }

    private companion object {
        const val TOLERANCE = 0.001f
    }
}

package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * #21925 — la matière de la surcouche suit iOS `LongPressVeilLaw` : un assombrissement de 30 % sur une matière, et le
 * repli OPAQUE (blanc 0,86 en clair, 0,08 en sombre) là où le système ne sait pas flouter (sous l'API 31) ou quand la
 * transparence est réduite. Le menu n'est jamais translucide au point de laisser lire le fil.
 */
class MessageOverlayMaterialTest {

    @Test
    fun `sous l'API 31, la matiere du voile et le menu sont opaques`() {
        val matter = MessageOverlayMaterial.matter(sdkInt = 28, reduceTransparency = false)
        assertThat(matter).isEqualTo(OverlayMatter.Opaque)
        assertThat(MessageOverlayMaterial.matterAlpha(matter)).isEqualTo(1f)
        assertThat(MessageOverlayMaterial.menuAlpha(matter)).isEqualTo(1f)
    }

    @Test
    fun `des l'API 31, la matiere devient translucide`() {
        val matter = MessageOverlayMaterial.matter(sdkInt = 31, reduceTransparency = false)
        assertThat(matter).isEqualTo(OverlayMatter.Translucent)
        assertThat(MessageOverlayMaterial.matterAlpha(matter)).isLessThan(1f)
        assertThat(MessageOverlayMaterial.menuAlpha(matter)).isAtLeast(0.94f)
    }

    @Test
    fun `la transparence reduite garde le repli opaque sur toute version`() {
        assertThat(MessageOverlayMaterial.matter(sdkInt = 34, reduceTransparency = true)).isEqualTo(OverlayMatter.Opaque)
    }

    @Test
    fun `le blanc de la matiere et l'assombrissement sont ceux d'iOS`() {
        assertThat(MessageOverlayMaterial.matterWhite(dark = false)).isEqualTo(0.86f)
        assertThat(MessageOverlayMaterial.matterWhite(dark = true)).isEqualTo(0.08f)
        assertThat(MessageOverlayMaterial.DIM).isEqualTo(0.30f)
    }
}

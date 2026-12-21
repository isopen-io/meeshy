package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ShareLinkPickerRowTypeTest {

    @Test
    fun `une rangee ne repete pas le type que sa section dit deja`() {
        listOf("group", "community", "channel", "public", "GROUP").forEach { type ->
            assertThat(ShareLinkPickerSection.typeAddsToSection(type)).isFalse()
        }
    }

    @Test
    fun `une diffusion dans les canaux et un global dans le public se disent`() {
        assertThat(ShareLinkPickerSection.typeAddsToSection("broadcast")).isTrue()
        assertThat(ShareLinkPickerSection.typeAddsToSection("global")).isTrue()
    }

    @Test
    fun `un type inconnu rangee dans les groupes ne s'annonce pas`() {
        assertThat(ShareLinkPickerSection.typeAddsToSection("direct")).isFalse()
    }
}

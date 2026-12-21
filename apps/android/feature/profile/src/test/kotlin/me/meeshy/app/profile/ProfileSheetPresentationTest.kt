package me.meeshy.app.profile

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * La fiche d'une personne s'ouvre en entier (#21930), comme le plein écran d'iOS (`profileCover`) : une demi-feuille
 * ne montrait que l'en-tête et les onglets, et rien de ce qu'ils annoncent.
 */
class ProfileSheetPresentationTest {

    @Test
    fun `the profile sheet never stops at half height`() {
        assertThat(ProfileSheetPresentation.SKIPS_HALF_HEIGHT).isTrue()
    }
}

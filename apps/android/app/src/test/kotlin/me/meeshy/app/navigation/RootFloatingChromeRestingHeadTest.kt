package me.meeshy.app.navigation

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #21994 — seule la liste des conversations publie une tête au repos que les disques flottants évitent. */
class RootFloatingChromeRestingHeadTest {

    @Test
    fun `la tete de la liste des conversations gare les disques sous elle`() {
        assertThat(floatingRestingHeadApplies(Routes.CONVERSATIONS)).isTrue()
    }

    @Test
    fun `ailleurs, une tete encore composee pendant une transition ne deplace rien`() {
        assertThat(floatingRestingHeadApplies(Routes.FEED)).isFalse()
        assertThat(floatingRestingHeadApplies(Routes.SETTINGS)).isFalse()
        assertThat(floatingRestingHeadApplies(null)).isFalse()
    }
}

package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ComposerRestLawTest {
    @Test fun `une barre vide et sans focus est au repos`() {
        assertThat(ComposerRestLaw.isAtRest(ComposerRestLaw.Context())).isTrue()
    }

    @Test fun `chaque engagement la sort du repos`() {
        val engaged = listOf(
            ComposerRestLaw.Context(engaged = true),
            ComposerRestLaw.Context(hasContent = true),
            ComposerRestLaw.Context(recording = true),
            ComposerRestLaw.Context(panelOpen = true),
            ComposerRestLaw.Context(accompanied = true),
            ComposerRestLaw.Context(bandOpen = true),
        )
        engaged.forEach { assertThat(ComposerRestLaw.isAtRest(it)).isFalse() }
    }

    @Test fun `au repos le champ prend au plus la moitie de la largeur, agrandi toute la largeur`() {
        assertThat(ComposerRestLaw.FIELD_SHARE).isAtMost(0.5f)
        assertThat(ComposerRestLaw.fieldFraction(atRest = true)).isEqualTo(ComposerRestLaw.FIELD_SHARE)
        assertThat(ComposerRestLaw.fieldFraction(atRest = false)).isEqualTo(1f)
    }
}

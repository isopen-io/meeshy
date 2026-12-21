package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * MA FICHE OUVERTE D'OFFICE (directive porteur du 2026-12-06, #22199) : la carte de tous s'ouvre avec la configuration de mon
 * partage posée en bas ; la carte d'UNE personne garde sa feuille à elle ; l'entrée « partager ma position » ouvre le partage.
 */
class OwnLocationPanelOpeningTest {
    @Test
    fun `la carte de tous ouvre ma fiche sans toucher`() {
        assertThat(OwnLocationPanel.atOpening(focusUserId = null, opensSharing = false)).isEqualTo(OwnLocationPanel.CARD)
    }

    @Test
    fun `l'entrée du partage ouvre la feuille de partage`() {
        assertThat(OwnLocationPanel.atOpening(focusUserId = null, opensSharing = true)).isEqualTo(OwnLocationPanel.SHARE)
    }

    @Test
    fun `la carte d'une personne laisse sa feuille à cette personne`() {
        assertThat(OwnLocationPanel.atOpening(focusUserId = "u2", opensSharing = false)).isNull()
    }
}

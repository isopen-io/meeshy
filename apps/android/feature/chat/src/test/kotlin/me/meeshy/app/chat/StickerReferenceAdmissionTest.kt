package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ConversationClearance
import org.junit.Test

/** #22993 — un GIF de fournisseur ne s'offre et ne part que dans une conversation connue claire. */
class StickerReferenceAdmissionTest {

    @Test
    fun `mode inconnu ou chiffre, aucune puce et aucun envoi`() {
        assertThat(StickerReferenceAdmission.admits(ConversationClearance.UNKNOWN, threadShowsEndToEnd = false)).isFalse()
        assertThat(StickerReferenceAdmission.admits(ConversationClearance.END_TO_END, threadShowsEndToEnd = false)).isFalse()
    }

    @Test
    fun `une conversation connue claire l'offre, sauf si son fil montre du bout en bout`() {
        assertThat(StickerReferenceAdmission.admits(ConversationClearance.CLEAR, threadShowsEndToEnd = false)).isTrue()
        assertThat(StickerReferenceAdmission.admits(ConversationClearance.CLEAR, threadShowsEndToEnd = true)).isFalse()
    }
}

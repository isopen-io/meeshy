package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ConversationVaultErasure.Origin
import org.junit.Test

/**
 * #24409 — une annonce de la passerelle ne vide jamais le coffre d'une conversation ; seul le geste de cet utilisateur
 * sur cet appareil le vide, une fois que la passerelle a répondu à sa demande.
 */
class ConversationVaultErasureTest {

    @Test
    fun `une annonce de la passerelle ne vide jamais le coffre, meme si tout dit que c'est fait`() {
        assertThat(ConversationVaultErasure.erases(Origin.SERVER_ANNOUNCEMENT, accepted = true)).isFalse()
        assertThat(ConversationVaultErasure.erases(Origin.SERVER_ANNOUNCEMENT, accepted = false)).isFalse()
        assertThat(ConversationVaultErasure.erases(Origin.SERVER_ANNOUNCEMENT, accepted = true, httpStatus = 410)).isFalse()
        assertThat(ConversationVaultErasure.erases(Origin.SERVER_ANNOUNCEMENT, accepted = false, httpStatus = 404, errorCode = "CONVERSATION_NOT_FOUND")).isFalse()
    }

    @Test
    fun `mon geste accepte par la passerelle vide le coffre`() {
        assertThat(ConversationVaultErasure.erases(Origin.OWN_GESTURE, accepted = true)).isTrue()
    }

    @Test
    fun `mon geste que la passerelle dit deja fait vide le coffre`() {
        assertThat(ConversationVaultErasure.erases(Origin.OWN_GESTURE, accepted = false, httpStatus = 410)).isTrue()
        assertThat(ConversationVaultErasure.erases(Origin.OWN_GESTURE, accepted = false, httpStatus = 404, errorCode = "CONVERSATION_NOT_FOUND")).isTrue()
    }

    @Test
    fun `mon geste refuse garde ses clairs`() {
        listOf(400, 401, 403, 409, 422).forEach { status ->
            assertThat(ConversationVaultErasure.erases(Origin.OWN_GESTURE, accepted = false, httpStatus = status, errorCode = "FORBIDDEN")).isFalse()
        }
    }

    @Test
    fun `mon geste qui n'a pas atteint la passerelle garde ses clairs`() {
        assertThat(ConversationVaultErasure.erases(Origin.OWN_GESTURE, accepted = false)).isFalse()
        listOf(429, 500, 503).forEach { status ->
            assertThat(ConversationVaultErasure.erases(Origin.OWN_GESTURE, accepted = false, httpStatus = status)).isFalse()
        }
    }

    @Test
    fun `un 404 nu vient d'un mandataire, il ne dit pas que le geste est fait`() {
        assertThat(ConversationVaultErasure.alreadyApplied(404, null)).isFalse()
        assertThat(ConversationVaultErasure.alreadyApplied(404, "HTTP_404")).isFalse()
        assertThat(ConversationVaultErasure.erases(Origin.OWN_GESTURE, accepted = false, httpStatus = 404, errorCode = "HTTP_404")).isFalse()
    }

    @Test
    fun `aucune reponse sans statut ne dit que le geste est fait`() {
        assertThat(ConversationVaultErasure.alreadyApplied(null, "CONVERSATION_NOT_FOUND")).isFalse()
    }
}

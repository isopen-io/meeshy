package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ConversationVaultErasure.Origin
import org.junit.Test

/**
 * #24493 — `message:hidden-for-me`, `conversation:deleted`, `conversation:closed` et `conversation:obsoleted` ne sont
 * signés par personne : sur une ligne ou un fil scellés, ils masquent et ne retirent rien du cache. Seul le geste de cet
 * appareil retire.
 */
class SealedCacheRetentionTest {

    private fun clear() = ApiMessage(id = "m1", conversationId = "c1", senderId = "alice", content = "bonjour")

    private fun sealed(encryptionMode: String? = "e2ee") = clear().copy(
        content = EndToEndRegime.CONTENT_PLACEHOLDER, isEncrypted = true, encryptionMode = encryptionMode,
    )

    @Test
    fun `une annonce ne retire jamais une ligne scellee, avec ou sans son mode`() {
        assertThat(SealedCacheRetention.dropsRow(Origin.SERVER_ANNOUNCEMENT, conversationSealed = false, row = sealed())).isFalse()
        assertThat(SealedCacheRetention.dropsRow(Origin.SERVER_ANNOUNCEMENT, conversationSealed = false, row = sealed(encryptionMode = null))).isFalse()
        assertThat(SealedCacheRetention.dropsRow(Origin.SERVER_ANNOUNCEMENT, conversationSealed = false, row = sealed(encryptionMode = " E2EE "))).isFalse()
    }

    @Test
    fun `une annonce ne retire aucune ligne d'une conversation apprise chiffree, meme ecrite avant l'activation`() {
        assertThat(SealedCacheRetention.dropsRow(Origin.SERVER_ANNOUNCEMENT, conversationSealed = true, row = clear())).isFalse()
        assertThat(SealedCacheRetention.dropsRow(Origin.SERVER_ANNOUNCEMENT, conversationSealed = true, row = sealed())).isFalse()
    }

    @Test
    fun `une annonce retire une ligne en clair d'une conversation en clair`() {
        assertThat(SealedCacheRetention.dropsRow(Origin.SERVER_ANNOUNCEMENT, conversationSealed = false, row = clear())).isTrue()
        assertThat(SealedCacheRetention.dropsRow(Origin.SERVER_ANNOUNCEMENT, conversationSealed = false, row = clear().copy(isEncrypted = true, encryptionMode = "server"))).isTrue()
    }

    @Test
    fun `le geste de cet appareil retire la ligne, scellee ou non`() {
        assertThat(SealedCacheRetention.dropsRow(Origin.OWN_GESTURE, conversationSealed = true, row = sealed())).isTrue()
        assertThat(SealedCacheRetention.dropsRow(Origin.OWN_GESTURE, conversationSealed = false, row = clear())).isTrue()
    }

    @Test
    fun `une annonce ferme le fil d'une conversation scellee sans vider ses lignes`() {
        assertThat(SealedCacheRetention.dropsThread(Origin.SERVER_ANNOUNCEMENT, conversationSealed = true)).isFalse()
    }

    @Test
    fun `une annonce vide le fil d'une conversation en clair`() {
        assertThat(SealedCacheRetention.dropsThread(Origin.SERVER_ANNOUNCEMENT, conversationSealed = false)).isTrue()
    }

    @Test
    fun `le geste de cet appareil vide le fil, scelle ou non`() {
        assertThat(SealedCacheRetention.dropsThread(Origin.OWN_GESTURE, conversationSealed = true)).isTrue()
        assertThat(SealedCacheRetention.dropsThread(Origin.OWN_GESTURE, conversationSealed = false)).isTrue()
    }
}

package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * #24341, #24343 — en bout en bout, réactions et épingle voyagent en signaux chiffrés : ce que la passerelle
 * ANNONCE ou SERT en clair sur une ligne scellée n'est jamais tenu pour vrai.
 */
class ServedSignalAdmissionTest {

    private fun message(id: String = "m1", encryptionMode: String? = null) = ApiMessage(
        id = id,
        conversationId = "c1",
        senderId = "alice",
        content = if (encryptionMode == null) "bonjour" else EndToEndRegime.CONTENT_PLACEHOLDER,
        isEncrypted = encryptionMode != null,
        encryptionMode = encryptionMode,
    )

    /** Une ligne scellée servie SANS mode : `isEncrypted` seul, comme le coffre la reconnaît. */
    private fun modeless(id: String = "m1") = message(id).copy(content = EndToEndRegime.CONTENT_PLACEHOLDER, isEncrypted = true)

    @Test
    fun `une reaction ou une epingle annoncee en clair ne s'applique pas a une ligne chiffree de bout en bout`() {
        assertThat(ServedSignalAdmission.applies(conversationSealed = false, row = message(encryptionMode = "e2ee"))).isFalse()
        assertThat(ServedSignalAdmission.applies(conversationSealed = false, row = message(encryptionMode = " E2EE "))).isFalse()
    }

    @Test
    fun `ni a une ligne scellee que la passerelle sert sans son mode`() {
        assertThat(ServedSignalAdmission.applies(conversationSealed = false, row = modeless())).isFalse()
        assertThat(ServedSignalAdmission.applies(conversationSealed = false, row = modeless().copy(encryptionMode = "server"))).isFalse()
        assertThat(ServedSignalAdmission.applies(conversationSealed = false, row = message().copy(isEncrypted = false, encryptionMode = "e2ee"))).isFalse()
    }

    @Test
    fun `elle s'applique a une ligne chiffree que la passerelle sait lire`() {
        val readable = message().copy(isEncrypted = true)
        assertThat(ServedSignalAdmission.applies(conversationSealed = false, row = readable.copy(encryptionMode = "server"))).isTrue()
        assertThat(ServedSignalAdmission.applies(conversationSealed = false, row = readable.copy(encryptionMode = " Hybrid "))).isTrue()
    }

    @Test
    fun `ni a une ligne ecrite avant l'activation d'une conversation scellee`() {
        assertThat(ServedSignalAdmission.applies(conversationSealed = true, row = message())).isFalse()
        assertThat(ServedSignalAdmission.applies(conversationSealed = true, row = null)).isFalse()
    }

    @Test
    fun `elle s'applique a une ligne en clair d'une conversation en clair, et a une ligne encore inconnue`() {
        assertThat(ServedSignalAdmission.applies(conversationSealed = false, row = message())).isTrue()
        assertThat(ServedSignalAdmission.applies(conversationSealed = false, row = null)).isTrue()
    }

    @Test
    fun `un message scelle servi sans mode, ou en clair dans une conversation scellee, entre sans reaction ni epingle`() {
        val forged = mapOf("💔" to 1)
        val modeless = modeless().copy(reactionSummary = forged, pinnedAt = "2026-12-01T10:00:00Z", pinnedBy = "bob")
        val clearInSealed = message().copy(reactionSummary = forged, pinnedAt = "2026-12-01T10:00:00Z")

        val bare = ServedSignalAdmission.firstServed(modeless, conversationSealed = false)
        val bareInSealed = ServedSignalAdmission.firstServed(clearInSealed, conversationSealed = true)

        assertThat(bare.reactionSummary).isNull()
        assertThat(bare.pinnedAt).isNull()
        assertThat(bare.pinnedBy).isNull()
        assertThat(bareInSealed.reactionSummary).isNull()
        assertThat(bareInSealed.pinnedAt).isNull()
        assertThat(bareInSealed.content).isEqualTo("bonjour")
    }

    @Test
    fun `un message chiffre servi pour la premiere fois n'apporte ni reaction ni epingle`() {
        val served = message(encryptionMode = "e2ee").copy(
            reactionSummary = mapOf("❤️" to 1),
            reactionRows = listOf(ReactionRow(id = "r1", messageId = "m1", participantId = "bob", emoji = "❤️")),
            currentUserReactions = listOf("❤️"),
            reactionCount = 1,
            pinnedAt = "2026-12-01T10:00:00Z",
            pinnedBy = "bob",
        )

        val admitted = ServedSignalAdmission.firstServed(served, conversationSealed = false)

        assertThat(admitted.reactionSummary).isNull()
        assertThat(admitted.reactionRows).isNull()
        assertThat(admitted.currentUserReactions).isNull()
        assertThat(admitted.reactionCount).isNull()
        assertThat(admitted.pinnedAt).isNull()
        assertThat(admitted.pinnedBy).isNull()
        assertThat(admitted.content).isEqualTo(EndToEndRegime.CONTENT_PLACEHOLDER)
    }

    @Test
    fun `un message en clair servi pour la premiere fois garde ses reactions et son epingle`() {
        val served = message().copy(reactionSummary = mapOf("❤️" to 1), pinnedAt = "2026-12-01T10:00:00Z", pinnedBy = "bob")

        assertThat(ServedSignalAdmission.firstServed(served, conversationSealed = false)).isSameInstanceAs(served)
    }

    @Test
    fun `un message chiffre sans reaction ni epingle est rendu tel quel`() {
        val served = message(encryptionMode = "e2ee")

        assertThat(ServedSignalAdmission.firstServed(served, conversationSealed = false)).isSameInstanceAs(served)
    }
}

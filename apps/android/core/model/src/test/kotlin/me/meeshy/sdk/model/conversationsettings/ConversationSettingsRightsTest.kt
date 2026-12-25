package me.meeshy.sdk.model.conversationsettings

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiParticipant
import me.meeshy.sdk.model.ConversationCommonSettings.BackgroundScope
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.relation.RelationLevel
import org.junit.Test

/** Qui change quoi sur la page « Réglages » : les autres voient la même ligne, à lire. */
class ConversationSettingsRightsTest {

    private val me = MeeshyUser(id = "me", username = "me", displayName = "Me", role = "USER", isAnonymous = false)

    private fun conversation(type: String = "group", role: String? = "member", encryption: String? = null, active: Boolean = true) = ApiConversation(
        id = "c1",
        type = type,
        title = "Équipe",
        isActive = active,
        currentUserRole = role,
        encryptionMode = encryption,
        participants = listOf(ApiParticipant(id = "p1", userId = "me", role = role), ApiParticipant(id = "p2", userId = "peer")),
    )

    private fun rights(
        conversation: ApiConversation,
        user: MeeshyUser? = me,
        blocked: Boolean = false,
        level: RelationLevel = RelationLevel.FRIEND,
    ) = ConversationSettingsRights.of(conversation, user, peerBlocked = blocked, peerLevel = level)

    @Test
    fun `un administrateur change tout, sauf supprimer pour tous`() {
        val rights = rights(conversation(role = "admin"))

        assertThat(rights.details).isTrue()
        assertThat(rights.permissions).isTrue()
        assertThat(rights.lifetime).isTrue()
        assertThat(rights.sharedBackground).isEqualTo(BackgroundScope.ALL)
        assertThat(rights.deleteForAll).isFalse()
    }

    @Test
    fun `le createur supprime pour tous`() {
        assertThat(rights(conversation(role = "creator")).deleteForAll).isTrue()
    }

    @Test
    fun `un moderateur garde le titre, la description et les images`() {
        val rights = rights(conversation(role = "moderator"))

        assertThat(rights.details).isTrue()
        assertThat(rights.permissions).isFalse()
        assertThat(rights.lifetime).isFalse()
        assertThat(rights.sharedBackground).isEqualTo(BackgroundScope.NONE)
    }

    @Test
    fun `un simple membre lit tout et ne change rien`() {
        assertThat(rights(conversation(role = "member"))).isEqualTo(ConversationSettingsRights.READ_ONLY)
    }

    @Test
    fun `en prive, les deux reglent la duree et le fond, jamais un titre ni des permissions`() {
        val rights = rights(conversation(type = "direct"))

        assertThat(rights.lifetime).isTrue()
        assertThat(rights.sharedBackground).isEqualTo(BackgroundScope.ALL)
        assertThat(rights.details).isFalse()
        assertThat(rights.permissions).isFalse()
        assertThat(rights.deleteForAll).isFalse()
    }

    @Test
    fun `sous Ami, le fond commun d un prive se choisit au catalogue`() {
        assertThat(rights(conversation(type = "direct"), level = RelationLevel.ACQUAINTANCE).sharedBackground).isEqualTo(BackgroundScope.CATALOG)
    }

    @Test
    fun `chiffre de bout en bout, aucun fichier commun`() {
        assertThat(rights(conversation(role = "admin", encryption = "e2ee")).sharedBackground).isEqualTo(BackgroundScope.CATALOG)
    }

    @Test
    fun `un blocage ferme les reglages communs du prive`() {
        val rights = rights(conversation(type = "direct"), blocked = true)

        assertThat(rights.lifetime).isFalse()
        assertThat(rights.sharedBackground).isEqualTo(BackgroundScope.NONE)
    }

    @Test
    fun `la conversation globale et un lecteur inconnu ne changent rien`() {
        assertThat(rights(conversation(type = "global", role = "admin"))).isEqualTo(ConversationSettingsRights.READ_ONLY)
        assertThat(rights(conversation(role = null), user = null)).isEqualTo(ConversationSettingsRights.READ_ONLY)
    }

    @Test
    fun `le role se lit aussi dans la liste des membres`() {
        val served = conversation(role = "admin").copy(currentUserRole = null)

        assertThat(rights(served).permissions).isTrue()
    }
}

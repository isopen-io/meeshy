package me.meeshy.app.contacts

import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.friend.EmailInvitationRefusal
import org.junit.Test

/** Chaque cause de refus a SA phrase, et les phrases françaises sont celles du contrat de l'invitation. */
class InvitationRefusalStringsTest {

    private val androidRoot: File = generateSequence(File(System.getProperty("user.dir").orEmpty()).absoluteFile) { it.parentFile }
        .first { File(it, "i18n/manifest/contacts.json").isFile }

    private val french: Map<String, String> =
        Regex("""<string name="([^"]+)"[^>]*>(.*?)</string>""", RegexOption.DOT_MATCHES_ALL)
            .findAll(File(androidRoot, "feature/contacts/src/main/res/values-fr/strings_invitation_erreurs.xml").readText())
            .associate { it.groupValues[1] to it.groupValues[2].replace("\\'", "'") }

    @Test
    fun `every refusal resolves to a distinct sentence`() {
        val texts = EmailInvitationRefusal.entries.map { refusalText(it) }

        assertThat(texts).containsNoDuplicates()
        assertThat(refusalText(EmailInvitationRefusal.OTHER)).isEqualTo(R.string.contacts_discover_email_error)
    }

    @Test
    fun `the French refusals say why the invitation failed`() {
        assertThat(french["contacts_invite_error_invalid_address"]).isEqualTo("Cette adresse e-mail n'est pas valide.")
        assertThat(french["contacts_invite_error_already_member"])
            .isEqualTo("Cette personne est déjà sur Meeshy. Cherche-la dans Amis pour l'ajouter.")
        assertThat(french["contacts_invite_error_opted_out"]).isEqualTo("Cette adresse ne souhaite plus recevoir d'invitations.")
        assertThat(french["contacts_invite_error_rate_limited"]).isEqualTo("Trop d'invitations envoyées. Réessaie dans une heure.")
        assertThat(french["contacts_invite_error_service_unavailable"])
            .isEqualTo("L'envoi d'e-mails est indisponible pour le moment. Réessaie plus tard.")
        assertThat(french["contacts_invite_error_email_not_verified"]).isEqualTo("Confirme ton adresse e-mail pour inviter quelqu'un.")
        assertThat(french["contacts_invite_error_offline"]).isEqualTo("Pas de connexion. Réessaie une fois en ligne.")
    }

    @Test
    fun `the French field help is short`() {
        assertThat(french["contacts_invite_email_own"]).isEqualTo("C'est ton adresse.")
        assertThat(french["contacts_invite_phone_incomplete"]).isEqualTo("Numéro incomplet")
    }
}

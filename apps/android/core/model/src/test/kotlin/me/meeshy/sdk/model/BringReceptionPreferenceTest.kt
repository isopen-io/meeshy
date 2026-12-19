package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Test

/**
 * « Recevoir des Bring » (#18834, iso iOS #16609) : l'interrupteur GLOBAL `notification.bringEnabled` qu'obéit
 * `BringService` côté passerelle (#14407). Absent = reçu ; coupé, il part sous SA clé ; une réponse qui ne le sert pas
 * garde la valeur locale, si bien qu'un refus posé ailleurs n'est jamais rallumé par un ancien serveur.
 */
class BringReceptionPreferenceTest {

    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    @Test
    fun `absent du stockage et du fil, le Bring est recu`() {
        assertThat(UserNotificationPreferences().bringEnabled).isTrue()
        assertThat(json.decodeFromString<UserNotificationPreferences>("{}").bringEnabled).isTrue()
    }

    @Test
    fun `la rangee se range parmi les appels, entre les appels entrants et le talkie`() {
        val descriptor = NotificationTypeCatalog.descriptors.single { it.type == NotificationType.BRING }
        val calls = NotificationTypeCatalog.sections(UserNotificationPreferences())
            .first { it.category == NotificationCategory.CALLS }
            .items.map { it.type }

        assertThat(descriptor.category).isEqualTo(NotificationCategory.CALLS)
        assertThat(calls.take(3)).containsExactly(
            NotificationType.INCOMING_CALL, NotificationType.BRING, NotificationType.TALKIE,
        ).inOrder()
    }

    @Test
    fun `couper le Bring ne touche que sa cle`() {
        val off = NotificationTypeCatalog.toggle(UserNotificationPreferences(), NotificationType.BRING, enabled = false)

        assertThat(off.bringEnabled).isFalse()
        assertThat(NotificationTypeCatalog.isEnabled(off, NotificationType.BRING)).isFalse()
        assertThat(off.copy(bringEnabled = true)).isEqualTo(UserNotificationPreferences())
    }

    @Test
    fun `le corps envoye porte bringEnabled sous son nom de fil`() {
        val body = NotificationPreferenceSyncBody.from(UserNotificationPreferences(bringEnabled = false))
        val wire = json.parseToJsonElement(json.encodeToString(body)).jsonObject

        assertThat(wire["bringEnabled"].toString()).isEqualTo("false")
    }

    @Test
    fun `la valeur servie s applique, une reponse muette garde la valeur locale`() {
        val local = UserNotificationPreferences(bringEnabled = false)
        val served = NotificationPreferenceSyncBody.from(UserNotificationPreferences())

        assertThat(served.toPreferences(local).bringEnabled).isTrue()
        assertThat(served.copy(bringEnabled = null).toPreferences(local).bringEnabled).isFalse()
    }
}

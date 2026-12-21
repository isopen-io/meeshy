package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Test

/**
 * « Recevoir le talkie » (#20707) : l'interrupteur GLOBAL `notification.talkieEnabled` qu'obéit `talkieGate`
 * côté passerelle (#14407). Absent = reçu ; coupé, il part sous SA clé ; une réponse qui ne le sert pas garde
 * la valeur locale, si bien qu'un refus posé ailleurs n'est jamais rallumé par un ancien serveur.
 */
class TalkieReceptionPreferenceTest {

    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    @Test
    fun `absent du stockage et du fil, le talkie est recu`() {
        assertThat(UserNotificationPreferences().talkieEnabled).isTrue()
        assertThat(json.decodeFromString<UserNotificationPreferences>("{}").talkieEnabled).isTrue()
    }

    @Test
    fun `la rangee se range parmi les appels, apres les appels entrants et le Bring`() {
        val descriptor = NotificationTypeCatalog.descriptors.single { it.type == NotificationType.TALKIE }
        val calls = NotificationTypeCatalog.sections(UserNotificationPreferences())
            .first { it.category == NotificationCategory.CALLS }
            .items.map { it.type }

        assertThat(descriptor.category).isEqualTo(NotificationCategory.CALLS)
        assertThat(calls.take(3)).containsExactly(
            NotificationType.INCOMING_CALL, NotificationType.BRING, NotificationType.TALKIE,
        ).inOrder()
    }

    @Test
    fun `couper le talkie ne touche que sa cle`() {
        val off = NotificationTypeCatalog.toggle(UserNotificationPreferences(), NotificationType.TALKIE, enabled = false)

        assertThat(off.talkieEnabled).isFalse()
        assertThat(NotificationTypeCatalog.isEnabled(off, NotificationType.TALKIE)).isFalse()
        assertThat(off.copy(talkieEnabled = true)).isEqualTo(UserNotificationPreferences())
    }

    @Test
    fun `le corps envoye porte talkieEnabled sous son nom de fil`() {
        val body = NotificationPreferenceSyncBody.from(UserNotificationPreferences(talkieEnabled = false))
        val wire = json.parseToJsonElement(json.encodeToString(body)).jsonObject

        assertThat(wire["talkieEnabled"].toString()).isEqualTo("false")
    }

    @Test
    fun `la valeur servie s applique, une reponse muette garde la valeur locale`() {
        val local = UserNotificationPreferences(talkieEnabled = false)
        val served = NotificationPreferenceSyncBody.from(UserNotificationPreferences())

        assertThat(served.toPreferences(local).talkieEnabled).isTrue()
        assertThat(served.copy(talkieEnabled = null).toPreferences(local).talkieEnabled).isFalse()
    }
}

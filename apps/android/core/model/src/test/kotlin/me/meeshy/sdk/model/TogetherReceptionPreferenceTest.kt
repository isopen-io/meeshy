package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Test

/**
 * « Recevoir les invitations « ensemble » » (#17989, iso iOS #17988) : l'interrupteur GLOBAL `notification.togetherEnabled`
 * qu'obéit `togetherReception` côté passerelle (#17023). Absent = reçu ; coupé, il part sous SA clé ; une réponse qui ne le
 * sert pas garde la valeur locale, si bien qu'un refus posé ailleurs n'est jamais rallumé par un ancien serveur.
 */
class TogetherReceptionPreferenceTest {

    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    @Test
    fun `absentes du stockage et du fil, les invitations ensemble sont recues`() {
        assertThat(UserNotificationPreferences().togetherEnabled).isTrue()
        assertThat(json.decodeFromString<UserNotificationPreferences>("{}").togetherEnabled).isTrue()
    }

    @Test
    fun `la rangee se range parmi les appels, juste apres le talkie`() {
        val descriptor = NotificationTypeCatalog.descriptors.single { it.type == NotificationType.TOGETHER }
        val calls = NotificationTypeCatalog.sections(UserNotificationPreferences())
            .first { it.category == NotificationCategory.CALLS }
            .items.map { it.type }

        assertThat(descriptor.category).isEqualTo(NotificationCategory.CALLS)
        assertThat(calls.take(4)).containsExactly(
            NotificationType.INCOMING_CALL, NotificationType.BRING, NotificationType.TALKIE, NotificationType.TOGETHER,
        ).inOrder()
    }

    @Test
    fun `couper les invitations ensemble ne touche que leur cle`() {
        val off = NotificationTypeCatalog.toggle(UserNotificationPreferences(), NotificationType.TOGETHER, enabled = false)

        assertThat(off.togetherEnabled).isFalse()
        assertThat(NotificationTypeCatalog.isEnabled(off, NotificationType.TOGETHER)).isFalse()
        assertThat(off.copy(togetherEnabled = true)).isEqualTo(UserNotificationPreferences())
    }

    @Test
    fun `le corps envoye porte togetherEnabled sous son nom de fil`() {
        val body = NotificationPreferenceSyncBody.from(UserNotificationPreferences(togetherEnabled = false))
        val wire = json.parseToJsonElement(json.encodeToString(body)).jsonObject

        assertThat(wire["togetherEnabled"].toString()).isEqualTo("false")
    }

    @Test
    fun `la valeur servie s applique, une reponse muette garde la valeur locale`() {
        val local = UserNotificationPreferences(togetherEnabled = false)
        val served = NotificationPreferenceSyncBody.from(UserNotificationPreferences())

        assertThat(served.toPreferences(local).togetherEnabled).isTrue()
        assertThat(served.copy(togetherEnabled = null).toPreferences(local).togetherEnabled).isFalse()
    }
}

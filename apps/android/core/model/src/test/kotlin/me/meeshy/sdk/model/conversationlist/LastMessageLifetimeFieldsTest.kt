package me.meeshy.sdk.model.conversationlist

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.ApiConversationLastMessage
import org.junit.Test

/** Deux champs facultatifs sur le dernier message de la liste : un serveur qui ne les sert pas encore se lit comme avant. */
class LastMessageLifetimeFieldsTest {

    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    private fun read(fields: String) = json.decodeFromString<ApiConversationLastMessage>("""{"id":"m1","content":"Salut"$fields}""")

    @Test
    fun `la duree et l echeance se lisent quand elles sont servies`() {
        val message = read(""","lifetimeSeconds":3600,"lifetimeEndsAt":"2026-12-25T10:00:00.000Z"""")

        assertThat(message.lifetimeSeconds).isEqualTo(3_600)
        assertThat(message.lifetimeEndsAt).isEqualTo("2026-12-25T10:00:00.000Z")
    }

    @Test
    fun `absentes ou nulles, elles ne disent rien`() {
        assertThat(read("").lifetimeSeconds).isNull()
        assertThat(read("").lifetimeEndsAt).isNull()
        assertThat(read(""","lifetimeSeconds":3600,"lifetimeEndsAt":null""").lifetimeEndsAt).isNull()
    }
}

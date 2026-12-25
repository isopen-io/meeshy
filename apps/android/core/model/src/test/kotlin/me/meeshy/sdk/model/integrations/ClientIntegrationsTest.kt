package me.meeshy.sdk.model.integrations

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Test

class ClientIntegrationsTest {
    private val key = "abcdefghijklmnop_0123"

    private fun served(body: String): ClientIntegrations = ClientIntegrations.from(Json.parseToJsonElement(body).jsonObject)

    @Test
    fun `une cle servie ouvre KLIPY`() {
        assertThat(served("""{"klipy":{"key":"$key"}}""").klipyKey).isEqualTo(key)
    }

    @Test
    fun `une cle absente, nulle ou mal formee ferme le service`() {
        listOf("""{}""", """{"klipy":null}""", """{"klipy":{}}""", """{"klipy":{"key":"court"}}""", """{"klipy":{"key":12345678901234567890}}""", """{"klipy":{"key":"abcdefghijklmnop/../x"}}""")
            .forEach { assertThat(served(it).klipyKey).isNull() }
        assertThat(ClientIntegrations.from(null).klipyKey).isNull()
    }

    @Test
    fun `une cle ne s'imprime pas`() {
        assertThat(served("""{"klipy":{"key":"$key"}}""").toString()).doesNotContain(key)
    }
}

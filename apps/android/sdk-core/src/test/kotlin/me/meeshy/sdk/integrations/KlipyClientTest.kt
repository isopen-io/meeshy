package me.meeshy.sdk.integrations

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.model.integrations.KlipyKind
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Test

/** Miroir de `KlipyClientTests` d'iOS : l'appareil appelle KLIPY en direct (#22993, #22989). */
class KlipyClientTest {

    private fun client(wire: KlipyWire) = KlipyClient(KLIPY_KEY, "c-1", wire) { "fr" }

    private fun KlipyWire.asked(): HttpUrl = sent.first().url.toHttpUrl()

    @Test
    fun `les tendances partent chez KLIPY avec la cle dans le chemin et le customer_id`() = runTest {
        val wire = KlipyWire(klipyPage(klipyItem("a")))

        assertThat(client(wire).trending(KlipyKind.GIFS, 1).items.map { it.slug }).containsExactly("a")

        val url = wire.asked()
        assertThat(url.scheme to url.host).isEqualTo("https" to "api.klipy.com")
        assertThat(url.encodedPath).isEqualTo("/api/v1/$KLIPY_KEY/gifs/trending")
        val query = url.queryParameterNames.associateWith { url.queryParameter(it) }
        assertThat(query).containsExactly("page", "1", "per_page", "24", "locale", "fr", "customer_id", "c-1", "rating", "pg")
    }

    @Test
    fun `la recherche porte la requete, et une recherche vide rend les tendances`() = runTest {
        val wire = KlipyWire(klipyPage())
        client(wire).search(KlipyKind.STICKERS, "  chat roux ", 3)
        client(wire).search(KlipyKind.STICKERS, "   ", 1)

        assertThat(wire.asked().encodedPath).isEqualTo("/api/v1/$KLIPY_KEY/stickers/search")
        assertThat(wire.asked().queryParameter("q")).isEqualTo("chat roux")
        assertThat(wire.asked().queryParameter("page")).isEqualTo("3")
        assertThat(wire.sent[1].url.toHttpUrl().encodedPath).endsWith("/stickers/trending")
    }

    @Test
    fun `un refus ou une reponse illisible est une erreur, qui ne porte pas la cle`() = runTest {
        for (wire in listOf(KlipyWire(status = 401), KlipyWire("pas du json"))) {
            val failure = runCatching { client(wire).trending(KlipyKind.GIFS, 1) }.exceptionOrNull()
            assertThat(failure).isInstanceOf(KlipyException::class.java)
            assertThat(failure.toString()).doesNotContain(KLIPY_KEY)
            assertThat(wire.sent.single().toString()).doesNotContain(KLIPY_KEY)
        }
    }

    @Test
    fun `chaque envoi est signale, et un signalement perdu n'echoue pas`() = runTest {
        val wire = KlipyWire()
        client(wire).share(KlipyKind.STICKERS, "chat", " chat ")
        assertThat(wire.asked().encodedPath).isEqualTo("/api/v1/$KLIPY_KEY/stickers/share/chat")
        val body = Json.parseToJsonElement(wire.sent.single().json!!).jsonObject.mapValues { it.value.jsonPrimitive.content }
        assertThat(body).containsExactly("customer_id", "c-1", "q", "chat")

        client(KlipyWire(isCut = true)).share(KlipyKind.GIFS, "chat", null)
    }

    @Test
    fun `items demande les slugs groupes, avec le customer_id et le classement de contenu`() = runTest {
        val wire = KlipyWire(klipyPage(klipyItem("a"), klipyItem("b")))
        assertThat(client(wire).items(KlipyKind.GIFS, listOf("a", "b", "a")).map { it.slug }).containsExactly("a", "b").inOrder()
        assertThat(wire.asked().encodedPath).isEqualTo("/api/v1/$KLIPY_KEY/gifs/items")
        assertThat(wire.asked().queryParameter("slugs")).isEqualTo("a,b")
        assertThat(wire.asked().queryParameter("customer_id")).isEqualTo("c-1")
        assertThat(wire.asked().queryParameter("rating")).isEqualTo("pg")
    }

    @Test
    fun `au-dela d'un lot, items decoupe en plusieurs requetes`() = runTest {
        val wire = KlipyWire(klipyPage())
        client(wire).items(KlipyKind.STICKERS, List(KlipyClient.ITEMS_BATCH + 1) { "s$it" })
        assertThat(wire.sent).hasSize(2)
    }

    @Test
    fun `items leve quand rien n'a repondu`() = runTest {
        val failure = runCatching { client(KlipyWire(isCut = true)).items(KlipyKind.GIFS, listOf("a")) }.exceptionOrNull()
        assertThat(failure).isInstanceOf(IOException::class.java)
    }

    @Test
    fun `seul un slug de la grammaire des references est demande ou signale`() = runTest {
        val wire = KlipyWire(klipyPage())
        client(wire).items(KlipyKind.GIFS, listOf("a,b", "../x", "a&b", "a#b", "a%20", ".."))
        client(wire).share(KlipyKind.GIFS, "..", null)
        assertThat(wire.sent).isEmpty()
    }
}

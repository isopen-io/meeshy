package me.meeshy.sdk.integrations

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.integrations.KlipyKind
import me.meeshy.sdk.model.integrations.KlipyMedia
import me.meeshy.sdk.model.integrations.KlipyPage
import me.meeshy.sdk.model.sticker.ref.ProviderMediaRef
import org.junit.Test

/** Miroir de `KlipyRefResolverTests` d'iOS : un média KLIPY se résout chez le LECTEUR (#22993). */
class KlipyMediaResolverTest {

    private class Catalogue(vararg served: KlipyMedia, var fails: Boolean = false) : KlipySearching {
        private val served = served.toList()
        val calls = mutableListOf<Pair<KlipyKind, List<String>>>()

        override suspend fun items(kind: KlipyKind, slugs: List<String>): List<KlipyMedia> {
            calls += kind to slugs
            if (fails) throw IOException("coupé")
            return served.filter { it.kind == kind && it.slug in slugs }
        }

        override suspend fun trending(kind: KlipyKind, page: Int): KlipyPage = error("jamais")
        override suspend fun search(kind: KlipyKind, query: String, page: Int): KlipyPage = error("jamais")
        override suspend fun share(kind: KlipyKind, slug: String, query: String?) = error("jamais")
    }

    private fun ref(slug: String, kind: KlipyKind = KlipyKind.GIFS): ProviderMediaRef = klipyMedia(slug, kind).reference!!

    private fun TestScope.resolver(catalogue: KlipySearching?, cdn: KlipyTransport = KlipyWire("GIF89a"), budget: Int = 1_000) =
        KlipyMediaResolver({ catalogue }, cdn, backgroundScope, { currentTimeMs }, byteBudget = budget)

    private val TestScope.currentTimeMs: Long get() = testScheduler.currentTime

    private fun ByteArray?.text(): String? = this?.decodeToString()

    @Test
    fun `les slugs demandes ensemble partent en une requete par genre`() = runTest {
        val catalogue = Catalogue(klipyMedia("a"), klipyMedia("b"), klipyMedia("c", KlipyKind.STICKERS))
        val resolver = resolver(catalogue)
        val asked = listOf(ref("a"), ref("b"), ref("a"), ref("c", KlipyKind.STICKERS)).map { async { resolver.resolve(it).text() } }
        assertThat(asked.map { it.await() }.toSet()).containsExactly("GIF89a")
        assertThat(catalogue.calls).containsExactly(KlipyKind.GIFS to listOf("a", "b"), KlipyKind.STICKERS to listOf("c"))
    }

    @Test
    fun `un media resolu se resert de la memoire, et ses octets viennent du rendu anime`() = runTest {
        val catalogue = Catalogue(klipyMedia("a"))
        val cdn = KlipyWire("GIF89a")
        val resolver = resolver(catalogue, cdn)
        assertThat(resolver.stored(ref("a"))).isNull()
        resolver.resolve(ref("a"))
        assertThat(resolver.stored(ref("a")).text()).isEqualTo("GIF89a")
        resolver.resolve(ref("a"))
        assertThat(catalogue.calls).hasSize(1)
        assertThat(cdn.sent.map { it.url }).containsExactly("https://static.klipy.com/a-sm.webp")
    }

    @Test
    fun `l'apercu de la grille vient droit du CDN, et la bulle envoyee s'en sert`() = runTest {
        val catalogue = Catalogue()
        val cdn = KlipyWire("GIF89a")
        val resolver = resolver(catalogue, cdn)
        assertThat(resolver.preview(klipyMedia("a")).text()).isEqualTo("GIF89a")
        assertThat(resolver.resolve(ref("a")).text()).isEqualTo("GIF89a")
        assertThat(catalogue.calls).isEmpty()
        assertThat(cdn.sent.map { it.url }).containsExactly("https://static.klipy.com/a-sm.webp")
        assertThat(resolver.preview(klipyMedia("b", cdn = "https://evil.test"))).isNull()
        assertThat(cdn.sent).hasSize(1)
    }

    @Test
    fun `sans cle servie, tout manque, et l'absence ne se garde pas`() = runTest {
        var client: KlipySearching? = null
        val resolver = KlipyMediaResolver({ client }, KlipyWire("GIF89a"), backgroundScope, { currentTimeMs })
        assertThat(resolver.resolve(ref("a"))).isNull()
        client = Catalogue(klipyMedia("a"))
        assertThat(resolver.resolve(ref("a")).text()).isEqualTo("GIF89a")
    }

    @Test
    fun `un rendu hors du CDN de KLIPY n'est jamais charge`() = runTest {
        val cdn = KlipyWire("GIF89a")
        assertThat(resolver(Catalogue(klipyMedia("a", cdn = "https://evil.test")), cdn).resolve(ref("a"))).isNull()
        assertThat(cdn.sent).isEmpty()
    }

    @Test
    fun `une absence prouvee se garde cinq minutes, puis se redemande`() = runTest {
        val empty = Catalogue()
        val resolver = resolver(empty)
        repeat(2) { assertThat(resolver.resolve(ref("retire"))).isNull() }
        assertThat(empty.calls).hasSize(1)
        testScheduler.advanceTimeBy(300_000)
        resolver.resolve(ref("retire"))
        assertThat(empty.calls).hasSize(2)
    }

    @Test
    fun `un echec passager ne se garde pas`() = runTest {
        val catalogue = Catalogue(klipyMedia("a"), fails = true)
        val cdn = KlipyWire(status = 503)
        val resolver = resolver(catalogue, cdn)
        assertThat(resolver.resolve(ref("a"))).isNull()
        catalogue.fails = false
        assertThat(resolver.resolve(ref("a"))).isNull()
        cdn.status = 200
        cdn.body = "GIF89a"
        assertThat(resolver.resolve(ref("a")).text()).isEqualTo("GIF89a")
    }

    @Test
    fun `une resolution partie avant la purge n'ecrit rien apres elle`() = runTest {
        val gate = CompletableDeferred<Unit>()
        val cdn = object : KlipyTransport {
            override suspend fun send(request: KlipyRequest): KlipyReply {
                gate.await()
                return KlipyReply(200, "GIF89a".encodeToByteArray())
            }
        }
        val resolver = resolver(Catalogue(klipyMedia("a")), cdn)
        val inFlight = async { resolver.resolve(ref("a")) }
        testScheduler.advanceTimeBy(100)
        runCurrent()
        resolver.clear()
        gate.complete(Unit)
        inFlight.await()
        assertThat(resolver.stored(ref("a"))).isNull()
    }

    @Test
    fun `au-dela du budget, le moins recent s'oublie, et un seul media se garde toujours`() = runTest {
        val resolver = resolver(Catalogue(klipyMedia("a"), klipyMedia("b"), klipyMedia("c")), budget = 12)
        resolver.resolve(ref("a"))
        resolver.resolve(ref("b"))
        resolver.stored(ref("a"))
        resolver.resolve(ref("c"))
        assertThat(resolver.stored(ref("b"))).isNull()
        assertThat(resolver.stored(ref("a"))).isNotNull()
        assertThat(resolver.stored(ref("c"))).isNotNull()
    }
}

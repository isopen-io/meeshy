package me.meeshy.sdk.integrations

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.integrations.KlipyKind
import me.meeshy.sdk.model.integrations.KlipyMedia
import me.meeshy.sdk.model.integrations.KlipyPage
import me.meeshy.sdk.model.sticker.ref.ProviderMediaRef
import org.junit.Test

/** Miroir de `StickerGifFeedTests` d'iOS : ce que la puce GIF montre et envoie (#22993). */
class KlipyFeedTest {

    private class Provider(var answer: suspend (query: String, page: Int) -> KlipyPage) : KlipySearching {
        val asked = mutableListOf<String>()
        val shared = mutableListOf<String>()
        var sharing = CompletableDeferred(Unit)

        override suspend fun trending(kind: KlipyKind, page: Int): KlipyPage {
            asked += "tendances ${kind.path} $page"
            return answer("", page)
        }

        override suspend fun search(kind: KlipyKind, query: String, page: Int): KlipyPage {
            asked += "$query ${kind.path} $page"
            return answer(query, page)
        }

        override suspend fun items(kind: KlipyKind, slugs: List<String>): List<KlipyMedia> = error("jamais")

        override suspend fun share(kind: KlipyKind, slug: String, query: String?) {
            sharing.await()
            shared += "$slug|$query"
        }
    }

    private fun page(number: Int, vararg slugs: String, hasNext: Boolean = true) = KlipyPage(slugs.map { klipyMedia(it) }, number, hasNext)

    private fun KlipyFeed.slugs(): List<String> = state.value.items.map { it.slug }

    @Test
    fun `sans mot les tendances, avec un mot la recherche, dans l'ordre servi`() = runTest {
        val provider = Provider { query, number -> if (query.isEmpty()) page(number, "z", "a") else page(number, "chat") }
        val feed = KlipyFeed(provider)
        feed.load(" ", KlipyKind.GIFS)
        assertThat(feed.slugs()).containsExactly("z", "a").inOrder()
        feed.load(" chat ", KlipyKind.STICKERS)
        assertThat(feed.slugs()).containsExactly("chat")
        assertThat(provider.asked).containsExactly("tendances gifs 1", "chat stickers 1").inOrder()
    }

    @Test
    fun `la page suivante s'ajoute sans doublon, et la derniere arrete la demande`() = runTest {
        val provider = Provider { _, number -> if (number == 1) page(1, "a", "b", "b") else page(2, "b", "c", hasNext = false) }
        val feed = KlipyFeed(provider)
        feed.load("", KlipyKind.GIFS)
        feed.loadMore()
        feed.loadMore()
        assertThat(feed.slugs()).containsExactly("a", "b", "c").inOrder()
        assertThat(provider.asked).hasSize(2)
    }

    @Test
    fun `rien trouve et KLIPY muet se disent differemment, et une page suivante perdue garde la grille`() = runTest {
        val provider = Provider { _, number -> page(number, hasNext = false) }
        val feed = KlipyFeed(provider)
        assertThat(feed.state.value.phase).isEqualTo(KlipyFeed.Phase.IDLE)
        feed.load("xyz", KlipyKind.GIFS)
        assertThat(feed.state.value.phase).isEqualTo(KlipyFeed.Phase.EMPTY)
        provider.answer = { _, _ -> throw IOException("coupé") }
        feed.load("xyz", KlipyKind.GIFS)
        assertThat(feed.state.value.phase).isEqualTo(KlipyFeed.Phase.FAILED)
        provider.answer = { _, number -> if (number == 1) page(1, "a") else throw IOException("coupé") }
        feed.load("a", KlipyKind.GIFS)
        feed.loadMore()
        assertThat(feed.state.value).isEqualTo(KlipyFeed.State(KlipyFeed.Phase.LOADED, listOf(klipyMedia("a"))))
    }

    @Test
    fun `une reponse arrivee apres une nouvelle demande est ignoree`() = runTest {
        val late = CompletableDeferred<KlipyPage>()
        val provider = Provider { query, number -> if (query == "lent") late.await() else page(number, "vite") }
        val feed = KlipyFeed(provider)
        val slow = launch { feed.load("lent", KlipyKind.GIFS) }
        runCurrent()
        assertThat(feed.state.value.phase).isEqualTo(KlipyFeed.Phase.LOADING)
        feed.load("vite", KlipyKind.GIFS)
        late.complete(page(1, "lent"))
        slow.join()
        assertThat(feed.slugs()).containsExactly("vite")
    }

    @Test
    fun `le bas de l'ancienne grille ne demande rien pendant une nouvelle recherche, qui continue a sa page 2`() = runTest {
        val first = CompletableDeferred<KlipyPage>()
        val provider = Provider { query, number -> if (query == "chat" && number == 1) first.await() else page(number, "$query$number") }
        val feed = KlipyFeed(provider)
        feed.load("", KlipyKind.GIFS)
        feed.loadMore()
        feed.loadMore()
        val searching = launch { feed.load("chat", KlipyKind.GIFS) }
        runCurrent()
        feed.loadMore()
        assertThat(provider.asked.last()).isEqualTo("chat gifs 1")
        first.complete(page(1, "chat1"))
        searching.join()
        feed.loadMore()
        assertThat(provider.asked.takeLast(2)).containsExactly("chat gifs 1", "chat gifs 2").inOrder()
        assertThat(feed.slugs()).containsExactly("chat1", "chat2").inOrder()
    }

    @Test
    fun `un choix envoie sa reference puis se signale, meme si la feuille se ferme`() = runTest {
        val provider = Provider { _, number -> page(number, "a") }.apply { sharing = CompletableDeferred() }
        val sent = mutableListOf<ProviderMediaRef>()
        val sheet = launch { KlipyFeed(provider).pick(klipyMedia("a"), " chat ") { sent += it; true } }
        runCurrent()
        sheet.cancel()
        provider.sharing.complete(Unit)
        sheet.join()
        assertThat(sent).containsExactly(klipyMedia("a").reference)
        assertThat(provider.shared).containsExactly("a|chat")
    }

    @Test
    fun `un choix que la conversation refuse ne se signale pas`() = runTest {
        val provider = Provider { _, number -> page(number, "a") }
        KlipyFeed(provider).pick(klipyMedia("a"), "chat") { false }
        assertThat(provider.shared).isEmpty()
    }
}

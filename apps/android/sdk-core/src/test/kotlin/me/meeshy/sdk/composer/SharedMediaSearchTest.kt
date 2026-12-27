package me.meeshy.sdk.composer

import com.google.common.truth.Truth.assertThat
import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.yield
import me.meeshy.core.crypto.primitives.StreamingSeal
import me.meeshy.core.database.entity.MessageEntity
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.SealedDocumentStore
import me.meeshy.sdk.lock.ConversationSeal
import me.meeshy.sdk.model.Pagination
import me.meeshy.sdk.model.composer.ComposerFilesFilter
import me.meeshy.sdk.model.composer.SharedMediaAsk
import me.meeshy.sdk.model.composer.SharedMediaItem
import me.meeshy.sdk.model.composer.SharedMediaPage
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.PagedResult
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Les pièces de mes conversations servies par le serveur (#23090) : les gardes de l'appareil, et ce qui se garde. */
class SharedMediaSearchTest {
    @get:Rule val folder = TemporaryFolder()

    private val seal = StreamingSeal.ephemeral()
    private var clock = 1_000_000L
    private val time = object : CacheClock {
        override fun nowMillis(): Long = clock
    }
    private var owner: String? = "moi"
    private var seals: (String) -> ConversationSeal = { ConversationSeal.OPEN }
    private var known: List<MessageEntity> = emptyList()
    private val cursors = mutableListOf<String?>()
    private var fetch: suspend (String?) -> NetworkResult<PagedResult<SharedMediaPage>> = { page(item(1)) }
    private val media = SharedMediaAsk(ComposerFilesFilter.MEDIA, "")
    private val typed = SharedMediaAsk(ComposerFilesFilter.MEDIA, "plage")

    private fun shelf() = SharedMediaShelf(
        SealedDocumentStore(File(folder.root, "docs"), "t", SharedMediaShelf.POLICY, { seal }, time), time,
    )

    private fun search(shelf: SharedMediaShelf = shelf()) = SharedMediaSearch(
        fetch = { _, cursor -> cursors += cursor; fetch(cursor) },
        shelf = shelf, owner = { owner }, seal = { seals(it) },
        withheld = { ids -> withheldAmong(known.filter { it.serverId in ids }) },
        lists = { it.fileUrl.startsWith("/") },
        io = Dispatchers.Unconfined,
    )

    private fun item(id: Int, conversation: String = "c1") = SharedMediaItem(
        id = "p$id", messageId = "m$id", conversationId = conversation, originalName = "p$id.jpg", mimeType = "image/jpeg", fileUrl = "/f/$id",
    )

    private fun page(vararg items: SharedMediaItem, next: String? = null) = NetworkResult.Success(
        PagedResult(SharedMediaPage(items.toList()), Pagination(hasMore = next != null, nextCursor = next)),
    )

    private fun down(code: String) = NetworkResult.Failure(ApiError("x", code))

    private fun SharedMediaAnswer.ids() = (this as SharedMediaAnswer.Served).files.map { it.attachmentId }
    private fun ask(ask: SharedMediaAsk = media) = runBlocking { search().search(ask) }

    private fun message(flags: String = "", deletedAt: Long? = null) = MessageEntity(
        id = "m1", conversationId = "c1", seq = null, createdAt = 1L, cachedAt = 0L, serverId = "m1", deletedAt = deletedAt,
        payload = """{"id":"m1","conversationId":"c1","createdAt":"2026-12-03T10:00:00.000Z"$flags}""",
    )

    private fun assertWithheld(row: MessageEntity) {
        known = listOf(row)
        fetch = { page(item(1), item(2)) }
        assertThat(ask().ids()).containsExactly("p2")
    }

    @Test
    fun `ce que l'appareil sait d'un message ordinaire ne retire rien`() {
        known = listOf(message())
        assertThat(ask().ids()).containsExactly("p1")
    }

    @Test
    fun `la pièce d'un message supprimé sur l'appareil s'écarte`() = assertWithheld(message(deletedAt = 5L))

    @Test
    fun `la pièce d'un message que sa charge dit supprimé s'écarte`() = assertWithheld(message(""","deletedAt":"2026-12-03T11:00:00.000Z""""))

    @Test
    fun `la pièce d'un message à vue unique s'écarte`() = assertWithheld(message(""","isViewOnce":true"""))

    @Test
    fun `la pièce d'un message flouté s'écarte`() = assertWithheld(message(""","isBlurred":true"""))

    @Test
    fun `la pièce d'un message éphémère s'écarte`() = assertWithheld(message(""","expiresAt":"2030-01-01T00:00:00.000Z""""))

    @Test
    fun `la pièce d'un message chiffré s'écarte`() = assertWithheld(message(""","isEncrypted":true,"encryptionMode":"e2ee""""))

    @Test
    fun `la pièce d'un message protégé par ses seuls effets s'écarte`() = assertWithheld(message(""","effectFlags":4"""))

    @Test
    fun `la pièce d'un message que l'appareil ne sait pas relire s'écarte`() = assertWithheld(message().copy(payload = "{"))

    @Test
    fun `une conversation verrouillée ne montre rien et ne vide pas la puce`() {
        seals = { if (it == "secrete") ConversationSeal.LOCKED else ConversationSeal.OPEN }
        fetch = { cursor -> if (cursor == null) page(*(1..50).map { item(it, "secrete") }.toTypedArray(), next = "p50") else page(item(51)) }
        assertThat(ask().ids()).containsExactly("p51")
        assertThat(cursors).containsExactly(null, "p50").inOrder()
    }

    @Test
    fun `la page pleine ne demande pas la suite`() {
        fetch = { page(*(1..50).map(::item).toTypedArray(), next = "p50") }
        assertThat(ask().ids()).hasSize(50)
        assertThat(cursors).hasSize(1)
    }

    @Test
    fun `dix pages écartées ne disent pas qu'il n'y a rien`() {
        seals = { ConversationSeal.LOCKED }
        fetch = { page(item(1), next = "suite") }
        assertThat(ask()).isEqualTo(SharedMediaAnswer.Failed)
        assertThat(cursors).hasSize(SharedMediaSearch.MAX_PAGES)
    }

    @Test
    fun `des verrous illisibles font attendre, puis la réponse vient`() = runBlocking<Unit> {
        var isKnown = false
        seals = { if (isKnown) ConversationSeal.OPEN else ConversationSeal.UNKNOWN }
        val answer = async { search().search(media) }
        yield()
        assertThat(withTimeoutOrNull(100) { answer.join() }).isNull()
        isKnown = true
        assertThat(answer.await().ids()).containsExactly("p1")
    }

    @Test
    fun `une adresse étrangère s'écarte`() {
        fetch = { page(item(1).copy(fileUrl = "https://ailleurs.example/x"), item(2)) }
        assertThat(ask().ids()).containsExactly("p2")
    }

    @Test
    fun `sans réseau, hors ligne, un refus est une panne`() {
        fetch = { down("NETWORK") }
        assertThat(ask()).isEqualTo(SharedMediaAnswer.Offline)
        fetch = { down("HTTP_500") }
        assertThat(ask()).isEqualTo(SharedMediaAnswer.Failed)
    }

    @Test
    fun `coupé en route, ce qui est venu se montre mais ne se garde pas`() = runBlocking<Unit> {
        fetch = { cursor -> if (cursor == null) page(item(1), next = "p1") else down("NETWORK") }
        val search = search()
        assertThat(search.search(media).ids()).containsExactly("p1")
        assertThat(search.kept(media)).isNull()
    }

    @Test
    fun `une famille servie se relit après un redémarrage, fraîche deux minutes`() = runBlocking<Unit> {
        search().search(media)
        assertThat(search().kept(media)!!.files.map { it.attachmentId }).containsExactly("p1")
        assertThat(search().kept(media)!!.isFresh).isTrue()
        clock += 2 * 60_000L
        assertThat(search().kept(media)!!.isFresh).isFalse()
    }

    @Test
    fun `un texte tapé ne se garde qu'en mémoire`() = runBlocking<Unit> {
        val search = search()
        search.search(typed)
        assertThat(search.kept(typed)).isNotNull()
        assertThat(search().kept(typed)).isNull()
    }

    @Test
    fun `ce qui est gardé repasse les gardes`() = runBlocking<Unit> {
        val search = search()
        search.search(media)
        seals = { ConversationSeal.LOCKED }
        assertThat(search.kept(media)!!.files).isEmpty()
        seals = { ConversationSeal.OPEN }
        known = listOf(message(deletedAt = 5L))
        assertThat(search.kept(media)!!.files).isEmpty()
    }

    @Test
    fun `un autre compte ne lit rien du premier, et la déconnexion efface tout`() = runBlocking<Unit> {
        val shelf = shelf()
        search(shelf).search(media)
        owner = "autre"
        assertThat(search(shelf).kept(media)).isNull()
        owner = "moi"
        shelf.clear()
        assertThat(search(shelf).kept(media)).isNull()
        assertThat(search().kept(media)).isNull()
    }

    @Test
    fun `une réponse venue après un changement de compte ne se garde pour personne`() = runBlocking<Unit> {
        val gate = CompletableDeferred<Unit>()
        fetch = { gate.await(); page(item(1)) }
        val search = search()
        val answer = async { search.search(media) }
        yield()
        owner = "autre"
        gate.complete(Unit)
        answer.await()
        assertThat(search.kept(media)).isNull()
        owner = "moi"
        assertThat(search.kept(media)).isNull()
    }
}

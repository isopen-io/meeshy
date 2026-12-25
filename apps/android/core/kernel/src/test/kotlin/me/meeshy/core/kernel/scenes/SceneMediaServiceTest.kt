package me.meeshy.core.kernel.scenes

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.service.KernelRequest
import me.meeshy.core.kernel.service.KernelResponse
import me.meeshy.core.kernel.service.KernelService
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelTransport
import org.junit.Test

/** `GET /me/media-library` (conception § 6.2) : la source « Scènes » lue par un transport simulé, comme `KernelService.sceneMedia` d'iOS. */
class SceneMediaServiceTest {

    private class FakeTransport(private val respond: (KernelRequest) -> KernelResponse) : KernelTransport {
        val requests = mutableListOf<KernelRequest>()
        override suspend fun send(request: KernelRequest): KernelResponse = respond(request).also { requests += request }
    }

    private fun ok(json: String) = KernelResponse(200, json.encodeToByteArray())

    private val onePage = """
        {"success":true,"data":[
          {"id":"m1","mimeType":"image/jpeg","fileUrl":"https://cdn/m1.jpg","thumbnailUrl":"https://cdn/t1.jpg","thumbHash":"h",
           "width":1080,"height":1920,"duration":null,"fileSize":2048,"originalName":"plage.jpg","inconnu":1,
           "origin":{"postId":"p1","type":"STORY","createdAt":"2026-12-02T09:30:00.000Z","mediaIndex":0,"mediaCount":2,"excerpt":"La plage"}},
          {"id":"m2","mimeType":"video/mp4","fileUrl":"https://cdn/m2.mp4",
           "origin":{"postId":"p1","type":"STORY","createdAt":"2026-12-02T09:30:00.000Z","mediaIndex":1,"mediaCount":2,"copiesEphemeralSource":true}}
        ],"pagination":{"limit":30,"hasMore":true,"nextCursor":"p1"}}
    """.trimIndent()

    @Test
    fun `une page de scenes garde chaque media, son origine et le curseur suivant`() = runTest {
        val transport = FakeTransport { ok(onePage) }

        val page = KernelService(transport).sceneMedia(SceneKind.STORY, cursor = null, query = null)

        assertThat(page.items.map { it.id }).containsExactly("m1", "m2").inOrder()
        assertThat(page.items.first().origin.postId).isEqualTo("p1")
        assertThat(page.items.first().origin.excerpt).isEqualTo("La plage")
        assertThat(page.items.first().originalName).isEqualTo("plage.jpg")
        assertThat(page.items.first().duration).isNull()
        assertThat(page.nextCursor).isEqualTo("p1")
    }

    @Test
    fun `la copie d'une story d'un autre se dit, et n'est jamais offerte au Kernel`() = runTest {
        val page = KernelService(FakeTransport { ok(onePage) }).sceneMedia(SceneKind.STORY, cursor = null, query = null)

        assertThat(page.items.first().copiesAnotherOnesWork).isFalse()
        assertThat(page.items.last().copiesAnotherOnesWork).isTrue()
    }

    @Test
    fun `la requete porte le genre, le curseur et la recherche taillee, jamais une recherche vide`() = runTest {
        val transport = FakeTransport { ok("""{"success":true,"data":[]}""") }
        val service = KernelService(transport)

        service.sceneMedia(SceneKind.REEL, cursor = "c9", query = "  plage ")
        service.sceneMedia(SceneKind.POST, cursor = null, query = "   ")

        assertThat(transport.requests.map { it.method }).containsExactly("GET", "GET")
        assertThat(transport.requests.map { it.path }).containsExactly("me/media-library", "me/media-library")
        assertThat(transport.requests.first().query).containsExactly("kind" to "reel", "cursor" to "c9", "q" to "plage").inOrder()
        assertThat(transport.requests.last().query).containsExactly("kind" to "post")
        assertThat(transport.requests.map { it.session }).containsExactly(null, null)
    }

    @Test
    fun `une page sans pagination n'a pas de suite`() = runTest {
        val page = KernelService(FakeTransport { ok("""{"success":true,"data":[]}""") }).sceneMedia(SceneKind.STORY, null, null)

        assertThat(page.items).isEmpty()
        assertThat(page.nextCursor).isNull()
    }

    private suspend fun refusal(status: Int, body: String): Throwable? = runCatching {
        KernelService(FakeTransport { KernelResponse(status, body.encodeToByteArray()) }).sceneMedia(SceneKind.STORY, null, null)
    }.exceptionOrNull()

    @Test
    fun `une passerelle sans la route se distingue d'une panne et d'un élément introuvable`() = runTest {
        val absent = """{"message":"Route GET:/api/v1/me/media-library not found","error":"Not Found","statusCode":404}"""

        assertThat(refusal(404, absent)).isEqualTo(SceneLibraryAbsent)
        assertThat(refusal(503, "{}")).isEqualTo(KernelServiceError.Unavailable)
        assertThat(refusal(404, """{"success":false,"code":"NOT_FOUND"}""")).isEqualTo(KernelServiceError.Server(404))
    }
}

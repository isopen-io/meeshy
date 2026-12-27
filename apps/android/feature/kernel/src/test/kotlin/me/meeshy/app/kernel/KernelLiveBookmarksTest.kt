package me.meeshy.app.kernel

import android.graphics.Bitmap
import com.google.common.truth.Truth.assertThat
import java.time.Instant
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import me.meeshy.core.kernel.kept.KernelKeptCard
import me.meeshy.core.kernel.kept.KernelKeptLink
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiCommunity
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostMedia
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #26059 (miroir de `KernelLiveBookmarksTests` d'iOS) — un lien se lit en direct, et rien de servi ne survit à un refus. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class KernelLiveBookmarksTest {
    private var now = Instant.parse("2026-12-24T10:00:00Z").toEpochMilli()
    private val target = KernelKeptLink.Post("p1", "POST")

    private class Source(var answer: KernelBookmarkReading, var picture: Bitmap? = null) : KernelBookmarkSource {
        var reads = 0
        var images = 0
        var gate: CompletableDeferred<Unit>? = null

        override suspend fun read(target: KernelKeptLink.Target): KernelBookmarkReading {
            reads += 1
            gate?.await()
            return answer
        }

        override suspend fun image(address: String): Bitmap? {
            images += 1
            return picture
        }
    }

    private fun served(expiresAt: String? = null, image: String? = null, isMine: Boolean = false) = KernelBookmarkReading.Served(
        KernelBookmarkContent("Awa", "Un matin", image), ApiPost(id = "p1", expiresAt = expiresAt), isMine,
    )

    private fun live(source: Source) = KernelLiveBookmarks(source) { now }

    private fun said(live: KernelLiveBookmarks) = live.readings.value["p1"]?.card(now)

    @Test
    fun `an answer less than a minute old is not asked again`() = runBlocking<Unit> {
        val source = Source(served())
        val live = live(source)

        live.read(target)
        now += 59_000
        live.read(target)
        assertThat(source.reads).isEqualTo(1)

        now += 1_000
        live.read(target)
        assertThat(source.reads).isEqualTo(2)
    }

    @Test
    fun `two cards of the same publication share one reading`() = runBlocking<Unit> {
        val source = Source(served()).apply { gate = CompletableDeferred() }
        val live = live(source)
        val first = async(start = CoroutineStart.UNDISPATCHED) { live.read(target) }

        live.read(target)
        source.gate?.complete(Unit)
        first.await()

        assertThat(source.reads).isEqualTo(1)
        assertThat(said(live)).isEqualTo(KernelKeptCard.SHOWN)
    }

    @Test
    fun `an outage never replaces what was read, and is asked again at once`() = runBlocking<Unit> {
        val source = Source(served())
        val live = live(source)
        live.read(target)
        now += 60_000
        source.answer = KernelBookmarkReading.Refused(KernelKeptCard.UNREACHABLE)

        live.read(target)
        live.read(target)

        assertThat(said(live)).isEqualTo(KernelKeptCard.SHOWN)
        assertThat(source.reads).isEqualTo(3)
    }

    @Test
    fun `a publication withdrawn takes its content and its image away`() = runBlocking<Unit> {
        val source = Source(served(image = "/a.jpg"), Bitmap.createBitmap(4, 4, Bitmap.Config.ARGB_8888))
        val live = live(source)
        live.read(target)
        assertThat(live.images.value.keys).containsExactly("p1")
        now += 60_000
        source.answer = KernelBookmarkReading.Refused(KernelKeptCard.DELETED)

        live.read(target)

        assertThat(said(live)).isEqualTo(KernelKeptCard.DELETED)
        assertThat(live.readings.value["p1"]?.shown(now)).isNull()
        assertThat(live.images.value).isEmpty()
    }

    @Test
    fun `retrying asks at once, whatever was read before`() = runBlocking<Unit> {
        val source = Source(KernelBookmarkReading.Refused(KernelKeptCard.UNAVAILABLE))
        val live = live(source)
        live.read(target)
        source.answer = served()

        live.retry(target)

        assertThat(said(live)).isEqualTo(KernelKeptCard.SHOWN)
    }

    @Test
    fun `an expiry passes while the card is on screen, except for its author`() {
        val expiresAt = "2026-12-24T10:00:30.000Z"
        val theirs = served(expiresAt)
        val mine = served(expiresAt, isMine = true)
        assertThat(theirs.shown(now)).isNotNull()
        assertThat(theirs.expiresAtMs).isEqualTo(now + 30_000)

        now += 30_000

        assertThat(theirs.shown(now)).isNull()
        assertThat(theirs.card(now)).isEqualTo(KernelKeptCard.UNAVAILABLE)
        assertThat(mine.shown(now)).isNotNull()
    }

    @Test
    fun `the image of an expired story is never asked`() = runBlocking<Unit> {
        val source = Source(served("2026-12-24T09:00:00.000Z", image = "/a.jpg"))

        live(source).read(target)

        assertThat(source.images).isEqualTo(0)
    }

    @Test
    fun `a publication shows its author, its text and its first picture`() {
        val post = ApiPost(
            id = "p1", type = "POST", content = "  Un matin  ", author = ApiAuthor(id = "u1", username = "awa", displayName = "Awa"),
            media = listOf(ApiPostMedia(id = "m1", fileUrl = "/a.jpg", mimeType = "image/jpeg")),
        )

        assertThat(KernelBookmarkReader.contentOf(post, post.content.orEmpty())).isEqualTo(KernelBookmarkContent("Awa", "Un matin", "/a.jpg"))
        val film = post.copy(media = listOf(ApiPostMedia(id = "m1", fileUrl = "/a.mp4", mimeType = "video/mp4")))
        assertThat(KernelBookmarkReader.contentOf(film, " ")).isEqualTo(KernelBookmarkContent("Awa", null, null))
    }

    @Test
    fun `a community shows its name, its words and its avatar, or its banner`() {
        val community = ApiCommunity(id = "c1", name = "Marcheurs", description = "Le dimanche", avatar = "", banner = "/b.jpg")

        assertThat(KernelBookmarkReader.contentOf(community)).isEqualTo(KernelBookmarkContent("Marcheurs", "Le dimanche", "/b.jpg"))
    }
}

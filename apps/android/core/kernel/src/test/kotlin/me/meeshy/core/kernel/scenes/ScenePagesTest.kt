package me.meeshy.core.kernel.scenes

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Les pages de mes scènes (miroir de `ScenePages` d'iOS, #23119, #23181). */
class ScenePagesTest {

    @Test
    fun `une premiere page relue qui a une suite garde les pages plus anciennes deja lues`() {
        val fresh = listOf(scene("n1", "2026-12-10T10:00:00.000Z"), scene("n2", "2026-12-08T10:00:00.000Z"))
        val cached = listOf(scene("n2", "2026-12-08T10:00:00.000Z"), scene("o1", "2026-12-05T10:00:00.000Z"), scene("o2", "2026-12-01T10:00:00.000Z"))

        val merged = ScenePages.merge(fresh = fresh, hasMore = true, cached = cached)

        assertThat(merged.map { it.id }).containsExactly("n1", "n2", "o1", "o2").inOrder()
    }

    @Test
    fun `une premiere page complete fait foi, et un media plus recent que la page ne revient pas`() {
        val fresh = listOf(scene("n1", "2026-12-10T10:00:00.000Z"))
        val cached = listOf(scene("gone", "2026-12-11T10:00:00.000Z"), scene("o1", "2026-12-05T10:00:00.000Z"))

        assertThat(ScenePages.merge(fresh = fresh, hasMore = false, cached = cached).map { it.id }).containsExactly("n1")
        assertThat(ScenePages.merge(fresh = fresh, hasMore = true, cached = cached).map { it.id }).containsExactly("n1", "o1").inOrder()
    }

    @Test
    fun `ce qui se garde est plafonne`() {
        val fresh = (1..ScenePages.KEPT_LIMIT).map { scene("f$it", "2026-12-10T10:00:00.000Z") }
        val cached = listOf(scene("o1", "2026-12-01T10:00:00.000Z"))

        assertThat(ScenePages.merge(fresh = fresh, hasMore = true, cached = cached)).hasSize(ScenePages.KEPT_LIMIT)
        assertThat(ScenePages.appending(listOf(scene("x", "2026-12-01T10:00:00.000Z")), to = fresh)).hasSize(ScenePages.KEPT_LIMIT)
    }

    @Test
    fun `une page suivante n'ajoute que ce qui n'est pas deja montre`() {
        val shown = listOf(scene("a", "2026-12-10T10:00:00.000Z"), scene("b", "2026-12-09T10:00:00.000Z"))

        val appended = ScenePages.appending(listOf(scene("b", "2026-12-09T10:00:00.000Z"), scene("c", "2026-12-01T10:00:00.000Z")), to = shown)

        assertThat(appended.map { it.id }).containsExactly("a", "b", "c").inOrder()
    }

    @Test
    fun `une sentinelle reapparue ou une page vide n'a pas de suite`() {
        assertThat(ScenePages.followingCursor(requested = null, served = "p9", pageCount = 3)).isEqualTo("p9")
        assertThat(ScenePages.followingCursor(requested = "p9", served = "p9", pageCount = 3)).isNull()
        assertThat(ScenePages.followingCursor(requested = null, served = "p9", pageCount = 0)).isNull()
        assertThat(ScenePages.followingCursor(requested = null, served = null, pageCount = 3)).isNull()
    }

    @Test
    fun `une relecture recente ne repart pas, une horloge qui recule ne rend rien frais`() {
        assertThat(SceneFreshness.isFresh(refreshedAt = 1_000L, now = 1_000L + SceneFreshness.WINDOW_MS - 1)).isTrue()
        assertThat(SceneFreshness.isFresh(refreshedAt = 1_000L, now = 1_000L + SceneFreshness.WINDOW_MS)).isFalse()
        assertThat(SceneFreshness.isFresh(refreshedAt = 1_000L, now = 999L)).isFalse()
        assertThat(SceneFreshness.isFresh(refreshedAt = null, now = 1_000L)).isFalse()
    }
}

internal fun scene(id: String, createdAt: String, postId: String = "p-$id", copy: Boolean? = null): SceneMedia = SceneMedia(
    id = id,
    mimeType = "image/jpeg",
    fileUrl = "https://cdn/$id.jpg",
    origin = SceneMedia.Origin(postId = postId, type = "STORY", createdAt = createdAt, mediaIndex = 0, mediaCount = 1, copiesEphemeralSource = copy),
)

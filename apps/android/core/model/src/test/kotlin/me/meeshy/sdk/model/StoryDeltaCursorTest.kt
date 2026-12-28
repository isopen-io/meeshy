package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class StoryDeltaCursorTest {
    private fun post(id: String, updatedAt: String?) = ApiPost(id = id, type = "STORY", updatedAt = updatedAt)

    @Test
    fun `the cursor is the greatest updatedAt held`() {
        val posts = listOf(post("a", "2026-11-01T10:00:00.000Z"), post("b", "2026-11-03T08:00:00.000Z"), post("c", "2026-11-02T08:00:00.000Z"))
        assertThat(StoryDeltaCursor.of(posts)).isEqualTo("2026-11-03T08:00:00.000Z")
    }

    @Test
    fun `no updatedAt anywhere means a full fetch`() {
        assertThat(StoryDeltaCursor.of(listOf(post("a", null)))).isNull()
        assertThat(StoryDeltaCursor.of(emptyList())).isNull()
    }

    @Test
    fun `an unreadable updatedAt never becomes the cursor`() {
        assertThat(StoryDeltaCursor.of(listOf(post("a", "garbage"), post("b", "2026-11-01T10:00:00Z")))).isEqualTo("2026-11-01T10:00:00Z")
    }

    private val now = 1_800_000_000_000L
    private val minute = 60_000L
    private val touched = "2026-11-03T08:00:00.000Z"

    private fun iso(millis: Long) = java.time.Instant.ofEpochMilli(millis).toString()

    private fun online(author: String, leftMinutes: Long = 60) = ApiPost(
        id = "de-$author",
        type = "STORY",
        updatedAt = touched,
        expiresAt = iso(now + leftMinutes * minute),
        author = ApiAuthor(id = author, username = author),
    )

    private fun cursor(held: List<ApiPost>, wholeReadAgo: Long?) =
        StoryDeltaCursor.forReread(held, readerId = "me", wholeReadAt = wholeReadAgo?.let { now - it }, nowMillis = now)

    @Test
    fun `moins de cinq minutes apres une lecture entiere, seule la difference se demande`() {
        assertThat(cursor(listOf(online("ami")), wholeReadAgo = 5 * minute - 1)).isEqualTo(touched)
    }

    @Test
    fun `a cinq minutes, le plateau se relit en entier`() {
        assertThat(cursor(listOf(online("ami")), wholeReadAgo = 5 * minute)).isNull()
    }

    @Test
    fun `un plateau garde que rien ne dit relu se relit en entier`() {
        assertThat(cursor(listOf(online("ami")), wholeReadAgo = null)).isNull()
    }

    @Test
    fun `une horloge reculee relit en entier`() {
        assertThat(cursor(listOf(online("ami")), wholeReadAgo = -minute)).isNull()
    }

    @Test
    fun `une de mes stories en ligne ramene la lecture entiere a la minute`() {
        val held = listOf(online("ami"), online("me"))

        assertThat(cursor(held, wholeReadAgo = minute - 1)).isEqualTo(touched)
        assertThat(cursor(held, wholeReadAgo = minute)).isNull()
    }

    @Test
    fun `ma story expiree ne raccourcit rien`() {
        val held = listOf(online("ami"), online("me", leftMinutes = -1))

        assertThat(cursor(held, wholeReadAgo = 4 * minute)).isEqualTo(touched)
    }
}

package me.meeshy.sdk.model.sync

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import org.junit.Test

class SyncResponseDecodeTest {

    private val json = Json { ignoreUnknownKeys = true }

    @Test
    fun `une page d'ancre garde son curseur et sa troncature`() {
        val body = """
            {"checkpoint":"2026-10-02T10:00:00.000Z","checkpointSeq":7,"hasGap":false,"hasMore":true,
             "collections":{"conversations":{"added":[{"id":"c1","title":"A","inconnu":1}],"modified":[{"id":"c2"}],
             "deleted":[{"id":"c3","conversationId":"c3","deletedAt":"2026-10-01T00:00:00.000Z"}],
             "truncated":true,"nextCursor":"abc"}}}
        """.trimIndent()

        val page = json.decodeFromString<SyncResponse>(body).conversations!!

        assertThat(page.rows.map { it.id }).containsExactly("c1", "c2").inOrder()
        assertThat(page.deleted.single().id).isEqualTo("c3")
        assertThat(page.truncated).isTrue()
        assertThat(page.nextCursor).isEqualTo("abc")
    }

    @Test
    fun `hasMore, hasGap et le checkpoint se lisent`() {
        val response = json.decodeFromString<SyncResponse>(
            """{"checkpoint":"2026-10-02T10:00:00.000Z","checkpointSeq":9,"hasGap":true,"hasMore":true}""",
        )
        assertThat(response.hasGap).isTrue()
        assertThat(response.hasMore).isTrue()
        assertThat(response.checkpoint).isEqualTo("2026-10-02T10:00:00.000Z")
        assertThat(response.checkpointSeq).isEqualTo(9L)
        assertThat(response.conversations).isNull()
    }

    @Test
    fun `une collection absente ou vide se decode sans erreur`() {
        val response = json.decodeFromString<SyncResponse>("""{"collections":{"conversations":{}}}""")
        assertThat(response.conversations!!.rows).isEmpty()
        assertThat(response.conversations!!.truncated).isFalse()
    }

    /** #26660 — `row: "list"` dit que la passerelle a servi la ligne de `GET /conversations` ; sans ce mot, la ligne est maigre. */
    @Test
    fun `une page annoncee list se lit en lignes riches, sinon en lignes maigres`() {
        val row = """{"id":"c1","type":"group","unreadCount":4,"lastMessage":{"id":"m1","content":"Bonjour"}}"""
        val rich = json.decodeFromString<SyncResponse>("""{"collections":{"conversations":{"row":"list","modified":[$row]}}}""").conversations!!
        val thin = json.decodeFromString<SyncResponse>("""{"collections":{"conversations":{"modified":[$row]}}}""").conversations!!

        assertThat(rich.listed.single().lastMessage?.content).isEqualTo("Bonjour")
        assertThat(rich.listed.single().unreadCount).isEqualTo(4)
        assertThat(rich.rows).isEmpty()
        assertThat(thin.rows.single().id).isEqualTo("c1")
        assertThat(thin.listed).isEmpty()
    }

    @Test
    fun `une page riche garde ses disparitions et son curseur`() {
        val page = json.decodeFromString<SyncResponse>(
            """{"collections":{"conversations":{"row":"list","deleted":[{"id":"c3"}],"truncated":true,"nextCursor":"abc"}}}""",
        ).conversations!!

        assertThat(page.deleted.single().id).isEqualTo("c3")
        assertThat(page.truncated).isTrue()
        assertThat(page.nextCursor).isEqualTo("abc")
    }
}

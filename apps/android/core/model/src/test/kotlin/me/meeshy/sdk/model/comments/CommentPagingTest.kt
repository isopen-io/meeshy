package me.meeshy.sdk.model.comments

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.ApiCommentRepliesPreview
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.CommentPageEnd
import me.meeshy.sdk.model.CommentRepliesState
import me.meeshy.sdk.model.CommentThreadBookmark
import me.meeshy.sdk.model.CommentThreadState
import me.meeshy.sdk.model.Pagination
import me.meeshy.sdk.model.commentPageEnd
import me.meeshy.sdk.model.mergedFirstPage
import me.meeshy.sdk.model.vanishedFromFirstPage
import org.junit.Test

/** « Voir plus » reprend au curseur SERVI (#26661), et un aperçu de réponses n'est jamais pris pour le fil (#26655). */
class CommentPagingTest {

    private fun row(id: String) = ApiPostComment(id = id, content = id)
    private fun rows(range: IntRange) = range.map { row("c$it") }
    private fun reply(id: String) = ApiPostComment(id = id, content = id, parentId = "root")
    private fun replies(range: IntRange) = range.map { reply("r$it") }
    private fun root(preview: ApiCommentRepliesPreview?, id: String = "root") =
        ApiPostComment(id = id, replyCount = 25, repliesPreview = preview)

    private val firstTwo = root(ApiCommentRepliesPreview(replies(1..2), hasMore = true, nextCursor = "served-r2"))

    // --- la fin d'une page ---

    @Test
    fun `la suite vient de la reponse, jamais de la taille de la page`() {
        assertThat(Pagination(limit = 20, hasMore = false, nextCursor = null).commentPageEnd().canContinue).isFalse()
        assertThat(Pagination(limit = 20, hasMore = true, nextCursor = "served").commentPageEnd()).isEqualTo(CommentPageEnd("served", true))
        assertThat((null as Pagination?).commentPageEnd()).isEqualTo(CommentPageEnd.LAST)
    }

    @Test
    fun `il en reste sans curseur servi - rien a demander`() {
        assertThat(CommentPageEnd(nextCursor = null, hasMore = true).canContinue).isFalse()
    }

    // --- le fil ---

    @Test
    fun `la seconde page suit la premiere sans doublon`() {
        val thread = CommentThreadState().mergedFirstPage(rows(1..20), "served-20", true).appended(rows(21..40), null, false)

        assertThat(thread.comments.map { it.id }).containsExactlyElementsIn((1..40).map { "c$it" }).inOrder()
        assertThat(thread.canLoadMore).isFalse()
    }

    @Test
    fun `relire la premiere page garde les pages suivantes et leur curseur`() {
        val deep = CommentThreadState().mergedFirstPage(rows(1..20), "served-20", true).appended(rows(21..40), "served-40", true)

        val reread = deep.mergedFirstPage(listOf(row("c0")) + rows(1..19), "served-19", true)

        assertThat(reread.comments.map { it.id }).containsExactlyElementsIn((0..40).map { "c$it" }).inOrder()
        assertThat(reread.cursor).isEqualTo("served-40")
        assertThat(reread.hasMore).isTrue()
    }

    @Test
    fun `un fil garde dont la suite est inconnue reprend au curseur de la page relue`() {
        val unknownEnd = CommentThreadState().mergedFirstPage(rows(1..25), null, true)

        val reread = unknownEnd.mergedFirstPage(rows(1..20), "served-20", true)

        assertThat(reread.cursor).isEqualTo("served-20")
        assertThat(reread.canLoadMore).isTrue()
        assertThat(reread.comments).hasSize(20)
    }

    @Test
    fun `une page complete dit tout le fil - rien ne reste derriere elle`() {
        val deep = CommentThreadState().mergedFirstPage(rows(1..20), "served-20", true).appended(rows(21..22), null, false)

        val reread = deep.mergedFirstPage(rows(1..5), null, false)

        assertThat(reread.comments.map { it.id }).containsExactly("c1", "c2", "c3", "c4", "c5").inOrder()
        assertThat(reread.canLoadMore).isFalse()
    }

    @Test
    fun `une ligne arrivee pendant la lecture reste en tete`() {
        val thread = CommentThreadState().mergedFirstPage(rows(1..3), null, false).optimistic(row("tmp_1"))

        val reread = thread.mergedFirstPage(rows(1..3), null, false)

        assertThat(reread.comments.map { it.id }).containsExactly("tmp_1", "c1", "c2", "c3").inOrder()
    }

    @Test
    fun `une ligne gardee que la page saute est supprimee, une ligne plus ancienne qu'elle reste`() {
        val served = rows(1..25)

        assertThat(vanishedFromFirstPage(served, rows(1..20).filter { it.id != "c7" } + row("c21"), more = true)).containsExactly("c7")
        assertThat(vanishedFromFirstPage(served, listOf(row("c0")) + rows(1..19), more = true)).isEmpty()
        assertThat(vanishedFromFirstPage(served, rows(1..3), more = false)).hasSize(22)
        assertThat(vanishedFromFirstPage(rows(1..2), rows(100..119), more = true)).containsExactly("c1", "c2")
    }

    @Test
    fun `le repere de reprise ne vaut que pour le fil qu'il suit`() {
        val thread = CommentThreadState().mergedFirstPage(rows(1..20), "served-20", true)
        val bookmark = thread.bookmark!!

        assertThat(bookmark).isEqualTo(CommentThreadBookmark("c20", "served-20", true))
        assertThat(bookmark.endOf(thread.comments)).isEqualTo(CommentPageEnd("served-20", true))
        assertThat(bookmark.endOf(rows(1..19))).isNull()
        assertThat(CommentThreadState().bookmark).isNull()
        assertThat(thread.optimistic(row("tmp_1")).bookmark).isEqualTo(bookmark)
        assertThat(CommentThreadState(comments = rows(1..501), cursor = "served", hasMore = true).bookmark).isNull()
    }

    // --- les réponses ---

    @Test
    fun `un apercu se montre replie et le deplier lit la suite`() {
        val state = CommentRepliesState().previewed(listOf(firstTwo))

        assertThat(state.isPreviewed("root")).isTrue()
        assertThat(state.isLoaded("root")).isFalse()
        assertThat(state.previewTargets(listOf("root"), limit = 5)).isEmpty()
        assertThat(state.beginLoad("root")).isNotNull()
        assertThat(state.nextCursor("root")).isEqualTo("served-r2")

        val opened = state.expanded("root").beginLoad("root")!!.loaded("root", replies(3..22), CommentPageEnd("served-r22", true), continues = true)
        assertThat(opened.repliesFor("root").map { it.id }).containsExactlyElementsIn((1..22).map { "r$it" }).inOrder()
        assertThat(opened.isPreviewed("root")).isFalse()
        assertThat(opened.isLoaded("root")).isTrue()
        assertThat(opened.nextCursor("root")).isEqualTo("served-r22")
    }

    @Test
    fun `un apercu qui porte tout le fil ne demande plus rien`() {
        val state = CommentRepliesState().previewed(listOf(root(ApiCommentRepliesPreview(replies(1..2)))))

        assertThat(state.isLoaded("root")).isTrue()
        assertThat(state.beginLoad("root")).isNull()
        assertThat(state.hasMoreReplies("root")).isFalse()
    }

    @Test
    fun `un apercu vide dit qu'aucune reponse ne se lit - rien a redemander`() {
        val none = root(ApiCommentRepliesPreview(items = emptyList(), hasMore = false, nextCursor = null))

        val seeded = CommentRepliesState().previewed(listOf(none))

        assertThat(seeded.previewTargets(listOf("root"), limit = 5)).isEmpty()
        assertThat(seeded.expanded("root").beginLoad("root")).isNull()
        assertThat(CommentRepliesState().previewed(listOf(none), resumable = false).previewTargets(listOf("root"), limit = 5)).isEmpty()
    }

    @Test
    fun `des premieres reponses illisibles n'arretent pas la suite servie`() {
        val hidden = root(ApiCommentRepliesPreview(items = emptyList(), hasMore = true, nextCursor = "served-r3"))

        val opened = CommentRepliesState().previewed(listOf(hidden)).expanded("root").beginLoad("root")!!

        assertThat(opened.nextCursor("root")).isEqualTo("served-r3")
    }

    @Test
    fun `un apercu relu du disque ne remplace pas la lecture du fil`() {
        val state = CommentRepliesState().previewed(listOf(root(ApiCommentRepliesPreview(replies(1..2)))), resumable = false)

        assertThat(state.isPreviewed("root")).isTrue()
        assertThat(state.beginLoad("root")).isNotNull()
        assertThat(state.nextCursor("root")).isNull()
        val opened = state.beginLoad("root")!!.loaded("root", replies(2..3))
        assertThat(opened.repliesFor("root").map { it.id }).containsExactly("r2", "r3").inOrder()
    }

    @Test
    fun `une passerelle qui ne joint pas les reponses garde la lecture unitaire`() {
        val state = CommentRepliesState().previewed(listOf(root(null)))

        assertThat(state).isEqualTo(CommentRepliesState())
        assertThat(state.previewTargets(listOf("root"), limit = 5)).containsExactly("root")
    }

    @Test
    fun `un apercu tardif n'efface ni un fil lu ni une reponse en vol`() {
        val read = CommentRepliesState().beginLoad("root")!!.loaded("root", replies(1..20), CommentPageEnd("served-r20", true))
        assertThat(read.previewed(listOf(firstTwo))).isEqualTo(read)

        val writing = CommentRepliesState().optimisticReply("root", reply("cmid_1")).previewed(listOf(firstTwo))
        assertThat(writing.repliesFor("root").map { it.id }).containsExactly("cmid_1", "r1", "r2").inOrder()
    }

    @Test
    fun `voir plus de reponses reprend au curseur servi, une seule fois a la fois`() {
        val read = CommentRepliesState().expanded("root").beginLoad("root")!!.loaded("root", replies(1..20), CommentPageEnd("served-r20", true))
        val more = read.beginLoadMore("root")!!

        assertThat(more.nextCursor("root")).isEqualTo("served-r20")
        assertThat(more.beginLoadMore("root")).isNull()
        assertThat(more.failed("root").isExpanded("root")).isTrue()
        assertThat(more.failed("root").beginLoadMore("root")).isNotNull()

        val all = more.loaded("root", replies(20..25), CommentPageEnd.LAST, continues = true)
        assertThat(all.repliesFor("root").map { it.id }).containsExactlyElementsIn((1..25).map { "r$it" }).inOrder()
        assertThat(all.beginLoadMore("root")).isNull()
    }

    @Test
    fun `une reponse en direct rejoint un apercu, un fil retire oublie sa suite`() {
        val state = CommentRepliesState().previewed(listOf(firstTwo)).receivedReply("root", reply("live"))
        assertThat(state.repliesFor("root").map { it.id }).containsExactly("live", "r1", "r2").inOrder()

        assertThat(state.removedThread("root")).isEqualTo(CommentRepliesState())
    }

    // --- le fil servi ---

    @Test
    fun `la page porte les premieres reponses et une passerelle plus ancienne n'en porte pas`() {
        val json = Json { ignoreUnknownKeys = true }
        val served = json.decodeFromString<ApiPostComment>(
            """{"id":"c1","replyCount":4,"repliesPreview":{"items":[{"id":"r1","parentId":"c1"}],"hasMore":true,"nextCursor":"opaque"}}""",
        )

        assertThat(served.repliesPreview!!.items.map { it.id }).containsExactly("r1")
        assertThat(served.repliesPreview!!.nextCursor).isEqualTo("opaque")
        assertThat(json.decodeFromString<ApiPostComment>("""{"id":"c1"}""").repliesPreview).isNull()
    }
}

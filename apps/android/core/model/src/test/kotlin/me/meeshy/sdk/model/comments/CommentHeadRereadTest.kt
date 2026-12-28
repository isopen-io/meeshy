package me.meeshy.sdk.model.comments

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiCommentRepliesPreview
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.CommentRepliesState
import me.meeshy.sdk.model.CommentThreadSnapshot
import me.meeshy.sdk.model.CommentThreadState
import org.junit.Test

/**
 * La tête d'un fil RELUE après une coupure porte les premières réponses de ses racines (#26655) : un fil que seul son
 * aperçu a dit prend le plus récent, un fil lu garde ses lignes, et ce qui a bougé pendant la lecture n'est pas défait.
 */
class CommentHeadRereadTest {

    private fun reply(rank: Int, id: String = "r$rank") =
        ApiPostComment(id = id, content = id, parentId = "root", createdAt = "2026-12-27T09:${rank.toString().padStart(2, '0')}:00.000Z")

    private fun root(vararg replies: ApiPostComment, count: Int = replies.size, next: String? = null, id: String = "root") =
        ApiPostComment(id = id, replyCount = count, repliesPreview = ApiCommentRepliesPreview(replies.toList(), hasMore = next != null, nextCursor = next))

    private fun CommentRepliesState.shown(id: String = "root") = repliesFor(id).map { it.id }

    // --- un aperçu plus récent ---

    @Test
    fun `une reponse arrivee pendant la coupure rejoint un fil que son apercu disait entier`() {
        val held = CommentRepliesState().previewed(listOf(root(reply(1))))

        val reread = held.previewed(listOf(root(reply(1), reply(2))))

        assertThat(reread.shown()).containsExactly("r1", "r2").inOrder()
        assertThat(reread.beginLoad("root")).isNull()
    }

    @Test
    fun `un fil entier qui a grandi au-dela de son apercu se lit de nouveau, a la suite servie`() {
        val held = CommentRepliesState().previewed(listOf(root(reply(1))))

        val reread = held.previewed(listOf(root(reply(1), reply(2), count = 4, next = "after-r2")))

        assertThat(reread.isLoaded("root")).isFalse()
        assertThat(reread.isPreviewed("root")).isTrue()
        assertThat(reread.beginLoad("root")).isNotNull()
        assertThat(reread.nextCursor("root")).isEqualTo("after-r2")
    }

    @Test
    fun `une reponse supprimee pendant la coupure quitte l'apercu`() {
        val held = CommentRepliesState().previewed(listOf(root(reply(1), reply(2))))

        assertThat(held.previewed(listOf(root(reply(2)))).shown()).containsExactly("r2")
        assertThat(held.previewed(listOf(root(reply(2), reply(3), count = 3, next = "after-r3"))).shown()).containsExactly("r2", "r3").inOrder()
    }

    @Test
    fun `une racine qui ne compte plus de reponse vide son apercu, mes reponses en vol restent`() {
        val held = CommentRepliesState().previewed(listOf(root(reply(1), reply(2)))).optimisticReply("root", reply(9, "cmid_1"))
        val emptied = listOf(ApiPostComment(id = "root", replyCount = 0))

        assertThat(held.previewed(emptied).shown()).containsExactly("cmid_1")
        assertThat(CommentThreadState().appended(listOf(root(reply(1), reply(2))), null, false).headResynced(emptied, held::pendingRepliesUnder).comments.single().replyCount)
            .isEqualTo(1)
        assertThat(CommentRepliesState().previewed(emptied)).isEqualTo(CommentRepliesState())
        val opened = CommentRepliesState().beginLoad("root")!!.loaded("root", listOf(reply(1)))
        assertThat(opened.previewed(emptied)).isEqualTo(opened)
    }

    @Test
    fun `une racine sans compte ne dit rien de ses reponses`() {
        val held = CommentRepliesState().previewed(listOf(root(reply(1))))

        assertThat(held.previewed(listOf(ApiPostComment(id = "root")))).isEqualTo(held)
    }

    @Test
    fun `un fil deplie ne perd pas la reponse recue au-dela de la fin de l'apercu`() {
        val open = CommentRepliesState().previewed(listOf(root(reply(1)))).expanded("root").receivedReply("root", reply(5, "live"))

        val reread = open.previewed(listOf(root(reply(1), reply(2), count = 5, next = "after-r2")))

        assertThat(reread.shown()).containsExactly("r1", "r2", "live").inOrder()
        assertThat(reread.isExpanded("root")).isTrue()
        assertThat(reread.beginLoadMore("root")).isNotNull()
    }

    @Test
    fun `une reponse en vol reste devant l'apercu relu, une seule fois`() {
        val writing = CommentRepliesState().previewed(listOf(root(reply(1)))).optimisticReply("root", reply(9, "cmid_1"))

        val reread = writing.previewed(listOf(root(reply(1), reply(2), count = 3, next = "after-r2")))

        assertThat(reread.shown()).containsExactly("cmid_1", "r1", "r2").inOrder()
        assertThat(reread.isPendingReply("cmid_1")).isTrue()
    }

    @Test
    fun `un fil lu garde ses lignes quand la tete se relit`() {
        val opened = CommentRepliesState().previewed(listOf(root(reply(1), reply(2), count = 3, next = "after-r2")))
            .beginLoad("root")!!.loaded("root", listOf(reply(3)), continues = true)

        assertThat(opened.previewed(listOf(root(reply(1), reply(2), count = 3, next = "after-r2")))).isEqualTo(opened)
    }

    @Test
    fun `retirer une racine oublie que son apercu disait tout le fil`() {
        assertThat(CommentRepliesState().previewed(listOf(root(reply(1)))).removedThread("root")).isEqualTo(CommentRepliesState())
    }

    // --- ce que la racine dit de ses réponses ---

    @Test
    fun `une racine connue prend le compte et l'apercu relus, le reste de sa ligne ne bouge pas`() {
        val held = CommentThreadState().appended(listOf(root(reply(1)).copy(content = "corrige ici"), ApiPostComment(id = "older")), "older", true)

        val reread = held.headResynced(listOf(root(reply(1), reply(2), count = 4, next = "after-r2")))

        val row = reread.comments.first()
        assertThat(reread.comments.map { it.id }).containsExactly("root", "older").inOrder()
        assertThat(row.replyCount).isEqualTo(4)
        assertThat(row.repliesPreview!!.nextCursor).isEqualTo("after-r2")
        assertThat(row.content).isEqualTo("corrige ici")
        assertThat(reread.cursor).isEqualTo("older")
    }

    @Test
    fun `mes reponses en vol s'ajoutent au compte servi, qui ne les connait pas`() {
        val writing = CommentRepliesState().optimisticReply("root", reply(9, "cmid_1"))
        val held = CommentThreadState().appended(listOf(ApiPostComment(id = "root", replyCount = 1)), null, false)

        val reread = held.headResynced(listOf(root(reply(1), reply(2))), writing::pendingRepliesUnder)

        assertThat(reread.comments.single().replyCount).isEqualTo(3)
    }

    @Test
    fun `sans apercu servi, la relecture laisse la racine telle quelle`() {
        val held = CommentThreadState().appended(listOf(ApiPostComment(id = "root", replyCount = 1)), null, false)

        assertThat(held.headResynced(listOf(ApiPostComment(id = "root", replyCount = 4)))).isSameInstanceAs(held)
    }

    // --- ce qui a bougé pendant la lecture ---

    @Test
    fun `une racine qui a bouge depuis le depart de la lecture ne prend rien de la page`() {
        val thread = CommentThreadState().appended(listOf(root(reply(1)), root(id = "still"), root(id = "gone")), null, false)
        val departure = CommentThreadSnapshot(thread, CommentRepliesState().previewed(thread.comments))
        val now = CommentThreadSnapshot(
            thread.bumpReplyCount("root", 1).removed("gone"),
            departure.replies.receivedReply("root", reply(2, "live")),
        )
        val page = listOf(ApiPostComment(id = "new"), root(reply(1)), root(id = "still"), root(id = "gone"))

        assertThat(now.unmovedSince(departure, page).map { it.id }).containsExactly("new", "still").inOrder()
        assertThat(departure.unmovedSince(departure, page)).isEqualTo(page)
    }
}

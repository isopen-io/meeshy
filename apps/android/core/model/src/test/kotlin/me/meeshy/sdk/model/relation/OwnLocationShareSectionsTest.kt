package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.rail.RailChoice
import org.junit.Test

class OwnLocationShareSectionsTest {
    private val ada = "a".repeat(24)
    private val bob = "b".repeat(24)
    private val cyd = "c".repeat(24)
    private val dan = "d".repeat(24)
    private val eve = "e".repeat(24)

    private fun candidate(id: String, name: String, circle: RelationLevel?, username: String? = null) =
        OwnLocationCandidate(userId = id, name = name, circle = circle, avatarUrl = null, username = username)

    private val everyone = listOf(
        candidate(ada, "Ada", RelationLevel.FRIEND, "ada.l"),
        candidate(bob, "Bob", RelationLevel.BLOOD, "bobby"),
        candidate(cyd, "Cyd", RelationLevel.CLOSE, "cyd"),
        candidate(dan, "Élodie", RelationLevel.FRIEND, "dan42"),
    )

    private fun board(
        candidates: List<OwnLocationCandidate> = everyone,
        recents: List<String> = emptyList(),
        selected: RailChoice<OwnLocationShareSection> = RailChoice.All,
        query: String = "",
    ) = OwnLocationShareSections.board(candidates, recents, selected, query)

    private fun OwnLocationShareBoard.ids() = rows.map { it.userId }

    private fun OwnLocationShareBoard.chips() = rail.sections.map { it.key }

    @Test
    fun `sous Tout, chacun parait une fois, du cercle le plus proche au plus lointain, puis par nom`() {
        val shown = board(recents = listOf(ada))

        assertThat(shown.rail.active).isEqualTo(RailChoice.All)
        assertThat(shown.ids()).containsExactly(bob, cyd, ada, dan).inOrder()
    }

    @Test
    fun `une puce ne parait que si sa section a quelqu'un, dans l'ordre Recents, Sang, Proches, Amis, Connaissances`() {
        assertThat(board(recents = listOf(ada)).chips()).containsExactly(
            OwnLocationShareSection.RECENTS,
            OwnLocationShareSection.BLOOD,
            OwnLocationShareSection.CLOSE,
            OwnLocationShareSection.FRIENDS,
        ).inOrder()
        assertThat(board().chips()).containsExactly(
            OwnLocationShareSection.BLOOD,
            OwnLocationShareSection.CLOSE,
            OwnLocationShareSection.FRIENDS,
        ).inOrder()
    }

    @Test
    fun `la puce Connaissances ne parait que si des candidats de ce niveau existent`() {
        val withAcquaintance = everyone + candidate(eve, "Eve", RelationLevel.ACQUAINTANCE)

        assertThat(board().chips()).doesNotContain(OwnLocationShareSection.ACQUAINTANCES)
        assertThat(board(withAcquaintance).chips().last()).isEqualTo(OwnLocationShareSection.ACQUAINTANCES)
        assertThat(board(withAcquaintance, selected = RailChoice.Section(OwnLocationShareSection.ACQUAINTANCES)).ids()).containsExactly(eve)
    }

    @Test
    fun `la puce d'un cercle ne montre que ce cercle, par nom`() {
        val friends = board(selected = RailChoice.Section(OwnLocationShareSection.FRIENDS))

        assertThat(friends.rail.active).isEqualTo(RailChoice.Section(OwnLocationShareSection.FRIENDS))
        assertThat(friends.ids()).containsExactly(ada, dan).inOrder()
        assertThat(board(selected = RailChoice.Section(OwnLocationShareSection.BLOOD)).ids()).containsExactly(bob)
    }

    @Test
    fun `Recents montre ceux a qui j'ai partage, le plus recent d'abord, et jamais quelqu'un que la loi ne propose plus`() {
        val recents = board(recents = listOf(dan, "f".repeat(24), bob), selected = RailChoice.Section(OwnLocationShareSection.RECENTS))

        assertThat(recents.ids()).containsExactly(dan, bob).inOrder()
    }

    @Test
    fun `une puce dont la section s'est videe rend la main a Tout`() {
        val shown = board(selected = RailChoice.Section(OwnLocationShareSection.RECENTS))

        assertThat(shown.rail.active).isEqualTo(RailChoice.All)
        assertThat(shown.ids()).hasSize(4)
    }

    @Test
    fun `moins de trois sections non vides, pas de rail et tout s'affiche`() {
        val friendsOnly = everyone.filter { it.circle == RelationLevel.FRIEND }
        val shown = board(friendsOnly, selected = RailChoice.Section(OwnLocationShareSection.FRIENDS))

        assertThat(shown.rail.showsRail).isFalse()
        assertThat(shown.ids()).containsExactly(ada, dan).inOrder()
    }

    @Test
    fun `la recherche lit le nom et l'identifiant, sans casse ni accent, et remplace le rail`() {
        assertThat(board(query = "  ELO ").ids()).containsExactly(dan)
        assertThat(board(query = "bobb").ids()).containsExactly(bob)
        assertThat(board(query = "@dan4").ids()).containsExactly(dan)
        assertThat(board(query = "zzz").ids()).isEmpty()
        assertThat(board(query = "a", selected = RailChoice.Section(OwnLocationShareSection.BLOOD)).rail.showsRail).isFalse()
    }

    @Test
    fun `la recherche cherche chez tout le monde, quelle que soit la puce gardee`() {
        val shown = board(query = "ada", selected = RailChoice.Section(OwnLocationShareSection.BLOOD))

        assertThat(shown.ids()).containsExactly(ada)
    }

    @Test
    fun `une recherche vide ou blanche ne filtre rien`() {
        assertThat(board(query = "   ").ids()).hasSize(4)
        assertThat(board(query = "   ").rail.showsRail).isTrue()
    }

    @Test
    fun `une personne sans cercle ne parait que sous Tout, apres les cercles`() {
        val shown = board(everyone + candidate(eve, "Aaron", null))

        assertThat(shown.ids().last()).isEqualTo(eve)
        assertThat(shown.chips()).containsExactly(OwnLocationShareSection.BLOOD, OwnLocationShareSection.CLOSE, OwnLocationShareSection.FRIENDS).inOrder()
    }

    @Test
    fun `un partage envoye passe en tete des recents, sans doublon, bornes a huit`() {
        val previous = (1..8).map { "p$it" }

        val next = OwnLocationShareRecents.recorded(previous, listOf("p3", "new"))

        assertThat(next).containsExactly("p3", "new", "p1", "p2", "p4", "p5", "p6", "p7").inOrder()
        assertThat(OwnLocationShareRecents.recorded(emptyList(), listOf(ada, ada, bob))).containsExactly(ada, bob).inOrder()
        assertThat(OwnLocationShareRecents.recorded(previous, emptyList())).isEqualTo(previous)
    }

    @Test
    fun `les recents se relisent tels qu'ils ont ete gardes, et une valeur illisible ne rend personne`() {
        val kept = listOf(ada, bob, cyd)

        assertThat(OwnLocationShareRecents.fromStorage(OwnLocationShareRecents.toStorage(kept))).isEqualTo(kept)
        assertThat(OwnLocationShareRecents.fromStorage(null)).isEmpty()
        assertThat(OwnLocationShareRecents.fromStorage(" , ,")).isEmpty()
        assertThat(OwnLocationShareRecents.fromStorage((1..12).joinToString(",") { "u$it" })).hasSize(OwnLocationShareRecents.LIMIT)
    }

    @Test
    fun `l'annuaire donne l'identifiant des candidats`() {
        val link = RelationLink(userId = ada, effectiveLevel = RelationLevel.FRIEND, grantedByMe = RelationLevel.FRIEND)
        val directory = mapOf(ada to CirclePerson(id = ada, name = "Ada", username = "ada.l"))

        val candidates = OwnLocationShareCandidates.make(emptyList(), listOf(link), directory)

        assertThat(candidates.single().username).isEqualTo("ada.l")
    }

    @Test
    fun `qui me voit garde l'identifiant que l'annuaire lui donne`() {
        val viewer = OwnLocationViewer(ada, "Ada", null, SharedLocationPrecision.EXACT, 0L, RelationLevel.FRIEND, username = "ada.l")

        assertThat(OwnLocationShareCandidates.ofViewers(listOf(viewer), "Quelqu'un").single().username).isEqualTo("ada.l")
    }
}

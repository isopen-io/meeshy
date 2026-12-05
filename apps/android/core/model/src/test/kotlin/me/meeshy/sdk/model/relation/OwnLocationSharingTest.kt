package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * MA POSITION SUR LA CARTE, SUR ANDROID (#21572, #21573) — iso `UnifiedMapShareCandidates` et `UnifiedMapViewerRecipients`
 * (iOS, #21559, #21560) : qui la feuille de partage propose, et comment « Qui me voit » nomme chacun.
 */
class OwnLocationSharingTest {
    private val now = 1_800_000_000_000L
    private val ada = "a".repeat(24)
    private val bob = "b".repeat(24)
    private val cyd = "c".repeat(24)
    private val dan = "d".repeat(24)

    private fun link(id: String, level: RelationLevel) = RelationLink(userId = id, effectiveLevel = level, grantedByMe = level)

    private fun person(id: String, name: String) = CirclePerson(id = id, name = name, avatarUrl = "https://x/$name.jpg")

    @Test
    fun `sans personne a proposer, la feuille propose mes cercles d'Ami au Sang, du plus proche au plus lointain`() {
        val links = listOf(
            link(ada, RelationLevel.FRIEND),
            link(bob, RelationLevel.BLOOD),
            link(cyd, RelationLevel.ACQUAINTANCE),
            link(dan, RelationLevel.CLOSE),
        )
        val directory = listOf(person(ada, "Ada"), person(bob, "Bob"), person(cyd, "Cyd"), person(dan, "Dan")).associateBy { it.id }

        val candidates = OwnLocationShareCandidates.make(recipients = emptyList(), links = links, directory = directory)

        assertThat(candidates.map { it.userId }).containsExactly(bob, dan, ada).inOrder()
        assertThat(candidates.first()).isEqualTo(OwnLocationCandidate(bob, "Bob", RelationLevel.BLOOD, "https://x/Bob.jpg"))
    }

    @Test
    fun `a cercle egal, les noms se rangent par ordre alphabetique, et une personne que l'annuaire ne nomme pas n'est pas proposee`() {
        val links = listOf(link(bob, RelationLevel.FRIEND), link(ada, RelationLevel.FRIEND), link(cyd, RelationLevel.FRIEND))
        val directory = listOf(person(ada, "ada"), person(bob, "Bea")).associateBy { it.id }

        val candidates = OwnLocationShareCandidates.make(emptyList(), links, directory)

        assertThat(candidates.map { it.name }).containsExactly("ada", "Bea").inOrder()
    }

    @Test
    fun `qui a deja quelqu'un a proposer le garde`() {
        val already = listOf(OwnLocationCandidate(cyd, "Cyd", null, null))

        val candidates = OwnLocationShareCandidates.make(already, listOf(link(ada, RelationLevel.BLOOD)), mapOf(ada to person(ada, "Ada")))

        assertThat(candidates).isEqualTo(already)
    }

    @Test
    fun `qui me voit se nomme par l'annuaire, avec sa precision, son echeance et son cercle`() {
        val roster = SharedLocationRoster.EMPTY
            .adding(ada, SharedLocationPrecision.EXACT, SharedLocationShareDuration.ONE_HOUR, now)
            .adding(bob, SharedLocationPrecision.CITY, SharedLocationShareDuration.EIGHT_HOURS, now)

        val viewers = OwnLocationViewers.of(
            roster = roster,
            nowMillis = now,
            directory = mapOf(ada to person(ada, "Ada")),
            links = listOf(link(ada, RelationLevel.CLOSE)),
        )

        assertThat(viewers).containsExactly(
            OwnLocationViewer(ada, "Ada", "https://x/Ada.jpg", SharedLocationPrecision.EXACT, now + 3_600_000L, RelationLevel.CLOSE),
            OwnLocationViewer(bob, null, null, SharedLocationPrecision.CITY, now + 8 * 3_600_000L, null),
        ).inOrder()
    }

    @Test
    fun `une echeance passee ne fait plus partie de qui me voit`() {
        val roster = SharedLocationRoster.EMPTY.adding(ada, SharedLocationPrecision.EXACT, SharedLocationShareDuration.ONE_HOUR, now)

        assertThat(OwnLocationViewers.of(roster, now + 3_600_001L, emptyMap(), emptyList())).isEmpty()
    }

    @Test
    fun `qui me voit devient un candidat de la feuille, nomme ou sans nom`() {
        val viewer = OwnLocationViewer(ada, "Ada", null, SharedLocationPrecision.EXACT, now, RelationLevel.FRIEND)
        val unnamed = viewer.copy(userId = bob, name = null)

        assertThat(OwnLocationShareCandidates.ofViewers(listOf(viewer, unnamed), someone = "Quelqu'un")).containsExactly(
            OwnLocationCandidate(ada, "Ada", RelationLevel.FRIEND, null),
            OwnLocationCandidate(bob, "Quelqu'un", RelationLevel.FRIEND, null),
        ).inOrder()
    }
}

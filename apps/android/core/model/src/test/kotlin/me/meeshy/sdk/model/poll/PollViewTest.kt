package me.meeshy.sdk.model.poll

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Les lois pures du sondage à l'écran (#21277), miroir de `apps/web/src/lib/polls/poll-view.ts` et de `lib/api/polls.ts`. */
class PollViewTest {

    private fun poll(
        votes: List<Int> = listOf(2, 1, 0),
        totalVoters: Int = 3,
        mine: List<String> = emptyList(),
        multipleChoice: Boolean = false,
        closesAt: String? = null,
        closedAt: String? = null,
    ) = PollResults(
        pollId = "p1",
        messageId = "m1",
        conversationId = "c1",
        question = "On mange où ?",
        multipleChoice = multipleChoice,
        anonymous = false,
        closesAt = closesAt,
        closedAt = closedAt,
        totalVoters = totalVoters,
        options = votes.mapIndexed { index, count -> PollOptionResult(id = "o${index + 1}", text = "Option ${index + 1}", votes = count) },
        myOptionIds = mine,
    )

    @Test
    fun `la part d'une option est son pour cent arrondi parmi les votants, zéro sans votant`() {
        assertThat(PollView.share(votes = 1, totalVoters = 3)).isEqualTo(33)
        assertThat(PollView.share(votes = 2, totalVoters = 3)).isEqualTo(67)
        assertThat(PollView.share(votes = 3, totalVoters = 3)).isEqualTo(100)
        assertThat(PollView.share(votes = 4, totalVoters = 0)).isEqualTo(0)
    }

    @Test
    fun `en choix unique, toucher une option la choisit, la retoucher retire le vote`() {
        assertThat(PollView.toggleChoice(emptyList(), "o2", multiple = false)).containsExactly("o2")
        assertThat(PollView.toggleChoice(listOf("o1"), "o2", multiple = false)).containsExactly("o2")
        assertThat(PollView.toggleChoice(listOf("o2"), "o2", multiple = false)).isEmpty()
    }

    @Test
    fun `en choix multiple, toucher une option la coche ou la décoche`() {
        assertThat(PollView.toggleChoice(listOf("o1"), "o3", multiple = true)).containsExactly("o1", "o3").inOrder()
        assertThat(PollView.toggleChoice(listOf("o1", "o3"), "o1", multiple = true)).containsExactly("o3")
    }

    @Test
    fun `un sondage est ouvert tant qu'il n'est ni fermé ni échu`() {
        val now = 1_800_000_000_000L
        assertThat(PollView.isOpen(poll(), now)).isTrue()
        assertThat(PollView.isOpen(poll(closedAt = "2026-12-01T10:00:00.000Z"), now)).isFalse()
        assertThat(PollView.isOpen(poll(closesAt = "2020-01-01T00:00:00.000Z"), now)).isFalse()
        assertThat(PollView.isOpen(poll(closesAt = "2099-01-01T00:00:00.000Z"), now)).isTrue()
    }

    @Test
    fun `une échéance illisible ferme le sondage plutôt que d'offrir un vote que le serveur refuserait`() {
        assertThat(PollView.isOpen(poll(closesAt = "bientôt"), 1_800_000_000_000L)).isFalse()
    }

    @Test
    fun `mon choix déplace ma voix de l'ancienne option vers la nouvelle sans recompter le votant`() {
        val after = PollView.withMyChoice(poll(mine = listOf("o1")), listOf("o3"))

        assertThat(after.options.map { it.votes }).containsExactly(1, 1, 1).inOrder()
        assertThat(after.totalVoters).isEqualTo(3)
        assertThat(after.myOptionIds).containsExactly("o3")
    }

    @Test
    fun `un premier vote ajoute un votant, le retirer l'enlève`() {
        val voted = PollView.withMyChoice(poll(), listOf("o2"))
        assertThat(voted.totalVoters).isEqualTo(4)
        assertThat(voted.options.map { it.votes }).containsExactly(2, 2, 0).inOrder()

        val retracted = PollView.withMyChoice(voted, emptyList())
        assertThat(retracted.totalVoters).isEqualTo(3)
        assertThat(retracted.options.map { it.votes }).containsExactly(2, 1, 0).inOrder()
        assertThat(retracted.myOptionIds).isEmpty()
    }

    @Test
    fun `mon choix se range dans l'ordre des options et ignore une option inconnue`() {
        val after = PollView.withMyChoice(poll(multipleChoice = true), listOf("o3", "o9", "o1"))

        assertThat(after.myOptionIds).containsExactly("o1", "o3").inOrder()
    }

    @Test
    fun `un décompte ne descend jamais sous zéro`() {
        val after = PollView.withMyChoice(poll(votes = listOf(0, 0, 0), totalVoters = 0, mine = listOf("o1")), emptyList())

        assertThat(after.options.map { it.votes }).containsExactly(0, 0, 0).inOrder()
        assertThat(after.totalVoters).isEqualTo(0)
    }

    @Test
    fun `un geste refusé rend le décompte d'avant quand rien n'a bougé depuis`() {
        val before = poll(mine = listOf("o1"))
        val placed = PollView.withMyChoice(before, listOf("o2"))

        assertThat(PollView.rolledBack(now = placed, placed = placed, before = before)).isEqualTo(before)
    }

    @Test
    fun `un décompte poussé pendant le vol se garde, mon choix y redevient celui d'avant`() {
        val before = poll(mine = listOf("o1"))
        val placed = PollView.withMyChoice(before, listOf("o2"))
        val pushed = placed.copy(totalVoters = 9, options = placed.options.map { it.copy(votes = it.votes + 2) })

        val rolled = PollView.rolledBack(now = pushed, placed = placed, before = before)

        assertThat(rolled?.totalVoters).isEqualTo(9)
        assertThat(rolled?.myOptionIds).containsExactly("o1")
    }

    @Test
    fun `un geste plus récent n'est pas défait par le retour arrière d'un geste plus ancien`() {
        val before = poll(mine = listOf("o1"))
        val placed = PollView.withMyChoice(before, listOf("o2"))
        val newer = PollView.withMyChoice(placed, listOf("o3"))

        assertThat(PollView.rolledBack(now = newer, placed = placed, before = before)).isEqualTo(newer)
    }

    @Test
    fun `un sondage disparu du cache n'est pas réinventé par un retour arrière`() {
        val before = poll()
        val placed = PollView.withMyChoice(before, listOf("o2"))

        assertThat(PollView.rolledBack(now = null, placed = placed, before = before)).isNull()
    }

    @Test
    fun `un décompte poussé garde le choix du lecteur, que la diffusion ne porte jamais`() {
        val known = poll(mine = listOf("o2"))
        val pushed = poll(votes = listOf(5, 5, 5), totalVoters = 15)

        val merged = PollView.pushed(known = known, pushed = pushed)

        assertThat(merged.totalVoters).isEqualTo(15)
        assertThat(merged.myOptionIds).containsExactly("o2")
    }
}

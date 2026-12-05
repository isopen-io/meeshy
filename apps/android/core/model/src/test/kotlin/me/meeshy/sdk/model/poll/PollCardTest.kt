package me.meeshy.sdk.model.poll

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** La carte d'un sondage dans le fil (#21277) : ce qu'elle montre du cache, d'un sondage ouvert et d'un sondage clos. */
class PollCardTest {

    private val now = 1_800_000_000_000L

    private fun poll(
        votes: List<Int> = listOf(3, 1),
        totalVoters: Int = 4,
        mine: List<String> = emptyList(),
        multipleChoice: Boolean = false,
        anonymous: Boolean = false,
        closedAt: String? = null,
    ) = PollResults(
        pollId = "p",
        messageId = "m",
        conversationId = "c",
        question = "Où ?",
        multipleChoice = multipleChoice,
        anonymous = anonymous,
        closedAt = closedAt,
        totalVoters = totalVoters,
        options = votes.mapIndexed { index, count -> PollOptionResult(id = "o$index", text = "Option $index", votes = count) },
        myOptionIds = mine,
    )

    @Test
    fun `un cache vide dit le chargement, pas l'indisponibilité`() {
        assertThat(PollCard.stateOf(poll = null, missed = false, nowMillis = now)).isEqualTo(PollCardState.Loading)
    }

    @Test
    fun `un cache vide après une lecture manquée dit le sondage indisponible`() {
        assertThat(PollCard.stateOf(poll = null, missed = true, nowMillis = now)).isEqualTo(PollCardState.Unavailable)
    }

    @Test
    fun `un sondage en cache se montre même si la relecture a manqué`() {
        val state = PollCard.stateOf(poll = poll(), missed = true, nowMillis = now)

        assertThat(state).isInstanceOf(PollCardState.Shown::class.java)
    }

    @Test
    fun `chaque option porte sa part, son décompte et le choix du lecteur`() {
        val face = PollCard.face(poll(votes = listOf(3, 1), totalVoters = 4, mine = listOf("o1")), now)

        assertThat(face.rows.map { it.percent }).containsExactly(75, 25).inOrder()
        assertThat(face.rows.map { it.votes }).containsExactly(3, 1).inOrder()
        assertThat(face.rows.map { it.mine }).containsExactly(false, true).inOrder()
        assertThat(face.rows.map { it.text }).containsExactly("Option 0", "Option 1").inOrder()
        assertThat(face.totalVoters).isEqualTo(4)
    }

    @Test
    fun `sans votant toutes les parts sont nulles`() {
        val face = PollCard.face(poll(votes = listOf(0, 0), totalVoters = 0), now)

        assertThat(face.rows.map { it.percent }).containsExactly(0, 0)
    }

    @Test
    fun `un sondage ouvert annonce son mode, un sondage clos ne se vote plus`() {
        val open = PollCard.face(poll(multipleChoice = true, anonymous = true), now)
        val closed = PollCard.face(poll(closedAt = "2026-01-01T00:00:00.000Z"), now)

        assertThat(open.open).isTrue()
        assertThat(open.multipleChoice).isTrue()
        assertThat(open.anonymous).isTrue()
        assertThat(closed.open).isFalse()
    }

    @Test
    fun `le toucher d'une option donne le choix à envoyer, et rien sur un sondage clos`() {
        val single = poll(mine = listOf("o0"))
        val multiple = poll(mine = listOf("o0"), multipleChoice = true)
        val closed = poll(closedAt = "2026-01-01T00:00:00.000Z")

        assertThat(PollCard.choiceOnTap(single, "o1", now)).containsExactly("o1")
        assertThat(PollCard.choiceOnTap(single, "o0", now)).isEmpty()
        assertThat(PollCard.choiceOnTap(multiple, "o1", now)).containsExactly("o0", "o1").inOrder()
        assertThat(PollCard.choiceOnTap(closed, "o1", now)).isNull()
    }

    @Test
    fun `une option inconnue du sondage ne se vote pas`() {
        assertThat(PollCard.choiceOnTap(poll(), "ailleurs", now)).isNull()
    }
}

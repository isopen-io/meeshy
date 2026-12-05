package me.meeshy.sdk.model.poll

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #21277 — ce que la feuille des résultats lit : le même visage que la carte, donc les mêmes décomptes en direct. */
class PollResultsFaceTest {

    private val now = 1_800_000_000_000L

    private fun poll(votes: List<Int>, totalVoters: Int, mine: List<String> = emptyList(), closedAt: String? = null) = PollResults(
        pollId = "p1",
        messageId = "m1",
        conversationId = "c1",
        question = "On mange où ?",
        multipleChoice = false,
        anonymous = false,
        closedAt = closedAt,
        totalVoters = totalVoters,
        options = votes.mapIndexed { index, count -> PollOptionResult(id = "o$index", text = "Option $index", votes = count) },
        myOptionIds = mine,
    )

    @Test
    fun `la feuille montre la question servie, la part et les voix de chaque option, et le choix du lecteur`() {
        val state = PollCard.stateOf(poll(votes = listOf(1, 3), totalVoters = 4, mine = listOf("o1")), missed = false, nowMillis = now)

        val face = (state as PollCardState.Shown).face
        assertThat(face.question).isEqualTo("On mange où ?")
        assertThat(face.rows.map { it.percent to it.votes }).containsExactly(25 to 1, 75 to 3).inOrder()
        assertThat(face.rows.single { it.mine }.id).isEqualTo("o1")
        assertThat(face.open).isTrue()
    }

    @Test
    fun `un décompte poussé change le visage que la feuille rend, sans toucher au choix du lecteur`() {
        val known = poll(votes = listOf(1, 0), totalVoters = 1, mine = listOf("o0"))
        val pushed = poll(votes = listOf(1, 2), totalVoters = 3)
        val merged = PollView.pushed(known = known, pushed = pushed)

        val face = PollCard.face(merged, now)

        assertThat(face.totalVoters).isEqualTo(3)
        assertThat(face.rows.map { it.votes }).containsExactly(1, 2).inOrder()
        assertThat(face.rows.first().mine).isTrue()
    }

    @Test
    fun `un sondage clos n'est plus dit en direct`() {
        val face = PollCard.face(poll(votes = listOf(1, 0), totalVoters = 1, closedAt = "2026-01-01T00:00:00.000Z"), now)

        assertThat(face.open).isFalse()
    }
}

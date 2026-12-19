package me.meeshy.app.chat

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.poll.PollCard
import me.meeshy.sdk.model.poll.PollCardState
import me.meeshy.sdk.model.poll.PollOptionResult
import me.meeshy.sdk.model.poll.PollResults
import me.meeshy.sdk.model.poll.PollVoteOutcome
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * #21277 — la carte d'un sondage dans le fil : cache vide, sondage ouvert qui se vote et s'annonce, sondage clos qui ne
 * se touche plus, et ce que le dernier vote a manqué.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h800dp-xhdpi")
class PollCardViewTest {

    @get:Rule
    val compose = createComposeRule()

    private val now = 1_800_000_000_000L

    private fun string(id: Int, vararg args: Any) = RuntimeEnvironment.getApplication().getString(id, *args)

    private fun poll(mine: List<String> = emptyList(), multipleChoice: Boolean = false, anonymous: Boolean = false, closedAt: String? = null) =
        PollResults(
            pollId = "p1",
            messageId = "m1",
            conversationId = "c1",
            question = "Où ?",
            multipleChoice = multipleChoice,
            anonymous = anonymous,
            closedAt = closedAt,
            totalVoters = 4,
            options = listOf(PollOptionResult(id = "o1", text = "Ici", votes = 3), PollOptionResult(id = "o2", text = "Là", votes = 1)),
            myOptionIds = mine,
        )

    private fun show(
        state: PollCardState,
        notice: PollVoteOutcome? = null,
        votes: MutableList<String> = mutableListOf(),
        onViewResults: (() -> Unit)? = null,
    ) = compose.setContent {
        MeeshyTheme(darkTheme = false) {
            PollCardView(state = state, notice = notice, ink = Color.Black, onVote = { votes += it }, onViewResults = onViewResults)
        }
    }

    private fun summary(text: String, percent: Int, votes: Int) = string(R.string.poll_option_summary, text, percent, votes)

    @Test
    fun `un cache vide dit le chargement`() {
        show(PollCardState.Loading)
        compose.onNodeWithText(string(R.string.poll_card_loading)).assertIsDisplayed()
    }

    @Test
    fun `sans cache et lecture manquée, la carte dit le sondage indisponible`() {
        show(PollCardState.Unavailable)
        compose.onNodeWithText(string(R.string.poll_card_unavailable)).assertIsDisplayed()
    }

    @Test
    fun `un sondage ouvert annonce son mode, ses votants, et chaque option avec sa part`() {
        show(PollCard.stateOf(poll(mine = listOf("o1"), anonymous = true), missed = false, nowMillis = now))

        compose.onNodeWithText(string(R.string.poll_card_single) + " · " + string(R.string.poll_card_anonymous)).assertIsDisplayed()
        compose.onNodeWithText(string(R.string.poll_card_voters, 4)).assertIsDisplayed()
        compose.onNodeWithContentDescription(summary("Ici", 75, 3) + ", " + string(R.string.poll_option_mine)).assertIsOn()
        compose.onNodeWithContentDescription(summary("Là", 25, 1)).assertIsOff()
    }

    @Test
    fun `toucher une option envoie son identifiant`() {
        val votes = mutableListOf<String>()
        show(PollCard.stateOf(poll(), missed = false, nowMillis = now), votes = votes)

        compose.onNodeWithContentDescription(summary("Là", 25, 1)).performClick()

        assertThat(votes).containsExactly("o2")
    }

    @Test
    fun `un sondage clos le dit et ses options ne se touchent plus`() {
        val votes = mutableListOf<String>()
        show(PollCard.stateOf(poll(closedAt = "2026-01-01T00:00:00.000Z"), missed = false, nowMillis = now), votes = votes)

        compose.onNodeWithText(string(R.string.poll_card_closed)).assertIsDisplayed()
        compose.onNodeWithContentDescription(summary("Ici", 75, 3)).assertHasNoClickAction()
    }

    @Test
    fun `ce que le dernier vote a manqué se dit sous la carte`() {
        show(PollCard.stateOf(poll(), missed = false, nowMillis = now), notice = PollVoteOutcome.OFFLINE)

        compose.onNodeWithText(string(R.string.poll_vote_offline)).assertIsDisplayed()
    }

    @Test
    fun `chaque issue d'un vote a sa phrase, un vote pris en compte n'en a pas`() {
        assertThat(voteNotice(PollVoteOutcome.CLOSED)).isEqualTo(R.string.poll_vote_closed)
        assertThat(voteNotice(PollVoteOutcome.OFFLINE)).isEqualTo(R.string.poll_vote_offline)
        assertThat(voteNotice(PollVoteOutcome.FAILED)).isEqualTo(R.string.poll_vote_failed)
        assertThat(voteNotice(PollVoteOutcome.DONE)).isNull()
        assertThat(voteNotice(null)).isNull()
    }

    @Test
    fun `Voir les résultats s'offre sous la carte et ouvre la feuille`() {
        var opened = 0
        show(PollCard.stateOf(poll(), missed = false, nowMillis = now), onViewResults = { opened += 1 })

        compose.onNodeWithText(string(R.string.poll_card_view_results)).performClick()

        assertThat(opened).isEqualTo(1)
    }

    @Test
    fun `sans hôte pour les résultats la carte ne les offre pas`() {
        show(PollCard.stateOf(poll(), missed = false, nowMillis = now))

        compose.onNodeWithText(string(R.string.poll_card_view_results)).assertDoesNotExist()
    }
}

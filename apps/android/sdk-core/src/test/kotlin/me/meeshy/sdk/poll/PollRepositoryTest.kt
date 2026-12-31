package me.meeshy.sdk.poll

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.poll.PollCreateOutcome
import me.meeshy.sdk.model.poll.PollCreateRequest
import me.meeshy.sdk.model.poll.PollCreated
import me.meeshy.sdk.model.poll.PollOptionResult
import me.meeshy.sdk.model.poll.PollReading
import me.meeshy.sdk.model.poll.PollResults
import me.meeshy.sdk.model.poll.PollVoteOutcome
import me.meeshy.sdk.model.poll.PollVoteRequest
import me.meeshy.sdk.net.api.PollApi
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response

/** Le dépôt des sondages (#21277) : cache d'abord, vote optimiste rendu au refus, décomptes poussés, création. */
class PollRepositoryTest {

    private val api = mockk<PollApi>()
    private val pushed = MutableSharedFlow<PollResults>(extraBufferCapacity = 8)

    private fun TestScope.repository() = PollRepository(api = api, pushed = pushed, scope = backgroundScope).also { runCurrent() }

    private fun poll(
        votes: List<Int> = listOf(2, 1),
        totalVoters: Int = 3,
        mine: List<String> = emptyList(),
        messageId: String = "m1",
        closedAt: String? = null,
    ) = PollResults(
        pollId = "p-$messageId",
        messageId = messageId,
        conversationId = "c1",
        question = "Où ?",
        multipleChoice = false,
        anonymous = false,
        closedAt = closedAt,
        totalVoters = totalVoters,
        options = votes.mapIndexed { index, count -> PollOptionResult("o${index + 1}", "Option ${index + 1}", count) },
        myOptionIds = mine,
    )

    private fun refusal(status: Int, code: String) = HttpException(
        Response.error<Any>(status, """{"success":false,"error":"$code","code":"$code"}""".toResponseBody()),
    )

    private suspend fun PollRepository.known(served: PollResults = poll()): PollResults {
        coEvery { api.results("c1", served.messageId) } returns ApiResponse(success = true, data = served)
        refresh("c1", served.messageId)
        return served
    }

    @Test
    fun `un sondage lu entre au registre, une panne garde ce qui était connu`() = runTest {
        val repository = repository()
        val served = poll(mine = listOf("o1"))
        coEvery { api.results("c1", "m1") } returns ApiResponse(success = true, data = served)

        assertThat(repository.refresh("c1", "m1")).isTrue()
        assertThat(repository.polls.value["m1"]).isEqualTo(served)

        coEvery { api.results("c1", "m1") } throws IOException("hors ligne")
        assertThat(repository.refresh("c1", "m1")).isFalse()
        assertThat(repository.polls.value["m1"]).isEqualTo(served)
    }

    @Test
    fun `un sondage servi pour un autre message est écarté`() = runTest {
        val repository = repository()
        coEvery { api.results("c1", "m1") } returns ApiResponse(success = true, data = poll(messageId = "m2"))

        assertThat(repository.refresh("c1", "m1")).isFalse()
        assertThat(repository.polls.value).isEmpty()
    }

    /** #26612 : garder un sondage au Kernel doit savoir s'il n'est pas venu faute de réseau, ou parce qu'on l'a refusé. */
    @Test
    fun `une lecture rend le sondage, ou dit si c'est le réseau ou le serveur qui l'a retenu`() = runTest {
        val repository = repository()
        val served = poll(mine = listOf("o1"))
        coEvery { api.results("c1", "m1") } returns ApiResponse(success = true, data = served)
        assertThat(repository.read("c1", "m1")).isEqualTo(PollReading.Served(served))
        assertThat(repository.polls.value["m1"]).isEqualTo(served)

        coEvery { api.results("c1", "m1") } throws IOException("hors ligne")
        assertThat(repository.read("c1", "m1")).isEqualTo(PollReading.Offline)

        coEvery { api.results("c1", "m1") } throws refusal(404, "POLL_NOT_FOUND")
        assertThat(repository.read("c1", "m1")).isEqualTo(PollReading.Refused)

        coEvery { api.results("c1", "m1") } returns ApiResponse(success = true, data = poll(messageId = "m2"))
        assertThat(repository.read("c1", "m1")).isEqualTo(PollReading.Refused)
    }

    @Test
    fun `voter pose le choix avant la réponse, puis la réponse du serveur fait foi`() = runTest {
        val repository = repository()
        repository.known()
        val gate = CompletableDeferred<ApiResponse<PollResults>>()
        coEvery { api.vote("c1", "m1", PollVoteRequest(listOf("o2"))) } coAnswers { gate.await() }

        val outcome = async { repository.vote("c1", "m1", listOf("o2")) }
        runCurrent()
        assertThat(repository.polls.value["m1"]?.myOptionIds).containsExactly("o2")
        assertThat(repository.polls.value["m1"]?.options?.map { it.votes }).containsExactly(2, 2).inOrder()

        val served = poll(votes = listOf(2, 5), totalVoters = 7, mine = listOf("o2"))
        gate.complete(ApiResponse(success = true, data = served))

        assertThat(outcome.await()).isEqualTo(PollVoteOutcome.DONE)
        assertThat(repository.polls.value["m1"]).isEqualTo(served)
    }

    @Test
    fun `un choix vide retire le vote par DELETE`() = runTest {
        val repository = repository()
        repository.known(poll(mine = listOf("o1")))
        coEvery { api.retractVote("c1", "m1") } returns ApiResponse(success = true, data = poll(votes = listOf(1, 1), totalVoters = 2))

        assertThat(repository.vote("c1", "m1", emptyList())).isEqualTo(PollVoteOutcome.DONE)

        coVerify(exactly = 1) { api.retractVote("c1", "m1") }
        coVerify(exactly = 0) { api.vote(any(), any(), any()) }
        assertThat(repository.polls.value["m1"]?.myOptionIds).isEmpty()
    }

    @Test
    fun `un vote refusé rend le décompte d'avant et dit pourquoi`() = runTest {
        val repository = repository()
        val before = repository.known(poll(mine = listOf("o1")))

        coEvery { api.vote("c1", "m1", any()) } throws refusal(409, "POLL_CLOSED")
        assertThat(repository.vote("c1", "m1", listOf("o2"))).isEqualTo(PollVoteOutcome.CLOSED)
        assertThat(repository.polls.value["m1"]).isEqualTo(before)

        coEvery { api.vote("c1", "m1", any()) } throws IOException("hors ligne")
        assertThat(repository.vote("c1", "m1", listOf("o2"))).isEqualTo(PollVoteOutcome.OFFLINE)
        assertThat(repository.polls.value["m1"]).isEqualTo(before)

        coEvery { api.vote("c1", "m1", any()) } throws refusal(400, "POLL_INVALID_CHOICE")
        assertThat(repository.vote("c1", "m1", listOf("o2"))).isEqualTo(PollVoteOutcome.FAILED)
        assertThat(repository.polls.value["m1"]).isEqualTo(before)
    }

    @Test
    fun `un décompte poussé pendant un vote refusé se garde, mon choix redevient celui d'avant`() = runTest {
        val repository = repository()
        repository.known(poll(mine = listOf("o1")))
        val gate = CompletableDeferred<Unit>()
        coEvery { api.vote("c1", "m1", any()) } coAnswers {
            gate.await()
            throw IOException("hors ligne")
        }

        val outcome = async { repository.vote("c1", "m1", listOf("o2")) }
        runCurrent()
        pushed.emit(poll(votes = listOf(6, 4), totalVoters = 10))
        runCurrent()
        gate.complete(Unit)

        assertThat(outcome.await()).isEqualTo(PollVoteOutcome.OFFLINE)
        assertThat(repository.polls.value["m1"]?.totalVoters).isEqualTo(10)
        assertThat(repository.polls.value["m1"]?.myOptionIds).containsExactly("o1")
    }

    @Test
    fun `un décompte poussé remplace celui du registre en gardant mon choix`() = runTest {
        val repository = repository()
        repository.known(poll(mine = listOf("o2")))

        pushed.emit(poll(votes = listOf(4, 4), totalVoters = 8, closedAt = "2026-12-05T10:00:00.000Z"))
        runCurrent()

        val now = repository.polls.value.getValue("m1")
        assertThat(now.totalVoters).isEqualTo(8)
        assertThat(now.closedAt).isEqualTo("2026-12-05T10:00:00.000Z")
        assertThat(now.myOptionIds).containsExactly("o2")
    }

    @Test
    fun `un décompte poussé pour un sondage inconnu n'invente rien`() = runTest {
        val repository = repository()

        pushed.emit(poll(messageId = "m9"))
        runCurrent()

        assertThat(repository.polls.value).isEmpty()
    }

    @Test
    fun `un vote sur un sondage inconnu part quand même, et sa réponse entre au registre`() = runTest {
        val repository = repository()
        val served = poll(mine = listOf("o1"))
        coEvery { api.vote("c1", "m1", PollVoteRequest(listOf("o1"))) } returns ApiResponse(success = true, data = served)

        assertThat(repository.vote("c1", "m1", listOf("o1"))).isEqualTo(PollVoteOutcome.DONE)
        assertThat(repository.polls.value["m1"]).isEqualTo(served)
    }

    @Test
    fun `un sondage créé entre au registre, sa bulle le montre sans aller-retour`() = runTest {
        val repository = repository()
        val request = PollCreateRequest("Où ?", listOf("Ici", "Là"), multipleChoice = false, anonymous = false, clientMessageId = "cid_1")
        val created = poll(votes = listOf(0, 0), totalVoters = 0)
        coEvery { api.create("c1", request) } returns ApiResponse(success = true, data = PollCreated(created))

        assertThat(repository.create("c1", request)).isEqualTo(PollCreateOutcome.SENT)
        assertThat(repository.polls.value["m1"]).isEqualTo(created)
    }

    @Test
    fun `une création refusée ou coupée se dit et ne range rien`() = runTest {
        val repository = repository()
        val request = PollCreateRequest("Où ?", listOf("Ici", "Là"), multipleChoice = false, anonymous = false, clientMessageId = "cid_1")

        coEvery { api.create("c1", request) } throws refusal(409, "POLL_E2EE_UNSUPPORTED")
        assertThat(repository.create("c1", request)).isEqualTo(PollCreateOutcome.REFUSED)

        coEvery { api.create("c1", request) } throws IOException("hors ligne")
        assertThat(repository.create("c1", request)).isEqualTo(PollCreateOutcome.OFFLINE)

        assertThat(repository.polls.value).isEmpty()
    }

    @Test
    fun `la fin de session vide le registre, un second compte n'hérite d'aucun choix`() = runTest {
        val repository = repository()
        repository.known(poll(mine = listOf("o1")))

        repository.clear()

        assertThat(repository.polls.value).isEmpty()
    }
}

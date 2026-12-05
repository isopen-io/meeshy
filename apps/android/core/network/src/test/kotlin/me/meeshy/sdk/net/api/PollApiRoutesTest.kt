package me.meeshy.sdk.net.api

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.poll.PollCreateRequest
import me.meeshy.sdk.model.poll.PollVoteRequest
import org.junit.Test

/** Les cinq routes du sondage (#21277) : la requête telle qu'elle part, derrière le vrai Retrofit. */
class PollApiRoutesTest {

    private val poll =
        """{"pollId":"p1","messageId":"m1","conversationId":"c1","question":"Où ?","multipleChoice":false,"anonymous":false,""" +
            """"closesAt":null,"closedAt":null,"totalVoters":1,"options":[{"id":"o1","text":"Ici","votes":1},{"id":"o2","text":"Là","votes":0}],"myOptionIds":["o1"]}"""

    private fun served() = RecordingHttp(responseBody = """{"success":true,"data":$poll}""")

    @Test
    fun `créer un sondage appelle POST conversations id polls avec le brouillon et lit le sondage rendu`() = runTest {
        val http = RecordingHttp(responseBody = """{"success":true,"data":{"message":{"id":"m1"},"poll":$poll}}""")
        val body = PollCreateRequest(question = "Où ?", options = listOf("Ici", "Là"), multipleChoice = false, anonymous = true, clientMessageId = "cid_1")

        val created = http.serve(PollApi::class.java).create("c1", body).data!!

        assertThat(http.only.method).isEqualTo("POST")
        assertThat(http.only.path).isEqualTo("/api/v1/conversations/c1/polls")
        assertThat(http.only.body).isEqualTo(
            """{"question":"Où ?","options":["Ici","Là"],"multipleChoice":false,"anonymous":true,"clientMessageId":"cid_1"}""",
        )
        assertThat(created.poll.pollId).isEqualTo("p1")
    }

    @Test
    fun `lire un sondage appelle GET conversations id messages messageId poll`() = runTest {
        val http = served()

        val results = http.serve(PollApi::class.java).results("c1", "m1").data!!

        assertThat(http.only.method).isEqualTo("GET")
        assertThat(http.only.path).isEqualTo("/api/v1/conversations/c1/messages/m1/poll")
        assertThat(results.myOptionIds).containsExactly("o1")
    }

    @Test
    fun `voter appelle PUT poll vote avec ses options`() = runTest {
        val http = served()

        http.serve(PollApi::class.java).vote("c1", "m1", PollVoteRequest(listOf("o1")))

        assertThat(http.only.method).isEqualTo("PUT")
        assertThat(http.only.path).isEqualTo("/api/v1/conversations/c1/messages/m1/poll/vote")
        assertThat(http.only.body).isEqualTo("""{"optionIds":["o1"]}""")
    }

    @Test
    fun `retirer son vote appelle DELETE poll vote sans corps`() = runTest {
        val http = served()

        http.serve(PollApi::class.java).retractVote("c1", "m1")

        assertThat(http.only.method).isEqualTo("DELETE")
        assertThat(http.only.path).isEqualTo("/api/v1/conversations/c1/messages/m1/poll/vote")
        assertThat(http.only.body).isNull()
    }

    @Test
    fun `fermer un sondage appelle POST poll close`() = runTest {
        val http = served()

        val closed = http.serve(PollApi::class.java).close("c1", "m1").data!!

        assertThat(http.only.method).isEqualTo("POST")
        assertThat(http.only.path).isEqualTo("/api/v1/conversations/c1/messages/m1/poll/close")
        assertThat(closed.totalVoters).isEqualTo(1)
    }
}

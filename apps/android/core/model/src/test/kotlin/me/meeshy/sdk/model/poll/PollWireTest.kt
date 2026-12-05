package me.meeshy.sdk.model.poll

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.SerializationException
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.Assert.assertThrows
import org.junit.Test

/** Le sondage sur le fil (#21277) : les formes de `packages/shared/types/poll.ts`, à travers le décodeur de l'app. */
class PollWireTest {

    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }

    private val served = """
        {"pollId":"p1","messageId":"m1","conversationId":"c1","question":"Où ?","multipleChoice":true,"anonymous":false,
         "closesAt":null,"closedAt":"2026-12-01T10:00:00.000Z","totalVoters":2,
         "options":[{"id":"o1","text":"Ici","votes":2,"voterParticipantIds":["a","b"]},{"id":"o2","text":"Là","votes":0,"voterParticipantIds":[]}],
         "myOptionIds":["o1"]}
    """.trimIndent()

    @Test
    fun `les résultats servis au lecteur se lisent avec son choix et les votants nommés`() {
        val poll = json.decodeFromString<PollResults>(served)

        assertThat(poll.pollId).isEqualTo("p1")
        assertThat(poll.multipleChoice).isTrue()
        assertThat(poll.closesAt).isNull()
        assertThat(poll.closedAt).isEqualTo("2026-12-01T10:00:00.000Z")
        assertThat(poll.options.map { it.votes }).containsExactly(2, 0).inOrder()
        assertThat(poll.options.first().voterParticipantIds).containsExactly("a", "b").inOrder()
        assertThat(poll.myOptionIds).containsExactly("o1")
    }

    @Test
    fun `une diffusion n'a pas de choix du lecteur, et un sondage anonyme pas de votants`() {
        val pushed = json.decodeFromString<PollResults>(
            """{"pollId":"p1","messageId":"m1","conversationId":"c1","question":"Où ?","multipleChoice":false,"anonymous":true,
               "closesAt":null,"closedAt":null,"totalVoters":1,"options":[{"id":"o1","text":"Ici","votes":1}]}""",
        )

        assertThat(pushed.myOptionIds).isEmpty()
        assertThat(pushed.options.single().voterParticipantIds).isNull()
    }

    @Test
    fun `une charge sans ses décomptes n'est pas un sondage`() {
        assertThrows(SerializationException::class.java) {
            json.decodeFromString<PollResults>("""{"pollId":"p1","messageId":"m1","conversationId":"c1","question":"Où ?"}""")
        }
    }

    @Test
    fun `la création rend le sondage à côté du message, que le fil reçoit par ailleurs`() {
        val created = json.decodeFromString<PollCreated>("""{"message":{"id":"m1","messageType":"poll"},"poll":$served}""")

        assertThat(created.poll.messageId).isEqualTo("m1")
    }

    @Test
    fun `la requête de création n'écrit que les clés que la passerelle accepte, sans langue absente`() {
        val body = json.encodeToString(
            PollCreateRequest(question = "Où ?", options = listOf("Ici", "Là"), multipleChoice = false, anonymous = true, clientMessageId = "cid_1"),
        )

        assertThat(body).isEqualTo(
            """{"question":"Où ?","options":["Ici","Là"],"multipleChoice":false,"anonymous":true,"clientMessageId":"cid_1"}""",
        )
    }

    @Test
    fun `le vote porte ses options`() {
        assertThat(json.encodeToString(PollVoteRequest(optionIds = listOf("o1", "o3")))).isEqualTo("""{"optionIds":["o1","o3"]}""")
    }

    @Test
    fun `les codes de refus sont ceux de la passerelle`() {
        assertThat(PollErrorCodes.E2EE_UNSUPPORTED).isEqualTo("POLL_E2EE_UNSUPPORTED")
        assertThat(PollErrorCodes.CLOSED).isEqualTo("POLL_CLOSED")
    }
}

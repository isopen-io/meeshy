package me.meeshy.sdk.model.poll

import com.google.common.truth.Truth.assertThat
import java.io.File
import org.junit.Test

/** Le registre borné des sondages connus (#21277), et les bornes tenues contre `packages/shared/types/poll-limits.ts`. */
class PollLedgerTest {

    private fun poll(messageId: String, totalVoters: Int = 0) = PollResults(
        pollId = "p-$messageId",
        messageId = messageId,
        conversationId = "c1",
        question = "Où ?",
        multipleChoice = false,
        anonymous = false,
        totalVoters = totalVoters,
        options = listOf(PollOptionResult("o1", "Ici", 0), PollOptionResult("o2", "Là", 0)),
    )

    @Test
    fun `un sondage rangé se retrouve par son message`() {
        val ledger = PollLedger.stored(emptyMap(), poll("m1"))

        assertThat(ledger.keys).containsExactly("m1")
        assertThat(ledger["m1"]?.pollId).isEqualTo("p-m1")
    }

    @Test
    fun `ranger de nouveau un sondage le remplace sans le doubler`() {
        val ledger = PollLedger.stored(PollLedger.stored(emptyMap(), poll("m1")), poll("m1", totalVoters = 4))

        assertThat(ledger).hasSize(1)
        assertThat(ledger["m1"]?.totalVoters).isEqualTo(4)
    }

    @Test
    fun `au-delà de sa capacité, le registre oublie le sondage rangé depuis le plus longtemps`() {
        val full = listOf("m1", "m2", "m3").fold(emptyMap<String, PollResults>()) { ledger, id -> PollLedger.stored(ledger, poll(id), capacity = 3) }
        val refreshed = PollLedger.stored(full, poll("m1", totalVoters = 1), capacity = 3)

        val next = PollLedger.stored(refreshed, poll("m4"), capacity = 3)

        assertThat(next.keys).containsExactly("m3", "m1", "m4").inOrder()
    }

    @Test
    fun `les bornes sont celles de la passerelle`() {
        val source = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "packages/shared/types/poll-limits.ts") }
            .firstOrNull { it.isFile }
        checkNotNull(source) { "packages/shared/types/poll-limits.ts introuvable depuis ${File("").absolutePath}" }
        val text = source.readText()
        fun limit(name: String): Int = checkNotNull(Regex("""$name:\s*(\d+)""").find(text)) { "$name absent de poll-limits.ts" }.groupValues[1].toInt()
        fun code(name: String): String = checkNotNull(Regex("""$name:\s*'([A-Z_0-9]+)'""").find(text)) { "$name absent de poll-limits.ts" }.groupValues[1]

        assertThat(PollLimits.MIN_OPTIONS).isEqualTo(limit("minOptions"))
        assertThat(PollLimits.MAX_OPTIONS).isEqualTo(limit("maxOptions"))
        assertThat(PollLimits.QUESTION_MAX_LENGTH).isEqualTo(limit("questionMaxLength"))
        assertThat(PollLimits.OPTION_MAX_LENGTH).isEqualTo(limit("optionMaxLength"))
        assertThat(PollErrorCodes.E2EE_UNSUPPORTED).isEqualTo(code("E2EE_UNSUPPORTED"))
        assertThat(PollErrorCodes.NOT_FOUND).isEqualTo(code("NOT_FOUND"))
        assertThat(PollErrorCodes.CLOSED).isEqualTo(code("CLOSED"))
        assertThat(PollErrorCodes.INVALID_CHOICE).isEqualTo(code("INVALID_CHOICE"))
        assertThat(PollErrorCodes.NOT_CREATOR).isEqualTo(code("NOT_CREATOR"))
        assertThat(PollErrorCodes.CLOSES_AT_PAST).isEqualTo(code("CLOSES_AT_PAST"))
    }
}

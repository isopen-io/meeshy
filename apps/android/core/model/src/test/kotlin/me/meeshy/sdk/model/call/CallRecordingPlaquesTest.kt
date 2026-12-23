package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #24230 — miroir de iOS `CallRecordingPlaqueTests` : la phase dit quelle plaque, la barre du bas la montre. */
class CallRecordingPlaquesTest {

    private val words = CallRecordingPlaques.Words(
        ask = "Karim wants to record the call",
        waiting = "Waiting",
        accept = "Accept",
        refuse = "Decline",
        cancel = "Cancel",
    )

    private fun pending(mustAnswer: Boolean) =
        CallRecordingPhase.Pending("c", "r", "u-karim", mine = false, mustAnswer = mustAnswer)

    private val recording = CallRecordingPhase.Recording("c", "r", "u", mine = false)

    @Test
    fun `who must answer gets the question, with refuse and accept`() {
        val plaque = CallRecordingPlaques.consent(pending(mustAnswer = true), words)

        assertThat(plaque).isEqualTo(
            CallPlaque(
                id = CallRecordingPlaques.CONSENT_ID,
                text = words.ask,
                kind = CallPlaqueKind.Request(accept = "Accept", decline = "Decline"),
                symbol = CallPlaqueSymbol.Record,
            ),
        )
    }

    @Test
    fun `no question once answered, for the requester, while recording or idle`() {
        listOf(pending(mustAnswer = false), CallRecordingPhase.Asking("c"), recording, CallRecordingPhase.Idle)
            .forEach { assertThat(CallRecordingPlaques.consent(it, words)).isNull() }
    }

    @Test
    fun `waiting for everyone is a plaque that only cancels and never leaves alone`() {
        listOf(CallRecordingPhase.Asking("c"), pending(mustAnswer = false)).forEach { phase ->
            val plaque = CallRecordingPlaques.waiting(phase, words)!!

            assertThat(plaque.id).isEqualTo(CallRecordingPlaques.WAITING_ID)
            assertThat(plaque.text).isEqualTo("Waiting")
            assertThat(plaque.kind).isEqualTo(CallPlaqueKind.Waiting("Cancel"))
            assertThat(plaque.autoDismissAfterMillis).isNull()
        }
    }

    @Test
    fun `no waiting when I must answer, while recording or idle`() {
        listOf(pending(mustAnswer = true), recording, CallRecordingPhase.Idle)
            .forEach { assertThat(CallRecordingPlaques.waiting(it, words)).isNull() }
    }

    @Test
    fun `an outcome is an announcement that leaves alone, apart from the question`() {
        val plaque = CallRecordingPlaques.notice("Recording declined")

        assertThat(plaque.kind).isEqualTo(CallPlaqueKind.Announcement)
        assertThat(plaque.id).isEqualTo(CallRecordingPlaques.NOTICE_ID)
        assertThat(plaque.autoDismissAfterMillis).isEqualTo(CallPlaque.ANNOUNCEMENT_MILLIS)
    }

    @Test
    fun `only a question keeps the pill on screen`() {
        assertThat(CallRecordingPlaques.consent(pending(mustAnswer = true), words)!!.holdsThePill).isTrue()
        assertThat(CallRecordingPlaques.waiting(pending(mustAnswer = false), words)!!.holdsThePill).isFalse()
        assertThat(CallRecordingPlaques.notice("x").holdsThePill).isFalse()
    }
}

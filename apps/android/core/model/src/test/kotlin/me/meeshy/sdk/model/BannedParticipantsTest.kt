package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import org.junit.Test

/** #23697 — la liste des bannis servie par `GET …/participants/banned` et l'issue de `PATCH …/unban`, lues sur Android. */
class BannedParticipantsTest {

    private fun json(raw: String): JsonElement = Json.parseToJsonElement(raw)

    @Test
    fun `a served row is read with its identity, its rank and whether the reader may lift it`() {
        val rows = BannedParticipants.decode(
            json(
                """[{"participantId":"p1","userId":"u1","username":"ana","displayName":"Ana","avatar":"a.png",
                "role":"MODERATOR","bannedAt":"2026-12-13T10:00:00.000Z","canLift":true}]""",
            ),
        )

        assertThat(rows).containsExactly(
            BannedParticipant(
                participantId = "p1",
                userId = "u1",
                username = "ana",
                displayName = "Ana",
                avatar = "a.png",
                role = MemberRole.MODERATOR,
                bannedAt = "2026-12-13T10:00:00.000Z",
                canLift = true,
            ),
        )
    }

    @Test
    fun `a visitor without account is listed and lifted by its participant row`() {
        val row = BannedParticipants.decode(
            json("""[{"participantId":"p2","userId":null,"username":null,"displayName":"Invité","avatar":null,"role":"member","bannedAt":"x","canLift":true}]"""),
        ).single()

        assertThat(row.userId).isNull()
        assertThat(row.liftKey).isEqualTo("p2")
    }

    @Test
    fun `an unreadable row is dropped without losing its neighbours`() {
        val rows = BannedParticipants.decode(
            json("""[{"userId":"u9","displayName":"Sans ligne"},"texte",{"participantId":"p3","displayName":"Lou","canLift":false}]"""),
        )

        assertThat(rows.map { it.participantId }).containsExactly("p3")
    }

    @Test
    fun `an absent lift right means no lift, and a blank name falls back to the handle`() {
        val row = BannedParticipants.decode(json("""[{"participantId":"p4","username":"lou","displayName":"  "}]""")).single()

        assertThat(row.canLift).isFalse()
        assertThat(row.displayName).isEqualTo("lou")
        assertThat(row.role).isEqualTo(MemberRole.MEMBER)
    }

    @Test
    fun `a payload that is not a list reads as no banned participant`() {
        assertThat(BannedParticipants.decode(json("""{"participantId":"p1"}"""))).isEmpty()
        assertThat(BannedParticipants.decode(null)).isEmpty()
    }

    @Test
    fun `a withheld membership is a cause to tell the moderator`() {
        val outcome = ParticipantUnbanOutcome.decode(
            json(
                """{"participantId":"p1","userId":"u1","membershipRestored":false,
                "membershipWithheld":{"code":"COMMUNITY_ADDITION_BUDGET_EXCEEDED","message":"Try again later.","retryAfter":120}}""",
            ),
        )

        assertThat(outcome.withheldCause).isEqualTo(
            MembershipWithheld(code = "COMMUNITY_ADDITION_BUDGET_EXCEEDED", message = "Try again later.", retryAfter = 120),
        )
    }

    @Test
    fun `a restored membership, an older gateway or an unreadable cause tell nothing more than the lift`() {
        val restored = ParticipantUnbanOutcome.decode(
            json("""{"membershipRestored":true,"membershipWithheld":{"code":"CONVERSATION_CLOSED","message":"m"}}"""),
        )
        val older = ParticipantUnbanOutcome.decode(json("""{"participantId":"p1"}"""))
        val unreadable = ParticipantUnbanOutcome.decode(json("""{"membershipRestored":false,"membershipWithheld":{"message":"sans code"}}"""))

        assertThat(restored.withheldCause).isNull()
        assertThat(older.membershipRestored).isNull()
        assertThat(older.withheldCause).isNull()
        assertThat(unreadable.withheldCause).isNull()
    }

    @Test
    fun `the pair conversation opened since is carried to open it instead`() {
        val outcome = ParticipantUnbanOutcome.decode(
            json("""{"membershipRestored":false,"membershipWithheld":{"code":"DIRECT_PAIR_EXISTS","message":"m","existingConversationId":"c9"}}"""),
        )

        assertThat(outcome.withheldCause?.existingConversationId).isEqualTo("c9")
    }

    @Test
    fun `lifting removes the row and a refusal puts it back where it was`() {
        val a = BannedParticipant(participantId = "a", displayName = "A", canLift = true)
        val b = BannedParticipant(participantId = "b", displayName = "B", canLift = true)
        val c = BannedParticipant(participantId = "c", displayName = "C", canLift = true)

        val lifted = BannedParticipants.without(listOf(a, b, c), "b")
        assertThat(lifted).containsExactly(a, c).inOrder()
        assertThat(BannedParticipants.restored(lifted, b, index = 1)).containsExactly(a, b, c).inOrder()
        assertThat(BannedParticipants.restored(listOf(a, b, c), b, index = 1)).containsExactly(a, b, c).inOrder()
        assertThat(BannedParticipants.restored(emptyList(), b, index = 5)).containsExactly(b)
    }

    @Test
    fun `each known code reads as its own sentence, an unknown one as the served sentence`() {
        assertThat(UnbanWithheldReason.from("CONVERSATION_CLOSED")).isEqualTo(UnbanWithheldReason.CONVERSATION_CLOSED)
        assertThat(UnbanWithheldReason.from("COMMUNITY_ADDITION_BUDGET_EXCEEDED")).isEqualTo(UnbanWithheldReason.COMMUNITY_BUDGET)
        assertThat(UnbanWithheldReason.from("EXTERNAL_CONVERSATION_SINGLE_MEMBER")).isEqualTo(UnbanWithheldReason.PAIR_FULL)
        assertThat(UnbanWithheldReason.from("DIRECT_READABLE_RETURN_SUPERSEDED")).isEqualTo(UnbanWithheldReason.PAIR_SUPERSEDED)
        assertThat(UnbanWithheldReason.from("A_CODE_OF_TOMORROW")).isEqualTo(UnbanWithheldReason.SERVED)
    }

    @Test
    fun `the retry delay is rounded up to the unit that is said`() {
        assertThat(UnbanRetryDelay.of(45)).isEqualTo(UnbanRetryDelay(45, UnbanRetryDelay.Step.SECOND))
        assertThat(UnbanRetryDelay.of(61)).isEqualTo(UnbanRetryDelay(2, UnbanRetryDelay.Step.MINUTE))
        assertThat(UnbanRetryDelay.of(3600)).isEqualTo(UnbanRetryDelay(1, UnbanRetryDelay.Step.HOUR))
        assertThat(UnbanRetryDelay.of(0)).isNull()
        assertThat(UnbanRetryDelay.of(null)).isNull()
    }

    @Test
    fun `a notice is drawn only when membership was withheld`() {
        val withheld = ParticipantUnbanOutcome(
            membershipRestored = false,
            membershipWithheld = MembershipWithheld("DIRECT_READABLE_RETURN_SUPERSEDED", "m", existingConversationId = "c9"),
        )

        assertThat(UnbanWithheldNotice.of(withheld)).isEqualTo(
            UnbanWithheldNotice(UnbanWithheldReason.PAIR_SUPERSEDED, "m", existingConversationId = "c9", retryDelay = null),
        )
        assertThat(UnbanWithheldNotice.of(ParticipantUnbanOutcome(membershipRestored = true))).isNull()
    }
}

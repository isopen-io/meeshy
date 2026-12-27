package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** La loi de reprise (#9111, #24466) — miroir d'iOS `CallResumePolicy`, sans plateforme. */
class CallResumePolicyTest {

    private fun participant(id: String, leftAt: String? = null) = ActiveCallParticipant(userId = id, leftAt = leftAt)

    private fun session(vararg participants: ActiveCallParticipant, conversationId: String = "conv-1", status: String = "active") = ActiveCallSession(
        id = "call-1",
        conversationId = conversationId,
        mode = "p2p",
        status = status,
        participants = participants.toList(),
    )

    @Test
    fun `ligne vivante et pair present - la reprise est due`() {
        val live = session(participant("me"), participant("bob"))
        assertThat(CallResumePolicy.shouldResumeOnLaunch(live, "me")).isTrue()
    }

    @Test
    fun `aucun appel - rien a reprendre`() {
        assertThat(CallResumePolicy.shouldResumeOnLaunch(null, "me")).isFalse()
    }

    @Test
    fun `ma ligne a ete quittee par la grace - rien a reprendre`() {
        val gone = session(participant("me", leftAt = "2026-12-18T10:00:00Z"), participant("bob"))
        assertThat(CallResumePolicy.shouldResumeOnLaunch(gone, "me")).isFalse()
    }

    @Test
    fun `personne ne m'attend - le pair a quitte`() {
        val alone = session(participant("me"), participant("bob", leftAt = "2026-12-18T10:00:00Z"))
        assertThat(CallResumePolicy.shouldResumeOnLaunch(alone, "me")).isFalse()
    }

    @Test
    fun `je suis seul dans l'appel - rien a reprendre`() {
        assertThat(CallResumePolicy.shouldResumeOnLaunch(session(participant("me")), "me")).isFalse()
    }

    @Test
    fun `un appel qui ne me compte pas ne se reprend pas`() {
        assertThat(CallResumePolicy.shouldResumeOnLaunch(session(participant("bob"), participant("eve")), "me")).isFalse()
    }

    @Test
    fun `un identifiant d'utilisateur vide ne reprend rien`() {
        val live = session(participant("me"), participant("bob"))
        assertThat(CallResumePolicy.shouldResumeOnLaunch(live, "")).isFalse()
    }

    @Test
    fun `un appel qui sonne encore ne se reprend jamais - la ligne de sonnerie ne prouve pas un decroche (#24453)`() {
        // iOS et Android rejoignent la salle dès la SONNERIE : la ligne de l'appelé est vivante avant tout décroché.
        // La reprendre décrocherait sans geste, micro ouvert (#13504) ; la sonnerie rejouée par call:check-active la présente.
        assertThat(CallResumePolicy.shouldResumeOnLaunch(session(participant("me"), participant("bob"), status = "ringing"), "me")).isFalse()
        assertThat(CallResumePolicy.shouldResumeOnLaunch(session(participant("me"), participant("bob"), status = "initiated"), "me")).isFalse()
    }

    @Test
    fun `un appel decroche, en liaison ou en reprise se reprend`() {
        listOf("connecting", "active", "reconnecting").forEach { status ->
            assertThat(CallResumePolicy.shouldResumeOnLaunch(session(participant("me"), participant("bob"), status = status), "me")).isTrue()
        }
    }

    @Test
    fun `NOT_A_PARTICIPANT et CALL_STATE_CONFLICT ne condamnent pas une reprise`() {
        assertThat(CallResumePolicy.isTransientDuringResume("NOT_A_PARTICIPANT", isResuming = true)).isTrue()
        assertThat(CallResumePolicy.isTransientDuringResume("CALL_STATE_CONFLICT", isResuming = true)).isTrue()
    }

    @Test
    fun `CALL_ENDED reste terminal, et hors reprise aucune erreur n'est transitoire`() {
        assertThat(CallResumePolicy.isTransientDuringResume("CALL_ENDED", isResuming = true)).isFalse()
        assertThat(CallResumePolicy.isTransientDuringResume(null, isResuming = true)).isFalse()
        assertThat(CallResumePolicy.isTransientDuringResume("NOT_A_PARTICIPANT", isResuming = false)).isFalse()
    }

    @Test
    fun `une reprise s'accorde la grace du serveur plus un battement avant de renoncer (iOS minimumReconnectWindow, 70 s)`() {
        assertThat(CallResumePolicy.MINIMUM_RECONNECT_WINDOW_MS).isEqualTo(CallRules.REJOIN_GRACE_MS + CallRules.HEARTBEAT_INTERVAL_MS)
        assertThat(CallResumePolicy.connectingBudgetMs(ordinaryMs = 25_000, isResuming = true)).isEqualTo(70_000)
        assertThat(CallResumePolicy.connectingBudgetMs(ordinaryMs = 45_000, isResuming = true)).isEqualTo(70_000)
    }

    @Test
    fun `hors reprise le budget de liaison reste l'ordinaire, et une reprise ne raccourcit jamais un budget plus long`() {
        assertThat(CallResumePolicy.connectingBudgetMs(ordinaryMs = 25_000, isResuming = false)).isEqualTo(25_000)
        assertThat(CallResumePolicy.connectingBudgetMs(ordinaryMs = 90_000, isResuming = true)).isEqualTo(90_000)
    }

    @Test
    fun `une reprise qui echoue se tait - call end la terminerait pour celui qui attend (iOS resumeFailure)`() {
        assertThat(CallResumePolicy.failureTellsWire(isResuming = true)).isFalse()
        assertThat(CallResumePolicy.failureTellsWire(isResuming = false)).isTrue()
    }

    @Test
    fun `un pair parti n'est jamais le pair a rejoindre`() {
        val s = session(participant("me"), participant("gone", leftAt = "x"), participant("bob"))
        assertThat(s.remoteParticipant("me")?.userId).isEqualTo("bob")
        assertThat(s.hasOtherActiveParticipant("me")).isTrue()
        assertThat(s.isStillIn("me")).isTrue()
    }

    @Test
    fun `un autre appareil decroche - cede une sonnerie entrante et une liaison en cours, jamais le reste (#25700)`() {
        assertThat(CallResumePolicy.yieldsToAnotherDevice(CallState.Ringing(isOutgoing = false))).isTrue()
        assertThat(CallResumePolicy.yieldsToAnotherDevice(CallState.Connecting)).isTrue()
        assertThat(CallResumePolicy.yieldsToAnotherDevice(CallState.Ringing(isOutgoing = true))).isFalse()
        assertThat(CallResumePolicy.yieldsToAnotherDevice(CallState.Offering)).isFalse()
        assertThat(CallResumePolicy.yieldsToAnotherDevice(CallState.Connected)).isFalse()
        assertThat(CallResumePolicy.yieldsToAnotherDevice(CallState.Reconnecting(attempt = 1))).isFalse()
        assertThat(CallResumePolicy.yieldsToAnotherDevice(CallState.Idle)).isFalse()
    }

    @Test
    fun `un rejet recu pendant une sonnerie entrante est le refus d'un autre appareil du compte (#26188)`() {
        assertThat(CallResumePolicy.isDeclineFromMyAccount(CallEvent.RemoteReject, CallState.Ringing(isOutgoing = false))).isTrue()
        assertThat(CallResumePolicy.isDeclineFromMyAccount(CallEvent.RemoteReject, CallState.Ringing(isOutgoing = true))).isFalse()
        assertThat(CallResumePolicy.isDeclineFromMyAccount(CallEvent.RemoteReject, CallState.Connecting)).isFalse()
        assertThat(CallResumePolicy.isDeclineFromMyAccount(CallEvent.RemoteReject, CallState.Connected)).isFalse()
        assertThat(CallResumePolicy.isDeclineFromMyAccount(CallEvent.RemoteHangUp, CallState.Ringing(isOutgoing = false))).isFalse()
    }

    private val established = listOf(CallState.Connected, CallState.Reconnecting(attempt = 1))

    @Test
    fun `an established call gives way only to a declared takeover`() {
        established.forEach { state ->
            assertThat(CallResumePolicy.yieldsToAlreadyAnswered(CallEvent.ContinuedElsewhere, state)).isTrue()
            assertThat(CallResumePolicy.yieldsToAlreadyAnswered(CallEvent.RemoteHangUp, state)).isFalse()
        }
    }

    @Test
    fun `a takeover gives way from every live phase and never from a settled one`() {
        listOf(CallState.Ringing(isOutgoing = true), CallState.Ringing(isOutgoing = false), CallState.Offering, CallState.Connecting)
            .forEach { assertThat(CallResumePolicy.yieldsToAlreadyAnswered(CallEvent.ContinuedElsewhere, it)).isTrue() }
        listOf(CallState.Idle, CallState.Ended(CallEndReason.Local))
            .forEach { assertThat(CallResumePolicy.yieldsToAlreadyAnswered(CallEvent.ContinuedElsewhere, it)).isFalse() }
    }

    @Test
    fun `an unmarked already-answered keeps the ring and connecting rule`() {
        assertThat(CallResumePolicy.yieldsToAlreadyAnswered(CallEvent.RemoteHangUp, CallState.Ringing(isOutgoing = false))).isTrue()
        assertThat(CallResumePolicy.yieldsToAlreadyAnswered(CallEvent.RemoteHangUp, CallState.Connecting)).isTrue()
        assertThat(CallResumePolicy.yieldsToAlreadyAnswered(CallEvent.RemoteHangUp, CallState.Ringing(isOutgoing = true))).isFalse()
        assertThat(CallResumePolicy.yieldsToAlreadyAnswered(CallEvent.RemoteHangUp, CallState.Offering)).isFalse()
    }

    @Test
    fun `an end that continues elsewhere is said as such and offers nothing`() {
        val reason = CallEndReason.ContinuedElsewhere
        assertThat(CallStatusLabelLaw.motive(reason)).isEqualTo(CallEndMotive.ContinuedElsewhere)
        assertThat(CallRetryPolicy.isRetryable(reason)).isFalse()
        assertThat(CallSoundPolicy.cueFor(CallState.Connected, CallState.Ended(reason))).isNull()
        assertThat(CallFeedbackPolicy.shouldAsk(600L, reason, troubled = true, random = 0.0)).isFalse()
        assertThat(CallStateMachine.reduce(CallState.Connected, CallEvent.ContinuedElsewhere))
            .isEqualTo(CallState.Ended(reason))
        assertThat(CallStateMachine.reduce(CallState.Reconnecting(attempt = 2), CallEvent.ContinuedElsewhere))
            .isEqualTo(CallState.Ended(reason))
    }
}

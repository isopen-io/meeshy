package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** La loi de reprise (#9111, #24466) — miroir d'iOS `CallResumePolicy`, sans plateforme. */
class CallResumePolicyTest {

    private fun participant(id: String, leftAt: String? = null) = ActiveCallParticipant(userId = id, leftAt = leftAt)

    private fun session(vararg participants: ActiveCallParticipant, conversationId: String = "conv-1") = ActiveCallSession(
        id = "call-1",
        conversationId = conversationId,
        mode = "p2p",
        status = "active",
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
    fun `un appel jamais decroche s'acheve pour tous`() {
        assertThat(CallResumePolicy.teardownSignal(CallTeardownCause.FAILURE, wasAnswered = false, isGroup = false))
            .isEqualTo(CallTeardownSignal.END)
        assertThat(CallResumePolicy.teardownSignal(CallTeardownCause.RESUME_FAILURE, wasAnswered = false, isGroup = true))
            .isEqualTo(CallTeardownSignal.END)
    }

    @Test
    fun `un appel decroche perdu se quitte, il ne se termine jamais`() {
        assertThat(CallResumePolicy.teardownSignal(CallTeardownCause.FAILURE, wasAnswered = true, isGroup = false))
            .isEqualTo(CallTeardownSignal.LEAVE)
        assertThat(CallResumePolicy.teardownSignal(CallTeardownCause.RESUME_FAILURE, wasAnswered = true, isGroup = false))
            .isEqualTo(CallTeardownSignal.NONE)
    }

    @Test
    fun `le plafond de reconnexion ne quitte qu'un groupe`() {
        assertThat(CallResumePolicy.teardownSignal(CallTeardownCause.RECONNECT_CEILING, wasAnswered = true, isGroup = true))
            .isEqualTo(CallTeardownSignal.LEAVE)
        assertThat(CallResumePolicy.teardownSignal(CallTeardownCause.RECONNECT_CEILING, wasAnswered = true, isGroup = false))
            .isEqualTo(CallTeardownSignal.NONE)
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
    fun `l'appareil qui sonne ou connecte cede a celui qui a decroche ailleurs`() {
        assertThat(CallResumePolicy.yieldsToAnotherDevice(CallResumeStage.RINGING_INCOMING)).isTrue()
        assertThat(CallResumePolicy.yieldsToAnotherDevice(CallResumeStage.CONNECTING)).isTrue()
        assertThat(CallResumePolicy.yieldsToAnotherDevice(CallResumeStage.CONNECTED)).isFalse()
        assertThat(CallResumePolicy.yieldsToAnotherDevice(CallResumeStage.OTHER)).isFalse()
    }

    @Test
    fun `une reprise attend au moins la grace du serveur plus un battement, soit 70 s`() {
        assertThat(CallResumePolicy.MINIMUM_RECONNECT_WINDOW_MS).isEqualTo(70_000L)
        assertThat(CallResumePolicy.connectingBudgetMs(isResuming = true, regularMs = 45_000L)).isEqualTo(70_000L)
        assertThat(CallResumePolicy.connectingBudgetMs(isResuming = true, regularMs = 90_000L)).isEqualTo(90_000L)
        assertThat(CallResumePolicy.connectingBudgetMs(isResuming = false, regularMs = 45_000L)).isEqualTo(45_000L)
    }

    @Test
    fun `un pair parti n'est jamais le pair a rejoindre`() {
        val s = session(participant("me"), participant("gone", leftAt = "x"), participant("bob"))
        assertThat(s.remoteParticipant("me")?.userId).isEqualTo("bob")
        assertThat(s.hasOtherActiveParticipant("me")).isTrue()
        assertThat(s.isStillIn("me")).isTrue()
    }
}

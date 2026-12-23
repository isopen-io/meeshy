package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CallVoicemailOfferLawTest {

    private fun facts(
        reason: CallEndReason? = CallEndReason.Missed,
        isOutgoing: Boolean = true,
        isGroupCall: Boolean = false,
        wasConnected: Boolean = false,
        conversationId: String = "conv-1",
        callId: String = "507f1f77bcf86cd799439011",
        isSealed: Boolean? = false,
    ) = EndedCallFacts(reason, isOutgoing, isGroupCall, wasConnected, conversationId, callId, isSealed)

    @Test
    fun `l'appelant d'un appel manque, refuse ou injoignable se voit proposer de laisser un message`() {
        listOf(CallEndReason.Missed, CallEndReason.Rejected, CallEndReason.Failed("timeout")).forEach { reason ->
            assertThat(CallVoicemailOfferLaw.offer(facts(reason = reason)))
                .isEqualTo(CallVoicemailOffer("conv-1", "507f1f77bcf86cd799439011"))
        }
    }

    @Test
    fun `l'appel refuse a distance dit refuse, deconnecte Telecom comme refuse et offre de laisser un message`() {
        val signal = CallSignalMapper.endedSignal("call:ended", """{"callId":"c7","reason":"rejected"}""")!!
        listOf(CallState.Ringing(isOutgoing = true), CallState.Offering).forEach { state ->
            val reason = (CallStateMachine.reduce(state, signal.event) as CallState.Ended).reason

            assertThat(CallStatusLabelLaw.motive(reason)).isEqualTo(CallEndMotive.Rejected)
            assertThat(TelecomCallPolicy.disconnectCauseFor(reason)).isEqualTo(TelecomDisconnectCause.Rejected)
            assertThat(reason.wireValue).isEqualTo("rejected")
            assertThat(CallVoicemailOfferLaw.offer(facts(reason = reason)))
                .isEqualTo(CallVoicemailOffer("conv-1", "507f1f77bcf86cd799439011"))
        }
    }

    @Test
    fun `un appel raccroche, coupe en route ou sans motif ne propose rien`() {
        listOf(null, CallEndReason.Local, CallEndReason.Remote, CallEndReason.ConnectionLost).forEach { reason ->
            assertThat(CallVoicemailOfferLaw.offer(facts(reason = reason))).isNull()
        }
    }

    @Test
    fun `l'appele, un appel de groupe et un appel deja decroche ne proposent rien`() {
        assertThat(CallVoicemailOfferLaw.offer(facts(isOutgoing = false))).isNull()
        assertThat(CallVoicemailOfferLaw.offer(facts(isGroupCall = true))).isNull()
        assertThat(CallVoicemailOfferLaw.offer(facts(wasConnected = true))).isNull()
    }

    @Test
    fun `sans conversation ni appel connus, rien n'est propose`() {
        assertThat(CallVoicemailOfferLaw.offer(facts(conversationId = " "))).isNull()
        assertThat(CallVoicemailOfferLaw.offer(facts(callId = ""))).isNull()
    }

    @Test
    fun `vers une conversation chiffree de bout en bout, aucun motif n'offre de message (24756)`() {
        listOf(null, CallEndReason.Missed, CallEndReason.Rejected, CallEndReason.Failed("timeout"), CallEndReason.ConnectionLost)
            .forEach { reason ->
                assertThat(CallVoicemailOfferLaw.offer(facts(reason = reason, isSealed = true))).isNull()
            }
    }

    @Test
    fun `un etat de chiffrement inconnu vaut scelle - aucune offre (24756)`() {
        assertThat(CallVoicemailOfferLaw.offer(facts(isSealed = null))).isNull()
    }

    @Test
    fun `sans offre parce que scellee, le panneau garde sa duree simple (24756)`() {
        val offer = CallVoicemailOfferLaw.offer(facts(isSealed = true))
        assertThat(CallVoicemailOfferLaw.endedPanelMillis(retryOffered = false, offer = offer))
            .isEqualTo(CallStatusLabelLaw.ENDED_AUTO_DISMISS_MILLIS)
        assertThat(CallVoicemailOfferLaw.endedPanelMillis(retryOffered = true, offer = offer)).isEqualTo(12_000L)
    }

    @Test
    fun `l'offre tient le panneau dix secondes, un reessai offert douze, la plus longue l'emporte`() {
        val offer = CallVoicemailOffer("conv-1", "call-1")
        assertThat(CallVoicemailOfferLaw.endedPanelMillis(retryOffered = false, offer = null))
            .isEqualTo(CallStatusLabelLaw.ENDED_AUTO_DISMISS_MILLIS)
        assertThat(CallVoicemailOfferLaw.endedPanelMillis(retryOffered = true, offer = null)).isEqualTo(12_000L)
        assertThat(CallVoicemailOfferLaw.endedPanelMillis(retryOffered = false, offer = offer)).isEqualTo(10_000L)
        assertThat(CallVoicemailOfferLaw.endedPanelMillis(retryOffered = true, offer = offer)).isEqualTo(12_000L)
    }

    @Test
    fun `une demande en route ne vaut que pour sa conversation et dans la fenetre de la passerelle`() {
        val pending = PendingVoicemail("conv-1", "call-1", leftAtMillis = 1_000)
        assertThat(pending.isFor("conv-1", nowMillis = 1_000 + CallVoicemailOfferLaw.ADMISSION_WINDOW_MILLIS)).isTrue()
        assertThat(pending.isFor("conv-2", nowMillis = 2_000)).isFalse()
        assertThat(pending.isFor("conv-1", nowMillis = 1_001 + CallVoicemailOfferLaw.ADMISSION_WINDOW_MILLIS)).isFalse()
    }
}

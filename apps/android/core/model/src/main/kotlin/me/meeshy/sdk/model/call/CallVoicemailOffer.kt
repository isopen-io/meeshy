package me.meeshy.sdk.model.call

/** « Laisser un message » après un appel sans réponse (#21180) : l'appel que le vocal suivra et sa conversation. */
data class CallVoicemailOffer(val conversationId: String, val callId: String)

/** Ce que l'écran de fin d'appel sait de l'appel qui vient de finir. */
data class EndedCallFacts(
    val reason: CallEndReason?,
    val isOutgoing: Boolean,
    val isGroupCall: Boolean,
    val wasConnected: Boolean,
    val conversationId: String,
    val callId: String,
    /** La conversation est-elle chiffrée de bout en bout ? `null` : pas (encore) connu, donc traité comme scellé. */
    val isSealed: Boolean?,
)

/**
 * La loi de l'offre de messagerie (planche origine et audios § 5) : seul l'APPELANT d'un appel 1:1 qui n'a jamais été
 * décroché — manqué, refusé ou injoignable — se voit proposer « Laisser un message », pendant [OFFER_MILLIS]. Un appel
 * raccroché par l'un ou l'autre, coupé en route ou de groupe n'en propose pas ; sans conversation ni appel connus, rien.
 * Vers une conversation chiffrée de bout en bout, qui ne reçoit pas de pièce jointe, rien non plus — à la SOURCE, avant la
 * tenue et les choix (#24756, iOS `CallEndedVoicemail.unlessSealed`) ; un régime inconnu vaut scellé.
 * La passerelle rejuge la demande à la liaison : cette loi ne décide que de ce que l'écran montre.
 */
object CallVoicemailOfferLaw {
    const val OFFER_MILLIS: Long = 10_000

    /** La fenêtre de la passerelle (`VOICEMAIL_ADMISSION_WINDOW_MS`) : au-delà, une demande laissée en route s'oublie. */
    const val ADMISSION_WINDOW_MILLIS: Long = 15 * 60_000

    fun offer(facts: EndedCallFacts): CallVoicemailOffer? {
        if (!facts.isOutgoing || facts.isGroupCall || facts.wasConnected || !unanswered(facts.reason)) return null
        if (facts.isSealed != false) return null
        val conversationId = facts.conversationId.trim()
        val callId = facts.callId.trim()
        if (conversationId.isEmpty() || callId.isEmpty()) return null
        return CallVoicemailOffer(conversationId, callId)
    }

    /** Combien de temps le panneau de fin reste : l'offre le tient au moins [OFFER_MILLIS], la plus longue des deux durées l'emporte (iOS `CallEndedHold`). */
    fun endedPanelMillis(retryOffered: Boolean, offer: CallVoicemailOffer?): Long =
        CallStatusLabelLaw.autoDismissMillis(retryOffered).let { if (offer != null) maxOf(it, OFFER_MILLIS) else it }

    private fun unanswered(reason: CallEndReason?): Boolean = when (reason) {
        CallEndReason.Missed, CallEndReason.Rejected, is CallEndReason.Failed -> true
        null, CallEndReason.Local, CallEndReason.Remote, CallEndReason.ConnectionLost,
        CallEndReason.ContinuedElsewhere,
        -> false
    }
}

/** Une demande de messagerie en route vers sa conversation : posée par l'écran de fin, prise une fois par le fil. */
data class PendingVoicemail(val conversationId: String, val callId: String, val leftAtMillis: Long) {
    fun isFor(conversationId: String, nowMillis: Long): Boolean =
        this.conversationId == conversationId && nowMillis - leftAtMillis in 0..CallVoicemailOfferLaw.ADMISSION_WINDOW_MILLIS
}

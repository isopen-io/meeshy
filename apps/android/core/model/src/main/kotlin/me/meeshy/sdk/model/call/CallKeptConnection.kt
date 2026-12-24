package me.meeshy.sdk.model.call

/** L'état d'UNE connexion média, sans WebRTC (le `PeerConnectionState` de libwebrtc). */
enum class CallLinkState { New, Connecting, Connected, Disconnected, Failed, Closed }

/**
 * La connexion gardée au retour d'un socket coupé (#19792, #26279) : ce que je déclare de la mienne dans `call:join`
 * (`mediaConnectionKept`), et ce que je fais quand le pair le déclare de la sienne (`call:participant-joined`).
 */
object CallKeptConnectionLaw {
    /** Le délai d'une relance ICE : passé ce temps sans média, on renégocie comme avant. */
    val FALLBACK_DELAY_MS: Long = (CallQualityThresholds.RECONNECT_ATTEMPT_BUDGET_SECONDS * 1_000).toLong()

    fun holds(state: CallLinkState): Boolean = state != CallLinkState.Failed && state != CallLinkState.Closed

    /** Je tiens ma connexion : j'en ai au moins une, et aucune n'est fermée ni en échec. */
    fun declares(links: List<CallLinkState>): Boolean = links.isNotEmpty() && links.all(::holds)

    /**
     * Le pair revenu n'est pas renégocié : il déclare tenir la sienne, la mienne tient, et un échange offre/réponse
     * l'a établie sans offre restée sans réponse ([negotiated]).
     */
    fun spares(declared: Boolean, negotiated: Boolean, state: CallLinkState): Boolean =
        declared && negotiated && holds(state)

    /** À l'échéance, le média n'est pas revenu : la déclaration ne laisse jamais une image noire. */
    fun fallsBack(state: CallLinkState): Boolean = state != CallLinkState.Connected
}

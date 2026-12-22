package me.meeshy.sdk.model.call

/**
 * La loi de reprise d'un appel que le serveur tient encore (#9111, #24466) — miroir pur de iOS
 * `CallResumePolicy` : aucune plateforme, aucune horloge, testable en JVM.
 *
 * Ne porte que les règles qu'Android APPLIQUE. Le renoncement d'iOS (`teardownSignal`) et le budget de liaison d'une
 * reprise ont leurs propres sites Android (`GroupReconnectCeiling`, `CallConnectingWatchdog`) : ils ne se redéclarent pas ici, une
 * jumelle non branchée dirait une loi qu'aucun appel ne suit.
 */
object CallResumePolicy {

    /**
     * Une erreur reçue pendant une reprise qui ne la condamne pas : la ligne du revenant a pu être quittée par la
     * grâce (`NOT_A_PARTICIPANT`), ou deux `call:join` se croiser (`CALL_STATE_CONFLICT`) — le join suivant la règle.
     * `CALL_ENDED` reste terminal (l'appel est vraiment fini).
     */
    fun isTransientDuringResume(code: String?, isResuming: Boolean): Boolean =
        isResuming && (code == NOT_A_PARTICIPANT || code == CALL_STATE_CONFLICT)

    /**
     * À la relance : l'appel DÉCROCHÉ que le serveur garde à l'utilisateur (sa ligne est vivante) et où quelqu'un
     * l'attend. Un appel qui sonne encore (`initiated`, `ringing` — la passerelle ne passe `active` qu'au décroché) ne
     * se reprend jamais : iOS et Android rejoignent la salle dès la sonnerie (#24453), si bien que la ligne vivante de
     * l'appelé n'y prouve rien, et la reprendre décrocherait sans geste (#13504). La sonnerie rejouée par
     * `call:check-active` le présente.
     */
    fun shouldResumeOnLaunch(session: ActiveCallSession?, currentUserId: String): Boolean {
        if (session == null || currentUserId.isEmpty() || session.status !in ANSWERED_LIVE_STATUSES) return false
        return session.isStillIn(currentUserId) && session.hasOtherActiveParticipant(currentUserId)
    }

    /**
     * Un autre appareil du compte a décroché (`call:already-answered`, #25700) : cet appareil s'efface tant qu'il n'a
     * pas de liaison établie — il sonne encore en entrant, ou il a décroché aussi et perdu la course (`Connecting`).
     * En silence pour le serveur (ni `call:leave` ni `call:end`) : l'appel de l'appareil gagnant finirait avec lui.
     * Miroir de iOS `CallResumePolicy.yieldsToAnotherDevice`.
     */
    fun yieldsToAnotherDevice(state: CallState): Boolean =
        state == CallState.Ringing(isOutgoing = false) || state == CallState.Connecting

    /** Les états d'un appel décroché et vivant — la passerelle `ANSWERED_LIVE_STATUSES` (`loneSurvivorGrace.ts`). */
    private val ANSWERED_LIVE_STATUSES = setOf("connecting", "active", "reconnecting")

    private const val NOT_A_PARTICIPANT = "NOT_A_PARTICIPANT"
    private const val CALL_STATE_CONFLICT = "CALL_STATE_CONFLICT"
}

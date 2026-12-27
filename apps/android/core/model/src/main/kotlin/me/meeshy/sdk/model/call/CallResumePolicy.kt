package me.meeshy.sdk.model.call

/**
 * La loi de reprise d'un appel que le serveur tient encore (#9111, #24466) — miroir pur de iOS
 * `CallResumePolicy` : aucune plateforme, aucune horloge, testable en JVM.
 *
 * Ne porte que les règles qu'Android APPLIQUE, chacune lue par son site : le renoncement d'une reprise
 * ([failureTellsWire], lu par la fin que décide un collaborateur de `CallViewModel`) et son budget de liaison
 * ([connectingBudgetMs], lu par `CallConnectingWatchdog` et `CallReliabilityMonitor`). Le plafond de reconnexion d'un
 * appel établi a son propre site (`GroupReconnectCeiling`).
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
     * iOS `minimumReconnectWindow` : le temps qu'une reprise s'accorde avant de renoncer — jamais moins que la grâce du
     * serveur plus un battement, sinon l'appareil abandonne un appel que la passerelle tient encore pour lui.
     */
    const val MINIMUM_RECONNECT_WINDOW_MS: Long = CallRules.REJOIN_GRACE_MS + CallRules.HEARTBEAT_INTERVAL_MS

    /** iOS `connectingFailBudget` : une reprise attend au moins [MINIMUM_RECONNECT_WINDOW_MS] ; sinon le budget ordinaire. */
    fun connectingBudgetMs(ordinaryMs: Long, isResuming: Boolean): Long =
        if (isResuming) maxOf(ordinaryMs, MINIMUM_RECONNECT_WINDOW_MS) else ordinaryMs

    /**
     * iOS `teardownSignal(.resumeFailure)` : une reprise dont la liaison ne s'est pas rétablie échoue EN SILENCE — la grâce
     * du serveur décide. `call:end` terminerait l'appel pour celui qui attend le revenant ; `call:end` ne part que d'un
     * appel jamais décroché, et une reprise l'a été.
     */
    fun failureTellsWire(isResuming: Boolean): Boolean = !isResuming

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

    /**
     * La loi complète de `call:already-answered`. [CallEvent.ContinuedElsewhere] est la marque `takenOver` de la
     * passerelle (#26247) : cet appareil TENAIT l'appel et en a été sorti, il cède quelle que soit sa phase vivante
     * (`Connected` et `Reconnecting` comprises, #26277). Sans la marque — serveur d'avant, course au décroché —
     * [yieldsToAnotherDevice] reste seule juge : un appel établi n'est jamais coupé.
     */
    fun yieldsToAlreadyAnswered(event: CallEvent, state: CallState): Boolean =
        if (event == CallEvent.ContinuedElsewhere) state.isActive else yieldsToAnotherDevice(state)

    /**
     * Un autre appareil du compte a REFUSÉ (#25581) : seule une sonnerie entrante s'efface. Un appel déjà décroché ici
     * (`Connecting` compris) est un choix de cet appareil, qu'un refus donné ailleurs ne reprend pas.
     */
    fun yieldsToADeclineElsewhere(state: CallState): Boolean = state == CallState.Ringing(isOutgoing = false)

    /**
     * `call:ended` `rejected` reçu pendant une sonnerie ENTRANTE (#26188) : seul le compte appelé refuse (l'appelant,
     * lui, raccroche), c'est donc le refus d'un autre de ses appareils — la même cession que la push
     * `declined_elsewhere`, quelle que soit la première arrivée. iOS `CallEndReasonMapper` : `rejected` ⇒ refusé.
     */
    fun isDeclineFromMyAccount(event: CallEvent, state: CallState): Boolean =
        event == CallEvent.RemoteReject && yieldsToADeclineElsewhere(state)

    /** Les états d'un appel décroché et vivant — la passerelle `ANSWERED_LIVE_STATUSES` (`loneSurvivorGrace.ts`). */
    private val ANSWERED_LIVE_STATUSES = setOf("connecting", "active", "reconnecting")

    private const val NOT_A_PARTICIPANT = "NOT_A_PARTICIPANT"
    private const val CALL_STATE_CONFLICT = "CALL_STATE_CONFLICT"
}

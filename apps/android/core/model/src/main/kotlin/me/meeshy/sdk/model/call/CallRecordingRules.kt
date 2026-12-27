package me.meeshy.sdk.model.call

/** Le résultat d'une réduction : le nouvel état, l'ordre donné à la capture, l'arrêt à signaler à la passerelle. */
data class CallRecordingReduction(
    val state: CallRecordingState,
    val capture: CallRecordingCapture = CallRecordingCapture.None,
    /** `(callId, recordingId)` à passer à `call:recording-stop`, ou `null`. */
    val emitStopFor: Pair<String, String>? = null,
)

/** Ce que le panneau « Enregistrer » sait du régime de la conversation : pas encore lu, ouvert, ou refusé. */
enum class CallRecordingRegime { Unread, Open, Refused }

/**
 * Les règles du consentement à l'enregistrement, miroir de `call-recording.ts` (web) et de
 * `CallRecordingController` (iOS). Rien ne démarre sur décision locale : seule la diffusion qui
 * nomme CET utilisateur enregistreur allume la capture ; toute diffusion d'arrêt l'éteint ;
 * une diffusion d'un autre appel est ignorée.
 *
 * Une demande que ce lecteur a retirée ne revit pas (#26197) : annulée avant son accusé, elle est
 * arrêtée dès que son identifiant est connu (accusé ou diffusion, une fois) ; un `started` qui la
 * vise ne lance aucune capture et renvoie l'arrêt, le premier pouvant s'être perdu.
 *
 * Accusé abandonné (`TIMEOUT`), la demande annulée n'est plus attendue au-delà de ce que la
 * passerelle peut la tenir ouverte (#26224) : son délai de consentement
 * (`CALL_RECORDING_CONSENT_TIMEOUT_MS`, `packages/shared/types/call-recording.ts`, que les témoins
 * de bornes relisent), plus une marge (elle l'expire 500 ms après, et sa diffusion doit encore
 * arriver), comptés depuis l'abandon de l'accusé, lui-même postérieur à l'émission. Passé cette
 * borne, une diffusion à mon nom est celle d'une demande posée depuis. Dans la borne, on retire
 * encore (fail-closed) et l'accusé de la demande retirée par précaution le dit.
 */
object CallRecordingRules {
    private const val LOST_ASK_LIFETIME_MILLIS = 30_000L + 5_000L

    /** #22294 — fail-closed : seul un régime LU et sans bout en bout ([endToEnd] faux) ouvre l'enregistrement. */
    fun regimeOf(endToEnd: Boolean?): CallRecordingRegime =
        if (endToEnd == false) CallRecordingRegime.Open else CallRecordingRegime.Refused

    fun admission(connected: Boolean, callId: String?, endToEnd: Boolean): CallRecordingAdmission = when {
        !connected || callId.isNullOrBlank() -> CallRecordingAdmission.NotEstablished
        endToEnd -> CallRecordingAdmission.EndToEnd
        else -> CallRecordingAdmission.Allowed
    }

    fun onSocketEvent(
        state: CallRecordingState,
        event: CallRecordingSocketEvent,
        activeCallId: String?,
        viewerId: String?,
        nowMillis: Long,
    ): CallRecordingReduction {
        if (activeCallId == null || event.callId != activeCallId) return CallRecordingReduction(state)
        val current = withoutDeadAsks(state, nowMillis)
        return when (event) {
            is CallRecordingSocketEvent.Requested -> onRequested(current, event.event, viewerId)
            is CallRecordingSocketEvent.Started -> onStarted(current, event.event, viewerId)
            is CallRecordingSocketEvent.Stopped -> stopped(current, event.event)
        }
    }

    private fun withoutDeadAsks(state: CallRecordingState, nowMillis: Long): CallRecordingState {
        val alive = state.cancelledAsks.filterValues { it.forgetAtMillis == null || nowMillis < it.forgetAtMillis }
        return if (alive.size == state.cancelledAsks.size) state else state.copy(cancelledAsks = alive)
    }

    private fun onRequested(state: CallRecordingState, event: CallRecordingRequested, viewerId: String?): CallRecordingReduction = when {
        event.recordingId in state.withdrawnRecordingIds -> CallRecordingReduction(state)
        isCancelledAsk(state, event.callId, event.requesterId, viewerId) -> withdrawCancelled(state, event.callId, event.recordingId)
        else -> CallRecordingReduction(requested(state, event, viewerId))
    }

    private fun onStarted(state: CallRecordingState, event: CallRecordingStarted, viewerId: String?): CallRecordingReduction = when {
        event.recordingId in state.withdrawnRecordingIds ->
            CallRecordingReduction(state, emitStopFor = event.callId to event.recordingId)
        isCancelledAsk(state, event.callId, event.recorderId, viewerId) -> withdrawCancelled(state, event.callId, event.recordingId)
        else -> started(state, event, viewerId)
    }

    /**
     * Une demande annulée dont l'accusé n'est pas revenu reste en attente de retrait, même si une
     * autre a été posée depuis : la passerelle n'en ouvre qu'une par appel, et la plus ancienne
     * annulée est la première à pouvoir s'y présenter. Dans le doute, on retire (fail-closed).
     */
    private fun isCancelledAsk(state: CallRecordingState, callId: String, authorId: String, viewerId: String?): Boolean =
        viewerId != null && authorId == viewerId && oldestCancelledAsk(state, callId) != null

    private fun oldestCancelledAsk(state: CallRecordingState, callId: String): Int? =
        state.cancelledAsks.filterValues { it.callId == callId }.keys.minOrNull()

    private fun withdrawCancelled(state: CallRecordingState, callId: String, recordingId: String): CallRecordingReduction {
        val ticket = oldestCancelledAsk(state, callId) ?: return withdraw(state, callId, recordingId)
        return withdraw(askAbandoned(state, ticket), callId, recordingId)
    }

    private fun withdraw(state: CallRecordingState, callId: String, recordingId: String): CallRecordingReduction {
        if (recordingId in state.withdrawnRecordingIds) return CallRecordingReduction(state)
        return CallRecordingReduction(
            state = state.copy(
                phase = if (state.phase.recordingId == recordingId) CallRecordingPhase.Idle else state.phase,
                withdrawnRecordingIds = state.withdrawnRecordingIds + recordingId,
            ),
            emitStopFor = callId to recordingId,
        )
    }

    private fun requested(state: CallRecordingState, event: CallRecordingRequested, viewerId: String?): CallRecordingState {
        val mine = viewerId != null && event.requesterId == viewerId
        return state.copy(
            kind = event.kind,
            phase = CallRecordingPhase.Pending(
                callId = event.callId,
                recordingId = event.recordingId,
                requesterId = event.requesterId,
                mine = mine,
                mustAnswer = !mine && viewerId != null && viewerId in event.requiredUserIds,
            ),
        )
    }

    private fun started(state: CallRecordingState, event: CallRecordingStarted, viewerId: String?): CallRecordingReduction {
        val mine = viewerId != null && event.recorderId == viewerId
        val begins = mine && state.capturingRecordingId == null
        return CallRecordingReduction(
            state = state.copy(
                kind = event.kind,
                phase = CallRecordingPhase.Recording(event.callId, event.recordingId, event.recorderId, mine),
                capturingRecordingId = if (begins) event.recordingId else state.capturingRecordingId,
            ),
            capture = if (begins) CallRecordingCapture.Begin(event.callId, event.recordingId, event.kind) else CallRecordingCapture.None,
        )
    }

    private fun stopped(state: CallRecordingState, event: CallRecordingStopped): CallRecordingReduction {
        val known = state.phase.recordingId == event.recordingId || state.capturingRecordingId == event.recordingId
        if (!known) return CallRecordingReduction(state)
        return CallRecordingReduction(
            state = state.copy(
                phase = CallRecordingPhase.Idle,
                notice = CallRecordingNotice.Stopped(event.reason, event.wasRecording),
                capturingRecordingId = null,
            ),
            capture = finishIfCapturing(state),
        )
    }

    /** Ouvre la demande ; `null` si une autre est déjà en cours ou s'il n'y a pas d'appel. */
    fun ask(state: CallRecordingState, callId: String?, kind: CallRecordingKind): CallRecordingState? =
        if (state.phase != CallRecordingPhase.Idle || callId.isNullOrBlank()) {
            null
        } else {
            state.copy(phase = CallRecordingPhase.Asking(callId), kind = kind, notice = null, askTicket = state.askTicket + 1)
        }

    /** La demande [ticket] est-elle encore celle qu'on attend ? */
    fun isAwaiting(state: CallRecordingState, callId: String, ticket: Int): Boolean =
        state.askTicket == ticket && state.phase == CallRecordingPhase.Asking(callId)

    fun askAccepted(state: CallRecordingState, callId: String, ticket: Int, recordingId: String, viewerId: String): CallRecordingReduction = when {
        ticket in state.cancelledAsks -> withdraw(askAbandoned(state, ticket), callId, recordingId)
        isAwaiting(state, callId, ticket) && recordingId in state.withdrawnRecordingIds -> CallRecordingReduction(
            state.copy(phase = CallRecordingPhase.Idle, notice = CallRecordingNotice.Stopped("stopped", false)),
        )
        isAwaiting(state, callId, ticket) -> CallRecordingReduction(
            state.copy(
                phase = CallRecordingPhase.Pending(callId, recordingId, viewerId, mine = true, mustAnswer = false),
                cancelledAsks = state.cancelledAsks.filterNot { (asked, ask) -> asked < ticket && ask.callId == callId },
            ),
        )
        else -> CallRecordingReduction(state)
    }

    /** Un accusé perdu (`TIMEOUT`) ne dit rien du sort de la demande : sa diffusion peut encore la retirer. */
    fun askRefused(state: CallRecordingState, callId: String, ticket: Int, code: String, nowMillis: Long): CallRecordingState = when {
        ticket in state.cancelledAsks ->
            if (code == CallControlRefusal.TIMEOUT) askLost(state, ticket, nowMillis) else askAbandoned(state, ticket)
        isAwaiting(state, callId, ticket) -> state.copy(phase = CallRecordingPhase.Idle, notice = CallRecordingNotice.Unavailable(code))
        else -> state
    }

    private fun askLost(state: CallRecordingState, ticket: Int, nowMillis: Long): CallRecordingState {
        val ask = state.cancelledAsks[ticket] ?: return state
        val bounded = ask.copy(forgetAtMillis = nowMillis + LOST_ASK_LIFETIME_MILLIS)
        return state.copy(cancelledAsks = state.cancelledAsks + (ticket to bounded))
    }

    /** La demande [ticket] ne donnera rien à retirer : refusée, ou jamais partie. */
    fun askAbandoned(state: CallRecordingState, ticket: Int): CallRecordingState =
        state.copy(cancelledAsks = state.cancelledAsks - ticket)

    fun refusedEndToEnd(state: CallRecordingState): CallRecordingState =
        state.copy(notice = CallRecordingNotice.EndToEndRefused)

    fun mayAnswer(state: CallRecordingState): Boolean = (state.phase as? CallRecordingPhase.Pending)?.mustAnswer == true

    fun answered(state: CallRecordingState): CallRecordingState {
        val phase = state.phase as? CallRecordingPhase.Pending ?: return state
        return state.copy(phase = phase.copy(mustAnswer = false))
    }

    fun stop(state: CallRecordingState): CallRecordingReduction {
        val phase = state.phase
        return when (phase) {
            CallRecordingPhase.Idle -> CallRecordingReduction(state)
            is CallRecordingPhase.Asking -> CallRecordingReduction(
                state.copy(
                    phase = CallRecordingPhase.Idle,
                    cancelledAsks = state.cancelledAsks + (state.askTicket to CallRecordingCancelledAsk(phase.callId)),
                ),
            )
            is CallRecordingPhase.Pending -> stopTarget(state, phase.callId, phase.recordingId)
            is CallRecordingPhase.Recording -> stopTarget(state, phase.callId, phase.recordingId)
        }
    }

    private fun stopTarget(state: CallRecordingState, callId: String, recordingId: String) = CallRecordingReduction(
        state = state.copy(
            phase = CallRecordingPhase.Idle,
            notice = CallRecordingNotice.Stopped("stopped", state.phase.isRecording),
            capturingRecordingId = null,
            withdrawnRecordingIds = withdrawnWithMine(state, recordingId),
        ),
        capture = finishIfCapturing(state),
        emitStopFor = callId to recordingId,
    )

    /**
     * Ce que l'appel avait retiré s'oublie avec lui (le contrôleur vit d'un appel à l'autre) : la
     * passerelle ne démarre rien pour un demandeur parti. La numérotation des demandes, elle, continue.
     */
    fun callEnded(state: CallRecordingState): CallRecordingReduction = CallRecordingReduction(
        state = state.copy(
            phase = CallRecordingPhase.Idle,
            capturingRecordingId = null,
            cancelledAsks = emptyMap(),
            withdrawnRecordingIds = emptySet(),
        ),
        capture = finishIfCapturing(state),
    )

    /** La capture n'a pas pu démarrer : on abandonne et on le dit à la passerelle. */
    fun captureFailed(state: CallRecordingState): CallRecordingReduction {
        val phase = state.phase as? CallRecordingPhase.Recording ?: return CallRecordingReduction(state)
        return CallRecordingReduction(
            state = state.copy(
                phase = CallRecordingPhase.Idle,
                notice = CallRecordingNotice.SaveFailed,
                capturingRecordingId = null,
                withdrawnRecordingIds = withdrawnWithMine(state, phase.recordingId),
            ),
            emitStopFor = phase.callId to phase.recordingId,
        )
    }

    /** La conversation est déjà connue chiffrée de bout en bout : rien ne se capte, et on le dit. */
    fun captureRefusedEndToEnd(state: CallRecordingState): CallRecordingReduction {
        val abandoned = captureFailed(state)
        if (abandoned.emitStopFor == null) return abandoned
        return abandoned.copy(state = refusedEndToEnd(abandoned.state))
    }

    /** L'arrêt de MA demande se garde en mémoire ; celui de la demande d'un autre, jamais : s'il enregistre, ça se voit. */
    private fun withdrawnWithMine(state: CallRecordingState, recordingId: String): Set<String> {
        val mine = when (val phase = state.phase) {
            is CallRecordingPhase.Pending -> phase.mine
            is CallRecordingPhase.Recording -> phase.mine
            else -> false
        }
        return if (mine) state.withdrawnRecordingIds + recordingId else state.withdrawnRecordingIds
    }

    fun withNotice(state: CallRecordingState, notice: CallRecordingNotice?): CallRecordingState = state.copy(notice = notice)

    private fun finishIfCapturing(state: CallRecordingState): CallRecordingCapture =
        if (state.capturingRecordingId != null) CallRecordingCapture.Finish else CallRecordingCapture.None
}

package me.meeshy.sdk.model.call

/**
 * Où en est l'enregistrement de l'appel, vu de cet appareil (miroir de `CallRecordingPhase`
 * iOS et de `call-recording.ts`). La passerelle est l'autorité : on n'entre dans [Recording]
 * que par la diffusion `call:recording-started`.
 */
sealed interface CallRecordingPhase {
    data object Idle : CallRecordingPhase

    data class Asking(val callId: String) : CallRecordingPhase

    /** [mustAnswer] : ce lecteur est un consentant requis qui n'a pas encore répondu. */
    data class Pending(
        val callId: String,
        override val recordingId: String,
        override val requesterId: String,
        val mine: Boolean,
        val mustAnswer: Boolean,
    ) : CallRecordingPhase

    data class Recording(
        val callId: String,
        override val recordingId: String,
        val recorderId: String,
        val mine: Boolean,
    ) : CallRecordingPhase

    val recordingId: String? get() = null

    val isActive: Boolean get() = this != Idle

    val isRecording: Boolean get() = this is Recording

    /** R2.2 — celui qui a demandé l'enregistrement : la carte d'accord le nomme, pas le pair principal de l'appel. */
    val requesterId: String? get() = null

    /** Le nom de celui qui a demandé, lu dans l'annuaire de l'appel ; inconnu, il est vide et la carte dit « Un participant ». */
    fun requesterName(names: Map<String, String>): String = requesterId?.let(names::get).orEmpty()
}

/** Les pastilles d'avis qui suivent une fin ou un échec ; le texte est choisi par l'écran. */
sealed interface CallRecordingNotice {
    /** [reason] ∈ refused, timeout, participant-joined, stopped, requester-left, call-ended. */
    data class Stopped(val reason: String, val wasRecording: Boolean) : CallRecordingNotice

    data class Unavailable(val code: String) : CallRecordingNotice

    data object Saved : CallRecordingNotice

    data object SaveFailed : CallRecordingNotice

    /** Conversation chiffrée de bout en bout : la demande est refusée, jamais de repli en clair. */
    data object EndToEndRefused : CallRecordingNotice
}

/** Ce que la capture doit faire à la suite d'une réduction. */
sealed interface CallRecordingCapture {
    data object None : CallRecordingCapture

    data class Begin(val callId: String, val recordingId: String, val kind: CallRecordingKind) : CallRecordingCapture

    data object Finish : CallRecordingCapture
}

/** Une demande annulée avant son accusé ; [forgetAtMillis] n'est posé qu'une fois cet accusé abandonné. */
data class CallRecordingCancelledAsk(val callId: String, val forgetAtMillis: Long? = null)

/**
 * L'état du contrôleur : la phase, le type demandé, l'avis, la capture réellement en cours, et les
 * demandes que ce lecteur a retirées (#26197).
 *
 * [askTicket] numérote les demandes, pour qu'un accusé tardif ne soit jamais adopté par la suivante ;
 * [cancelledAsks] garde (numéro → demande) celles annulées avant leur accusé ; [withdrawnRecordingIds]
 * les identifiants dont l'arrêt est parti et qu'aucune diffusion ne doit rallumer.
 */
data class CallRecordingState(
    val phase: CallRecordingPhase = CallRecordingPhase.Idle,
    val kind: CallRecordingKind = CallRecordingKind.AUDIO,
    val notice: CallRecordingNotice? = null,
    val capturingRecordingId: String? = null,
    val askTicket: Int = 0,
    val cancelledAsks: Map<Int, CallRecordingCancelledAsk> = emptyMap(),
    val withdrawnRecordingIds: Set<String> = emptySet(),
) {
    /** R1.5 · #24255 — la seule capsule de la pile est « Enregistrement en cours » (la question et l'attente sont dans la plaque) : ma vignette lui fait place. */
    val isBannerShown: Boolean get() = phase.isRecording
}

enum class CallRecordingAdmission { Allowed, NotEstablished, EndToEnd }

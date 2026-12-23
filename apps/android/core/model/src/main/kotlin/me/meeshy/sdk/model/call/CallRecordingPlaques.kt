package me.meeshy.sdk.model.call

/**
 * #24230 — la demande d'enregistrement et ses suites, dans LA PLAQUE de la barre du bas (miroir de iOS
 * `CallRecordingPlaques`, #24194 · #24255) : la question à qui doit consentir, l'attente chez qui n'a plus à répondre,
 * et l'avis de fin. En haut ne reste que « Enregistrement en cours ». Loi pure : les mots viennent de l'appelant.
 */
object CallRecordingPlaques {
    const val CONSENT_ID = "recording.consent"
    const val NOTICE_ID = "recording.notice"
    const val WAITING_ID = "recording.waiting"

    data class Words(
        val ask: String,
        val waiting: String,
        val accept: String,
        val refuse: String,
        val cancel: String,
    )

    fun consent(phase: CallRecordingPhase, words: Words): CallPlaque? {
        if ((phase as? CallRecordingPhase.Pending)?.mustAnswer != true) return null
        return question(words)
    }

    /** La question seule, quand la phase l'a déjà décidée (feuille hors de l'écran d'appel). */
    fun question(words: Words): CallPlaque =
        plaque(CONSENT_ID, words.ask, CallPlaqueKind.Request(accept = words.accept, decline = words.refuse))

    fun waiting(phase: CallRecordingPhase, words: Words): CallPlaque? {
        val waits = phase is CallRecordingPhase.Asking || (phase as? CallRecordingPhase.Pending)?.mustAnswer == false
        return if (waits) plaque(WAITING_ID, words.waiting, CallPlaqueKind.Waiting(cancel = words.cancel)) else null
    }

    fun notice(text: String): CallPlaque = plaque(NOTICE_ID, text, CallPlaqueKind.Announcement)

    private fun plaque(id: String, text: String, kind: CallPlaqueKind) =
        CallPlaque(id = id, text = text, kind = kind, symbol = CallPlaqueSymbol.Record)
}

package me.meeshy.sdk.model.poll

/**
 * LA FEUILLE DE CRÉATION D'UN SONDAGE (#21277) — ce qu'elle tient de son ouverture au départ du sondage : le brouillon,
 * l'identifiant client tiré UNE fois à l'ouverture (un renvoi après une coupure rejoue le même, la passerelle dédoublonne),
 * l'envoi en cours et l'échec à dire. Miroir de `poll-compose-sheet.tsx` (`apps/web`).
 */
public data class PollComposition(
    val clientMessageId: String,
    val draft: PollDraft = PollDraft(),
    val sending: Boolean = false,
    val failure: PollCreateOutcome? = null,
) {
    public val canSend: Boolean get() = !sending && draft.verdict().ready

    public fun request(): PollCreateRequest? = draft.request(clientMessageId)

    /** Une retouche efface l'échec affiché ; pendant l'envoi le brouillon ne bouge pas. */
    public fun edited(transform: (PollDraft) -> PollDraft): PollComposition =
        if (sending) this else copy(draft = transform(draft), failure = null)

    public fun sendingStarted(): PollComposition = copy(sending = true, failure = null)

    /** `null` : le sondage est parti, la feuille se ferme. Sinon le brouillon reste, avec ce qui a manqué. */
    public fun settled(outcome: PollCreateOutcome): PollComposition? =
        if (outcome == PollCreateOutcome.SENT) null else copy(sending = false, failure = outcome)

    public companion object {
        /** La passerelle refuse un sondage en bout en bout (`POLL_E2EE_UNSUPPORTED`) : la tuile n'y existe pas. */
        public fun offeredIn(isEndToEnd: Boolean): Boolean = !isEndToEnd
    }
}

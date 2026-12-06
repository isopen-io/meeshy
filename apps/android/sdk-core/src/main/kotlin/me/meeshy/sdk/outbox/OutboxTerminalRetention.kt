package me.meeshy.sdk.outbox

/**
 * Combien de temps une ligne terminale (`EXHAUSTED`) reste en base avant d'être collectée (miroir d'iOS
 * `OfflineQueue+TerminalRetention`).
 *
 * Seules les lignes JETABLES du catalogue ([OutboxKindMeta.terminalDisposable] : aucun contenu écrit par l'utilisateur,
 * effet défait localement par le renoncement lui-même) ont une fenêtre — sauf une suppression refusée dont le règlement n'est pas
 * marqué : son effet (la pierre tombale) tient encore, la file la retient contre ses DEUX collecteurs ([OutboxTerminalHold],
 * [UNSETTLED_DELETION_BOUND_MS], audit F1 de #18909). Tout le reste — un message, un post, un commentaire — est GARDÉ : la bulle
 * en échec en dépend pour « Réessayer ». La fenêtre se mesure depuis `updatedAt`, l'instant du renoncement.
 */
public object OutboxTerminalRetention {

    /** Plus longue que l'affichage de la pastille d'échec : le doigt qui relance juste avant la sortie retrouve sa ligne. */
    public const val DISCARDABLE_WINDOW_MS: Long = 10 * 60 * 1000L

    /**
     * La borne LONGUE d'une suppression refusée dont le règlement n'est pas marqué : la ligne est retenue jusque-là, le temps
     * qu'une session qui lit la règle ([me.meeshy.sdk.outbox.senders.RefusedDeletionReplay]) — passé, la ligne sort, la
     * file ne grossit pas pour toujours sur un message que le serveur ne sert plus.
     */
    public const val UNSETTLED_DELETION_BOUND_MS: Long = 30L * 24 * 60 * 60 * 1000L

    /** La fenêtre de rétention de [kind], ou `null` quand ses lignes terminales sont gardées. */
    public fun windowFor(kind: OutboxKind): Long? =
        if (OutboxKindCatalog.metaFor(kind).terminalDisposable) DISCARDABLE_WINDOW_MS else null
}

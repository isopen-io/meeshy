package me.meeshy.sdk.model.outbox

/**
 * Ce que le refus d'une suppression pour tous (`DELETE /messages/:id`) a dit de son message, lu au CODE de la passerelle et
 * jamais au statut seul (#22341, ADR-039). Le même statut sans enveloppe de la passerelle (code synthétique `HTTP_<n>`) peut
 * venir d'un proxy : il ne dit rien du message.
 */
public enum class DeletionRefusal {
    /** La passerelle dit le message disparu (`MESSAGE_NOT_FOUND`) : la seule preuve de suppression qu'un refus apporte. */
    GONE,

    /** La passerelle a refusé APRÈS avoir trouvé le message vivant : il existait à l'instant du refus. */
    ALIVE,

    /** Rien de la passerelle sur le message : budget d'essais épuisé, page d'un proxy, enveloppe sans code, code sur autre chose. */
    SILENT,
    ;

    public companion object {
        private val GONE_STATUSES = setOf(404, 410)
        private const val GONE_CODE = "MESSAGE_NOT_FOUND"

        /**
         * Les refus que la route ne sert qu'une fois le message trouvé vivant (`findFirst({ id, deletedAt: null })`) : le canal
         * de signal d'une conversation chiffrée (#13790) et le motif qu'exige une suppression par modération. Son 403 d'après la
         * recherche n'a pas de code ; les 403 codés qui l'atteignent (`REGISTERED_USER_REQUIRED`…) viennent du middleware
         * d'authentification, avant toute lecture du message.
         */
        private val ALIVE_REFUSALS = setOf(
            409 to "E2EE_SIGNAL_CHANNEL_REQUIRED",
            400 to "MODERATION_REASON_REQUIRED",
        )

        /** Le refus que la passerelle a servi, son statut et son code d'enveloppe. */
        public fun of(status: Int, code: String): DeletionRefusal = when {
            status in GONE_STATUSES && code == GONE_CODE -> GONE
            (status to code) in ALIVE_REFUSALS -> ALIVE
            else -> SILENT
        }
    }
}

/** Ce que la relecture du message par son identifiant a prouvé. */
public enum class DeletionReadBack {
    SERVED_ALIVE,

    /** Servi supprimé : aucune passerelle ne le fait aujourd'hui (la liste filtre `deletedAt: null`), la relecture l'appliquerait. */
    SERVED_DELETED,

    /** Une page sans le message : sous le plancher d'historique du lecteur, il peut être vivant (ADR-038). */
    ABSENT,

    /** Pas de réponse à temps, réponse refusée, compte changé : rien. */
    UNKNOWN,
}

public enum class RefusedDeletionVerdict {
    /** La pierre tombale tombe, la copie servie reprend sa place. */
    RESTORE_SERVED,

    /** La pierre tombale tombe sans copie à rendre : le contenu que la suppression optimiste a vidé ne revient qu'avec une page. */
    RESTORE_UNSERVED,

    /** La suppression tient, et le clair d'un message scellé peut quitter le coffre. */
    CONFIRM,

    /** La relecture a déjà appliqué la suppression qu'elle a servie. */
    APPLIED_BY_READ,

    /** Rien n'est prouvé : la pierre tombale et le clair restent, la ligne attend une relecture qui prouve (rejeu). */
    UNDECIDED,
}

/**
 * #22341, #22423 (ADR-039) — le règlement d'une suppression pour tous refusée. Ne rend le message qu'une copie servie vivante, ou
 * un refus qui vient de prouver qu'il existe quand la page ne le porte pas ; n'efface le clair que sur le mot de la passerelle qui
 * le dit disparu. Tout le reste ne décide rien : une page sans le message ne prouve pas sa suppression (ADR-038), une relecture
 * qui n'a pas répondu peut encore le servir entier, et une preuve de vie d'une session passée ne dit plus rien du présent.
 *
 * [refusalIsFresh] : le refus vient d'être reçu (le drainer règle la ligne qu'il vient d'épuiser), pas relu au rejeu.
 */
public object RefusedDeletionSettlement {
    public fun decide(refusal: DeletionRefusal, read: DeletionReadBack, refusalIsFresh: Boolean): RefusedDeletionVerdict =
        when (read) {
            DeletionReadBack.SERVED_ALIVE -> RefusedDeletionVerdict.RESTORE_SERVED
            DeletionReadBack.SERVED_DELETED -> RefusedDeletionVerdict.APPLIED_BY_READ
            DeletionReadBack.ABSENT, DeletionReadBack.UNKNOWN -> unserved(refusal, read, refusalIsFresh)
        }

    private fun unserved(refusal: DeletionRefusal, read: DeletionReadBack, refusalIsFresh: Boolean): RefusedDeletionVerdict =
        when {
            refusal == DeletionRefusal.GONE -> RefusedDeletionVerdict.CONFIRM
            refusal == DeletionRefusal.ALIVE && refusalIsFresh && read == DeletionReadBack.ABSENT ->
                RefusedDeletionVerdict.RESTORE_UNSERVED
            else -> RefusedDeletionVerdict.UNDECIDED
        }
}

package me.meeshy.sdk.model.sync

import me.meeshy.sdk.model.ApiMessage

/**
 * La loi PURE des mutations de message : de l'état courant et d'une mutation, l'état suivant. Idempotente
 * (appliquée deux fois, même état), sans horloge ni Room.
 */
object MessageMutationApplier {

    /** Une ligne que la passerelle réécrit elle-même (appel, trace, réglage) ne porte jamais « modifié » ([ServedEdit]). */
    fun normalizedEdit(message: ApiMessage): ApiMessage = ServedEdit.normalized(message)

    /**
     * @param current le message en cache, `null` s'il est inconnu ;
     * @param nowIso l'instant écrit sur une suppression qui n'en porte pas.
     * @return l'état suivant, `null` quand le message est inconnu et que la mutation n'en crée pas.
     */
    fun apply(current: ApiMessage?, mutation: MessageMutation, nowIso: String): ApiMessage? = when (mutation) {
        is MessageMutation.Edited ->
            if (current == null) normalizedEdit(mutation.message) else ServedEdit.applied(current, mutation.message)
        is MessageMutation.Deleted -> current?.tombstoned(mutation.deletedAt ?: nowIso)
        is MessageMutation.Expired -> current?.tombstoned(nowIso)
    }

    private fun ApiMessage.tombstoned(at: String): ApiMessage =
        if (deletedAt != null) this else copy(deletedAt = at)
}

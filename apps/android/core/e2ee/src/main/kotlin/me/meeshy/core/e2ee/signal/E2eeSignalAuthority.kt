package me.meeshy.core.e2ee.signal

import me.meeshy.core.e2ee.content.E2eeSignalAction
import me.meeshy.core.e2ee.store.E2eePlaintextEntry
import me.meeshy.core.e2ee.store.E2eeReceivedSignal
import me.meeshy.core.e2ee.store.isSameAccount

/** Ce que l'app fait d'un signal reçu. */
public sealed interface E2eeSignalVerdict {
    /** Authentifié et autorisé : il s'applique. */
    public data object Apply : E2eeSignalVerdict

    /** Le message visé n'est pas encore connu ici (le signal l'a devancé) : il se rejugera. */
    public data object AwaitTarget : E2eeSignalVerdict

    /** Il ne s'applique jamais, quoi qu'il arrive ensuite. */
    public data class Reject(val reason: E2eeSignalRejection) : E2eeSignalVerdict
}

public enum class E2eeSignalRejection {
    /** Une action d'une version ultérieure : reconnue, jamais appliquée à moitié. */
    UNSUPPORTED,

    /** Une frappe de mon propre appareil : elle ne s'affiche pas chez moi. */
    OWN_ECHO,

    /** Modifier ou supprimer pour tous un message dont l'expéditeur n'est pas l'auteur. */
    NOT_AUTHOR,

    /** La vue unique ne se consomme que par MON geste, sur un de MES appareils. */
    NOT_OWN_DEVICE,

    /** Le message visé appartient à une autre conversation que celle du signal. */
    TARGET_ELSEWHERE,

    /** Modifier un message déjà supprimé pour tous. */
    TARGET_DELETED,

    /** Une charge hors de ses bornes (emoji, texte, liste d'accusés, position). */
    MALFORMED,
}

/**
 * **La loi d'un signal reçu** (#13142, #13060), miroir de `E2EESignalAuthority` (iOS). L'appareil émetteur est authentifié
 * par libsignal ; cette loi dit, pour CHAQUE action, qui a le droit de la faire. L'auteur d'un message est celui que
 * libsignal a authentifié à SA réception, rangé au coffre avec son clair, jamais celui que le serveur annonce.
 *
 * Modèle de menace : serveur compromis. Il ne forge aucun signal, mais il peut en retenir, en retarder et en réordonner.
 * Il ne fait jamais effacer un clair PAR UN SIGNAL ; ses annonces en clair (`message:deleted`…) le peuvent encore, hors de
 * cette loi (#24341).
 */
public object E2eeSignalAuthority {
    public const val MAX_EMOJI_BYTES: Int = 64
    public const val MAX_EDITED_TEXT_LENGTH: Int = 20_000
    public const val MAX_RECEIPT_TARGETS: Int = 500

    /** [conversationOf] : la conversation de la LIGNE locale d'un message ; `null` si cet appareil n'en a pas. */
    public fun verdict(
        received: E2eeReceivedSignal,
        localUserId: String,
        target: E2eePlaintextEntry?,
        conversationOf: (String) -> String? = { null },
    ): E2eeSignalVerdict {
        val fromMe = isSameAccount(received.senderUserId, localUserId)
        val located = Located(target, received.target?.let(conversationOf))
        return when (val action = received.signal.action) {
            is E2eeSignalAction.Unknown -> reject(E2eeSignalRejection.UNSUPPORTED)
            is E2eeSignalAction.Typing -> if (fromMe) reject(E2eeSignalRejection.OWN_ECHO) else E2eeSignalVerdict.Apply
            is E2eeSignalAction.Receipt -> receipt(action, received, conversationOf)
            is E2eeSignalAction.Reaction -> if (isEmoji(action.emoji)) known(located, received) else reject(E2eeSignalRejection.MALFORMED)
            is E2eeSignalAction.ReadProgress ->
                if (action.position.isFinite() && action.position >= 0) known(located, received) else reject(E2eeSignalRejection.MALFORMED)
            is E2eeSignalAction.Pin -> known(located, received)
            is E2eeSignalAction.Edit ->
                if (action.text.isNotEmpty() && action.text.length <= MAX_EDITED_TEXT_LENGTH) authored(located, received)
                else reject(E2eeSignalRejection.MALFORMED)
            is E2eeSignalAction.DeleteForEveryone -> authored(located, received)
            is E2eeSignalAction.ViewOnceOpened -> if (fromMe) known(located, received) else reject(E2eeSignalRejection.NOT_OWN_DEVICE)
        }
    }

    private fun reject(reason: E2eeSignalRejection) = E2eeSignalVerdict.Reject(reason)

    private fun receipt(action: E2eeSignalAction.Receipt, received: E2eeReceivedSignal, conversationOf: (String) -> String?): E2eeSignalVerdict = when {
        action.targets.size !in 1..MAX_RECEIPT_TARGETS -> reject(E2eeSignalRejection.MALFORMED)
        action.targets.all { conversationOf(it) == received.conversationId } -> E2eeSignalVerdict.Apply
        else -> reject(E2eeSignalRejection.TARGET_ELSEWHERE)
    }

    private fun isEmoji(emoji: String): Boolean =
        emoji.isNotEmpty() && emoji.toByteArray(Charsets.UTF_8).size <= MAX_EMOJI_BYTES && emoji.none { it in LINE_BREAKS }

    private const val LINE_BREAKS = "\n\r\u000B\u000C\u0085\u2028\u2029"

    /** Le message visé : ce que le coffre en sait, et la conversation de sa ligne locale. */
    private class Located(val entry: E2eePlaintextEntry?, val rowConversation: String?) {
        fun isIn(contentConversation: String, conversationId: String): Boolean =
            contentConversation == conversationId && (rowConversation == null || rowConversation == conversationId)
    }

    /**
     * Le message visé est connu ici, dans la conversation du signal. Une cible illisible n'est située que par sa ligne ; une
     * cible absente du coffre mais présente en base (écrite avant l'activation) aussi ; sans ligne, le signal attend.
     */
    private fun known(target: Located, received: E2eeReceivedSignal): E2eeSignalVerdict = when (val entry = target.entry) {
        null -> if (target.rowConversation == null) E2eeSignalVerdict.AwaitTarget else placed(target.rowConversation == received.conversationId)
        E2eePlaintextEntry.Undecryptable -> placed(target.rowConversation == received.conversationId)
        is E2eePlaintextEntry.FutureVersion -> placed(target.isIn(entry.origin.conversationId, received.conversationId))
        is E2eePlaintextEntry.Readable -> placed(target.isIn(entry.content.conversationId.orEmpty(), received.conversationId))
        is E2eePlaintextEntry.DeletedForEveryone -> placed(target.isIn(entry.conversationId, received.conversationId))
    }

    private fun placed(here: Boolean): E2eeSignalVerdict = if (here) E2eeSignalVerdict.Apply else reject(E2eeSignalRejection.TARGET_ELSEWHERE)

    /**
     * Connu, dans la conversation du signal, et son auteur authentifié est l'expéditeur du signal. Un message illisible n'a
     * pas d'auteur connu : personne ne le modifie ni ne le supprime pour tous. Un message déjà supprimé pour tous l'a été
     * par son auteur, depuis un appareil prouvé (`E2eeSignalInbox.eraseDeleted`, #24493) : sa ligne locale le suit.
     */
    private fun authored(target: Located, received: E2eeReceivedSignal): E2eeSignalVerdict = when (val entry = target.entry) {
        null -> E2eeSignalVerdict.AwaitTarget
        E2eePlaintextEntry.Undecryptable -> reject(E2eeSignalRejection.NOT_AUTHOR)
        is E2eePlaintextEntry.FutureVersion -> byAuthor(target, entry.origin.conversationId, entry.origin.senderUserId, received)
        is E2eePlaintextEntry.Readable -> byAuthor(target, entry.content.conversationId.orEmpty(), entry.senderUserId, received)
        is E2eePlaintextEntry.DeletedForEveryone -> when {
            !target.isIn(entry.conversationId, received.conversationId) -> reject(E2eeSignalRejection.TARGET_ELSEWHERE)
            received.signal.action is E2eeSignalAction.DeleteForEveryone -> E2eeSignalVerdict.Apply
            else -> reject(E2eeSignalRejection.TARGET_DELETED)
        }
    }

    private fun byAuthor(target: Located, conversationId: String, author: String, received: E2eeReceivedSignal): E2eeSignalVerdict = when {
        !target.isIn(conversationId, received.conversationId) -> reject(E2eeSignalRejection.TARGET_ELSEWHERE)
        isSameAccount(author, received.senderUserId) -> E2eeSignalVerdict.Apply
        else -> reject(E2eeSignalRejection.NOT_AUTHOR)
    }
}

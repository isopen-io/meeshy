package me.meeshy.sdk.model.sync

import me.meeshy.sdk.model.ApiMessage

/**
 * LES LIGNES QUI NE SORTENT PAS DU FIL (#26335) : une trace (« Awa a épié la conversation ») et un avis de capture ne sont
 * jamais l'aperçu d'une ligne de liste ni ce qui la fait remonter ; une trace ne compte pas non plus en non-lue. La
 * passerelle applique la même règle.
 */
object ThreadOnlyLine {

    fun isTrace(message: ApiMessage): Boolean = message.isSystemMessage && message.conversationTrace != null

    fun staysInTheThread(message: ApiMessage): Boolean =
        isTrace(message) || (message.isSystemMessage && message.captureNotice != null)
}

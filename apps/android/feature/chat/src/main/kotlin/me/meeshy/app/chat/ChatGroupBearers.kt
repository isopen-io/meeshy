package me.meeshy.app.chat

import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.offersTranslation

/**
 * Qui porte le décor d'une suite (#24663, #24664) : un message supprimé ne porte ni l'en-tête ni le pied
 * d'identité, un message sans traduction ni voilé ne porte pas le geste de traduction. Chaque décor se pose donc sur
 * le membre qui PEUT le porter — l'en-tête sur le premier vivant, l'identité du pied sur le dernier vivant,
 * la traduction sur le dernier traduisible — et la suite garde son auteur et ses langues quelle que soit la
 * position du sticker, de l'emoji ou du message supprimé. Une suite rend la même liste quand rien ne bouge.
 */
internal object ChatGroupBearers {

    fun elect(bubbles: List<BubbleContent>): List<BubbleContent> = runs(bubbles).flatMap(::electIn)

    /** Les identifiants de la suite qui contient [messageId], dans l'ordre ; vide hors fenêtre. */
    fun members(bubbles: List<BubbleContent>, messageId: String): List<String> =
        runs(bubbles).firstOrNull { run -> run.any { it.messageId == messageId } }?.map { it.messageId }.orEmpty()

    private fun electIn(run: List<BubbleContent>): List<BubbleContent> {
        val headId = run.firstOrNull { !it.isDeleted }?.messageId
        val identityId = run.lastOrNull { !it.isDeleted }?.messageId?.takeIf { run.any(BubbleContent::showSenderName) }
        val translatorId = run.lastOrNull { it.offersTranslation }?.messageId
        return run.map { bubble ->
            val heads = bubble.messageId == headId
            val identity = bubble.messageId == identityId
            val translates = bubble.messageId == translatorId
            if (bubble.headsGroupIdentity == heads && bubble.showSenderName == identity && bubble.bearsGroupTranslation == translates) {
                bubble
            } else {
                bubble.copy(headsGroupIdentity = heads, showSenderName = identity, bearsGroupTranslation = translates)
            }
        }
    }

    private fun runs(bubbles: List<BubbleContent>): List<List<BubbleContent>> {
        val starts = bubbles.indices.filter { i -> i == 0 || bubbles[i].isFirstInGroup || bubbles[i - 1].isLastInGroup }
        return starts.mapIndexed { k, start -> bubbles.subList(start, starts.getOrElse(k + 1) { bubbles.size }) }
    }
}

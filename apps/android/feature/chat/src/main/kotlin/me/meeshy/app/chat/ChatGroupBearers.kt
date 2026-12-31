package me.meeshy.app.chat

import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.sdk.translation.TranslationSpeech
import me.meeshy.sdk.translation.TranslationSuite
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.markedTranslation
import me.meeshy.ui.component.bubble.offersTranslation

/**
 * Qui porte le décor d'une suite (#24663, #24664) : un message supprimé ne porte ni l'en-tête ni le pied
 * d'identité, un message sans traduction ou voilé ne porte pas le geste de traduction, ni un vocal dont le lecteur offre
 * déjà la langue (#26779) : lui le suit quand même. Chaque décor se pose donc sur
 * le membre qui PEUT le porter — l'en-tête sur le premier vivant, l'identité du pied sur le dernier vivant,
 * la traduction sur le dernier traduisible — et la suite garde son auteur et ses langues quelle que soit la
 * position du sticker, de l'emoji ou du message supprimé. Le porteur de la traduction s'élit par la loi partagée
 * (`TranslationSuite.mark`, #26433) : sa marque dit d'abord ce que devient la demande d'un AUTRE membre
 * ([BubbleContent.suiteMark]). Une suite rend la même liste quand rien ne bouge.
 */
internal object ChatGroupBearers {

    fun elect(bubbles: List<BubbleContent>): List<BubbleContent> = runs(bubbles).flatMap(::electIn)

    /** Qui suit le geste de la marque portée par [messageId], dans l'ordre : toute la suite, ou le seul membre dont elle parle. */
    fun followers(bubbles: List<BubbleContent>, messageId: String): List<TranslationSuite.Member> {
        val members = runOf(bubbles, messageId).map(::memberOf)
        val about = bubbles.firstOrNull { it.messageId == messageId }?.suiteMark?.about ?: return members
        return members.filter { it.id == about }
    }

    /** Les messages de la suite qui contient [messageId], dans l'ordre ; vide hors fenêtre. */
    fun suiteOf(bubbles: List<BubbleContent>, messageId: String): List<String> = runOf(bubbles, messageId).map { it.messageId }

    /** Ce que dit la marque de ces messages, et la langue de la traduction affichée (#26430) ; `null` hors du fil. */
    fun speechStateOf(bubbles: List<BubbleContent>, messageIds: Set<String>): TranslationSpeech.State? {
        val asked = bubbles.filter { it.messageId in messageIds }.ifEmpty { return null }
        val mark = TranslationSuite.mark(asked.map(::memberOf)) ?: return TranslationSpeech.State(TranslationAction.None, null)
        return TranslationSpeech.State(mark.action, asked.firstOrNull { it.messageId == mark.about }?.displayedLanguage)
    }

    private fun runOf(bubbles: List<BubbleContent>, messageId: String): List<BubbleContent> =
        runs(bubbles).firstOrNull { run -> run.any { it.messageId == messageId } }.orEmpty()

    /** Le membre tel qu'il suit le geste de la suite. */
    private fun memberOf(bubble: BubbleContent) =
        TranslationSuite.Member(bubble.messageId, if (bubble.offersTranslation) bubble.translation else TranslationAction.None)

    /** Le membre tel que sa propre marque le montre : c'est elle qui élit le porteur. */
    private fun markedMemberOf(bubble: BubbleContent) =
        TranslationSuite.Member(bubble.messageId, if (bubble.offersTranslation) bubble.markedTranslation else TranslationAction.None)

    private fun electIn(run: List<BubbleContent>): List<BubbleContent> {
        val headId = run.firstOrNull { !it.isDeleted }?.messageId
        val identityId = run.lastOrNull { !it.isDeleted }?.messageId?.takeIf { run.any(BubbleContent::showSenderName) }
        val mark = TranslationSuite.mark(run.map(::markedMemberOf))
        return run.map { bubble ->
            val heads = bubble.messageId == headId
            val identity = bubble.messageId == identityId
            val translates = bubble.messageId == mark?.bearer
            val suiteMark = mark?.takeIf { translates && it.about != it.bearer }
            val isSame = bubble.headsGroupIdentity == heads && bubble.showSenderName == identity &&
                bubble.bearsGroupTranslation == translates && bubble.suiteMark == suiteMark
            if (isSame) {
                bubble
            } else {
                bubble.copy(
                    headsGroupIdentity = heads, showSenderName = identity, bearsGroupTranslation = translates, suiteMark = suiteMark,
                )
            }
        }
    }

    private fun runs(bubbles: List<BubbleContent>): List<List<BubbleContent>> {
        val starts = bubbles.indices.filter { i -> i == 0 || bubbles[i].isFirstInGroup || bubbles[i - 1].isLastInGroup }
        return starts.mapIndexed { k, start -> bubbles.subList(start, starts.getOrElse(k + 1) { bubbles.size }) }
    }
}

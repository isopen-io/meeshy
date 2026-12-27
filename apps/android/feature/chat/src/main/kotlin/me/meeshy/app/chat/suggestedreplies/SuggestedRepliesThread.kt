package me.meeshy.app.chat.suggestedreplies

import me.meeshy.sdk.model.CallSummaryMetadata
import me.meeshy.sdk.model.MessageSourceKind
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.model.media.AudioPresentation
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyItemKind
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyNature
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyRole
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyThreadItem
import me.meeshy.ui.component.bubble.BubbleContent

/**
 * Le pont des bulles du fil vers les lois des réponses suggérées (#22909) : aucune loi n'est réécrite ici, seulement
 * l'instantané qu'elles attendent.
 *
 * Le texte est celui que la bulle SERT (la traduction montrée par le Prisme, la transcription servie d'un vocal), jamais
 * un original que le lecteur ne voit pas. La nature protégée vient de la bulle ; ce que CE lecteur en a ouvert, révélé ou
 * déchiffré est le témoin du contrôleur, pas un champ d'ici.
 */
internal object SuggestedRepliesThread {

    /** Les bulles les plus récentes que la loi du contexte peut parcourir, protégés écartés compris. */
    const val TAIL: Int = 64

    fun items(bubbles: List<BubbleContent>, viewerUsername: String?): List<SuggestedReplyThreadItem> =
        bubbles.takeLast(TAIL).map { item(it, viewerUsername) }

    /** Les messages chiffrés de bout en bout que CET appareil a ouverts. */
    fun decrypted(bubbles: List<BubbleContent>): Set<String> =
        bubbles.takeLast(TAIL).filter { it.isEndToEndOpened }.mapTo(LinkedHashSet()) { it.messageId }

    fun item(bubble: BubbleContent, viewerUsername: String?): SuggestedReplyThreadItem {
        val voice = bubble.audios.firstOrNull()?.takeIf { it.presentation != AudioPresentation.FILE }
        val kind = kindOf(bubble)
        return SuggestedReplyThreadItem(
            id = bubble.messageId,
            role = roleOf(bubble),
            speaker = bubble.senderId ?: bubble.senderUsername.orEmpty(),
            text = if (kind == SuggestedReplyItemKind.Voice) voice?.transcriptionText ?: bubble.text else bubble.text,
            language = if (kind == SuggestedReplyItemKind.Voice) voice?.transcriptionLanguage ?: languageOf(bubble) else languageOf(bubble),
            kind = kind,
            durationSeconds = voice?.durationSeconds?.toDouble(),
            nature = natureOf(bubble),
            blurred = bubble.isBlurred || bubble.blurReveal?.isViewOnce == false,
            endToEnd = bubble.isEndToEndSealed || bubble.isEndToEndOpened || bubble.holdsEndToEndSend,
            deleted = bubble.isDeleted,
            expiresAt = bubble.expiresAtIso?.let { isoToEpochMillisOrNull(it) ?: UNREADABLE_EXPIRY },
            addressesMe = bubble.replyToIsMe || mentions(bubble, viewerUsername),
        )
    }

    private fun roleOf(bubble: BubbleContent): SuggestedReplyRole {
        if (isMissedCall(bubble)) return if (bubble.callIsOutgoing) SuggestedReplyRole.Me else SuggestedReplyRole.Other
        return when {
            bubble.isSystem || bubble.callSummary != null || bubble.sourceKind != MessageSourceKind.User -> SuggestedReplyRole.System
            bubble.isOutgoing -> SuggestedReplyRole.Me
            else -> SuggestedReplyRole.Other
        }
    }

    private fun isMissedCall(bubble: BubbleContent): Boolean =
        bubble.callSummary?.let { !it.isLive && it.outcome == CallSummaryMetadata.Outcome.MISSED } == true

    private fun kindOf(bubble: BubbleContent): SuggestedReplyItemKind = when {
        isMissedCall(bubble) -> SuggestedReplyItemKind.MissedCall
        bubble.sticker != null -> SuggestedReplyItemKind.Sticker
        bubble.audios.isNotEmpty() ->
            if (bubble.audios.first().presentation == AudioPresentation.FILE) SuggestedReplyItemKind.File else SuggestedReplyItemKind.Voice
        bubble.images.isNotEmpty() -> SuggestedReplyItemKind.Image
        bubble.videos.isNotEmpty() || bubble.videoCount > 0 -> SuggestedReplyItemKind.Video
        bubble.locations.isNotEmpty() -> SuggestedReplyItemKind.Location
        bubble.files.isNotEmpty() -> SuggestedReplyItemKind.File
        else -> SuggestedReplyItemKind.Text
    }

    private fun natureOf(bubble: BubbleContent): SuggestedReplyNature = when {
        bubble.isViewOnce -> SuggestedReplyNature.ViewOnce
        bubble.isAfterRead -> SuggestedReplyNature.AfterReadFlame
        bubble.expiresAtIso != null -> SuggestedReplyNature.TimedFlame
        else -> SuggestedReplyNature.Ordinary
    }

    private fun languageOf(bubble: BubbleContent): String? = bubble.displayedLanguage ?: bubble.originalLanguage

    private fun mentions(bubble: BubbleContent, viewerUsername: String?): Boolean {
        val viewer = viewerUsername?.takeIf { it.isNotBlank() } ?: return false
        return bubble.servedMentionNames.keys.any { it.equals(viewer, ignoreCase = true) }
    }

    /** Une échéance illisible se lit comme déjà passée : le contenu n'entre pas. */
    private const val UNREADABLE_EXPIRY: Long = 0L
}

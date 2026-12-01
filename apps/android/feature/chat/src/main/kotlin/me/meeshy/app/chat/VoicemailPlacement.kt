package me.meeshy.app.chat

import me.meeshy.ui.component.bubble.BubbleContent

internal object VoicemailPlacement {

    data class Placed(val bubble: BubbleContent, val leftAfterCall: String? = null)

    fun underTheirCall(bubbles: List<BubbleContent>): List<Placed> {
        val noticed = bubbles.mapNotNullTo(HashSet()) { noticedCallOf(it) }
        val tucked = bubbles.filter { bubble -> bubble.followedCallId?.let { it in noticed } == true }
        if (tucked.isEmpty()) return bubbles.map { Placed(it) }
        val tuckedIds = tucked.mapTo(HashSet()) { it.messageId }
        return bubbles
            .filterNot { it.messageId in tuckedIds }
            .flatMap { bubble ->
                val callId = noticedCallOf(bubble) ?: return@flatMap listOf(Placed(bubble))
                val label = noticeLabelOf(bubble)
                listOf(Placed(bubble)) + tucked.filter { it.followedCallId == callId }.map { Placed(it, label) }
            }
    }

    private fun noticedCallOf(bubble: BubbleContent): String? = bubble.callSummary?.callId?.takeIf { it.isNotBlank() }

    private fun noticeLabelOf(notice: BubbleContent): String =
        notice.quotedNoticeText?.takeIf { it.isNotBlank() } ?: notice.text
}

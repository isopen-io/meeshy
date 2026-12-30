package me.meeshy.app.chat

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.presence.ConversationPeekSubject
import me.meeshy.ui.component.avatar.ConversationPeekOverlay
import me.meeshy.ui.component.conversationPeekLine
import me.meeshy.ui.component.conversationPeekSpoken
import me.meeshy.ui.component.rememberConversationPeekers

internal const val CHAT_HEADER_PEEK_LINE_TEST_TAG = "chat.header.peek-line"

/** 👀 de l'en-tête (#26295) : qui peut être nommé, et ce que son toucher ouvre. */
internal class ChatHeaderPeek(val subject: ConversationPeekSubject, val onOpen: () -> Unit)

/**
 * 👀 sur l'avatar de la conversation, replié comme déplié, à la cote de la loi des ornements pour l'empreinte
 * [footprint], hors du contour [decorRing] de l'interlocuteur. Lit « qui épie » ICI : l'en-tête ne se recompose pas quand
 * quelqu'un arrive ou part.
 */
@Composable
internal fun ChatHeaderPeekBadge(
    peek: ChatHeaderPeek,
    footprint: Dp,
    modifier: Modifier = Modifier,
    decorRing: ServedProfileDecorItem? = null,
) {
    val peekers = rememberConversationPeekers(peek.subject.conversationId)
    ConversationPeekOverlay(
        peeked = peekers.isNotEmpty(),
        footprint = footprint,
        modifier = modifier,
        spoken = conversationPeekSpoken(peekers, peek.subject::nameOf),
        decorRing = decorRing,
        onTap = peek.onOpen,
    )
}

/** Sous le nom, en-tête déplié : « Awa épie la conversation », tant que ça dure. */
@Composable
internal fun ChatHeaderPeekLine(subject: ConversationPeekSubject, accentColor: Color) {
    val line = conversationPeekLine(rememberConversationPeekers(subject.conversationId), subject::nameOf) ?: return
    Text(
        text = line,
        style = MaterialTheme.typography.labelSmall,
        color = accentColor,
        maxLines = 1,
        modifier = Modifier.testTag(CHAT_HEADER_PEEK_LINE_TEST_TAG),
    )
}

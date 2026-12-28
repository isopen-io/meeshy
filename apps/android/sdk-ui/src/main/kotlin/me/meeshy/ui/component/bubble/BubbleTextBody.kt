package me.meeshy.ui.component.bubble

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.text.RainbowLetters
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.ProvideSpokenLanguage
import me.meeshy.ui.component.focal.FocalLongMessage
import me.meeshy.ui.theme.MeeshyPalette

/**
 * Text decorations the host resolves for the bubble body: mention display names, the search
 * highlight term and the tracked-link map. All optional; null means "no decoration".
 */
internal class BubbleTextDecor(
    val mentionDisplayNames: Map<String, String>?,
    val highlightTerm: String?,
    val trackedLinks: Map<String, String>?,
)

/**
 * The text body of a standard bubble. A deleted message reads the italic "Message deleted"
 * tombstone; otherwise the text renders when non-blank or when neither an attachment nor a body accessory (a link or
 * content card, a poll) carries the bubble — a blank line above a card is the band iOS never draws (#21927) — as large free emoji for an emoji-only message (centered under a quote), else as
 * rich text (mentions, links, search highlight). A very long text opens on its excerpt and « Read more » unfolds it for
 * good, like the flat row (#16465, iOS `BubbleExpandableText`, #16463).
 */
@Composable
internal fun ColumnScope.BubbleTextBody(
    content: BubbleContent,
    onColor: Color,
    decor: BubbleTextDecor,
    hasBodyAccessory: Boolean = false,
) {
    if (content.isDeleted) {
        Text(
            text = stringResource(R.string.bubble_message_deleted),
            style = MaterialTheme.typography.bodyMedium,
            fontStyle = FontStyle.Italic,
            color = onColor.copy(alpha = 0.6f),
        )
    } else if (content.isEndToEndSealed) {
        Text(
            text = stringResource(BubbleEndToEndSeal.label(content.endToEndSeal)),
            style = MaterialTheme.typography.bodyMedium,
            fontStyle = FontStyle.Italic,
            color = onColor.copy(alpha = 0.6f),
        )
    } else if (content.text.isNotBlank() || (!content.hasRenderedAttachments && !hasBodyAccessory)) {
        val emojiFontSize = EmojiDetector.fontSizeSp(content.emojiOnlyCount)
        if (emojiFontSize != null) {
            Text(
                text = content.text,
                fontSize = emojiFontSize.sp,
                lineHeight = (emojiFontSize + 8).sp,
                modifier = if (content.replyToText != null) {
                    Modifier.align(Alignment.CenterHorizontally)
                } else {
                    Modifier
                },
            )
        } else {
            ProvideSpokenLanguage(content.textLanguage) {
                FocalLongMessage(messageId = content.messageId, text = content.text, accentColor = onColor, inkColor = onColor) { shown ->
                    RichMessageText(
                        text = shown,
                        color = onColor,
                        style = MaterialTheme.typography.bodyMedium,
                        highlightColor = MeeshyPalette.Warning.copy(alpha = 0.45f),
                        mentionDisplayNames = decor.mentionDisplayNames,
                        highlightTerm = decor.highlightTerm,
                        trackedLinks = decor.trackedLinks,
                        rainbowSeed = RainbowLetters.seed(
                            rainbow = content.effects.has(MessageEffectFlags.RAINBOW),
                            messageId = content.messageId,
                        ),
                    )
                }
            }
        }
    }
}

package me.meeshy.ui.component.bubble

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import me.meeshy.ui.R
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMediaChromeColors

/** L'icône de ce qui est cité, la même dans la bulle et dans la Rivière (iOS `AttachmentKind.sfSymbolName`) ; `null` pour un texte. */
public val ReplyMediaKind.icon: ImageVector?
    get() = when (this) {
        ReplyMediaKind.Image -> MeeshyIcons.PhotoFilled
        ReplyMediaKind.Video -> MeeshyIcons.Video
        ReplyMediaKind.Audio -> MeeshyIcons.Waveform
        ReplyMediaKind.File -> MeeshyIcons.AttachFile
        ReplyMediaKind.None -> null
    }

/** Le mot qui nomme ce qui est cité quand la pièce ne dit rien d'elle-même ; `null` pour un texte. */
@Composable
public fun replyMediaLabel(kind: ReplyMediaKind): String? = when (kind) {
    ReplyMediaKind.Image -> stringResource(R.string.bubble_reply_photo)
    ReplyMediaKind.Video -> stringResource(R.string.media_label_video)
    ReplyMediaKind.Audio -> stringResource(R.string.media_label_audio)
    ReplyMediaKind.File -> stringResource(R.string.bubble_reply_attachment)
    ReplyMediaKind.None -> null
}

/** L'icône de nature sur la ligne d'une citation sans vignette ; rien pour un texte. */
@Composable
public fun QuotedMediaIcon(kind: ReplyMediaKind, tint: Color, modifier: Modifier = Modifier) {
    val icon = kind.icon ?: return
    Icon(icon, contentDescription = null, tint = tint, modifier = modifier.size(QUOTED_ICON_SIZE).testTag(quotedMediaIconTag(kind)))
}

/** La marque de lecture d'une vidéo citée, posée sur son affiche. */
@Composable
internal fun BoxScope.QuotedVideoMark() {
    Box(Modifier.matchParentSize().background(MeeshyMediaChromeColors.ScrimSoft))
    Icon(
        imageVector = MeeshyIcons.Play,
        contentDescription = null,
        tint = MeeshyMediaChromeColors.OnMedia,
        modifier = Modifier.align(Alignment.Center).size(QUOTED_PLAY_GLYPH_SIZE),
    )
}

public fun quotedMediaIconTag(kind: ReplyMediaKind): String = "quoted.media.${kind.name.lowercase()}"

private val QUOTED_ICON_SIZE = 14.dp
private val QUOTED_PLAY_GLYPH_SIZE = 18.dp

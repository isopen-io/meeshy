package me.meeshy.ui.component.bubble

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.ThreadNoticeKind
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Repère de test de la capsule d'une trace ou d'un réglage commun. */
public const val THREAD_NOTICE_TAG: String = "thread-notice"

private const val PEEK_GLYPH = "👀"

/**
 * La trace d'un regard ou l'avis d'un réglage commun : l'heure, puis une capsule grise, l'allure d'une arrivée
 * ([JoinNoticeCard]). [text] est la phrase composée chez le lecteur ; la Rivière pose la même ligne dans son fil.
 */
@Composable
public fun ThreadNoticeLine(kind: ThreadNoticeKind, text: String, clock: String?, modifier: Modifier = Modifier) {
    val muted = MeeshyTheme.tokens.textMuted
    val shape = RoundedCornerShape(MeeshyRadius.pill)
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs),
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xs),
    ) {
        if (!clock.isNullOrEmpty()) {
            Text(text = clock, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold, color = muted.copy(alpha = muted.alpha * 0.7f))
        }
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
            modifier = Modifier
                .testTag(THREAD_NOTICE_TAG)
                .clip(shape)
                .background(MeeshyTheme.tokens.surfaceFill)
                .border(0.5.dp, MeeshyTheme.tokens.hairline, shape)
                .padding(horizontal = MeeshySpacing.md, vertical = 7.dp)
                .semantics(mergeDescendants = true) { contentDescription = text },
        ) {
            ThreadNoticeGlyph(kind, muted)
            Text(
                text = text,
                style = MaterialTheme.typography.bodySmall,
                fontWeight = FontWeight.Medium,
                color = muted,
                textAlign = TextAlign.Center,
                modifier = Modifier.weight(1f, fill = false),
            )
        }
    }
}

/** 👀 pour un regard, comme sur l'avatar d'une conversation épiée ; une icône muette pour les autres. */
@Composable
private fun ThreadNoticeGlyph(kind: ThreadNoticeKind, tint: Color) {
    val icon = threadNoticeIcon(kind)
    if (icon == null) {
        Text(text = PEEK_GLYPH, fontSize = 11.sp)
    } else {
        Icon(imageVector = icon, contentDescription = null, tint = tint, modifier = Modifier.size(12.dp))
    }
}

internal fun threadNoticeIcon(kind: ThreadNoticeKind): ImageVector? = when (kind) {
    ThreadNoticeKind.PEEK -> null
    ThreadNoticeKind.SCREENSHOT -> MeeshyIcons.FrameCorners
    ThreadNoticeKind.RECORDING -> MeeshyIcons.RecordRing
    ThreadNoticeKind.LIFETIME -> MeeshyIcons.Hourglass
    ThreadNoticeKind.BACKGROUND -> MeeshyIcons.Photo
}

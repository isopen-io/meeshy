package me.meeshy.app.chat.appearance

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.appearance.ConversationBackgroundResolution
import me.meeshy.sdk.model.reading.mode.ConversationReadingMode
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private val PREVIEW_HEIGHT = 176.dp
private val PREVIEW_BUBBLE_MAX_WIDTH = 240.dp

/**
 * L'aperçu EN DIRECT de la feuille Apparence (#24154, miroir de `ConversationAppearancePreview` iOS) : le fond tel
 * que le fil le peindra — voile et flou suivis pendant le glissement —, l'accent effectif et le mode d'affichage,
 * sur deux messages d'exemple. Un seul élément pour TalkBack : c'est une illustration, pas un contrôle.
 */
@Composable
internal fun ConversationAppearancePreview(
    resolution: ConversationBackgroundResolution,
    host: ConversationAppearanceHost,
    accent: Color,
    readingMode: ConversationReadingMode,
    modifier: Modifier = Modifier,
) {
    val description = stringResource(R.string.conversation_appearance_preview_a11y)
    val shape = RoundedCornerShape(MeeshyRadius.md)
    Box(
        modifier
            .fillMaxWidth()
            .height(PREVIEW_HEIGHT)
            .clip(shape)
            .background(MeeshyTheme.tokens.backgroundPrimary)
            .clearAndSetSemantics { contentDescription = description },
    ) {
        if (resolution == ConversationBackgroundResolution.Signature && host.signature == null) {
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(accent.copy(alpha = 0.25f), MeeshyTheme.tokens.backgroundPrimary))))
        } else {
            ConversationBackgroundPaint(resolution, host)
        }
        Column(
            Modifier.fillMaxSize().padding(MeeshySpacing.md),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm, Alignment.Bottom),
        ) {
            val incoming = stringResource(R.string.conversation_appearance_preview_incoming)
            val outgoing = stringResource(R.string.conversation_appearance_preview_outgoing)
            if (readingMode.usesFlatRow) {
                PreviewFlatRow(incoming, MeeshyTheme.tokens.textSecondary)
                PreviewFlatRow(outgoing, accent)
            } else {
                PreviewBubble(incoming, isMine = false, accent = accent)
                PreviewBubble(outgoing, isMine = true, accent = accent)
            }
        }
    }
}

@Composable
private fun PreviewBubble(text: String, isMine: Boolean, accent: Color) {
    val shape = RoundedCornerShape(MeeshyRadius.lg)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = if (isMine) Arrangement.End else Arrangement.Start) {
        Text(
            text,
            modifier = Modifier
                .widthIn(max = PREVIEW_BUBBLE_MAX_WIDTH)
                .clip(shape)
                .background(if (isMine) accent else MeeshyTheme.tokens.backgroundSecondary, shape)
                .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.sm),
            color = if (isMine) Color.White else MeeshyTheme.tokens.textPrimary,
            fontSize = MeeshyFontSize.subhead,
        )
    }
}

@Composable
private fun PreviewFlatRow(text: String, rail: Color) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.padding(end = MeeshySpacing.sm).height(18.dp).width(3.dp).background(rail, RoundedCornerShape(MeeshyRadius.xs)))
        Text(text, color = MeeshyTheme.tokens.textPrimary, fontSize = MeeshyFontSize.subhead, fontWeight = FontWeight.Medium)
    }
}

package me.meeshy.ui.component.contentcard

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag as tagged
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.ui.R
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private val ActionTarget = 44.dp
private val ActionGlyph = 20.dp
private const val TITLE_LINES = 1
private const val TEXT_LINES = 2

internal const val CopyLinkTag = "content-card-copy-link"
internal const val OpenTag = "content-card-open"
internal const val CaptionTag = "content-card-caption"

/**
 * La rangée d'action du pied de carte (#21175) : à gauche le titre sur une ligne, puis, sous un média, le texte servi par
 * le Prisme sur deux lignes ; à droite « Copier le lien » (quand l'adresse publique est connue) et « Ouvrir », deux
 * cibles de 44 dp. Le texte ne navigue pas : seul « Ouvrir », comme le toucher franc du média, ouvre le contenu.
 */
@Composable
internal fun ContentLinkCardActionRow(card: ContentCard, onOpen: () -> Unit, onCopyLink: (() -> Unit)?) {
    val tokens = MeeshyTheme.tokens
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
        modifier = Modifier.fillMaxWidth().padding(start = MeeshySpacing.md, end = MeeshySpacing.xs, top = MeeshySpacing.xs, bottom = MeeshySpacing.xs),
    ) {
        Column(Modifier.weight(1f).clearAndSetSemantics { testTag = CaptionTag }) {
            Text(
                authorTitle(card),
                color = tokens.textPrimary,
                fontSize = MeeshyFontSize.subhead,
                fontWeight = FontWeight.SemiBold,
                maxLines = TITLE_LINES,
                overflow = TextOverflow.Ellipsis,
            )
            if (card.hasPicture && card.text.isNotEmpty()) {
                Text(
                    card.text,
                    color = tokens.textSecondary,
                    fontSize = MeeshyFontSize.footnote,
                    maxLines = TEXT_LINES,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        onCopyLink?.let { copy ->
            CardActionButton(MeeshyIcons.Copy, stringResource(R.string.content_card_copy_link), CopyLinkTag, copy)
        }
        CardActionButton(MeeshyIcons.OpenExternal, stringResource(R.string.content_card_open), OpenTag, onOpen)
    }
}

@Composable
private fun CardActionButton(icon: ImageVector, label: String, tag: String, onClick: () -> Unit) {
    val tokens = MeeshyTheme.tokens
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .size(ActionTarget)
            .clip(CircleShape)
            .clickable(onClickLabel = label, role = Role.Button, onClick = onClick)
            .semantics {
                contentDescription = label
                role = Role.Button
            }
            .tagged(tag),
    ) {
        Icon(icon, contentDescription = null, tint = tokens.textSecondary, modifier = Modifier.size(ActionGlyph))
    }
}

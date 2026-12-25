package me.meeshy.ui.sticker

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

/**
 * La carte d'un média de fournisseur qui ne se montre pas (encore) — miroir d'iOS `ProviderMediaCard` (#22993) : son
 * titre, aux proportions que la référence porte, jamais une bulle vide. Ce qu'elle dit à TalkBack, l'oeuvre le dit.
 */
@Composable
internal fun ProviderMediaCard(title: String, modifier: Modifier = Modifier) {
    val ink = MaterialTheme.colorScheme.onSurface
    Box(
        modifier = modifier
            .background(ink.copy(alpha = CARD_ALPHA), RoundedCornerShape(MeeshyRadius.smPlus))
            .padding(MeeshySpacing.sm)
            .clearAndSetSemantics {},
        contentAlignment = Alignment.Center,
    ) {
        if (title.isNotEmpty()) {
            Text(
                text = title,
                color = ink,
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.SemiBold,
                textAlign = TextAlign.Center,
                maxLines = TITLE_LINES,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

private const val CARD_ALPHA = 0.08f
private const val TITLE_LINES = 3

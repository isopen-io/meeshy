package me.meeshy.app.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.feature.settings.R
import me.meeshy.sdk.model.packs.PackPublisherRef
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.meeshyText

/**
 * **Les créateurs de la vitrine** (#24018) : la porte de leurs boutiques — Stickers, Décorations, Achievements ne
 * s'ouvrent que depuis la fiche d'un créateur. L'éditeur officiel de Meeshy vient en tête. Aucun créateur servi
 * (ancien serveur) : la rangée est absente.
 */
@Composable
internal fun PackShopCreators(publishers: List<PackPublisherRef>, onOpen: (String) -> Unit) {
    if (publishers.isEmpty()) return
    val hint = stringResource(R.string.publisher_open_hint)
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
        Text(
            stringResource(R.string.publisher_creators_title),
            style = meeshyText(MeeshyFontSize.subhead, FontWeight.SemiBold),
            color = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier.padding(horizontal = MeeshySpacing.lg).semantics { heading() },
        )
        Row(
            modifier = Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = MeeshySpacing.lg),
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        ) {
            publishers.forEach { publisher ->
                Row(
                    modifier = Modifier
                        .sizeIn(minHeight = PublisherTarget, minWidth = PublisherTarget)
                        .clip(RoundedCornerShape(percent = 50))
                        .background(MeeshyTheme.tokens.controlFill)
                        .clickable(role = Role.Button, onClickLabel = hint) { onOpen(publisher.slug) }
                        .padding(horizontal = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(publisher.name, style = meeshyText(MeeshyFontSize.subhead, FontWeight.SemiBold), color = MeeshyTheme.tokens.textPrimary)
                    if (publisher.verified) {
                        Icon(MeeshyIcons.VerifiedFilled, contentDescription = stringResource(R.string.publisher_verified), tint = MeeshyPalette.Indigo500, modifier = Modifier.size(16.dp))
                    }
                }
            }
        }
    }
}

package me.meeshy.app.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.util.Locale
import me.meeshy.feature.settings.R
import me.meeshy.sdk.model.pack.PackDomain
import me.meeshy.sdk.model.packs.PackShelfPhase
import me.meeshy.sdk.model.packs.PublisherShop
import me.meeshy.sdk.model.packs.PublisherShopPack
import me.meeshy.ui.component.chrome.CollapsibleHeaderPage
import me.meeshy.ui.component.chrome.MeeshyBackground
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.meeshyText

private val ExampleSide = 72.dp

/**
 * **Une boutique d'un créateur** (#24018) — Stickers, Décorations ou Achievements, ouverte depuis sa fiche et d'elle
 * seule. Chaque pack se montre par 3 à 7 exemples, puis **Télécharger**, ou **Supprimer** s'il est déjà là. Le geste
 * est immédiat (optimiste), le serveur tranche ; un refus le défait et le dit. Cache d'abord : jamais un indicateur sur
 * une boutique déjà lue.
 */
@Composable
fun PublisherShopScreen(
    onBack: () -> Unit,
    onBuy: (PackDomain, String) -> Unit,
    viewModel: PublisherShopsViewModel = hiltViewModel(),
) {
    val ui by viewModel.state.collectAsStateWithLifecycle()
    val haptics = rememberMeeshyHaptics()
    val language = remember { Locale.getDefault().language }
    val shop = ui.shop ?: PublisherShop.STICKERS
    MeeshyBackground {
        CollapsibleHeaderPage(
            title = stringResource(shop.titleRes()),
            onBack = onBack,
            titleColor = MeeshyTheme.tokens.textPrimary,
            backArrowColor = MeeshyPalette.Indigo500,
            backgroundColor = MeeshyTheme.tokens.backgroundPrimary,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.md),
                verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
            ) {
                Text(
                    stringResource(R.string.pack_shop_by, ui.publisher.name),
                    style = meeshyText(MeeshyFontSize.subhead, FontWeight.Medium),
                    color = MeeshyTheme.tokens.textSecondary,
                )
                if (ui.failed) PublisherFailureLine(stringResource(R.string.pack_shop_failed))
                when (ui.phase) {
                    PackShelfPhase.SKELETON -> repeat(3) { PublisherSkeleton(ExampleSide + 64.dp) }
                    PackShelfPhase.ERROR -> PublisherLoadFailure { haptics.light(); viewModel.retry() }
                    PackShelfPhase.EMPTY -> Text(stringResource(R.string.pack_shop_empty), style = meeshyText(MeeshyFontSize.subhead), color = MeeshyTheme.tokens.textSecondary)
                    PackShelfPhase.CONTENT -> ui.packs.orEmpty().forEach { pack ->
                        PublisherPackCard(
                            pack = pack,
                            ui = ui,
                            language = language,
                            onToggle = { haptics.light(); viewModel.toggle(pack) },
                            onBuy = { haptics.light(); onBuy(pack.packDomain, pack.slug) },
                        )
                    }
                }
            }
        }
    }
}

/** Un pack : son nom et ce qu'il est, son geste, puis ses exemples — assez pour juger avant de télécharger. */
@Composable
internal fun PublisherPackCard(
    pack: PublisherShopPack,
    ui: PublisherShopsUiState,
    language: String,
    onToggle: () -> Unit,
    onBuy: (() -> Unit)?,
) {
    val name = pack.localizedName(language)
    val description = pack.localizedDescription(language)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MeeshyRadius.md))
            .background(MeeshyTheme.tokens.surfaceFill)
            .padding(MeeshySpacing.md)
            .testTag("publisher.pack.${pack.id}"),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(name, style = meeshyText(MeeshyFontSize.body, FontWeight.SemiBold), color = MeeshyTheme.tokens.textPrimary, modifier = Modifier.semantics { heading() })
                if (description.isNotBlank()) {
                    Text(description, style = meeshyText(MeeshyFontSize.small), color = MeeshyTheme.tokens.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
            PublisherPackAction(pack, name, busy = pack.id in ui.pending, onToggle = onToggle, onBuy = onBuy)
        }
        if (pack.examples.isNotEmpty()) {
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
                pack.examples.forEach { example ->
                    PublisherExampleTile(pack, example, ui.drawnItem(pack, example.key), ui.me, ExampleSide)
                }
            }
        }
    }
}

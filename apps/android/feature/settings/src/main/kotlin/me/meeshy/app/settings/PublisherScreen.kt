package me.meeshy.app.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.util.Locale
import me.meeshy.feature.settings.R
import me.meeshy.sdk.model.packs.PackPublisherOwner
import me.meeshy.sdk.model.packs.PackShelfPhase
import me.meeshy.sdk.model.packs.PublisherSampleFamily
import me.meeshy.sdk.model.packs.PublisherSampleKind
import me.meeshy.sdk.model.packs.PublisherShop
import me.meeshy.sdk.util.resolveMediaUrl
import me.meeshy.ui.component.LocalMediaBaseUrl
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.chrome.CollapsibleHeaderPage
import me.meeshy.ui.component.chrome.MeeshyBackground
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.meeshyText

private val SampleSide = 64.dp

/**
 * **La fiche d'un créateur** (#24018, iOS `PublisherPageView`) : son nom de boutique et sa vérification tout de suite,
 * le profil qui l'édite et son site quand la passerelle les sert, puis **ses boutiques — Stickers, Décorations,
 * Achievements — et elles seules s'ouvrent d'ici**. Un bouton n'existe que si le créateur a des créations de ce genre
 * (absent, jamais grisé). Dessous, un échantillon de ses décorations de bannière, d'avatar, d'achievement et de ses
 * stickers ; toucher un exemple ouvre sa boutique.
 */
@Composable
fun PublisherScreen(
    onBack: () -> Unit,
    onOpenShop: (PublisherShop) -> Unit,
    onOpenProfile: ((String) -> Unit)? = null,
    viewModel: PublisherShopsViewModel = hiltViewModel(),
) {
    val ui by viewModel.state.collectAsStateWithLifecycle()
    val haptics = rememberMeeshyHaptics()
    val open: (PublisherShop) -> Unit = { shop -> haptics.light(); onOpenShop(shop) }
    MeeshyBackground {
        CollapsibleHeaderPage(
            title = ui.publisher.name,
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
                verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
            ) {
                Identity(ui)
                ui.page?.owner?.let { owner -> OwnerRow(owner, onOpenProfile?.let { profile -> { haptics.light(); profile(owner.id) } }) }
                when (ui.phase) {
                    PackShelfPhase.SKELETON -> repeat(3) { PublisherSkeleton(64.dp) }
                    PackShelfPhase.ERROR -> PublisherLoadFailure { haptics.light(); viewModel.retry() }
                    PackShelfPhase.EMPTY -> Text(stringResource(R.string.pack_shop_empty), style = meeshyText(MeeshyFontSize.subhead), color = MeeshyTheme.tokens.textSecondary)
                    PackShelfPhase.CONTENT -> {
                        Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
                            ui.offered.forEach { shop -> PublisherShopButton(shop) { open(shop) } }
                        }
                        Sample(ui, open)
                    }
                }
            }
        }
    }
}

@Composable
private fun Identity(ui: PublisherShopsUiState) {
    val publisher = ui.publisher
    val uri = LocalUriHandler.current
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
            Text(
                publisher.name,
                style = meeshyText(MeeshyFontSize.title, FontWeight.Bold),
                color = MeeshyTheme.tokens.textPrimary,
                modifier = Modifier.semantics { heading() },
            )
            if (publisher.verified) {
                val verified = stringResource(R.string.publisher_verified)
                Icon(
                    MeeshyIcons.VerifiedFilled,
                    contentDescription = verified,
                    tint = MeeshyPalette.Indigo500,
                    modifier = Modifier.size(20.dp),
                )
            }
        }
        if (publisher.official) {
            Text(stringResource(R.string.publisher_official), style = meeshyText(MeeshyFontSize.subhead, FontWeight.Medium), color = MeeshyTheme.tokens.textSecondary)
        }
        ui.page?.safeWebsite?.let { site ->
            Row(
                modifier = Modifier
                    .sizeIn(minHeight = PublisherTarget)
                    .clickable(role = Role.Button) { runCatching { uri.openUri(site) } },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Icon(MeeshyIcons.Globe, contentDescription = null, tint = MeeshyPalette.Indigo500, modifier = Modifier.size(16.dp))
                Text(site.removePrefix("https://").trimEnd('/'), style = meeshyText(MeeshyFontSize.subhead, FontWeight.Medium), color = MeeshyPalette.Indigo500)
            }
        }
    }
}

/** « Édité par » : le compte Meeshy qui édite ; un toucher ouvre son profil quand l'app sait y mener. */
@Composable
private fun OwnerRow(owner: PackPublisherOwner, onOpen: (() -> Unit)?) {
    val hint = stringResource(R.string.publisher_profile_hint)
    val opens = onOpen?.let { Modifier.clickable(role = Role.Button, onClickLabel = hint, onClick = it) } ?: Modifier
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MeeshyRadius.md))
            .background(MeeshyTheme.tokens.surfaceFill)
            .then(opens)
            .semantics(mergeDescendants = true) { }
            .padding(MeeshySpacing.md),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        MeeshyAvatar(name = owner.shownName, size = 44.dp, imageUrl = owner.avatar?.let { resolveMediaUrl(it, LocalMediaBaseUrl.current) })
        Column(Modifier.weight(1f)) {
            Text(stringResource(R.string.publisher_edited_by), style = meeshyText(MeeshyFontSize.small), color = MeeshyTheme.tokens.textSecondary)
            Text(owner.shownName, style = meeshyText(MeeshyFontSize.body, FontWeight.SemiBold), color = MeeshyTheme.tokens.textPrimary)
            Text("@${owner.username}", style = meeshyText(MeeshyFontSize.small), color = MeeshyTheme.tokens.textSecondary)
        }
        if (onOpen != null) Icon(MeeshyIcons.ChevronForward, contentDescription = null, tint = MeeshyTheme.tokens.textMuted, modifier = Modifier.size(20.dp))
    }
}

/** L'échantillon : une rangée par famille (bannière, avatar, achievement, stickers) que le créateur fait vraiment. */
@Composable
private fun Sample(ui: PublisherShopsUiState, onOpenShop: (PublisherShop) -> Unit) {
    val families = ui.shops?.sample().orEmpty()
    if (families.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
        Text(
            stringResource(R.string.publisher_sample_title),
            style = meeshyText(MeeshyFontSize.headline, FontWeight.SemiBold),
            color = MeeshyTheme.tokens.textPrimary,
            modifier = Modifier.semantics { heading() },
        )
        families.forEach { family -> SampleFamily(ui, family, onOpenShop) }
    }
}

@Composable
private fun SampleFamily(ui: PublisherShopsUiState, family: PublisherSampleFamily, onOpenShop: (PublisherShop) -> Unit) {
    val language = Locale.getDefault().language
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
        Text(
            stringResource(family.kind.titleRes()),
            style = meeshyText(MeeshyFontSize.subhead, FontWeight.SemiBold),
            color = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier.semantics { heading() },
        )
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
            family.picks.forEach { pick ->
                val label = pick.pack.localizedName(language)
                PublisherSampleCell(label, onOpen = { onOpenShop(family.kind.shop) }) {
                    PublisherExampleTile(pick.pack, pick.example, ui.drawnItem(pick.pack, pick.example.key), ui.me, SampleSide)
                }
            }
        }
    }
}

private fun PublisherSampleKind.titleRes(): Int = when (this) {
    PublisherSampleKind.BANNER -> R.string.publisher_sample_banner
    PublisherSampleKind.AVATAR -> R.string.publisher_sample_avatar
    PublisherSampleKind.ACHIEVEMENT -> R.string.publisher_sample_achievement
    PublisherSampleKind.STICKER -> R.string.publisher_shop_stickers
}

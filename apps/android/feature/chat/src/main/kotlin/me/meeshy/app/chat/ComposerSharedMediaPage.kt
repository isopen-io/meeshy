package me.meeshy.app.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.ComposerPanelSearchOutcome
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.sdk.model.media.DecodeBudget
import me.meeshy.sdk.util.resolveMediaUrl
import me.meeshy.ui.component.LocalMediaBaseUrl
import me.meeshy.ui.component.kit.MeeshyStateArt
import me.meeshy.ui.component.kit.MeeshyStateBlock
import me.meeshy.ui.component.kit.MeeshyStateBlockAction
import me.meeshy.ui.component.kit.MeeshyStateBlockKind
import me.meeshy.ui.component.kit.MeeshyStateBlockSize
import me.meeshy.ui.component.media.MeeshyAsyncImage
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Une puce servie par le serveur (#23090, iOS `ConversationSourceView`). Ce qui est gardé reste à l'écran pendant la relecture,
 * et hors ligne sous un bandeau qui le dit ; « rien » ne se dit qu'après une réponse.
 */
@Composable
internal fun ComposerSharedMediaPage(state: ComposerFilesState, accent: Color, onBrowse: () -> Unit, list: @Composable () -> Unit) {
    val retry = MeeshyStateBlockAction(title = stringResource(R.string.media_hub_retry), perform = state.shared::retry)
    when {
        state.ask?.asks != true -> SharedMediaBlock(
            MeeshyStateBlockKind.Empty, stringResource(R.string.composer_files_conversations_hint), accent, null, MeeshyStateBlockSize.Compact,
        )
        state.found.isNotEmpty() -> Column(Modifier.fillMaxSize()) {
            when (state.phase) {
                SharedMediaPhase.OFFLINE -> KeptBanner(MeeshyIcons.WifiOff, stringResource(R.string.media_hub_offline), retry)
                SharedMediaPhase.FAILED -> KeptBanner(MeeshyIcons.Warning, stringResource(R.string.composer_files_error), retry)
                else -> Unit
            }
            Box(Modifier.weight(1f)) { list() }
        }
        else -> when (state.phase) {
            SharedMediaPhase.LOOKING -> Box(Modifier.fillMaxSize())
            SharedMediaPhase.READING -> ComposerPanelReading()
            SharedMediaPhase.OFFLINE -> SharedMediaBlock(MeeshyStateBlockKind.Offline, stringResource(R.string.composer_files_offline), accent, retry)
            SharedMediaPhase.FAILED -> SharedMediaBlock(MeeshyStateBlockKind.Error, stringResource(R.string.composer_files_error), accent, retry)
            SharedMediaPhase.ANSWERED -> NothingServed(state, accent, onBrowse)
        }
    }
}

@Composable
private fun NothingServed(state: ComposerFilesState, accent: Color, onBrowse: () -> Unit) {
    when (state.outcome) {
        ComposerPanelSearchOutcome.ELSEWHERE -> ComposerPanelFoundElsewhere(state.chosen.label(), accent, state::searchEverywhere)
        ComposerPanelSearchOutcome.NOTHING -> ComposerPanelNothingFound(accent, state::clearSearch)
        ComposerPanelSearchOutcome.READING -> ComposerPanelReading()
        ComposerPanelSearchOutcome.LIST -> SharedMediaBlock(
            MeeshyStateBlockKind.Empty, stringResource(R.string.composer_files_empty_family), accent,
            MeeshyStateBlockAction(title = stringResource(R.string.composer_files_browse), perform = onBrowse),
        )
    }
}

@Composable
internal fun SharedMediaBlock(
    kind: MeeshyStateBlockKind,
    title: String,
    accent: Color,
    action: MeeshyStateBlockAction?,
    size: MeeshyStateBlockSize = MeeshyStateBlockSize.Regular,
) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        MeeshyStateBlock(
            kind = kind,
            title = title,
            primary = action,
            art = MeeshyStateArt.Glyph,
            glyph = MeeshyIcons.Search.takeIf { kind == MeeshyStateBlockKind.Empty },
            size = size,
            tint = accent,
        )
    }
}

/** Ce qui est gardé reste montré : le bandeau dit pourquoi, et le toucher redemande. */
@Composable
private fun KeptBanner(icon: ImageVector, text: String, retry: MeeshyStateBlockAction) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable(role = Role.Button, onClickLabel = retry.title, onClick = retry.perform)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.xs),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        Icon(icon, null, Modifier.size(16.dp), tint = MeeshyTheme.tokens.warning)
        Text(text, color = MeeshyTheme.tokens.textSecondary, style = MaterialTheme.typography.bodySmall)
    }
}

/** La miniature servie d'une image ou d'une vidéo ; sans elle, l'icône du genre : le fichier entier ne se charge jamais ici. */
@Composable
internal fun SharedMediaThumb(file: ShareableFile) {
    val base = LocalMediaBaseUrl.current
    Box(
        Modifier.size(42.dp).clip(RoundedCornerShape(MeeshyRadius.xxs)).background(MeeshyTheme.tokens.backgroundTertiary),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            if (file.mimeType.startsWith("video/")) MeeshyIcons.Video else MeeshyIcons.Photo, null,
            Modifier.size(20.dp), tint = MeeshyTheme.tokens.textMuted,
        )
        file.thumbnailUrl?.let { thumb ->
            MeeshyAsyncImage(
                url = resolveMediaUrl(thumb, base),
                contentDescription = null,
                modifier = Modifier.fillMaxSize(),
                surface = DecodeBudget.Surface.Fitting(42f, 42f),
                showsStatusOverlays = false,
            )
        }
    }
}

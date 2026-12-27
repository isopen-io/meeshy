package me.meeshy.app.chat.space

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import me.meeshy.app.chat.ComposerFilesPage
import me.meeshy.app.chat.ComposerFilesState
import me.meeshy.app.chat.label
import me.meeshy.app.chat.search
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.ComposerFilesFilter
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.ui.component.kit.MeeshyAddPanelSearch
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonSize
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipRow
import me.meeshy.ui.component.kit.MeeshyChipRowSurface
import me.meeshy.ui.component.kit.MeeshyField
import me.meeshy.ui.component.kit.MeeshyFieldInput
import me.meeshy.ui.component.kit.MeeshyFieldLeading
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** L'écran sans ses effets : l'en-tête, les puces, la recherche, la page du panneau et les destinations offertes ([exits]). */
@Composable
internal fun MeeshySpacePage(
    taking: MeeshySpaceTaking,
    files: ComposerFilesState,
    exits: List<MeeshySpaceExit>,
    isPublishing: Boolean,
    onClose: () -> Unit,
    onToggle: (ShareableFile) -> Unit,
    onKeep: ((ShareableFile) -> Unit)?,
    onExit: (MeeshySpaceExit) -> Unit,
) {
    Column(Modifier.fillMaxSize().statusBarsPadding().imePadding(), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        SpaceHeader(taking, onClose)
        MeeshyChipRow(
            chips = files.filters.map { MeeshyChip(id = it.name, title = it.label()) },
            selection = setOf(files.chosen.name),
            label = stringResource(R.string.composer_files_filter_row),
            onChange = { _, tapped -> ComposerFilesFilter.entries.firstOrNull { it.name == tapped }?.let(files::choose) },
            modifier = Modifier.fillMaxWidth(),
            surface = MeeshyChipRowSurface.Theme,
            inset = MeeshySpacing.lg,
        )
        files.search()?.let { SpaceSearch(it) }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            ComposerFilesPage(
                current = true,
                accent = MeeshyPalette.Indigo500,
                state = files,
                rank = { taking.rank(it.sourceKey) },
                onToggle = onToggle,
                onBrowse = null,
                onKeep = onKeep,
            )
        }
        if (exits.isNotEmpty()) SpaceExits(exits, isPublishing, onExit)
    }
}

/** Fermer · le titre, ou combien sont choisis · Choisir, puis Annuler. */
@Composable
private fun SpaceHeader(taking: MeeshySpaceTaking, onClose: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(start = MeeshySpacing.lg, end = MeeshySpacing.lg, top = MeeshySpacing.sm),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        MeeshyGlassButton(MeeshyIcons.Close, stringResource(R.string.share_close), onClick = onClose, size = MeeshyGlassButtonSize.S36)
        Text(
            text = when {
                !taking.isChoosing -> stringResource(R.string.meeshy_space_title)
                taking.pieces.isEmpty() -> stringResource(R.string.meeshy_space_touch_to_choose)
                else -> stringResource(R.string.chat_selection_count, taking.pieces.size)
            },
            color = MeeshyTheme.tokens.textPrimary,
            style = MaterialTheme.typography.titleMedium,
            textAlign = TextAlign.Center,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
        MeeshyButton(
            title = stringResource(if (taking.isChoosing) R.string.common_cancel else R.string.meeshy_space_choose),
            onClick = { if (taking.isChoosing) taking.cancel() else taking.choose() },
            kind = MeeshyButtonKind.Glass,
            size = MeeshyButtonSize.S36,
        )
    }
}

@Composable
private fun SpaceSearch(search: MeeshyAddPanelSearch) {
    MeeshyField(
        label = search.label,
        text = search.text(),
        onChange = search.onChange,
        input = MeeshyFieldInput.Search,
        prompt = search.label,
        leading = MeeshyFieldLeading.Icon(MeeshyIcons.Search),
        modifier = Modifier.padding(horizontal = MeeshySpacing.lg),
    )
}

/** Les destinations que la sélection peut prendre ; une seule rangée, qui défile quand la place manque. */
@Composable
private fun SpaceExits(exits: List<MeeshySpaceExit>, isPublishing: Boolean, onExit: (MeeshySpaceExit) -> Unit) {
    Box(
        Modifier.fillMaxWidth().background(MeeshyTheme.tokens.backgroundSecondary).navigationBarsPadding(),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            Modifier.horizontalScroll(rememberScrollState()).padding(MeeshySpacing.lg),
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        ) {
            exits.forEach { exit ->
                MeeshyButton(
                    title = exit.label(),
                    onClick = { onExit(exit) },
                    icon = exit.icon,
                    kind = if (exit == MeeshySpaceExit.SEND) MeeshyButtonKind.Primary else MeeshyButtonKind.Glass,
                    size = MeeshyButtonSize.S44,
                    isPending = exit == MeeshySpaceExit.PUBLISH && isPublishing,
                )
            }
        }
    }
}

@Composable
private fun MeeshySpaceExit.label(): String = stringResource(
    when (this) {
        MeeshySpaceExit.SEND -> R.string.common_send
        MeeshySpaceExit.PUBLISH -> R.string.meeshy_space_publish
        MeeshySpaceExit.KEEP -> R.string.chat_action_keep_in_kernel
        MeeshySpaceExit.SAVE -> R.string.chat_action_save_media
    },
)

private val MeeshySpaceExit.icon: ImageVector
    get() = when (this) {
        MeeshySpaceExit.SEND -> MeeshyIcons.Send
        MeeshySpaceExit.PUBLISH -> MeeshyIcons.ComposeNew
        MeeshySpaceExit.KEEP -> MeeshyIcons.Lock
        MeeshySpaceExit.SAVE -> MeeshyIcons.Download
    }

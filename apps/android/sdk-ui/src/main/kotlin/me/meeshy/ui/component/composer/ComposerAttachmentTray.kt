package me.meeshy.ui.component.composer

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.launch
import me.meeshy.ui.component.kit.MeeshySegmented
import me.meeshy.ui.component.kit.MeeshySegmentedOption
import me.meeshy.ui.component.kit.MeeshySegmentedRole
import me.meeshy.ui.component.kit.MeeshySegmentedTone
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.graphicsLayer
import me.meeshy.sdk.model.composer.ComposerTileCascade
import me.meeshy.ui.accessibility.LocalReduceMotion
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.InsertDriveFile
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.PhotoLibrary
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import me.meeshy.ui.R
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor

/**
 * **Le tiroir du (+)** (iOS `attachmentCarouselPanel` + `ComposerDrawerPager`, #21965) : la poignée, les onglets du kit
 * ([MeeshySegmented], rôle onglets) et leurs pages en dessous, balayables — le glissement horizontal suit le doigt et
 * change d'onglet. Un seul onglet servi : pas d'en-tête, la page seule. Pure colle : les onglets viennent de
 * [ComposerDrawerTabs], les tuiles de [ComposerAttachmentLadder], et la grille de l'onglet Plus rappelle [onTileClick].
 *
 * Il vit dans le kit parce que deux hôtes le montent (#23034, décision S1 de `docs/product/panneau-d-ajout-vue-finale.md`) :
 * la barre de saisie, sous elle, et le studio, dans sa feuille ancrée — seul le contenant change.
 */
@Composable
public fun ComposerAttachmentTray(
    tabs: List<ComposerDrawerTab>,
    tiles: List<AttachmentTile>,
    onTileClick: (AttachmentTileKind) -> Unit,
    modifier: Modifier = Modifier,
    recentMedia: (@Composable () -> Unit)? = null,
    emoji: (@Composable () -> Unit)? = null,
    handle: (@Composable () -> Unit)? = null,
) {
    if (tabs.isEmpty()) return
    var remembered by rememberSaveable { mutableStateOf<ComposerDrawerTab?>(null) }
    val current = ComposerDrawerTabs.selected(remembered, tabs) ?: return
    val pager = rememberPagerState(initialPage = tabs.indexOf(current)) { tabs.size }
    val scope = rememberCoroutineScope()
    val reduceMotion = LocalReduceMotion.current
    LaunchedEffect(pager, tabs) {
        snapshotFlow { pager.settledPage }.collect { page -> tabs.getOrNull(page)?.let { remembered = it } }
    }
    Column(modifier = modifier.fillMaxWidth()) {
        handle?.invoke()
        if (tabs.size > 1) {
            MeeshySegmented(
                label = stringResource(R.string.composer_drawer_tabs),
                selected = current,
                onSelect = { tab ->
                    remembered = tab
                    scope.launch {
                        val page = tabs.indexOf(tab)
                        if (reduceMotion) pager.scrollToPage(page) else pager.animateScrollToPage(page)
                    }
                },
                options = tabs.map { MeeshySegmentedOption(it, stringResource(it.labelRes())) },
                role = MeeshySegmentedRole.Tabs,
                tone = MeeshySegmentedTone.Theme,
                modifier = Modifier.padding(start = MeeshySpacing.md, end = MeeshySpacing.md, bottom = MeeshySpacing.xs),
            )
        }
        HorizontalPager(state = pager, modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) { page ->
            when (tabs[page]) {
                ComposerDrawerTab.Recents -> recentMedia?.invoke()
                ComposerDrawerTab.Emoji -> emoji?.invoke()
                ComposerDrawerTab.Plus -> AttachmentTileGrid(tiles = tiles, onTileClick = onTileClick)
            }
        }
    }
}

private fun ComposerDrawerTab.labelRes(): Int = when (this) {
    ComposerDrawerTab.Recents -> R.string.composer_drawer_tab_recents
    ComposerDrawerTab.Emoji -> R.string.composer_drawer_tab_emoji
    ComposerDrawerTab.Plus -> R.string.composer_drawer_tab_plus
}

/** La grille de l'onglet Plus (iOS `ComposerDrawerTileGrid`) : quatre colonnes, disques de 46 dp. */
@Composable
private fun AttachmentTileGrid(
    tiles: List<AttachmentTile>,
    onTileClick: (AttachmentTileKind) -> Unit,
) {
    val reduceMotion = LocalReduceMotion.current
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.md),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
    ) {
        tiles.chunked(GRID_COLUMNS).forEachIndexed { row, rowTiles ->
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(TILE_SPACING)) {
                rowTiles.forEachIndexed { column, tile ->
                    Box(Modifier.weight(1f), contentAlignment = Alignment.TopCenter) {
                        CascadeIn(delayMs = ComposerTileCascade.delayMs(row * GRID_COLUMNS + column, reduceMotion)) {
                            AttachmentTileButton(tile = tile, onClick = { onTileClick(tile.kind) })
                        }
                    }
                }
                repeat(GRID_COLUMNS - rowTiles.size) { Box(Modifier.weight(1f)) }
            }
        }
    }
}

private const val GRID_COLUMNS = 4
private val TILE_SPACING = 11.dp
private val TILE_DIAMETER = 46.dp

/** Fait apparaître une tuile en fondu et léger gonflement après [delayMs] ; sans délai ni animation en mouvement réduit. */
@Composable
private fun CascadeIn(delayMs: Int, content: @Composable () -> Unit) {
    val reduceMotion = LocalReduceMotion.current
    val progress = remember { Animatable(if (reduceMotion) 1f else 0f) }
    LaunchedEffect(Unit) {
        if (!reduceMotion) progress.animateTo(1f, tween(durationMillis = 220, delayMillis = delayMs))
    }
    Box(
        Modifier.graphicsLayer {
            alpha = progress.value
            val scale = 0.8f + 0.2f * progress.value
            scaleX = scale
            scaleY = scale
        },
    ) { content() }
}

@Composable
private fun AttachmentTileButton(
    tile: AttachmentTile,
    onClick: () -> Unit,
) {
    val label = stringResource(tile.kind.labelRes())
    val base = hexColor(tile.colorHex).takeIf { it != Color.Unspecified } ?: MeeshyTheme.tokens.textSecondary
    Column(
        modifier = Modifier.clickable(role = Role.Button, onClickLabel = label, onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        Column(
            modifier = Modifier
                .size(TILE_DIAMETER)
                .clip(CircleShape)
                .background(
                    Brush.linearGradient(listOf(base, base.copy(alpha = 0.7f))),
                ),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Icon(
                imageVector = tile.kind.icon(),
                contentDescription = null,
                tint = Color.White,
                modifier = Modifier.size(24.dp),
            )
        }
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = MeeshyTheme.tokens.textSecondary,
        )
    }
}

private fun AttachmentTileKind.icon(): ImageVector = when (this) {
    AttachmentTileKind.Photo -> Icons.Filled.PhotoLibrary
    AttachmentTileKind.Camera -> MeeshyIcons.Camera
    AttachmentTileKind.File -> Icons.AutoMirrored.Filled.InsertDriveFile
    AttachmentTileKind.Contact -> MeeshyIcons.AccountFilled
    AttachmentTileKind.Poll -> MeeshyIcons.ChartBar
    AttachmentTileKind.Location -> Icons.Filled.LocationOn
    AttachmentTileKind.Sticker -> MeeshyIcons.Sticker
}

private fun AttachmentTileKind.labelRes(): Int = when (this) {
    AttachmentTileKind.Photo -> R.string.composer_attach_photo
    AttachmentTileKind.Camera -> R.string.composer_attach_camera_tile
    AttachmentTileKind.File -> R.string.composer_attach_file_tile
    AttachmentTileKind.Contact -> R.string.composer_attach_contact
    AttachmentTileKind.Poll -> R.string.poll_tile
    AttachmentTileKind.Location -> R.string.composer_attach_location
    AttachmentTileKind.Sticker -> R.string.composer_attach_sticker_tile
}

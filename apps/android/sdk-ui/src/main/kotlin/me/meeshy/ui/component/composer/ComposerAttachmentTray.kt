package me.meeshy.ui.component.composer

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.composer.ComposerTileCascade
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyAddPanel
import me.meeshy.ui.component.kit.MeeshyAddPanelFilters
import me.meeshy.ui.component.kit.MeeshyAddPanelRequest
import me.meeshy.ui.component.kit.MeeshyAddPanelRoom
import me.meeshy.ui.component.kit.MeeshyAddPanelSearch
import me.meeshy.ui.component.kit.MeeshyAddPanelTab
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipKind
import me.meeshy.ui.component.kit.MeeshyChipRowMode
import me.meeshy.ui.component.kit.MeeshyStateArt
import me.meeshy.ui.component.kit.MeeshyStateBlock
import me.meeshy.ui.component.kit.MeeshyStateBlockAction
import me.meeshy.ui.component.kit.MeeshyStateBlockKind
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor

/**
 * **Le panneau d'ajout du (+)** (iOS `ComposerAddPanelView`, #21965, #24434) : le panneau K56 ([MeeshyAddPanel]) monté avec
 * les onglets de la barre — la poignée en tête, les filtres de l'onglet courant en haut, ses pages balayables, et les
 * onglets EN BAS. Chaque tuile de l'ancien « Plus » est devenue un onglet dont la page est la PORTE ([onDoor] reçoit la
 * tuile qu'elle remplace) ; la Galerie porte la bande des médias récents ([recentMedia]) et, en haut, la puce « Caméra »
 * (G5) ; Récents et Emoji ne viennent que DEMANDÉS ([ComposerDrawerTabs.withheld]). Pure colle : les onglets viennent de
 * [ComposerDrawerTabs], l'offre de [ComposerAttachmentOffer], la loi de K56.
 *
 * [cover] : ce que l'onglet ouvert a pris à ce qui l'entoure (#26155), de 0 à 1 (toute la fenêtre) — la rangée d'onglets
 * cède d'autant ; aucune page n'est refaite. [handle] reçoit l'onglet ouvert, son nom, celui que la poignée agrandit, et ses
 * filtres, qu'elle pose à la place du nom (#26178). [galleryAction] : le bouton de la Galerie, au bout de cette même rangée.
 * [pages] : le contenu que l'hôte monte DANS un onglet (#24440) ; sans lui, l'onglet garde sa porte. `current` : la page est
 * celle qu'on montre, pas une voisine montée d'avance. Quitter un onglet rend le clavier que tenait un de ses champs.
 * [tabFilters] et [search] : les puces et la recherche qu'un onglet pose en haut du panneau (#26246) ; [searchRoom] dit quand
 * le panneau a dépassé sa hauteur d'ouverture. [request] : l'onglet demandé d'ailleurs que de la rangée (#26281) ; un onglet
 * retenu doit alors figurer dans [tabs]. [kernel] : la page de My Kernel ; son `onLeave` rend l'onglet d'avant (#24444).
 *
 * Le tiroir du studio (#23034) garde la grille des tuiles ([ComposerAttachmentTileGrid]) jusqu'au lot qui le porte sur K56.
 */
@Composable
public fun ComposerAttachmentTray(
    tabs: List<ComposerDrawerTab>,
    offer: ComposerAttachmentOffer,
    onDoor: (AttachmentTileKind) -> Unit,
    modifier: Modifier = Modifier,
    tint: Color = MeeshyPalette.Indigo500,
    recentMedia: (@Composable () -> Unit)? = null,
    emoji: (@Composable () -> Unit)? = null,
    kernel: (@Composable (current: Boolean, onLeave: () -> Unit) -> Unit)? = null,
    cover: () -> Float = { 0f },
    galleryAction: (@Composable () -> Unit)? = null,
    pages: Map<ComposerDrawerTab, @Composable (current: Boolean) -> Unit> = emptyMap(),
    tabFilters: Map<ComposerDrawerTab, MeeshyAddPanelFilters> = emptyMap(),
    search: Map<ComposerDrawerTab, MeeshyAddPanelSearch> = emptyMap(),
    searchRoom: MeeshyAddPanelRoom? = null,
    request: MeeshyAddPanelRequest<ComposerDrawerTab>? = null,
    handle: (@Composable (tab: ComposerDrawerTab, tabTitle: String, search: (@Composable () -> Unit)?, filters: (@Composable () -> Unit)?) -> Unit)? = null,
) {
    if (tabs.isEmpty()) return
    var remembered by rememberSaveable { mutableStateOf(request?.tab) }
    var before by remember { mutableStateOf<ComposerDrawerTab?>(null) }
    var goingBack by remember(request) { mutableStateOf<MeeshyAddPanelRequest<ComposerDrawerTab>?>(null) }
    val galleryDoor = ComposerDrawerTabs.galleryDoor(offer)
    val cameraChip = stringResource(R.string.composer_attach_camera_tile)
    val filtersLabel = stringResource(R.string.composer_recent_filter_label)
    val focus = LocalFocusManager.current
    var focusedTab by remember { mutableStateOf<ComposerDrawerTab?>(null) }
    val latestOnDoor by rememberUpdatedState(onDoor)
    val gallery = remember(offer, galleryDoor, cameraChip, filtersLabel, galleryAction) {
        val camera = offer.camera && galleryDoor != AttachmentTileKind.Camera
        if (camera || galleryAction != null) galleryFilters(camera, cameraChip, filtersLabel, galleryAction) { latestOnDoor(AttachmentTileKind.Camera) } else null
    }
    val filters = gallery?.let { tabFilters + (ComposerDrawerTab.Gallery to it) } ?: tabFilters
    val holdFocus: (ComposerDrawerTab, Boolean) -> Unit = { tab, held ->
        if (held) focusedTab = tab else if (focusedTab == tab) focusedTab = null
    }
    val searches = search.mapValues { (tab, served) ->
        MeeshyAddPanelSearch(served.label, served.text, served.onChange) { holdFocus(tab, it) }
    }
    val panelTabs = tabs.map { tab ->
        MeeshyAddPanelTab(id = tab, title = stringResource(tab.labelRes()), icon = tab.icon(), defersMount = tab.defersMount)
    }
    val shown = ComposerDrawerTabs.selected(remembered, tabs)
    val shownTitle = shown?.let { stringResource(it.labelRes()) }.orEmpty()
    MeeshyAddPanel(
        label = stringResource(R.string.composer_add_panel_label),
        tabsLabel = stringResource(R.string.composer_drawer_tabs),
        tabs = panelTabs,
        modifier = modifier,
        initialTab = shown,
        tabsShare = { 1f - cover() },
        tint = tint,
        filters = filters,
        onSelectionChange = {
            if (it != shown && focusedTab != null) focus.clearFocus()
            focusedTab = null
            before = shown
            remembered = it
        },
        search = searches,
        searchRoom = searchRoom,
        request = goingBack ?: request,
        header = handle?.let { grip -> { field, served -> shown?.let { grip(it, shownTitle, field, served) } } },
    ) { tab ->
        when (tab) {
            ComposerDrawerTab.Recents -> recentMedia?.invoke()
            ComposerDrawerTab.Gallery ->
                if (offer.recentMediaStrip && recentMedia != null) {
                    recentMedia()
                } else {
                    galleryDoor?.let { door -> ComposerDrawerDoorPage(tab, door, tint, titled = handle == null) { latestOnDoor(door) } }
                }
            ComposerDrawerTab.Emoji -> emoji?.invoke()
            ComposerDrawerTab.Kernel -> kernel?.let { page ->
                Box(Modifier.fillMaxSize().onFocusChanged { holdFocus(tab, it.hasFocus) }) {
                    page(tab == shown) { goingBack = MeeshyAddPanelRequest(ComposerDrawerTabs.leftFor(tab, before, tabs)) }
                }
            }
            ComposerDrawerTab.Meeshy, ComposerDrawerTab.Stickers, ComposerDrawerTab.Poll, ComposerDrawerTab.Location,
            ComposerDrawerTab.Contact,
            -> pages[tab]?.let { page ->
                Box(
                    Modifier.fillMaxSize().onFocusChanged { holdFocus(tab, it.hasFocus) },
                ) { page(tab == shown) }
            }
                ?: tab.door?.let { door -> ComposerDrawerDoorPage(tab, door, tint, titled = handle == null) { latestOnDoor(door) } }
        }
    }
}

private const val CAMERA_CHIP = "camera"

/** La puce « Caméra » de la Galerie (G5) quand [camera] la sert, et le bouton de l'onglet au bout de la rangée. */
private fun galleryFilters(camera: Boolean, title: String, label: String, action: (@Composable () -> Unit)?, onCamera: () -> Unit) =
    MeeshyAddPanelFilters(
        chips = listOf(MeeshyChip(id = CAMERA_CHIP, title = title, icon = MeeshyIcons.Camera, kind = MeeshyChipKind.Action)).filter { camera },
        selection = emptySet(),
        label = label,
        mode = MeeshyChipRowMode.Actions,
        onAction = { onCamera() },
        trailing = action,
    )

/**
 * La page d'un onglet-PORTE (iOS `ComposerDrawerDoorPage`) : le nom de l'onglet et le verbe qui ouvre la feuille ou le
 * sélecteur d'aujourd'hui. [titled] : `false` quand la poignée porte déjà ce nom, qui ne s'écrit qu'une fois. Le panneau reste ouvert pendant qu'on choisit (#22110).
 */
@Composable
private fun ComposerDrawerDoorPage(tab: ComposerDrawerTab, door: AttachmentTileKind, tint: Color, titled: Boolean, onOpen: () -> Unit) {
    Box(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
        if (!titled) {
            MeeshyButton(
                title = stringResource(door.doorVerbRes()),
                onClick = onOpen,
                modifier = Modifier.padding(vertical = MeeshySpacing.xl),
            )
            return@Box
        }
        MeeshyStateBlock(
            kind = MeeshyStateBlockKind.Empty,
            title = stringResource(tab.labelRes()),
            primary = MeeshyStateBlockAction(title = stringResource(door.doorVerbRes()), perform = onOpen),
            art = MeeshyStateArt.None,
            tint = tint,
            announces = false,
            modifier = Modifier.padding(vertical = MeeshySpacing.lg),
        )
    }
}

private fun ComposerDrawerTab.labelRes(): Int = when (this) {
    ComposerDrawerTab.Recents -> R.string.composer_drawer_tab_recents
    ComposerDrawerTab.Gallery -> R.string.composer_drawer_tab_gallery
    ComposerDrawerTab.Meeshy -> R.string.composer_drawer_tab_meeshy
    ComposerDrawerTab.Stickers -> R.string.composer_drawer_tab_stickers
    ComposerDrawerTab.Poll -> R.string.poll_tile
    ComposerDrawerTab.Location -> R.string.composer_attach_location
    ComposerDrawerTab.Contact -> R.string.composer_attach_contact
    ComposerDrawerTab.Emoji -> R.string.composer_drawer_tab_emoji
    ComposerDrawerTab.Kernel -> R.string.composer_drawer_tab_kernel
}

private fun ComposerDrawerTab.icon(): ImageVector = when (this) {
    ComposerDrawerTab.Recents -> MeeshyIcons.Schedule
    ComposerDrawerTab.Gallery -> MeeshyIcons.PhotoLibrary
    ComposerDrawerTab.Meeshy -> MeeshyIcons.Folder
    ComposerDrawerTab.Stickers -> MeeshyIcons.Sticker
    ComposerDrawerTab.Poll -> MeeshyIcons.ChartBar
    ComposerDrawerTab.Location -> MeeshyIcons.LocationFilled
    ComposerDrawerTab.Contact -> MeeshyIcons.AccountFilled
    ComposerDrawerTab.Emoji -> MeeshyIcons.Emoji
    ComposerDrawerTab.Kernel -> MeeshyIcons.Shield
}

/** Le verbe de la porte (iOS `ComposerDrawerTab.doorAction`). */
private fun AttachmentTileKind.doorVerbRes(): Int = when (this) {
    AttachmentTileKind.Photo -> R.string.composer_drawer_door_library
    AttachmentTileKind.Camera -> R.string.composer_attach_camera_tile
    AttachmentTileKind.File -> R.string.composer_drawer_door_files
    AttachmentTileKind.Contact -> R.string.composer_drawer_door_contact
    AttachmentTileKind.Poll -> R.string.composer_drawer_door_poll
    AttachmentTileKind.Location -> R.string.composer_drawer_door_location
    AttachmentTileKind.Sticker -> R.string.composer_drawer_door_sticker
}

/**
 * **La grille des tuiles** (iOS `ComposerDrawerTileGrid`) : quatre colonnes, disques de 46 dp. Le tiroir du studio la monte
 * (#23034) ; la barre de saisie sert ses tuiles en onglets ([ComposerAttachmentTray]).
 */
@Composable
public fun ComposerAttachmentTileGrid(
    tiles: List<AttachmentTile>,
    onTileClick: (AttachmentTileKind) -> Unit,
    modifier: Modifier = Modifier,
) {
    AttachmentTileGrid(tiles = tiles, onTileClick = onTileClick, modifier = modifier)
}

@Composable
private fun AttachmentTileGrid(
    tiles: List<AttachmentTile>,
    onTileClick: (AttachmentTileKind) -> Unit,
    modifier: Modifier,
) {
    val reduceMotion = LocalReduceMotion.current
    Column(
        modifier = modifier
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
    AttachmentTileKind.Photo -> MeeshyIcons.PhotoLibrary
    AttachmentTileKind.Camera -> MeeshyIcons.Camera
    AttachmentTileKind.File -> MeeshyIcons.InsertFile
    AttachmentTileKind.Contact -> MeeshyIcons.AccountFilled
    AttachmentTileKind.Poll -> MeeshyIcons.ChartBar
    AttachmentTileKind.Location -> MeeshyIcons.LocationFilled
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

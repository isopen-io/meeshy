package me.meeshy.app.chat

import java.io.File
import android.net.Uri
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.PhotoLibrary
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.PermissionNature
import me.meeshy.sdk.model.composer.ComposerPanelSearchOutcome
import me.meeshy.sdk.model.composer.RecentMediaAttachmentLink
import me.meeshy.sdk.model.composer.RecentMediaBandLaw
import me.meeshy.sdk.model.composer.RecentMediaDensity
import me.meeshy.sdk.model.composer.RecentMediaSelection
import me.meeshy.sdk.model.media.MediaPermissionState
import me.meeshy.ui.component.FeedbackKind
import me.meeshy.ui.component.MeeshyFeedbackToast
import me.meeshy.ui.component.composer.ComposerPanelPageSearch
import me.meeshy.ui.component.permission.PermissionFlowHost
import me.meeshy.ui.component.permission.openAppSettings
import me.meeshy.ui.component.permission.rememberPermissionFlow
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private val GRID_SPACING = 8.dp
internal val GRID_HORIZONTAL_PADDING = 12.dp
private const val FAILURE_TOAST_MS = 4_000L

/**
 * The composer's "recent media" gate: shown only to a sender allowed to attach an image or a
 * video, it hands every resolved media to [onPickFile] exactly like the system picker does.
 */
@Composable
internal fun ComposerRecentMedia(
    canCapture: Boolean,
    accentColor: Color,
    onPickFile: (file: File, fileName: String, mimeType: String?) -> Unit,
    modifier: Modifier = Modifier,
    onPickUri: ((Uri) -> Unit)? = null,
    onEdit: ((PickedAttachment) -> Unit)? = null,
    selectDoor: RecentMediaSelectDoor? = null,
    onOpenLibrary: (() -> Unit)? = null,
    onEnterSelection: () -> Unit = {},
    expanded: Boolean = false,
    search: ComposerPanelPageSearch? = null,
) {
    if (!canCapture) return
    RecentMediaGrid(
        accentColor = accentColor,
        onPick = { _, picked -> onPickFile(picked.file, picked.fileName, picked.mimeType) },
        modifier = modifier,
        onEdit = onEdit,
        selectDoor = selectDoor,
        onPickUri = onPickUri?.let { stage -> { _: RecentMediaItem, uri: Uri -> stage(uri) } },
        onOpenLibrary = onOpenLibrary,
        onEnterSelection = onEnterSelection,
        expanded = expanded,
        search = search,
    )
}

/**
 * Grid of the whole library, newest first, one to eight per row ([RecentMediaDensityState], button or pinch) — port of
 * iOS `RecentMediaStrip`. A tile's circle selects without adding (#25161); entering selection tells [onEnterSelection].
 * Tap adds; long press opens the quick look with Ajouter / Sélectionner / Éditer; the
 * multi-selection numbers picks in tap order and confirms with « Ajouter (n) »; the last
 * cell opens the full library, the host's own ([onOpenLibrary], #23118): without it the cell is absent. Without access the grid is replaced by an invitation tile
 * (ask, or open the settings once refused); under Android 14 partial access it works and
 * offers to extend the selection. [attachedAssetIds] are the assets already in the
 * attachment zone, derived by the host through [RecentMediaAttachmentLink]: their tile is
 * veiled, ticked and refuses (warning haptic) to be taken twice. With [selectDoor] the host
 * shows « Sélectionner » itself (the panel's title row); without it the grid keeps its own row.
 * The density bar shows while selecting, or once the panel is [expanded] ([RecentMediaBandLaw]).
 */
@Composable
internal fun RecentMediaGrid(
    accentColor: Color,
    onPick: (item: RecentMediaItem, picked: PickedAttachment) -> Unit,
    modifier: Modifier = Modifier,
    attachedAssetIds: Set<String> = emptySet(),
    onEdit: ((PickedAttachment) -> Unit)? = null,
    onSelectionChanged: ((List<String>) -> Unit)? = null,
    onPickUri: ((item: RecentMediaItem, uri: Uri) -> Unit)? = null,
    selectDoor: RecentMediaSelectDoor? = null,
    onOpenLibrary: (() -> Unit)? = null,
    onEnterSelection: () -> Unit = {},
    expanded: Boolean = false,
    search: ComposerPanelPageSearch? = null,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val haptics = rememberMeeshyHaptics()
    val permissions = rememberPermissionFlow()
    PermissionFlowHost(permissions, accent = accentColor)

    var access by remember { mutableStateOf<MediaPermissionState?>(null) }
    LaunchedEffect(Unit) { access = permissions.stateOf(PermissionNature.PHOTO_LIBRARY_READ) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        scope.launch { access = permissions.stateOf(PermissionNature.PHOTO_LIBRARY_READ) }
    }
    val canRead = access?.isUsable == true
    val items by produceState(RecentMediaRoll.EMPTY, canRead) {
        if (canRead) RecentMediaSource.observe(context).collect { value = it }
    }
    val thumbnails = remember { RecentMediaThumbnails(context, scope) }
    DisposableEffect(thumbnails) { onDispose { thumbnails.clear() } }

    var selection by remember { mutableStateOf(RecentMediaSelection()) }
    var resolvingId by remember { mutableStateOf<String?>(null) }
    var isBatchResolving by remember { mutableStateOf(false) }
    var failures by remember { mutableStateOf(0) }
    var previewItem by remember { mutableStateOf<RecentMediaItem?>(null) }

    val keepInKernel = rememberRecentMediaKernelKeep()

    val mediaDensity = rememberRecentMediaDensity()
    LaunchedEffect(selection.isActive) { if (selection.isActive) onEnterSelection() }
    LaunchedEffect(selection.ids) { onSelectionChanged?.invoke(selection.ids) }
    LaunchedEffect(attachedAssetIds) { selection = selection.discard(attachedAssetIds) }
    LaunchedEffect(failures) {
        if (failures > 0) {
            delay(FAILURE_TOAST_MS)
            failures = 0
        }
    }

    // With [onPickUri] the host copies the media itself (streamed, size-checked): a recent
    // video is never read whole into memory here.
    suspend fun deliver(item: RecentMediaItem): Boolean {
        onPickUri?.let { stage ->
            stage(item, item.uri)
            return true
        }
        val picked = withContext(Dispatchers.IO) { readPickedAttachment(context, item.uri) } ?: return false
        onPick(item, picked)
        return true
    }

    fun addSingle(item: RecentMediaItem) {
        if (resolvingId != null || isBatchResolving || item.id in attachedAssetIds) return
        haptics.light()
        resolvingId = item.id
        scope.launch {
            val delivered = deliver(item)
            resolvingId = null
            if (!delivered) failures = 1
        }
    }

    fun toggleSelection(item: RecentMediaItem) {
        if (item.id in attachedAssetIds) return haptics.warning()
        haptics.medium()
        selection = if (selection.isActive) selection.toggle(item.id) else selection.begin(item.id)
    }

    fun onCellClick(item: RecentMediaItem) {
        when {
            item.id in attachedAssetIds -> haptics.warning()
            selection.isActive -> {
                haptics.light()
                selection = selection.toggle(item.id)
            }
            else -> addSingle(item)
        }
    }

    fun confirmSelection() {
        if (selection.isEmpty || isBatchResolving) return
        haptics.medium()
        isBatchResolving = true
        val fresh = RecentMediaAttachmentLink.fresh(selection.ids, excluding = attachedAssetIds).toSet()
        val picked = selection.pickedAmong(items).filter { it.id in fresh }
        scope.launch {
            var failed = 0
            picked.forEach { item ->
                resolvingId = item.id
                if (!deliver(item)) failed += 1
            }
            resolvingId = null
            isBatchResolving = false
            selection = selection.clear()
            if (failed > 0) failures = failed
        }
    }

    fun edit(item: RecentMediaItem) {
        val handler = onEdit ?: return
        if (resolvingId != null || isBatchResolving) return
        haptics.light()
        resolvingId = item.id
        scope.launch {
            val picked = withContext(Dispatchers.IO) { readPickedAttachment(context, item.uri) }
            resolvingId = null
            if (picked != null) handler(picked) else failures = 1
        }
    }

    val openLibrary: (() -> Unit)? = onOpenLibrary?.let { open ->
        {
            haptics.light()
            open()
        }
    }

    val offersSelection = !selection.isActive && canRead && items.isNotEmpty()
    fun beginSelection() {
        haptics.light()
        selection = selection.activate()
    }
    if (selectDoor != null) {
        DisposableEffect(selectDoor, offersSelection) {
            selectDoor.open = if (offersSelection) ::beginSelection else null
            onDispose { selectDoor.open = null }
        }
    }

    Column(modifier = modifier.fillMaxSize()) {
        AnimatedVisibility(visible = selection.isActive) {
            RecentMediaSelectionBar(
                count = selection.count,
                isBatchResolving = isBatchResolving,
                accentColor = accentColor,
                onCancel = {
                    haptics.light()
                    selection = selection.clear()
                },
                onConfirm = ::confirmSelection,
                onKeepInKernel = keepInKernel?.let { keep ->
                    {
                        haptics.medium()
                        keep(selection.pickedAmong(items))
                        selection = selection.clear()
                    }
                },
            )
        }
        if (canRead && items.isNotEmpty() && RecentMediaBandLaw.shows(selection.isActive, expanded)) RecentMediaDensityBar(mediaDensity)
        if (offersSelection && selectDoor == null) SelectButtonRow(accentColor, ::beginSelection)
        if (access == MediaPermissionState.LIMITED) LimitedAccessRow(accentColor) { context.openAppSettings() }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            if (access != null && !canRead) {
                AuthorizationTile(
                    refused = access == MediaPermissionState.DENIED || access == MediaPermissionState.RESTRICTED,
                    accentColor = accentColor,
                ) {
                    haptics.light()
                    scope.launch {
                        val refused = access == MediaPermissionState.DENIED || access == MediaPermissionState.RESTRICTED
                        if (refused) {
                            context.openAppSettings()
                        } else if (permissions.ensure(PermissionNature.PHOTO_LIBRARY_READ, announcesRefusal = false)) {
                            access = permissions.stateOf(PermissionNature.PHOTO_LIBRARY_READ)
                        }
                    }
                }
            } else if (canRead) {
                val view = rememberRecentMediaGalleryView(items, search?.text?.invoke().orEmpty())
                if (search != null && items.isNotEmpty() && view.roll.isEmpty()) {
                    search.nothing(ComposerPanelSearchOutcome.NOTHING, "")
                } else MediaGrid(
                    view = view,
                    mediaDensity = mediaDensity,
                    thumbnails = thumbnails,
                    accentColor = accentColor,
                    attachedAssetIds = attachedAssetIds,
                    selection = selection,
                    resolvingId = resolvingId,
                    onClick = ::onCellClick,
                    onLongClick = { previewItem = it },
                    onCircle = ::toggleSelection,
                    onOpenLibrary = openLibrary,
                )
            }
            if (failures > 0) {
                MeeshyFeedbackToast(
                    message = if (failures > 1) {
                        stringResource(R.string.recentMedia_resolveFailed_multiple, failures)
                    } else {
                        stringResource(R.string.recentMedia_resolveFailed)
                    },
                    kind = FeedbackKind.Error,
                    modifier = Modifier.align(Alignment.BottomCenter).padding(MeeshySpacing.md),
                )
            }
        }
    }

    previewItem?.let { item ->
        val poster by produceState<android.graphics.Bitmap?>(null, item.id) { value = thumbnails.load(item, PREVIEW_POSTER_PX) }
        RecentMediaPreviewDialog(
            item = item,
            poster = poster,
            accentColor = accentColor,
            isAttached = item.id in attachedAssetIds,
            isSelected = selection.position(item.id) != null,
            canEdit = onEdit != null,
            onKeepInKernel = keepInKernel?.let { keep -> { previewItem = null; keep(listOf(item)) } },
            onAdd = {
                previewItem = null
                addSingle(item)
            },
            onToggleSelect = {
                previewItem = null
                toggleSelection(item)
            },
            onEdit = {
                previewItem = null
                edit(item)
            },
            onDismiss = { previewItem = null },
        )
    }
}

private const val PREVIEW_POSTER_PX = 256

@Composable
private fun MediaGrid(
    view: RecentMediaGalleryView,
    mediaDensity: RecentMediaDensityState,
    thumbnails: RecentMediaThumbnails,
    accentColor: Color,
    attachedAssetIds: Set<String>,
    selection: RecentMediaSelection,
    resolvingId: String?,
    onClick: (RecentMediaItem) -> Unit,
    onLongClick: (RecentMediaItem) -> Unit,
    onCircle: (RecentMediaItem) -> Unit,
    onOpenLibrary: (() -> Unit)?,
) {
    val density = LocalDensity.current
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val columns = mediaDensity.columns
        val items = view.roll
        val grid = key(view.scope) { rememberLazyGridState() }
        val inline = rememberRecentMediaInlinePlayer(columns)
        KeepPinchAnchorEffect(mediaDensity, grid)
        JumpToPeriodEffect(view, grid, leading = if (onOpenLibrary != null) 1 else 0)
        val cell = (maxWidth - GRID_HORIZONTAL_PADDING * 2 - GRID_SPACING * (columns - 1)) / columns
        val pixelSide = with(density) { cell.toPx() }.toInt().coerceAtLeast(1)
        LazyVerticalGrid(
            state = grid,
            columns = GridCells.Fixed(columns),
            horizontalArrangement = Arrangement.spacedBy(GRID_SPACING),
            verticalArrangement = Arrangement.spacedBy(GRID_SPACING),
            contentPadding = PaddingValues(
                start = GRID_HORIZONTAL_PADDING, end = GRID_HORIZONTAL_PADDING, top = MeeshySpacing.sm, bottom = MeeshySpacing.smPlus,
            ),
            modifier = Modifier.fillMaxSize().pinchesDensity(mediaDensity, grid),
        ) {
            if (onOpenLibrary != null) {
                item(key = "open-library", contentType = "open-library") {
                    OpenLibraryTile(accentColor, onOpenLibrary, Modifier.size(cell))
                }
            }
            items(items.size, key = { items[it].id }, contentType = { "media" }) { rank ->
                val item = remember(items, rank) { items[rank] }
                LaunchedEffect(item.id, pixelSide) { thumbnails.cacheAround(rank, items, pixelSide, columns) }
                RecentMediaCell(
                    item = item,
                    thumbnails = thumbnails,
                    pixelSide = pixelSide,
                    accentColor = accentColor,
                    isResolving = resolvingId == item.id,
                    isAttached = item.id in attachedAssetIds,
                    isSelecting = selection.isActive,
                    selectionPosition = selection.position(item.id),
                    onClick = { onClick(item) },
                    onLongClick = { onLongClick(item) },
                    circleTarget = RecentMediaDensity.circleTarget(cell.value).dp,
                    onCircle = { onCircle(item) },
                    modifier = Modifier.size(cell),
                    inlineVideo = if (RecentMediaDensity.servesVideoControls(columns, item.isVideo)) {
                        { RecentMediaInlineVideo(item, inline) }
                    } else null,
                )
            }
        }
    }
}

@Composable
private fun OpenLibraryTile(accentColor: Color, onClick: () -> Unit, modifier: Modifier) {
    val shape = RoundedCornerShape(MeeshyRadius.smPlus)
    val label = stringResource(R.string.composer_a11y_openFullLibrary)
    Column(
        modifier = modifier
            .clip(shape)
            .background(accentColor.copy(alpha = 0.12f))
            .border(1.dp, accentColor.copy(alpha = 0.3f), shape)
            .clickable(role = Role.Button, onClickLabel = label, onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(Icons.Filled.PhotoLibrary, contentDescription = label, tint = accentColor, modifier = Modifier.size(24.dp))
        Icon(Icons.Filled.Add, contentDescription = null, tint = accentColor, modifier = Modifier.size(16.dp))
    }
}

@Composable
private fun SelectButtonRow(accentColor: Color, onClick: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = GRID_HORIZONTAL_PADDING, vertical = MeeshySpacing.xs),
        horizontalArrangement = Arrangement.End,
    ) { RecentMediaSelectButton(accentColor, onClick) }
}

/** « Sélectionner », que la grille ouvre et que l'hôte pose où il veut : `null` tant qu'il n'y a rien à choisir. */
@Stable
internal class RecentMediaSelectDoor {
    var open: (() -> Unit)? by mutableStateOf(null)
}

@Composable
internal fun RecentMediaSelectButton(accentColor: Color, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(MeeshyRadius.pill))
            .clickable(role = Role.Button, onClick = onClick)
            .heightIn(min = 48.dp)
            .padding(horizontal = MeeshySpacing.md),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = accentColor, modifier = Modifier.size(18.dp))
        Text(
            text = stringResource(R.string.composer_recent_select),
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.SemiBold,
            color = accentColor,
        )
    }
}

@Composable
private fun LimitedAccessRow(accentColor: Color, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .heightIn(min = 48.dp)
            .padding(horizontal = GRID_HORIZONTAL_PADDING),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        Text(
            text = stringResource(R.string.recent_media_limited_access),
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyTheme.tokens.textPrimary,
        )
        Text(
            text = stringResource(R.string.recent_media_limited_access_hint),
            style = MaterialTheme.typography.labelSmall,
            color = accentColor,
        )
    }
}

@Composable
private fun AuthorizationTile(refused: Boolean, accentColor: Color, onClick: () -> Unit) {
    val title = stringResource(if (refused) R.string.composer_recent_accessDenied else R.string.composer_recent_grantAccess)
    val hint = stringResource(if (refused) R.string.composer_recent_accessDenied_hint else R.string.composer_recent_grantAccess_hint)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .heightIn(min = 48.dp)
            .padding(horizontal = GRID_HORIZONTAL_PADDING, vertical = MeeshySpacing.mdPlus),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.smPlus),
    ) {
        Icon(Icons.Filled.PhotoLibrary, contentDescription = null, tint = accentColor, modifier = Modifier.size(28.dp))
        Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs)) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                color = MeeshyTheme.tokens.textPrimary,
            )
            Text(text = hint, style = MaterialTheme.typography.bodySmall, color = MeeshyTheme.tokens.textSecondary)
        }
    }
}

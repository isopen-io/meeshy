package me.meeshy.app.kernel

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.text.format.Formatter
import android.util.LruCache
import java.text.NumberFormat
import java.util.concurrent.atomic.AtomicReference
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.screen.KernelDuration
import me.meeshy.core.kernel.screen.KernelThumbnailLaw
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelEntry
import me.meeshy.core.kernel.vault.KernelLibraryState
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelSelection
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyNote
import me.meeshy.ui.component.kit.MeeshyNoteKind
import me.meeshy.ui.component.kit.MeeshyStateArt
import me.meeshy.ui.component.kit.MeeshyStateBlock
import me.meeshy.ui.component.kit.MeeshyStateBlockKind
import me.meeshy.ui.component.kit.MeeshyStateBlockSize
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private val TILE_MIN = 96.dp
private val TILE_CORNER = RoundedCornerShape(8.dp)
private const val PLACEHOLDER_TILES = 12
private const val THUMBNAIL_BUDGET_BYTES = 16 * 1024 * 1024
private const val BYTES_PER_PIXEL = 4

/** Une tuile qu'on n'a pas cochée s'efface un peu devant celles qu'on a choisies. */
private const val UNPICKED_ALPHA = 0.75f

/**
 * Les vignettes DÉCHIFFRÉES du Kernel, en mémoire seulement et bornées : elles vivent le temps d'une ouverture
 * ([epoch]) et se jettent avec elle. Aucune n'est écrite sur le disque. Jeter une vignette EFFACE ses pixels : un
 * bitmap relâché garderait l'image en clair dans le tas natif jusqu'à ce que le système le réutilise. Celle que le
 * budget évince pendant qu'une tuile la montre s'efface quand la dernière tuile s'en va ([hidden]), jamais sous les yeux.
 */
internal class KernelThumbnails(budgetBytes: Int = THUMBNAIL_BUDGET_BYTES) {
    private val lock = Any()
    private val categories = HashMap<String, KernelCategory>()
    private val onScreen = HashMap<String, Int>()
    private val overBudget = HashMap<String, Bitmap>()
    private val cache = object : LruCache<String, Bitmap>(budgetBytes) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.width * value.height * BYTES_PER_PIXEL

        override fun entryRemoved(evicted: Boolean, key: String, oldValue: Bitmap, newValue: Bitmap?) {
            if (evicted) leftBudget(key, oldValue)
        }
    }

    fun cached(id: String): ImageBitmap? = synchronized(lock) { held(id) }?.asImageBitmap()

    suspend fun load(entry: KernelEntry): ImageBitmap? {
        cached(entry.id)?.let { return it }
        val bytes = entry.manifest.thumbnail ?: return null
        val options = BitmapFactory.Options().apply { inMutable = true }
        val decoded = AtomicReference<Bitmap?>(null)
        val bitmap = try {
            withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options).also(decoded::set) }
        } catch (cancelled: CancellationException) {
            decoded.get()?.eraseIfMutable()
            throw cancelled
        } ?: return null
        return keep(entry, bitmap).asImageBitmap()
    }

    /** Une tuile montre cette vignette : le budget peut l'évincer, pas l'effacer sous elle. */
    fun shown(id: String) {
        synchronized(lock) { onScreen.put(id, (onScreen[id] ?: 0) + 1) }
    }

    fun hidden(id: String) {
        synchronized(lock) {
            val left = (onScreen.remove(id) ?: 0) - 1
            if (left > 0) onScreen.put(id, left) else overBudget.remove(id)?.let { discard(id, it) }
        }
    }

    /**
     * N'y restent que les vignettes qu'on peut encore montrer ([KernelThumbnailLaw]) : un dossier refermé (sa minute de
     * grâce passée) emporte les siennes, un élément retiré la sienne seulement.
     */
    fun retain(readable: Set<KernelCategory>, library: KernelLibraryState) = synchronized(lock) {
        KernelThumbnailLaw.evicted(categories.toMap(), readable, library).forEach(::erase)
    }

    fun clear() = synchronized(lock) { categories.keys.toList().forEach(::erase) }

    private fun held(id: String): Bitmap? = cache.get(id) ?: overBudget[id]

    /** Deux tuiles du même élément décodent parfois ensemble : la première gardée sert aux deux, l'autre s'efface. */
    private fun keep(entry: KernelEntry, bitmap: Bitmap): Bitmap = synchronized(lock) {
        val first = held(entry.id)
        if (first == null) {
            categories[entry.id] = entry.row.category
            cache.put(entry.id, bitmap)
        } else {
            bitmap.eraseIfMutable()
        }
        first ?: bitmap
    }

    private fun leftBudget(id: String, bitmap: Bitmap) {
        synchronized(lock) {
            if (id in onScreen) overBudget.put(id, bitmap) else discard(id, bitmap)
        }
    }

    private fun discard(id: String, bitmap: Bitmap) {
        categories.remove(id)
        bitmap.eraseIfMutable()
    }

    private fun erase(id: String) {
        categories.remove(id)
        cache.remove(id)?.eraseIfMutable()
        overBudget.remove(id)?.eraseIfMutable()
    }
}

/** Écrase les pixels d'une image déchiffrée avant de la rendre au système. */
internal fun Bitmap.eraseIfMutable() {
    if (isMutable && !isRecycled) eraseColor(android.graphics.Color.TRANSPARENT)
}

/**
 * Le seul lien entre l'état publié du coffre et l'éviction des vignettes : un élément retiré ou un dossier refermé
 * emporte les siennes dès que [library] ou [readable] le disent, une nouvelle ouverture ou la sortie de l'écran les
 * emporte toutes.
 */
@Composable
internal fun KernelThumbnailRetention(thumbnails: KernelThumbnails, readable: Set<KernelCategory>, library: KernelLibraryState) {
    DisposableEffect(thumbnails) { onDispose { thumbnails.clear() } }
    LaunchedEffect(thumbnails, readable, library) { thumbnails.retain(readable, library) }
}

@Composable
private fun rememberThumbnail(entry: KernelEntry, thumbnails: KernelThumbnails): ImageBitmap? {
    DisposableEffect(thumbnails, entry.id) {
        thumbnails.shown(entry.id)
        onDispose { thumbnails.hidden(entry.id) }
    }
    val image by produceState(thumbnails.cached(entry.id), entry.id) { value = thumbnails.load(entry) }
    return image
}

/** Photos et vidéos, en grille ; [onReachEnd] demande la page suivante quand la dernière tuile paraît. */
@Composable
internal fun KernelEntryGrid(
    entries: List<KernelEntry>,
    selection: KernelSelection,
    thumbnails: KernelThumbnails,
    onTouch: (KernelEntry) -> Unit,
    onHold: (KernelEntry) -> Unit,
    onReachEnd: () -> Unit = {},
) {
    val state = rememberLazyGridState()
    val reachEnd by rememberUpdatedState(onReachEnd)
    val count by rememberUpdatedState(entries.size)
    LaunchedEffect(state) {
        snapshotFlow { state.layoutInfo.visibleItemsInfo.lastOrNull()?.index }
            .filterNotNull()
            .distinctUntilChanged()
            .collect { last -> if (last >= count - 1) reachEnd() }
    }
    LazyVerticalGrid(
        columns = GridCells.Adaptive(TILE_MIN),
        state = state,
        contentPadding = PaddingValues(MeeshySpacing.sm),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
        modifier = Modifier.fillMaxSize(),
    ) {
        items(entries, key = { it.id }) { entry ->
            KernelTile(entry, selection, thumbnails, onTouch, onHold)
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun KernelTile(
    entry: KernelEntry,
    selection: KernelSelection,
    thumbnails: KernelThumbnails,
    onTouch: (KernelEntry) -> Unit,
    onHold: (KernelEntry) -> Unit,
) {
    val image = rememberThumbnail(entry, thumbnails)
    val selected = entry.id in selection
    val selecting = selection.isActive
    val duration = entry.manifest.durationMs?.takeIf { entry.row.category == KernelCategory.VIDEO }
    val label = shownName(entry.manifest)
    Box(
        modifier = Modifier
            .alpha(if (selecting && !selected) UNPICKED_ALPHA else 1f)
            .aspectRatio(1f)
            .clip(TILE_CORNER)
            .background(MeeshyTheme.tokens.surfaceFill)
            .combinedClickable(onClick = { onTouch(entry) }, onLongClick = { onHold(entry) })
            .semantics {
                contentDescription = label
                if (selecting) this.selected = selected
            },
    ) {
        if (image != null) {
            Image(bitmap = image, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        } else {
            Icon(categoryIcon(entry.row.category), contentDescription = null, tint = MeeshyTheme.tokens.textMuted, modifier = Modifier.align(Alignment.Center))
        }
        if (duration != null) VideoDuration(duration, Modifier.align(Alignment.BottomStart).padding(MeeshySpacing.xs))
        if (selecting) SelectionMark(selection, entry.id, Modifier.align(Alignment.TopEnd).padding(MeeshySpacing.xs))
    }
}

/** ▶ et la durée, au coin de début : ce qui dit « vidéo » d'une vignette. */
@Composable
private fun VideoDuration(durationMs: Long, modifier: Modifier) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = modifier
            .background(Color.Black.copy(alpha = 0.55f), RoundedCornerShape(4.dp))
            .padding(horizontal = MeeshySpacing.xs),
    ) {
        Icon(MeeshyIcons.Play, contentDescription = null, tint = Color.White, modifier = Modifier.size(12.dp))
        Text(text = KernelDuration.label(durationMs), style = MaterialTheme.typography.labelSmall, color = Color.White)
    }
}

/** Documents et musique, en liste : le nom, puis la taille ; un balayage vers la fin demande à supprimer. */
@Composable
internal fun KernelEntryList(
    entries: List<KernelEntry>,
    selection: KernelSelection,
    onTouch: (KernelEntry) -> Unit,
    onHold: (KernelEntry) -> Unit,
    onDelete: (KernelEntry) -> Unit,
) {
    LazyColumn(modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(MeeshySpacing.md)) {
        items(entries, key = { it.id }) { entry ->
            SweptToDelete(onDelete = { onDelete(entry) }) {
                KernelEntryRow(entry, selection, onTouch, onHold, onDelete)
            }
        }
    }
}

/** Le balayage ne supprime rien : la ligne revient en place et la question se pose. */
@Composable
internal fun SweptToDelete(onDelete: () -> Unit, content: @Composable () -> Unit) =
    SweptRow(MeeshyIcons.DeleteFilled, MeeshyPalette.Error, onDelete, content)

/** Une ligne balayée vers la fin demande [onSwept] et revient en place : ce qu'il en advient se lit dans la liste. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SweptRow(icon: ImageVector, tint: Color, onSwept: () -> Unit, content: @Composable () -> Unit) {
    val ask by rememberUpdatedState(onSwept)
    val swipe = rememberSwipeToDismissBoxState(
        confirmValueChange = { target ->
            if (target == SwipeToDismissBoxValue.EndToStart) ask()
            false
        },
    )
    SwipeToDismissBox(
        state = swipe,
        enableDismissFromStartToEnd = false,
        backgroundContent = {
            if (swipe.dismissDirection == SwipeToDismissBoxValue.EndToStart) {
                Box(
                    contentAlignment = Alignment.CenterEnd,
                    modifier = Modifier.fillMaxSize().background(tint).padding(horizontal = MeeshySpacing.xl),
                ) {
                    Icon(icon, contentDescription = null, tint = Color.White)
                }
            }
        },
    ) { content() }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun KernelEntryRow(
    entry: KernelEntry,
    selection: KernelSelection,
    onTouch: (KernelEntry) -> Unit,
    onHold: (KernelEntry) -> Unit,
    onDelete: (KernelEntry) -> Unit,
) {
    val deleteLabel = stringResource(R.string.kernel_delete)
    val selected = entry.id in selection
    val selecting = selection.isActive
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        modifier = Modifier
            .fillMaxWidth()
            .combinedClickable(onClick = { onTouch(entry) }, onLongClick = { onHold(entry) })
            .padding(vertical = MeeshySpacing.md)
            .semantics {
                if (selecting) this.selected = selected
                customActions = listOf(CustomAccessibilityAction(deleteLabel) { onDelete(entry); true })
            },
    ) {
        Icon(categoryIcon(entry.row.category), contentDescription = null, tint = MeeshyPalette.Indigo500)
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = shownName(entry.manifest),
                style = MaterialTheme.typography.bodyLarge,
                color = MeeshyTheme.tokens.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = Formatter.formatShortFileSize(LocalContext.current, entry.manifest.plainSize),
                style = MaterialTheme.typography.bodySmall,
                color = MeeshyTheme.tokens.textSecondary,
            )
        }
        if (selecting) SelectionMark(selection, entry.id)
    }
}

/** La coche ; quand on choisit pour envoyer, le rang de l'élément dans l'ordre d'envoi. */
@Composable
private fun SelectionMark(selection: KernelSelection, id: String, modifier: Modifier = Modifier) {
    val rank = selection.number(id)
    val tint = LocalKernelHostTint.current ?: MeeshyPalette.Indigo500
    if (rank != null && selection.cap != null) {
        return Box(modifier.size(22.dp).background(tint, CircleShape), contentAlignment = Alignment.Center) {
            Text(text = "$rank", style = MaterialTheme.typography.labelSmall, color = Color.White)
        }
    }
    Icon(
        if (rank != null) MeeshyIcons.CheckCircleFilled else MeeshyIcons.CheckCircle,
        contentDescription = null,
        tint = if (rank != null) tint else Color.White,
        modifier = modifier.size(22.dp).background(Color.Black.copy(alpha = 0.25f), CircleShape),
    )
}

/** Les tuiles qui attendent : jamais une roue sur une grille vide qui va se remplir. */
@Composable
internal fun KernelTilePlaceholders() {
    LazyVerticalGrid(
        columns = GridCells.Adaptive(TILE_MIN),
        contentPadding = PaddingValues(MeeshySpacing.sm),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
        userScrollEnabled = false,
        modifier = Modifier.fillMaxSize(),
    ) {
        items(List(PLACEHOLDER_TILES) { it }) {
            Box(Modifier.aspectRatio(1f).clip(TILE_CORNER).background(MeeshyTheme.tokens.surfaceFill))
        }
    }
}

@Composable
internal fun KernelEmptyFolder() {
    MeeshyStateBlock(
        kind = MeeshyStateBlockKind.Empty,
        title = stringResource(R.string.kernel_category_empty),
        modifier = Modifier.fillMaxSize(),
        art = MeeshyStateArt.None,
        size = MeeshyStateBlockSize.Compact,
        announces = false,
    )
}

/**
 * Les ajouts sans code qui ne s'ouvrent pas (#25158) : dits, sans contenu, et retirés d'un seul geste pour tout le dossier.
 * [failed] : le dernier retrait n'a pas abouti, et cela se lit au même endroit.
 */
@Composable
internal fun KernelUnreadableDeposits(count: Int, enabled: Boolean, failed: Boolean, onRemove: (() -> Unit)?) {
    val label = stringResource(R.string.kernel_item_unreadableDeposit)
    val counted = if (count > 1) "$label · ${NumberFormat.getIntegerInstance().format(count)}" else label
    val remove: @Composable () -> Unit = {
        MeeshyButton(
            title = stringResource(R.string.kernel_deposit_unreadable_remove),
            onClick = { onRemove?.invoke() },
            kind = MeeshyButtonKind.Text,
            enabled = enabled,
        )
    }
    MeeshyNote(
        text = if (failed) "$counted\n${stringResource(problemRes(KernelProblem.GENERIC))}" else counted,
        kind = MeeshyNoteKind.Warn,
        modifier = Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.sm),
        action = if (onRemove == null) null else remove,
    )
}

internal fun categoryIcon(category: KernelCategory): ImageVector = when (category) {
    KernelCategory.IMAGE -> MeeshyIcons.Photo
    KernelCategory.VIDEO -> MeeshyIcons.Video
    KernelCategory.DOCUMENT -> MeeshyIcons.Document
    KernelCategory.AUDIO -> MeeshyIcons.MusicNote
}

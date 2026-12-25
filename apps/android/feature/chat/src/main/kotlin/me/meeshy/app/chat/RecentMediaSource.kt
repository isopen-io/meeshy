package me.meeshy.app.chat

import android.content.ContentResolver
import android.content.ContentUris
import android.content.Context
import android.database.ContentObserver
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.flowOf
import me.meeshy.sdk.model.composer.RecentMediaFilter
import me.meeshy.sdk.model.composer.RecentMediaRollLaw

/**
 * One photo or video of the device library, as the recent-media grid shows it — the
 * Android counterpart of the `PHAsset` the iOS strip lists. [id] is stable across
 * refreshes and unique across images AND videos (their MediaStore row ids collide).
 */
internal data class RecentMediaItem(
    val id: String,
    val uri: Uri,
    val isVideo: Boolean,
    val durationMs: Long,
    val width: Int,
    val height: Int,
    val dateAdded: Long,
)

/** Une ligne de la photothèque : de quoi ranger, chercher et filtrer, sans rien décoder. */
internal data class RecentMediaRow(
    val rowId: Long,
    val isVideo: Boolean,
    val dateAdded: Long,
    val durationMs: Long = 0,
    val width: Int = 0,
    val height: Int = 0,
    val isFavorite: Boolean = false,
    val album: String? = null,
) {
    fun item(): RecentMediaItem = RecentMediaItem(
        id = if (isVideo) "v:$rowId" else "i:$rowId",
        uri = ContentUris.withAppendedId(if (isVideo) RecentMediaSource.VIDEOS else RecentMediaSource.IMAGES, rowId),
        isVideo = isVideo,
        durationMs = durationMs,
        width = width,
        height = height,
        dateAdded = dateAdded,
    )
}

/**
 * **Toute la pellicule** (#25161, iOS `RecentMediaRoll`), du plus récent au plus ancien, sans plafond : un média ne se crée qu'au
 * rang que la grille lit. [isWhole] : la suite de la tête est lue.
 */
internal class RecentMediaRoll(private val rows: List<RecentMediaRow>, val isWhole: Boolean = true) : AbstractList<RecentMediaItem>() {
    override val size: Int get() = rows.size

    override fun get(index: Int): RecentMediaItem = rows[index].item()

    val albums: List<String> by lazy(LazyThreadSafetyMode.NONE) { rows.mapNotNull { it.album }.distinct() }

    fun among(filter: RecentMediaFilter): RecentMediaRoll = when (filter) {
        RecentMediaFilter.ALL -> this
        RecentMediaFilter.FAVORITES -> only { it.isFavorite }
        RecentMediaFilter.VIDEOS -> only { it.isVideo }
        RecentMediaFilter.IMAGES -> only { !it.isVideo }
    }

    fun inAlbum(name: String): RecentMediaRoll = only { it.album == name }

    fun landing(endSeconds: Long): Int? = RecentMediaRollLaw.landing(size, endSeconds) { rows[it].dateAdded }

    private fun only(kept: (RecentMediaRow) -> Boolean) = RecentMediaRoll(rows.filter(kept), isWhole)

    override fun equals(other: Any?): Boolean = other is RecentMediaRoll && isWhole == other.isWhole && rows == other.rows

    override fun hashCode(): Int = rows.hashCode()

    companion object {
        val EMPTY = RecentMediaRoll(emptyList(), isWhole = false)
    }
}

/**
 * The device library, newest first, observed live. Mirrors iOS `RecentMediaStripModel` + `RecentMediaRoll` : la tête
 * ([HEAD_SAMPLE_COUNT]) part aussitôt, toute la pellicule la suit ; un changement de la photothèque la relit entière. Under
 * Android 14 partial access MediaStore only exposes what the user granted, so the same query serves both full and limited access.
 */
internal object RecentMediaSource {
    const val HEAD_SAMPLE_COUNT = 40
    private const val CHANGE_DEBOUNCE_MS = 300L

    val IMAGES: Uri = MediaStore.Images.Media.EXTERNAL_CONTENT_URI
    val VIDEOS: Uri = MediaStore.Video.Media.EXTERNAL_CONTENT_URI

    /** [limit] `null` : toute la pellicule. */
    fun load(resolver: ContentResolver, limit: Int? = null): RecentMediaRoll {
        val rows = (query(resolver, IMAGES, isVideo = false, limit) + query(resolver, VIDEOS, isVideo = true, limit))
            .sortedByDescending { it.dateAdded }
        return RecentMediaRoll(if (limit == null) rows else rows.take(limit), isWhole = limit == null)
    }

    @OptIn(FlowPreview::class)
    fun observe(context: Context): Flow<RecentMediaRoll> {
        val resolver = context.applicationContext.contentResolver
        val changes = callbackFlow {
            val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
                override fun onChange(selfChange: Boolean) {
                    trySend(Unit)
                }
            }
            resolver.registerContentObserver(IMAGES, true, observer)
            resolver.registerContentObserver(VIDEOS, true, observer)
            awaitClose { resolver.unregisterContentObserver(observer) }
        }.debounce(CHANGE_DEBOUNCE_MS)
        val whole = merge(flowOf(Unit), changes).conflate().map { load(resolver) }
        return flow {
            emit(load(resolver, HEAD_SAMPLE_COUNT))
            emitAll(whole)
        }.flowOn(Dispatchers.IO)
    }

    private fun query(resolver: ContentResolver, base: Uri, isVideo: Boolean, limit: Int?): List<RecentMediaRow> {
        val projection = listOfNotNull(
            MediaStore.MediaColumns._ID,
            MediaStore.MediaColumns.DATE_ADDED,
            MediaStore.MediaColumns.WIDTH,
            MediaStore.MediaColumns.HEIGHT,
            MediaStore.MediaColumns.BUCKET_DISPLAY_NAME,
            MediaStore.Video.VideoColumns.DURATION.takeIf { isVideo },
            MediaStore.MediaColumns.IS_FAVORITE.takeIf { Build.VERSION.SDK_INT >= Build.VERSION_CODES.R },
        ).toTypedArray()
        val args = Bundle().apply {
            putStringArray(ContentResolver.QUERY_ARG_SORT_COLUMNS, arrayOf(MediaStore.MediaColumns.DATE_ADDED))
            putInt(ContentResolver.QUERY_ARG_SORT_DIRECTION, ContentResolver.QUERY_SORT_DIRECTION_DESCENDING)
            if (limit != null) putInt(ContentResolver.QUERY_ARG_LIMIT, limit)
        }
        return runCatching { resolver.query(base, projection, args, null)?.use { it.rows(isVideo) } }.getOrNull().orEmpty()
    }

    private fun Cursor.rows(isVideo: Boolean): List<RecentMediaRow> {
        val id = getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
        val date = getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_ADDED)
        val width = getColumnIndexOrThrow(MediaStore.MediaColumns.WIDTH)
        val height = getColumnIndexOrThrow(MediaStore.MediaColumns.HEIGHT)
        val album = getColumnIndex(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME)
        val duration = getColumnIndex(MediaStore.Video.VideoColumns.DURATION)
        val favorite = getColumnIndex(MediaStore.MediaColumns.IS_FAVORITE)
        val names = HashMap<String, String>()
        return buildList {
            while (moveToNext()) {
                add(
                    RecentMediaRow(
                        rowId = getLong(id),
                        isVideo = isVideo,
                        dateAdded = getLong(date),
                        durationMs = if (isVideo && duration >= 0) getLong(duration) else 0L,
                        width = getInt(width),
                        height = getInt(height),
                        isFavorite = favorite >= 0 && getInt(favorite) == 1,
                        album = if (album >= 0) getString(album)?.let { names.getOrPut(it) { it } } else null,
                    ),
                )
            }
        }
    }
}

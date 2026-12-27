package me.meeshy.sdk.media

import android.content.Context
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import me.meeshy.core.crypto.primitives.StreamingSeal
import me.meeshy.core.database.dao.MediaBlobDao
import me.meeshy.core.database.entity.MediaBlobEntity
import me.meeshy.sdk.session.AccountClosedException
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.AccountTicket
import me.meeshy.sdk.session.PerAccountCache
import timber.log.Timber
import java.io.File
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Durable store for the octets of queued media uploads (ARCHITECTURE.md §5; ADR-006) — the producer half of the
 * durable upload→publish chain.
 *
 * The shared outbox carries a `String` payload, so an `UPLOAD_MEDIA` row keeps its octets here, keyed by that row's
 * `cmid`. The `MEDIA`-lane sender reads the blob back, uploads it, and [remove]s it once delivered — so a media
 * attachment queued **fully offline** survives process death and uploads when connectivity returns.
 *
 * **The octets live in a sealed file, never in the row** (#13551, [MediaBlobFiles]): the row keeps the name, the
 * type and an EMPTY `bytes` column, and [get] hands back an item that STREAMS from the file, whatever its size. A row
 * written before (its `bytes` column filled) is still delivered as it is — the stores of an updated app keep working.
 * The file is written BEFORE the row, so a row never exists without its octets.
 *
 * A stateless building block: it persists and returns exactly the [MediaUploadItem] the uploader consumes. The
 * "when to enqueue / when to upload" decisions belong to the product layer, not here.
 */
@Singleton
class MediaBlobStore internal constructor(
    private val mediaBlobDao: MediaBlobDao,
    private val files: MediaBlobFiles,
    private val io: CoroutineDispatcher = Dispatchers.IO,
    private val fence: AccountFence? = null,
) : PerAccountCache {

    @Inject
    constructor(mediaBlobDao: MediaBlobDao, @ApplicationContext context: Context, fence: AccountFence) :
        this(mediaBlobDao, MediaBlobFiles(File(context.noBackupFilesDir, DIRECTORY)) { keystoreSeal(context) }, Dispatchers.IO, fence)

    /**
     * Persists [item]'s octets under [cmid] for the account of [ticket] (the account the user acted under, taken when
     * the write began), replacing any previous blob for it. The sealed file is bound to that account; its row is only
     * written while that account is still signed in (#13555) — otherwise the file just written leaves the disk and
     * [AccountClosedException] is thrown: a blob never outlives, nor changes, its account.
     */
    suspend fun put(cmid: String, item: MediaUploadItem): Unit = put(cmid, item, currentTicket())

    suspend fun put(cmid: String, item: MediaUploadItem, ticket: AccountTicket?) {
        try {
            withContext(io) { files.write(cmid, item.source, ticket?.ownerId, item.memoryOnly) }
        } catch (failure: Exception) {
            if (failure is CancellationException || ticket == null || fence?.isCurrent(ticket) != false) throw failure
            withContext(NonCancellable + io) { files.delete(cmid) }
            throw AccountClosedException()
        }
        val row = MediaBlobEntity(cmid = cmid, bytes = EMPTY, fileName = item.fileName, mimeType = item.mimeType, createdAt = now())
        if (fence == null || ticket == null) {
            mediaBlobDao.upsert(row)
            return
        }
        fence.commit(ticket) { mediaBlobDao.upsert(row) } ?: run {
            withContext(NonCancellable + io) { files.delete(cmid) }
            throw AccountClosedException()
        }
    }

    /**
     * The stored upload for [cmid] as [ownerId]'s account queued it, or `null` when no blob is held for it, its sealed
     * file no longer opens, or it was queued by another account.
     */
    suspend fun get(cmid: String, ownerId: String? = currentOwner()): MediaUploadItem? {
        val row = mediaBlobDao.meta(cmid) ?: return null
        val held = withContext(io) { files.held(cmid, ownerId) }
            ?: legacySource(cmid)?.let { MediaBlobFiles.Held(it, memoryOnly = false) }
            ?: return null
        return MediaUploadItem(source = held.source, fileName = row.fileName, mimeType = row.mimeType, memoryOnly = held.memoryOnly)
    }

    /** A row written before the sealed files still holds its octets in the BLOB: streamed in slices, never read whole. */
    private suspend fun legacySource(cmid: String): MediaUploadSource? {
        val length = mediaBlobDao.legacyLength(cmid)?.takeIf { it > 0 } ?: return null
        return LegacyBlobSource(mediaBlobDao, cmid, length)
    }

    /**
     * Moves every legacy BLOB to a sealed file and empties the column (#14710). A row whose upload no longer exists
     * ([ownerOf] answers `null`) is dropped. Returns how many were converted; a failure leaves that row as it was.
     */
    internal suspend fun migrateLegacy(ownerOf: suspend (String) -> OwnerLookup): Int {
        var converted = 0
        for (cmid in mediaBlobDao.legacyCmids()) {
            val owner = when (val lookup = ownerOf(cmid)) {
                OwnerLookup.Gone -> { mediaBlobDao.delete(cmid); continue }
                is OwnerLookup.Owned -> lookup.ownerId
            }
            val length = mediaBlobDao.legacyLength(cmid)?.takeIf { it > 0 } ?: continue
            val done = runCatching {
                withContext(io) {
                    if (!files.exists(cmid)) files.write(cmid, LegacyBlobSource(mediaBlobDao, cmid, length), owner)
                }
                mediaBlobDao.clearBytes(cmid)
            }
            if (done.isSuccess) converted++ else done.exceptionOrNull()?.let { if (it is CancellationException) throw it }
        }
        return converted
    }

    internal sealed interface OwnerLookup {
        data object Gone : OwnerLookup
        data class Owned(val ownerId: String?) : OwnerLookup
    }

    /** The `cmid`s of blob rows written before [before]. */
    internal suspend fun heldBefore(before: Long): List<String> = mediaBlobDao.cmidsOlderThan(before)

    /**
     * Whether [cmid]'s octets can still be SENT (#13554): a row is held AND its sealed file exists and opens under the
     * current key for the signed-in account. A file sealed under a key kept in memory only (Keystore unusable) no longer
     * opens after a restart: it reads as gone, never as present. Reads one segment, never the media.
     */
    suspend fun has(cmid: String): Boolean = get(cmid) != null

    /** Whether [cmid]'s octets are a piece taken out of the Kernel (#24584): reads the sealed mark, never the media. */
    suspend fun isFromKernel(cmid: String, ownerId: String?): Boolean = get(cmid, ownerId)?.memoryOnly == true

    /** The account a write begun now belongs to (#13555) — `null` when this store is not fenced. */
    fun ticket(): AccountTicket? = fence?.ticket()

    /** The ticket of the work running here, taken at the gesture when one was installed (#13558). */
    suspend fun currentTicket(): AccountTicket? = fence?.currentTicket()

    /** The boot sweep (#13555): sealed files no row names, and half-written ones, left by a process that died before [before]. */
    suspend fun sweepOrphans(before: Long) {
        val held = mediaBlobDao.cmids().toSet()
        withContext(io) { files.sweep(held, before) }
    }

    /** Drops the blob for [cmid] (delivered, or its chain abandoned). No-op if absent. */
    suspend fun remove(cmid: String) {
        mediaBlobDao.delete(cmid)
        withContext(io) { files.delete(cmid) }
    }

    /** The account boundary: every sealed file leaves with the rows `clearAllTables` drops. */
    override suspend fun clear() {
        withContext(io) { files.clear() }
    }

    private class LegacyBlobSource(
        private val dao: MediaBlobDao,
        private val cmid: String,
        override val size: Long,
    ) : MediaUploadSource {
        override fun open(offset: Long): java.io.InputStream {
            require(offset in 0..size) { "offset $offset outside 0..$size" }
            return object : java.io.InputStream() {
                private var position = offset
                private var chunk = ByteArray(0)
                private var index = 0

                override fun read(): Int {
                    if (!fill()) return -1
                    return chunk[index++].toInt() and 0xFF
                }

                override fun read(b: ByteArray, off: Int, len: Int): Int {
                    if (len == 0) return 0
                    if (!fill()) return -1
                    val n = minOf(len, chunk.size - index)
                    chunk.copyInto(b, off, index, index + n)
                    index += n
                    return n
                }

                private fun fill(): Boolean {
                    if (index < chunk.size) return true
                    if (position >= size) return false
                    val next = kotlinx.coroutines.runBlocking { dao.legacySlice(cmid, position + 1, SLICE_BYTES) } ?: return false
                    if (next.isEmpty()) return false
                    chunk = next
                    index = 0
                    position += next.size
                    return true
                }
            }
        }
    }

    private fun now(): Long = System.currentTimeMillis()

    private fun currentOwner(): String? = ticket()?.ownerId

    internal companion object {
        const val DIRECTORY = "media-outbox"
        private const val SLICE_BYTES = 1L * 1024 * 1024
        private val EMPTY = ByteArray(0)

        /**
         * The Keystore-held key; without a usable Keystore, a key held in memory only — what it seals is lost with the
         * process (the upload then reads as gone), never written in the clear.
         */
        fun keystoreSeal(context: Context): StreamingSeal = runCatching {
            StreamingSeal.androidKeystore(context, "media_outbox_keyset", "meeshy_media_outbox_keys", "meeshy_media_outbox_master")
        }.getOrElse { failure ->
            Timber.w(failure, "Media outbox: Keystore unusable, queued uploads will not survive the process")
            StreamingSeal.ephemeral()
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface MediaBlobStoreTeardownModule {
    @Binds
    @IntoSet
    fun mediaBlobStoreTeardown(store: MediaBlobStore): PerAccountCache
}

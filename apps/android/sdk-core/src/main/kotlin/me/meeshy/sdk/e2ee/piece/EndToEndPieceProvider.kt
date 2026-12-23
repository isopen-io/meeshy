package me.meeshy.sdk.e2ee.piece

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.CancellationSignal
import android.os.Handler
import android.os.HandlerThread
import android.os.ParcelFileDescriptor
import android.os.ProxyFileDescriptorCallback
import android.os.storage.StorageManager
import android.provider.OpenableColumns
import android.system.ErrnoException
import android.system.OsConstants
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.components.SingletonComponent
import java.io.FileNotFoundException
import java.io.IOException
import me.meeshy.core.e2ee.attachment.E2eeAttachmentReader

/**
 * **Le clair d'une pièce e2ee, servi depuis la mémoire** (#13047) : l'image, le lecteur média, le moteur PDF et les
 * visionneuses de texte lisent une adresse `content://` de Meeshy, et chaque lecture déchiffre ce qu'elle demande. Le
 * descripteur est un relais positionnable ([StorageManager.openProxyFileDescriptor]) : le clair ne touche jamais le disque.
 *
 * Privé à l'application (`exported=false`, aucune permission d'adresse) : aucune autre application ne lit ces adresses,
 * même si l'une lui parvenait.
 */
public class EndToEndPieceProvider : ContentProvider() {

    @EntryPoint
    @InstallIn(SingletonComponent::class)
    internal interface Access {
        fun pieces(): EndToEndPieceStore
    }

    private val store: EndToEndPieceStore by lazy {
        EntryPointAccessors.fromApplication(requireNotNull(context).applicationContext, Access::class.java).pieces()
    }

    private val reads: Handler by lazy { Handler(HandlerThread("e2ee-pieces").apply { start() }.looper) }

    override fun onCreate(): Boolean = true

    override fun getType(uri: Uri): String? = uri.lastPathSegment?.let(store::facts)?.contentType

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor = openFile(uri, mode, null)

    override fun openFile(uri: Uri, mode: String, signal: CancellationSignal?): ParcelFileDescriptor {
        if (mode != "r") throw FileNotFoundException("read only")
        val token = uri.lastPathSegment ?: throw FileNotFoundException("no piece")
        val reader = try {
            store.open(token) { call -> signal?.setOnCancelListener { call.cancel() } }
        } catch (missing: FileNotFoundException) {
            throw missing
        } catch (failure: Exception) {
            throw FileNotFoundException("sealed piece unavailable: ${failure.javaClass.simpleName}")
        }
        return try {
            requireNotNull(context).getSystemService(StorageManager::class.java)
                .openProxyFileDescriptor(ParcelFileDescriptor.MODE_READ_ONLY, PieceDescriptor(reader), reads)
        } catch (failure: IOException) {
            reader.close()
            throw FileNotFoundException("no descriptor: ${failure.javaClass.simpleName}")
        }
    }

    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor? {
        val facts = uri.lastPathSegment?.let(store::facts) ?: return null
        val columns = (projection ?: arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE))
            .filter { it == OpenableColumns.DISPLAY_NAME || it == OpenableColumns.SIZE }.toTypedArray()
        return MatrixCursor(columns, 1).apply {
            addRow(columns.map { if (it == OpenableColumns.SIZE) facts.size else facts.fileName })
        }
    }

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null

    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = 0

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0

    private class PieceDescriptor(private val reader: E2eeAttachmentReader) : ProxyFileDescriptorCallback() {
        override fun onGetSize(): Long = reader.size

        override fun onRead(offset: Long, size: Int, data: ByteArray): Int = try {
            reader.read(offset, data, 0, minOf(size, data.size))
        } catch (_: Exception) {
            throw ErrnoException("onRead", OsConstants.EIO)
        }

        override fun onRelease() = reader.close()
    }
}

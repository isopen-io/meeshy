package me.meeshy.app.kernel

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color as AndroidColor
import android.graphics.pdf.PdfRenderer
import android.os.Handler
import android.os.HandlerThread
import android.os.ParcelFileDescriptor
import android.os.ProxyFileDescriptorCallback
import android.os.storage.StorageManager
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.screen.KernelMemoryWindow
import me.meeshy.core.kernel.screen.KernelPageSize
import me.meeshy.ui.theme.MeeshySpacing

private const val MAX_PAGE_EDGE = 2_048
private const val A4_RATIO = 595f / 842f

/**
 * Un document PDF du coffre, lu depuis la mémoire (#23873) : le système exige un descripteur, celui-ci rend le clair à la
 * demande sans fichier derrière lui. Une page se dessine à la fois ; fermé pendant un dessin, il se libère à sa fin.
 */
internal class KernelMemoryDocument private constructor(
    private val renderer: PdfRenderer,
    private val thread: HandlerThread,
) : AutoCloseable {
    val pageCount: Int = renderer.pageCount

    private val turns = Mutex()
    private val gate = Any()
    private var isDrawing = false
    private var isClosed = false

    suspend fun page(index: Int, width: Int): Bitmap? {
        val drawn = AtomicReference<Bitmap?>(null)
        return try {
            turns.withLock { withContext(Dispatchers.IO) { draw(index, width).also(drawn::set) } }
        } catch (cancelled: CancellationException) {
            drawn.get()?.eraseIfMutable()
            throw cancelled
        }
    }

    override fun close() {
        val idle = synchronized(gate) {
            if (isClosed) return
            isClosed = true
            !isDrawing
        }
        if (idle) dispose()
    }

    private fun draw(index: Int, width: Int): Bitmap? {
        synchronized(gate) {
            if (isClosed) return null
            isDrawing = true
        }
        return try {
            renderer.openPage(index).use { page ->
                KernelPageSize.of(page.width, page.height, width, MAX_PAGE_EDGE)?.let { size ->
                    Bitmap.createBitmap(size.width, size.height, Bitmap.Config.ARGB_8888).also {
                        it.eraseColor(AndroidColor.WHITE)
                        page.render(it, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                    }
                }
            }
        } catch (_: Exception) {
            null
        } finally {
            val last = synchronized(gate) {
                isDrawing = false
                isClosed
            }
            if (last) dispose()
        }
    }

    private fun dispose() {
        try {
            renderer.close()
        } finally {
            thread.quitSafely()
        }
    }

    companion object {
        /** `null` : illisible, ou protégé par un mot de passe. */
        fun open(context: Context, plain: ByteArray): KernelMemoryDocument? {
            val thread = HandlerThread("kernel-document").apply { start() }
            var descriptor: ParcelFileDescriptor? = null
            return try {
                val opened = context.getSystemService(StorageManager::class.java)
                    .openProxyFileDescriptor(ParcelFileDescriptor.MODE_READ_ONLY, KernelMemoryDescriptor(plain), Handler(thread.looper))
                descriptor = opened
                KernelMemoryDocument(PdfRenderer(opened), thread)
            } catch (_: Exception) {
                descriptor?.close()
                thread.quitSafely()
                null
            }
        }
    }
}

private class KernelMemoryDescriptor(private val plain: ByteArray) : ProxyFileDescriptorCallback() {
    override fun onGetSize(): Long = plain.size.toLong()
    override fun onRead(offset: Long, size: Int, data: ByteArray): Int = KernelMemoryWindow.copy(plain, offset, data, 0, size)
    override fun onRelease() = Unit
}

/** Les pages l'une sous l'autre, dessinées à l'approche et effacées dès qu'elles sortent. */
@Composable
internal fun KernelDocumentPages(document: KernelMemoryDocument) {
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val width = with(LocalDensity.current) { maxWidth.roundToPx() }
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(top = 72.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        ) {
            items(document.pageCount) { index -> DocumentPage(document, index, width) }
        }
    }
}

@Composable
private fun DocumentPage(document: KernelMemoryDocument, index: Int, width: Int) {
    var page by remember(document, index, width) { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(document, index, width) { page = document.page(index, width) }
    DisposableEffect(document, index, width) { onDispose { page?.eraseIfMutable() } }
    val shown = page
    if (shown == null) {
        Box(Modifier.fillMaxWidth().aspectRatio(A4_RATIO))
    } else {
        Image(bitmap = shown.asImageBitmap(), contentDescription = null, contentScale = ContentScale.FillWidth, modifier = Modifier.fillMaxWidth())
    }
}

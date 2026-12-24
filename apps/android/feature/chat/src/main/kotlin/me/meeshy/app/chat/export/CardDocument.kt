package me.meeshy.app.chat.export

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.text.StaticLayout
import android.text.TextPaint
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import java.io.File
import java.io.IOException
import java.util.Locale
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.withContext
import me.meeshy.app.chat.fileviewer.PdfPages
import me.meeshy.sdk.model.fileviewer.BoundedTextReader
import me.meeshy.ui.component.media.MediaFileExporter

/** Le document dont une carte peint la première page (#26305), sans autre application. Miroir iOS : `MessageCardDocument`. */
enum class CardDocumentKind {
    PDF,
    TEXT,
    ;

    companion object {
        /** Une page A4 debout, tant que le document n'a pas dit la sienne. */
        const val PAGE_ASPECT = 210.0 / 297.0

        /** Du texte dont les octets bruts ne disent rien à un lecteur : une carte de visite, un RTF. */
        private val UNREADABLE = setOf("text/vcard", "text/x-vcard", "text/directory", "text/rtf")
        private val WRITTEN = setOf("application/json", "application/xml")

        /** `null` : Word, tableur, archive ou type inconnu — ils se transfèrent, ils ne s'imagent pas. */
        fun of(mimeType: String?): CardDocumentKind? {
            val type = mimeType.orEmpty().substringBefore(';').trim().lowercase(Locale.ROOT)
            return when {
                type == "application/pdf" -> PDF
                type in UNREADABLE -> null
                type in WRITTEN || type.startsWith("text/") -> TEXT
                else -> null
            }
        }
    }
}

/**
 * La première page d'un document, peinte dans l'application. Le clair d'un document chiffré ouvert ici se lit à son adresse
 * `content://`, en mémoire : rien n'en est écrit. Un document servi en clair passe par un fichier provisoire, effacé aussitôt lu.
 */
internal object CardDocumentPage {
    private const val WIDTH = 1080
    private const val MARGIN = 72
    private const val TEXT_SIZE = 26f
    private const val MAX_TEXT_BYTES = 16 * 1024

    suspend fun picture(context: Context, url: String, kind: CardDocumentKind): Bitmap? {
        val uri = Uri.parse(url)
        if (uri.scheme == "content" || uri.scheme == "file") return page(context, uri, kind)
        val copy = File(CardMediaFiles.root(context.cacheDir), "${UUID.randomUUID()}.page")
        return try {
            if (download(url, copy)) page(context, Uri.fromFile(copy), kind) else null
        } finally {
            copy.delete()
        }
    }

    @OptIn(UnstableApi::class)
    private suspend fun download(url: String, target: File): Boolean = try {
        runInterruptible(Dispatchers.IO) { MediaFileExporter(DefaultHttpDataSource.Factory()).export(url, target) > 0 }
    } catch (_: IOException) {
        false
    }

    private suspend fun page(context: Context, uri: Uri, kind: CardDocumentKind): Bitmap? = when (kind) {
        CardDocumentKind.PDF -> PdfPages.open(context, uri)?.let { pages ->
            try {
                pages.render(0, WIDTH)
            } finally {
                pages.close()
            }
        }
        CardDocumentKind.TEXT -> withContext(Dispatchers.IO) {
            runCatching {
                context.contentResolver.openInputStream(uri)?.use { BoundedTextReader.read(it, MAX_TEXT_BYTES) }
            }.getOrNull()?.takeIf { !it.isBinary && it.text.isNotBlank() }?.let { sheet(it.text) }
        }
    }

    internal fun sheet(text: String): Bitmap {
        val height = (WIDTH / CardDocumentKind.PAGE_ASPECT).toInt()
        val paint = TextPaint(TextPaint.ANTI_ALIAS_FLAG).apply {
            color = Color.BLACK
            textSize = TEXT_SIZE
            typeface = Typeface.MONOSPACE
        }
        val layout = StaticLayout.Builder.obtain(text, 0, text.length, paint, WIDTH - 2 * MARGIN).build()
        return Bitmap.createBitmap(WIDTH, height, Bitmap.Config.ARGB_8888).also { page ->
            val canvas = Canvas(page)
            canvas.drawColor(Color.WHITE)
            canvas.clipRect(MARGIN, MARGIN, WIDTH - MARGIN, height - MARGIN)
            canvas.translate(MARGIN.toFloat(), MARGIN.toFloat())
            layout.draw(canvas)
        }
    }
}

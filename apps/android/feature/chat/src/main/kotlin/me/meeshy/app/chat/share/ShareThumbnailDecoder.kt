package me.meeshy.app.chat.share

import android.content.ContentResolver
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.util.Size
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import me.meeshy.sdk.model.share.ShareMedia
import me.meeshy.sdk.model.share.SharePieceKind
import me.meeshy.ui.component.media.ComposerVideoFrame
import me.meeshy.ui.component.media.composerVideoFrameBitmap

/** Rend la vignette d'une pièce entrante, réduite à [maxPixels] ; nul = la tuile garde son glyphe. */
internal typealias ShareThumbnailLoader = suspend (media: ShareMedia, maxPixels: Int) -> ImageBitmap?

/**
 * **Les vignettes sont décodées RÉDUITES, hors du fil principal** (iOS `ShareIncomingThumbnail`) : une photo
 * de 48 Mpx décodée entière crèverait à elle seule le plafond mémoire d'un partage de cent pièces.
 * `inSampleSize` réduit pendant le décodage ; un fichier illisible rend `null`.
 */
internal object ShareThumbnailDecoder {

    /** [address] : la copie du cache, ou l'adresse que l'autre app a remise — la vignette n'attend pas la copie (#26812). */
    suspend fun load(context: Context, address: Uri, kind: SharePieceKind, maxPixels: Int): ImageBitmap? = when (kind) {
        SharePieceKind.IMAGE -> withContext(Dispatchers.IO) {
            heldByProvider(context.contentResolver, address, maxPixels) ?: downsampledImage(context.contentResolver, address, maxPixels)
        }
        SharePieceKind.VIDEO ->
            withContext(Dispatchers.IO) { heldByProvider(context.contentResolver, address, maxPixels) }
                ?: composerVideoFrameBitmap(context, ComposerVideoFrame(address.toString()))
        SharePieceKind.AUDIO, SharePieceKind.FILE -> null
    }?.asImageBitmap()

    /** Celle que la photothèque tient déjà : ni la photo ni la vidéo entière ne se lisent. */
    private fun heldByProvider(resolver: ContentResolver, address: Uri, maxPixels: Int): Bitmap? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || address.scheme != ContentResolver.SCHEME_CONTENT) return null
        return runCatching { resolver.loadThumbnail(address, Size(maxPixels, maxPixels), null) }.getOrNull()
    }

    private fun downsampledImage(resolver: ContentResolver, address: Uri, maxPixels: Int): Bitmap? = runCatching {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(address)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        val options = BitmapFactory.Options().apply { inSampleSize = sampleSize(bounds.outWidth, bounds.outHeight, maxPixels) }
        val decoded = resolver.openInputStream(address)?.use { BitmapFactory.decodeStream(it, null, options) } ?: return null
        upright(decoded, orientationOf(resolver, address))
    }.getOrNull()

    /** `BitmapFactory` ignore l'EXIF : une prise de l'objectif arriverait couchée. */
    private fun upright(bitmap: Bitmap, orientation: Int): Bitmap {
        val matrix = Matrix().apply {
            when (orientation) {
                ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> postScale(-1f, 1f)
                ExifInterface.ORIENTATION_ROTATE_180 -> postRotate(180f)
                ExifInterface.ORIENTATION_FLIP_VERTICAL -> postScale(1f, -1f)
                ExifInterface.ORIENTATION_TRANSPOSE -> { postRotate(90f); postScale(-1f, 1f) }
                ExifInterface.ORIENTATION_ROTATE_90 -> postRotate(90f)
                ExifInterface.ORIENTATION_TRANSVERSE -> { postRotate(270f); postScale(-1f, 1f) }
                ExifInterface.ORIENTATION_ROTATE_270 -> postRotate(270f)
            }
        }
        return if (matrix.isIdentity) bitmap else Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
    }

    private fun orientationOf(resolver: ContentResolver, address: Uri): Int = runCatching {
        resolver.openInputStream(address)?.use { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) }
    }.getOrNull() ?: ExifInterface.ORIENTATION_NORMAL

    /** La plus grande puissance de deux qui garde le côté le plus long au moins égal à [maxPixels]. */
    internal fun sampleSize(width: Int, height: Int, maxPixels: Int): Int {
        var sample = 1
        val longest = maxOf(width, height)
        while (longest / (sample * 2) >= maxPixels) sample *= 2
        return sample
    }
}

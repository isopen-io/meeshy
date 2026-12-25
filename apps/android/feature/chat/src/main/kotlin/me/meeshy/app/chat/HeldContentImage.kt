package me.meeshy.app.chat

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import me.meeshy.sdk.model.composer.HeldContent

private const val THUMBNAIL_EDGE = 512
private const val PREVIEW_EDGE = 2_048

/** La vignette d'une pièce tenue en mémoire (#23875) : décodée ici, jamais par le cache d'images, et effacée avec sa tuile. */
@Composable
internal fun rememberHeldThumbnail(held: HeldContent?): ImageBitmap? = rememberErasable(held, THUMBNAIL_EDGE) { it.thumbnail }

/** L'image entière d'une pièce tenue en mémoire, pour son aperçu plein écran. */
@Composable
internal fun rememberHeldPicture(held: HeldContent): ImageBitmap? = rememberErasable(held, PREVIEW_EDGE) { it.bytes }

@Composable
private fun rememberErasable(held: HeldContent?, maxEdge: Int, content: (HeldContent) -> ByteArray?): ImageBitmap? {
    var image by remember(held) { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(held) {
        val bytes = held?.let(content) ?: return@LaunchedEffect
        image = withContext(Dispatchers.Default) { decodeMutable(bytes, maxEdge) }?.asImageBitmap()
    }
    DisposableEffect(held) { onDispose { image?.asAndroidBitmap()?.erase() } }
    return image
}

private fun Bitmap.erase() {
    if (isMutable && !isRecycled) eraseColor(android.graphics.Color.TRANSPARENT)
}

private fun decodeMutable(bytes: ByteArray, maxEdge: Int): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / sample > maxEdge) sample *= 2
    val options = BitmapFactory.Options().apply {
        inSampleSize = sample
        inMutable = true
    }
    return runCatching { BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) }.getOrNull()
}

package me.meeshy.app.kernel

import android.graphics.Bitmap
import android.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.runBlocking
import me.meeshy.core.kernel.KernelManifest
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelItemRow
import me.meeshy.core.kernel.vault.KernelEntry
import me.meeshy.core.kernel.vault.KernelLibraryState

/*
 * Des éléments du coffre qui portent une VRAIE vignette (un PNG rouge), pour lire après coup si ses pixels ont été
 * effacés — sous `@GraphicsMode(NATIVE)`, seul mode où Robolectric décode et peint un bitmap.
 */

private const val PIXELS = 8

internal fun redPng(): ByteArray {
    val bitmap = Bitmap.createBitmap(PIXELS, PIXELS, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED) }
    return ByteArrayOutputStream().use { out ->
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
        out.toByteArray()
    }
}

internal fun thumbnailEntry(id: String, category: KernelCategory, thumbnail: ByteArray? = redPng()) = KernelEntry(
    id = id,
    row = KernelItemRow(
        id = id, clientItemId = "client-$id", category = category, cipherSize = 1, partCount = 1,
        encryptedManifest = "manifest", wrappedDek = "dek", createdAt = "2026-12-18T10:00:00Z",
    ),
    manifest = KernelManifest(name = "$id.png", mimeType = "image/png", plainSize = 1, thumbnail = thumbnail),
)

internal fun thumbnailLibrary(vararg entries: KernelEntry, listing: Set<KernelCategory> = emptySet()) =
    KernelLibraryState(entries = entries.groupBy { it.row.category }, listing = listing)

/** Les vignettes chargées, et le bitmap que chacune tient — pour lire ses pixels après coup. */
internal fun KernelThumbnails.loadedBitmaps(vararg entries: KernelEntry): Map<String, Bitmap> = runBlocking {
    entries.associate { entry ->
        entry.id to requireNotNull(load(entry)) { "vignette ${entry.id} non décodée" }.asAndroidBitmap()
    }
}

internal fun Bitmap.isErased(): Boolean = getPixel(0, 0) == Color.TRANSPARENT && getPixel(PIXELS - 1, PIXELS - 1) == Color.TRANSPARENT

internal fun Bitmap.isIntact(): Boolean = getPixel(0, 0) == Color.RED

package me.meeshy.sdk.media

import android.graphics.Bitmap
import java.io.File
import me.meeshy.sdk.media.scene.SequentialSceneVideoFrames

/**
 * Les images d'un fichier vidéo, lues dans l'ordre par un seul décodeur (`MediaCodec`, repli `MediaMetadataRetriever`) et
 * réduites à [maxLongSide] pixels. Chaque image appartient à qui la demande. Un appel à la fois, hors du fil principal.
 */
public class ClipVideoFrames(maxLongSide: Int) : AutoCloseable {
    private val frames = SequentialSceneVideoFrames.onDevice(maxLongSide)

    public fun frameAt(file: File, atMillis: Long): Bitmap? = frames.frameAt(file, atMillis)

    override fun close(): Unit = frames.close()
}

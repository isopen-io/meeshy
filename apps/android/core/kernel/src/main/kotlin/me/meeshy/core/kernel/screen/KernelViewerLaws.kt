package me.meeshy.core.kernel.screen

import kotlin.math.roundToInt

/** Ce que la visionneuse du Kernel ouvre (N10, miroir de `KernelContentView` d'iOS) ; [NONE] dit qu'il n'a pas d'aperçu. */
public enum class KernelViewerKind {
    PICTURE, TEXT, VIDEO, SOUND, DOCUMENT, NONE;

    public companion object {
        public fun of(mimeType: String): KernelViewerKind {
            val mime = mimeType.lowercase()
            return when {
                mime.startsWith("image/") -> PICTURE
                mime.startsWith("text/") -> TEXT
                mime.startsWith("video/") -> VIDEO
                mime.startsWith("audio/") -> SOUND
                mime == "application/pdf" -> DOCUMENT
                else -> NONE
            }
        }
    }
}

/** Le clair lu par fenêtres depuis la mémoire : le lecteur du système n'a besoin d'aucun fichier (#23873). */
public object KernelMemoryWindow {
    /** Copie au plus [size] octets de [plain] depuis [position] ; rend combien, `0` passé la fin. */
    public fun copy(plain: ByteArray, position: Long, into: ByteArray, offset: Int, size: Int): Int {
        if (position < 0 || position >= plain.size) return 0
        val count = minOf(size, plain.size - position.toInt(), into.size - offset)
        if (count <= 0) return 0
        plain.copyInto(into, offset, position.toInt(), position.toInt() + count)
        return count
    }
}

/** La taille à laquelle une page se dessine : la largeur demandée, sans qu'un côté dépasse le plafond. */
public data class KernelPageSize(val width: Int, val height: Int) {
    public companion object {
        public fun of(pageWidth: Int, pageHeight: Int, width: Int, maxEdge: Int): KernelPageSize? {
            if (pageWidth <= 0 || pageHeight <= 0 || width <= 0) return null
            val scale = minOf(width.toDouble() / pageWidth, maxEdge.toDouble() / pageWidth, maxEdge.toDouble() / pageHeight)
            return KernelPageSize((pageWidth * scale).roundToInt().coerceAtLeast(1), (pageHeight * scale).roundToInt().coerceAtLeast(1))
        }
    }
}

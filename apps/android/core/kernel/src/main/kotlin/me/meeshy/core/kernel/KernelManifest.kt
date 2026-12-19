package me.meeshy.core.kernel

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import java.util.Base64

/**
 * Ce que le serveur ne voit jamais : le nom, le type, les dimensions, la durée, la vignette. Scellé sous la DEK
 * de l'élément. Sa forme JSON est celle que `JSONEncoder()` de Swift écrit pour `KernelManifest` : `addedAt` en
 * SECONDES depuis le 2001-01-01, `thumbnail` en base64 STANDARD, les valeurs absentes omises — un élément ajouté
 * sur un iPhone s'ouvre ici, et l'inverse.
 */
public data class KernelManifest(
    val name: String,
    val mimeType: String,
    val plainSize: Long,
    val width: Int? = null,
    val height: Int? = null,
    val durationMs: Long? = null,
    /** Vignette JPEG (≤ 256 px) — absente pour un document sans aperçu. */
    val thumbnail: ByteArray? = null,
    val addedAtEpochMillis: Long = System.currentTimeMillis(),
    /** D'où vient l'élément (pellicule, fichiers, conversation, composer), pour le journal de l'utilisateur. */
    val source: String? = null,
) {
    override fun equals(other: Any?): Boolean = other is KernelManifest && wire(this) == wire(other)

    override fun hashCode(): Int = wire(this).hashCode()

    override fun toString(): String = "KernelManifest(mimeType=$mimeType, plainSize=$plainSize)"

    @Serializable
    private data class Wire(
        val name: String,
        val mimeType: String,
        val plainSize: Long,
        val width: Int? = null,
        val height: Int? = null,
        val durationMs: Long? = null,
        val thumbnail: String? = null,
        @SerialName("addedAt") val addedAtSinceReferenceDate: Double,
        val source: String? = null,
    )

    public companion object {
        /** 2001-01-01T00:00:00Z, l'origine des dates de Foundation. */
        private const val REFERENCE_DATE_EPOCH_SECONDS = 978_307_200L
        private val json = Json {
            ignoreUnknownKeys = true
            explicitNulls = false
        }

        public fun encodeToJson(manifest: KernelManifest): String = json.encodeToString(Wire.serializer(), wire(manifest))

        /** `null` pour un JSON qui n'est pas un manifeste. */
        public fun decodeFromJson(text: String): KernelManifest? = try {
            val w = json.decodeFromString(Wire.serializer(), text)
            KernelManifest(
                name = w.name,
                mimeType = w.mimeType,
                plainSize = w.plainSize,
                width = w.width,
                height = w.height,
                durationMs = w.durationMs,
                thumbnail = w.thumbnail?.let { runCatching { Base64.getDecoder().decode(it) }.getOrNull() },
                addedAtEpochMillis = Math.round((w.addedAtSinceReferenceDate + REFERENCE_DATE_EPOCH_SECONDS) * 1000),
                source = w.source,
            )
        } catch (_: SerializationException) {
            null
        } catch (_: IllegalArgumentException) {
            null
        }

        private fun wire(m: KernelManifest): Wire = Wire(
            name = m.name,
            mimeType = m.mimeType,
            plainSize = m.plainSize,
            width = m.width,
            height = m.height,
            durationMs = m.durationMs,
            thumbnail = m.thumbnail?.let { Base64.getEncoder().encodeToString(it) },
            addedAtSinceReferenceDate = m.addedAtEpochMillis / 1000.0 - REFERENCE_DATE_EPOCH_SECONDS,
            source = m.source,
        )
    }
}

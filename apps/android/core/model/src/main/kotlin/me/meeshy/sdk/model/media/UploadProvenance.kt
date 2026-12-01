package me.meeshy.sdk.model.media

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import me.meeshy.sdk.model.AudioKind
import me.meeshy.sdk.model.ContentOrigin

/**
 * Ce qu'une pièce DÉCLARE de sa naissance au téléversement (#21177, #21184) : son origine et la nature d'un audio, en
 * `metadata_<i>` sur la route multipart et sous `origin` / `audiokind` en TUS. `capturedInApp` reste posé, vrai exactement
 * pour une capture, pour les passerelles qui ne connaissent que lui.
 */
data class UploadProvenance(val origin: ContentOrigin? = null, val audioKind: AudioKind? = null) {

    val capturedInApp: Boolean get() = origin == ContentOrigin.CAPTURED

    val declaredOrigin: String? get() = origin?.declaredWire

    fun multipartMetadata(): String? {
        val body = buildJsonObject {
            declaredOrigin?.let { put("origin", it) }
            audioKind?.let { put("audioKind", it.wire) }
            if (capturedInApp) put("capturedInApp", true)
        }
        return body.takeIf { it.isNotEmpty() }?.toString()
    }

    companion object {
        val NONE = UploadProvenance()
    }
}

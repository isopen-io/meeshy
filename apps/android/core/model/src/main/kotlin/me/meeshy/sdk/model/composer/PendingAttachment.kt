package me.meeshy.sdk.model.composer

import me.meeshy.sdk.model.AttachmentMessageType
import me.meeshy.sdk.model.AudioKind
import me.meeshy.sdk.model.ContentOrigin
import me.meeshy.sdk.model.media.UploadProvenance

/** Famille d'une pièce en attente, dérivée de son type MIME. */
enum class PendingAttachmentType {
    IMAGE,
    VIDEO,
    AUDIO,
    FILE,
    ;

    companion object {
        fun forMime(mime: String?): PendingAttachmentType = when (AttachmentMessageType.forMime(mime)) {
            AttachmentMessageType.IMAGE -> IMAGE
            AttachmentMessageType.VIDEO -> VIDEO
            AttachmentMessageType.AUDIO -> AUDIO
            else -> FILE
        }
    }
}

/** Cycle de préparation d'une pièce : copie, vignette, puis prête à partir. */
sealed interface PendingAttachmentPhase {
    data object Preparing : PendingAttachmentPhase
    data object Ready : PendingAttachmentPhase
    data class Failed(val reason: String? = null) : PendingAttachmentPhase
}

/**
 * Une pièce choisie mais pas encore envoyée : le plateau du composer ne tient que ces
 * objets, l'envoi n'a lieu qu'au bouton Envoyer. Les chemins sont ceux du dossier de
 * travail de l'app (copie privée du fichier choisi), jamais l'URI source.
 */
data class PendingAttachment(
    val id: String,
    val type: PendingAttachmentType,
    val fileName: String?,
    val localPath: String? = null,
    val thumbnailPath: String? = null,
    val mimeType: String? = null,
    val sizeBytes: Long = 0L,
    val durationMs: Long? = null,
    val width: Int? = null,
    val height: Int? = null,
    val thumbnailColorHex: String? = null,
    val mediaStoreId: String? = null,
    /** L'élément du panneau d'ajout dont elle vient (#23090) : il s'y numérote et s'y retire ; `null` pour toute autre pièce. */
    val sourceKey: String? = null,
    /** La pièce sort de la caméra de l'application : déclaré au téléversement et à la publication. */
    val capturedInApp: Boolean = false,
    /** Comment la pièce est née (#21177) : caméra du fil, photothèque, fichiers, partage ou collage ; `null` = non déclaré. */
    val origin: ContentOrigin? = null,
    /** La nature d'un audio (#21179) ; `null` pour toute autre pièce. */
    val audioKind: AudioKind? = null,
    /** L'appel qu'une messagerie suit (#21180) ; `null` pour toute autre pièce. */
    val voicemailCallId: String? = null,
    val phase: PendingAttachmentPhase = PendingAttachmentPhase.Preparing,
    /** Une pièce du Kernel tient son contenu en mémoire, jamais dans un fichier (#24444) ; `null` pour toute autre pièce. */
    val held: HeldContent? = null,
    /** La part arrivée, de 0 à 1 ; `null` tant qu'on ne sait pas la dire (#23875). */
    val progress: Float? = null,
    /** L'image choisie, montrée pendant qu'elle se copie ; `null` pour ce qui n'est pas une image (#23875). */
    val sourceUri: String? = null,
) {
    val isReady: Boolean get() = phase is PendingAttachmentPhase.Ready

    /** Les fichiers de travail que cette pièce possède et qu'il faudra supprimer. */
    val ownedPaths: List<String> get() = listOfNotNull(localPath, thumbnailPath)

    /** Ce que la pièce déclare au téléversement ; une capture vaut `captured` même posée par l'ancien drapeau. */
    val provenance: UploadProvenance
        get() = UploadProvenance(origin ?: ContentOrigin.CAPTURED.takeIf { capturedInApp }, audioKind, voicemailCallId)
}

package me.meeshy.sdk.model.piece

import me.meeshy.sdk.model.media.MediaUploadProgress
import me.meeshy.sdk.model.media.UploadByteReading

/**
 * Où en est le transfert d'une pièce-fichier de la bulle. [receivedBytes] et [totalBytes] disent « 4,8 / 14,2 Mo » quand
 * l'hôte les connaît ; [percent] reste la seule valeur obligatoire.
 */
sealed interface PieceTransfer {
    /** [percent] est nul tant que la taille totale est inconnue. */
    data class InProgress(val percent: Int?, val receivedBytes: Long? = null, val totalBytes: Long? = null) : PieceTransfer

    data object Failed : PieceTransfer
}

/**
 * Ce que l'anneau d'une pièce dit d'un transfert en vol : le pourcentage entier (nul tant que la taille totale est
 * inconnue : l'anneau balaie), les octets faits et le total quand on les connaît, et le sens ([isUpload]).
 */
data class PieceTransferReading(
    val percent: Int?,
    val doneBytes: Long?,
    val totalBytes: Long?,
    val isUpload: Boolean,
)

/**
 * **Le badge d'une pièce dans la bulle** (miroir de `DownloadBadgeView`, iOS : à télécharger → progression → prêt, et
 * l'ENVOI sur la pièce même : [Uploading]). Une seule loi pure pour les deux sens et pour tous les genres de pièce
 * (image, vidéo, vocal, fichier) : la rangée, son accessibilité et ses animations la lisent.
 *
 * Fail-closed : une pièce scellée (chiffrée de bout en bout) ne propose JAMAIS de téléchargement, quoi que
 * disent l'adresse ou le transfert.
 */
sealed interface PieceBadge {
    /** Chiffrée de bout en bout : ne s'ouvre pas ici. */
    data object Sealed : PieceBadge

    /** Rien à proposer : pas encore d'adresse (envoi en cours), déjà sur l'appareil, ou pièce retenue (vue unique, floutée, éphémère). */
    data object None : PieceBadge

    data class Idle(val sizeBytes: Int?) : PieceBadge

    /** Le poids est nul quand l'hôte ne suit que le pourcentage (le téléchargement du gestionnaire de fichiers). */
    data class Downloading(val percent: Int?, val receivedBytes: Long? = null, val totalBytes: Long? = null) : PieceBadge

    /** La pièce part : [sent] octets sur [total]. Le total est nul tant que la taille est inconnue. */
    data class Uploading(val sent: Long, val total: Long) : PieceBadge

    data object Ready : PieceBadge

    data object Failed : PieceBadge

    /** Le transfert en vol de la pièce (anneau déterminé, octets), ou `null` quand elle n'en a pas. */
    val reading: PieceTransferReading?
        get() = when (this) {
            is Uploading -> {
                val byteReading = total.takeIf { it > 0L }?.let { UploadByteReading.of(sent, it) }
                PieceTransferReading(byteReading?.percent, sent.coerceAtLeast(0L), total.takeIf { it > 0L }, isUpload = true)
            }
            is Downloading -> PieceTransferReading(
                percent = percent?.coerceIn(0, 100)
                    ?: totalBytes?.takeIf { it > 0L && receivedBytes != null }?.let { UploadByteReading.of(receivedBytes ?: 0L, it).percent },
                doneBytes = receivedBytes,
                totalBytes = totalBytes?.takeIf { it > 0L },
                isUpload = false,
            )
            else -> null
        }

    companion object {
        fun of(
            isSealed: Boolean,
            hasUrl: Boolean,
            isOnDevice: Boolean,
            transfer: PieceTransfer?,
            isReady: Boolean,
            sizeBytes: Int?,
            isProtected: Boolean = false,
            upload: MediaUploadProgress? = null,
        ): PieceBadge = when {
            isSealed -> Sealed
            upload is MediaUploadProgress.Uploading -> Uploading(upload.sent.coerceAtLeast(0L), upload.total.coerceAtLeast(0L))
            isProtected -> None
            !hasUrl || isOnDevice -> None
            transfer is PieceTransfer.InProgress ->
                Downloading(transfer.percent?.coerceIn(0, 100), transfer.receivedBytes, transfer.totalBytes)
            transfer is PieceTransfer.Failed -> Failed
            isReady -> Ready
            else -> Idle(sizeBytes?.takeIf { it > 0 })
        }
    }
}

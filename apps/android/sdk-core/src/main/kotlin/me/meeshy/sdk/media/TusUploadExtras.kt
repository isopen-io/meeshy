package me.meeshy.sdk.media

import me.meeshy.sdk.model.media.TusTranscription
import me.meeshy.sdk.model.media.UploadProvenance

/**
 * Ce qu'un envoi TUS déclare en plus du fichier à la création de sa session (`Upload-Metadata`) : l'aperçu flou, la
 * transcription faite sur l'appareil, la capture dans l'app. [progressId] nomme la ligne de [UploadProgressCenter] de cet
 * envoi. Tout est facultatif : aucun appelant existant n'a à changer.
 */
public data class TusUploadExtras(
    val thumbHash: String? = null,
    val transcription: TusTranscription? = null,
    val capturedInApp: Boolean = false,
    val progressId: String? = null,
    /**
     * `Bearer <jwt>` à poser tel quel sur CHAQUE requête de l'envoi, sans rafraîchissement : le téléversement est lié à ce
     * jeton (le compte qui l'a vérifié), jamais à celui de la session du moment (commentaire à pièces, #9743). `null` =
     * le jeton de la session courante.
     */
    val authorization: String? = null,
    /** Ce que la pièce déclare de sa naissance (#21177, #21184) : `origin` et `audiokind` sur l'en-tête TUS. */
    val provenance: UploadProvenance = UploadProvenance.NONE,
    /** Le SHA-256 (base64) d'un blob chiffré de bout en bout : requis par sa voie, la seule chose que son en-tête dit de lui. */
    val blobDigest: String? = null,
)

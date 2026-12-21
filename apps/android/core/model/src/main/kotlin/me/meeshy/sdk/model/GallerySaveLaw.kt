package me.meeshy.sdk.model

public enum class GallerySaveRequest {
    IF_ABSENT,
    COPY,
}

public enum class GallerySaveOrigin {
    AUTOMATIC,
    USER,
}

public enum class GallerySaveAnnouncement {
    NOTHING,
    SAVED,
    FAILED,
    ALREADY_IN_PHONE,
}

public data class GallerySaveReport(val outcome: MediaSaveOutcome, val existingUri: String? = null)

/**
 * **La décision d'enregistrer, de signaler ou de doubler** (#25143) — jumelle Android de la feuille iOS
 * « déjà dans votre téléphone ». Un média n'entre qu'une fois dans la galerie ; s'il y est déjà, l'utilisateur qui
 * a demandé l'enregistrement le sait par une feuille (voir / enregistrer une copie), l'enregistrement automatique
 * se tait, et un doublon n'est écrit que sur la demande explicite [GallerySaveRequest.COPY].
 */
public object GallerySaveLaw {

    public fun mustWrite(alreadyInGallery: Boolean, request: GallerySaveRequest): Boolean =
        !alreadyInGallery || request == GallerySaveRequest.COPY

    public fun announcement(origin: GallerySaveOrigin, outcome: MediaSaveOutcome): GallerySaveAnnouncement = when {
        origin == GallerySaveOrigin.AUTOMATIC -> GallerySaveAnnouncement.NOTHING
        outcome == MediaSaveOutcome.SAVED -> GallerySaveAnnouncement.SAVED
        outcome == MediaSaveOutcome.ALREADY_PRESENT -> GallerySaveAnnouncement.ALREADY_IN_PHONE
        else -> GallerySaveAnnouncement.FAILED
    }
}

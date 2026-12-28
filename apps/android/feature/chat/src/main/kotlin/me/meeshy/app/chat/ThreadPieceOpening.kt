package me.meeshy.app.chat

import me.meeshy.app.chat.fileviewer.FileViewerRequest
import me.meeshy.sdk.model.MessageExit
import me.meeshy.sdk.model.fullscreen.VideoStageLaw
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.BubbleFile

/** Ce que devient le toucher d'une rangée de pièce du fil. */
internal sealed interface ThreadPieceOpening {
    /**
     * Une vidéo : le lecteur plein écran de Meeshy (`MeeshyVideoViewer`, avec son PiP), jamais l'application système.
     * [secure] : la pièce disparaît ou la loi de capture la retient — fenêtre exclue des captures, aucune copie en
     * cache disque, aucune fenêtre flottante. [mayLeave] : son menu ⋯ offre Enregistrer et Partager. [messageId] et
     * [attachmentId] nomment la pièce : Réagir, Répondre et Transférer du plein écran s'y appliquent (#22125).
     */
    data class Video(
        val url: String,
        val secure: Boolean,
        val mayLeave: Boolean,
        val messageId: String? = null,
        val attachmentId: String? = null,
    ) : ThreadPieceOpening

    /** Un document chiffré de bout en bout, ouvert sur l'appareil (#13047) : les visionneuses de Meeshy, sans copie ni sortie. */
    data class Document(val request: FileViewerRequest) : ThreadPieceOpening

    /** Un autre fichier : le circuit du fil, téléchargement puis ouverture par `ACTION_VIEW`. */
    data object ExternalFile : ThreadPieceOpening

    /** Rien : pièce scellée, sans adresse, protégée hors vidéo, ou vidéo à vue unique. */
    data object Nothing : ThreadPieceOpening
}

/**
 * Le routage PUR du toucher d'une pièce du fil (iOS : une vidéo de bulle s'ouvre en plein écran dans l'app). Une vidéo
 * protégée (floutée, éphémère) s'ouvre depuis SA bulle dans la couche sécurisée, comme une photo protégée dans la
 * galerie (`ConversationMediaGallery`). Une vidéo à VUE UNIQUE ne s'ouvre pas : le fil consomme une photo à la fermeture
 * de sa visionneuse et un texte à celle de sa bulle, mais ni le lecteur vidéo ni les visionneuses de documents ne
 * consomment encore à la leur. L'ouvrir la rendrait revisible sans fin ; un document à vue unique suit la même règle.
 */
internal object ThreadPieceOpener {
    fun of(bubble: BubbleContent, file: BubbleFile): ThreadPieceOpening {
        val url = file.url?.takeIf { it.isNotBlank() }
        if (file.isSealed || url == null || bubble.isDeleted) return ThreadPieceOpening.Nothing
        if (file.opensInMeeshy && !file.isVideo) return document(bubble, file, url)
        if (!file.isVideo) return if (file.isProtected) ThreadPieceOpening.Nothing else ThreadPieceOpening.ExternalFile
        if (bubble.isViewOnce) return ThreadPieceOpening.Nothing
        val secure = file.isProtected || bubble.isBlurred || bubble.blurReveal != null ||
            bubble.exitOffer.capture.shieldsCapture()
        val carrierAllows = bubble.exitOffer.offers(MessageExit.SAVE) && bubble.exitOffer.offers(MessageExit.SHARE)
        return ThreadPieceOpening.Video(
            url = url,
            secure = secure,
            mayLeave = VideoStageLaw.mayExport(secure, carrierAllows, url),
            messageId = bubble.messageId,
            attachmentId = file.attachmentId,
        )
    }

    /** Le message disparaît ou se floute : son document ne s'ouvre pas, comme tout fichier protégé. */
    private fun document(bubble: BubbleContent, file: BubbleFile, url: String): ThreadPieceOpening {
        if (bubble.isViewOnce || bubble.isBlurred || bubble.blurReveal != null || bubble.expiresAtIso != null) return ThreadPieceOpening.Nothing
        return ThreadPieceOpening.Document(
            FileViewerRequest(
                fileName = file.name.orEmpty(),
                mimeType = file.mimeType.orEmpty(),
                localUri = url,
                attachmentId = file.attachmentId,
                contactScope = file.contactScope,
                isProtected = true,
                isMine = bubble.isOutgoing,
                sizeBytes = file.sizeBytes,
            ),
        )
    }
}

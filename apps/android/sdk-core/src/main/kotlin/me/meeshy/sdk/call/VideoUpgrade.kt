package me.meeshy.sdk.call

import me.meeshy.sdk.model.call.CallVideoFallback
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.RtpTransceiver
import org.webrtc.VideoTrack

/** L'issue d'un passage de l'audio à la vidéo : une offre doit suivre ([Attached]), ou rien ne change pour le pair. */
internal sealed interface VideoUpgrade {
    data object Attached : VideoUpgrade

    /** La piste a pris un émetteur vidéo déjà négocié en envoi (iOS `enableLocalVideo`, `wasSending`) : aucune offre à émettre. */
    data object Replaced : VideoUpgrade
    data object AlreadyAttached : VideoUpgrade
    data class Failed(val reason: CallVideoFallback) : VideoUpgrade
}

/**
 * Où la caméra se pose sur un pair VIVANT. Un émetteur vidéo libre (la section vidéo réservée par l'offre
 * d'un pair qui a escaladé en premier) est réutilisé et passe en envoi et réception ; sans lui la piste en ouvre
 * un par `addTrack`. À la descente, l'émetteur lâche la piste et ne fait plus que recevoir.
 */
internal object LocalVideoRoute {
    /** Où la piste est tombée : nulle part, sur une ligne déjà négociée en envoi (sans offre), ou sur une ligne à renégocier. */
    enum class Placement { Failed, Replaced, NeedsOffer }

    /**
     * Ligne vidéo réservée à l'offre d'un appel AUDIO (iOS `addOffererTransceiversIfNeeded` §5.1, web `peer-link`) :
     * une section m= vidéo en `recvonly` sans piste. Jamais `sendrecv` : le pair y verrait une piste vidéo distante dès
     * le décroché, et un client Android déjà publié ouvrirait sa scène vidéo, noire, sur un appel audio
     * (`CallDuoStageHold` : `videoStage = isVideoCall || hasRemoteVideo`). La caméra la reprend ([attach]) : bascule de
     * direction, donc une offre, mais la disposition des sections ne bouge plus. Sans effet quand le pair porte déjà
     * une ligne vidéo vivante. `true` quand la ligne existe.
     */
    fun reserve(peer: PeerConnection, streamId: String): Boolean {
        val alreadyThere = peer.transceivers.any { it.mediaType == MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO && !it.isStopped }
        if (alreadyThere) return true
        return runCatching {
            peer.addTransceiver(
                MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO,
                RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.RECV_ONLY, listOf(streamId)),
            )
        }.getOrNull() != null
    }

    fun attach(peer: PeerConnection, track: VideoTrack, streamId: String): Placement {
        val free = peer.transceivers.firstOrNull {
            it.mediaType == MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO && !it.isStopped && it.sender.track() == null
        }
        if (free == null) return if (peer.addTrack(track, listOf(streamId)) != null) Placement.NeedsOffer else Placement.Failed
        val alreadySending = free.direction == RtpTransceiver.RtpTransceiverDirection.SEND_RECV && free.negotiatedForSending()
        if (!free.sender.setTrack(track, false)) return Placement.Failed
        free.setDirection(RtpTransceiver.RtpTransceiverDirection.SEND_RECV)
        return if (alreadySending) Placement.Replaced else Placement.NeedsOffer
    }

    /**
     * La ligne est négociée pour NOTRE envoi : `sendrecv`, ou `sendonly` vu de chez nous (le pair a répondu `recvonly`).
     * Un `inactive`, un `recvonly` ou une ligne jamais négociée (`null`) ne porte pas l'envoi : repli sur l'offre.
     */
    private fun RtpTransceiver.negotiatedForSending(): Boolean = when (runCatching { currentDirection }.getOrNull()) {
        RtpTransceiver.RtpTransceiverDirection.SEND_RECV, RtpTransceiver.RtpTransceiverDirection.SEND_ONLY -> true
        else -> false
    }

    fun detach(peer: PeerConnection, track: VideoTrack): Boolean {
        val own = peer.transceivers.firstOrNull { it.sender.track()?.id() == track.id() } ?: return false
        own.sender.setTrack(null, false)
        own.setDirection(RtpTransceiver.RtpTransceiverDirection.RECV_ONLY)
        return true
    }
}

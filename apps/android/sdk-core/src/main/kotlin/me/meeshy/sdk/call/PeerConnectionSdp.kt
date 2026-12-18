package me.meeshy.sdk.call

import kotlinx.coroutines.suspendCancellableCoroutine
import me.meeshy.sdk.model.call.CallAddressPrivacy
import me.meeshy.sdk.model.call.CallIceTransport
import me.meeshy.sdk.model.call.SocketIceServer
import me.meeshy.sdk.model.call.WebRtcError
import org.webrtc.MediaConstraints
import org.webrtc.PeerConnection
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Les gestes SDP d'un `PeerConnection` en `suspend` : le pair de l'appel ([WebRtcEngine]) et celui de
 * l'aperçu ([CallPreviewPeer]) les partagent, pour qu'une seule écriture traduise les rappels de
 * libwebrtc en erreurs typées.
 */
internal suspend fun PeerConnection.awaitCreate(isOffer: Boolean): SessionDescription =
    suspendCancellableCoroutine { cont ->
        val observer = object : SdpObserver {
            override fun onCreateSuccess(desc: SessionDescription) = cont.resume(desc)
            override fun onCreateFailure(error: String?) =
                cont.resumeWithException(WebRtcError.FailedToCreateSdp(error.orEmpty()))
            override fun onSetSuccess() = Unit
            override fun onSetFailure(error: String?) = Unit
        }
        val constraints = MediaConstraints()
        if (isOffer) createOffer(observer, constraints) else createAnswer(observer, constraints)
    }

internal suspend fun PeerConnection.awaitApply(desc: SessionDescription, local: Boolean): Unit =
    suspendCancellableCoroutine { cont ->
        val observer = object : SdpObserver {
            override fun onCreateSuccess(desc: SessionDescription?) = Unit
            override fun onCreateFailure(error: String?) = Unit
            override fun onSetSuccess() = cont.resume(Unit)
            override fun onSetFailure(error: String?) =
                cont.resumeWithException(WebRtcError.SetDescriptionFailed(error.orEmpty()))
        }
        if (local) setLocalDescription(observer, desc) else setRemoteDescription(observer, desc)
    }

/**
 * La configuration UNIQUE des pairs Meeshy — appel, maillage de groupe, aperçu : Unified Plan, collecte continue, un
 * seul transport. Une connexion construite ailleurs échapperait au réglage « masquer mon adresse IP » (#22325, iOS
 * `WebRTCPeerConfiguration.make`) : [CallIceTransport.RelayOnly] pose `iceTransportsType = RELAY` (aucun candidat hôte
 * ni réflexif n'est émis) et ne garde que les relais TURN.
 * @throws WebRtcError.RelayRequired en mode masqué sans aucun relais TURN servi.
 */
internal fun rtcConfiguration(
    iceServers: List<SocketIceServer>,
    candidatePoolSize: Int,
    transport: CallIceTransport = CallIceTransport.All,
): PeerConnection.RTCConfiguration {
    if (CallAddressPrivacy.isRefused(iceServers, transport)) throw WebRtcError.RelayRequired()
    val usable = CallAddressPrivacy.usable(iceServers, transport)
    return PeerConnection.RTCConfiguration(usable.map { it.toIceServer() }).apply {
        iceTransportsType = if (transport == CallIceTransport.RelayOnly) {
            PeerConnection.IceTransportsType.RELAY
        } else {
            PeerConnection.IceTransportsType.ALL
        }
        sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
        continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
        bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE
        rtcpMuxPolicy = PeerConnection.RtcpMuxPolicy.REQUIRE
        iceCandidatePoolSize = candidatePoolSize
    }
}

/** Le transport qu'une configuration de [rtcConfiguration] porte : il se lit sur elle, il ne se recopie pas. */
internal val PeerConnection.RTCConfiguration.callTransport: CallIceTransport
    get() = if (iceTransportsType == PeerConnection.IceTransportsType.RELAY) CallIceTransport.RelayOnly else CallIceTransport.All

/**
 * Le rafraîchissement TURN d'un pair ouvert, sous la loi de [rtcConfiguration] : en mode masqué, seuls les relais
 * entrent, et une liste sans relais n'est pas appliquée (`false`) — la connexion garde les relais qu'elle a.
 */
internal fun PeerConnection.refreshIceServers(config: PeerConnection.RTCConfiguration, servers: List<SocketIceServer>): Boolean {
    val transport = config.callTransport
    if (CallAddressPrivacy.isRefused(servers, transport)) return false
    config.iceServers = CallAddressPrivacy.usable(servers, transport).map { it.toIceServer() }
    return setConfiguration(config)
}

internal fun SocketIceServer.toIceServer(): PeerConnection.IceServer =
    PeerConnection.IceServer.builder(urls)
        .setUsername(username.orEmpty())
        .setPassword(credential.orEmpty())
        .createIceServer()

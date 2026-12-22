package me.meeshy.sdk.call

import android.content.Context
import android.media.projection.MediaProjection
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.sdk.call.screen.CallScreenFeeds
import me.meeshy.sdk.call.screen.CallScreenShareRoute
import me.meeshy.sdk.call.screen.ScreenFeedFactory
import me.meeshy.sdk.model.call.CallIceTransport
import me.meeshy.sdk.model.call.CallMediaFault
import me.meeshy.sdk.model.call.CallVideoBudget
import me.meeshy.sdk.model.call.CallVideoFallback
import me.meeshy.sdk.model.call.IceCandidateLine
import me.meeshy.sdk.model.call.RemoteDescriptionGuard
import me.meeshy.sdk.model.call.RemoteDescriptionGuard.CandidateRoute
import me.meeshy.sdk.model.call.RemoteDescriptionGuard.DescriptionType
import me.meeshy.sdk.model.call.RemoteDescriptionGuard.Verdict
import me.meeshy.sdk.model.call.SocketIceServer
import me.meeshy.sdk.model.call.VideoFilterConfig
import me.meeshy.sdk.model.call.WebRtcError
import me.meeshy.sdk.model.call.WebRtcSdpRules
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpSender
import org.webrtc.SessionDescription
import org.webrtc.VideoTrack
import org.webrtc.audio.JavaAudioDeviceModule
import java.util.concurrent.CopyOnWriteArraySet
import javax.inject.Inject
import javax.inject.Singleton

/** La pile WebRTC native : le contexte EGL et la fabrique de pairs, nés ENSEMBLE au premier appel. */
internal class WebRtcStack(val eglBase: EglBase, val factory: PeerConnectionFactory)

/**
 * Façade du `PeerConnection` d'un appel (SDK, avec état). Le moteur est un `@Singleton` mais ne coûte
 * RIEN au démarrage à froid : ni [EglBase] ni [PeerConnectionFactory] n'existent avant la première
 * [createConnection] (ils pesaient 983 des 1 318 échantillons du fil principal côté iOS, #7955).
 *
 * Les sources locales vivent dans [CallMediaSources], les événements du pair dans [CallEngineEvents],
 * la lecture du pair dans [CallPeerHandle] et la réécriture du SDP local dans [LocalSdpTransformer].
 * Pendant l'appel, [CallActivityGate] garde la socket de signalisation ouverte.
 */
@Singleton
class WebRtcEngine internal constructor(
    appContext: Context,
    stackProvider: () -> WebRtcStack,
    private val activityGate: CallActivityGate,
    screenFeeds: ScreenFeedFactory? = null,
    /** Le transport que les pairs ouverts à partir de maintenant prennent (#22325) : « masquer mon adresse IP ». */
    private val iceTransport: () -> CallIceTransport = { CallIceTransport.All },
    private val mediaFaults: CallMediaFaultReporting = CallMediaFaultReporting.None,
) {
    @Inject
    constructor(
        @ApplicationContext appContext: Context,
        activityGate: CallActivityGate,
        microphoneSamples: CallMicrophoneSamples,
        remoteSamples: CallRemoteAudioSamples,
        addressPrivacy: CallAddressPrivacyStoring,
        mediaFaults: CallMediaFaultFeed,
    ) : this(
        appContext,
        { buildStack(appContext, microphoneSamples, remoteSamples) },
        activityGate,
        iceTransport = addressPrivacy::transport,
        mediaFaults = mediaFaults,
    )

    private val stack = lazy(stackProvider)
    private val media = CallMediaSources(appContext, stack, mediaFaults)
    private val engineEvents = CallEngineEvents(onRemoteDataChannel = ::adoptRemoteDataChannel)
    private val remoteDescriptions = RemoteDescriptionGuard()
    private val dataMessages = MutableSharedFlow<ByteArray>(extraBufferCapacity = 64)
    private val screenShare = CallScreenShareRoute(screenFeeds ?: CallScreenFeeds(appContext, stack))
    private val renegotiations = MutableSharedFlow<Unit>(extraBufferCapacity = 8)

    private var peerConnection: PeerConnection? = null
    private val previewPeers = CopyOnWriteArraySet<CallPreviewPeer>()
    private val meshPeers = CopyOnWriteArraySet<CallMeshPeer>()
    private var configuration: PeerConnection.RTCConfiguration? = null
    private var dataChannel: CallDataChannel? = null
    private var groupVideoCeiling: CallVideoBudget? = null
    private var cameraBudget: CallVideoBudget = CallVideoBudget.CAMERA
    private var cameraFrozen: Boolean = false
    private var audioMaxBitrateBps: Int? = null

    /** Le contexte EGL partagé ; le lire avant tout appel construit la pile (rendu vidéo). */
    val eglBase: EglBase get() = stack.value.eglBase

    /** Vrai tant que la pile native n'a pas été construite : aucun appel n'a encore eu lieu. */
    internal val isStackBuilt: Boolean get() = stack.isInitialized()

    /** Réécriture du SDP local ; identité par défaut. */
    @Volatile
    var localSdpTransformer: LocalSdpTransformer = LocalSdpTransformer.Identity

    /** La piste d'aperçu caméra, présente seulement pendant une capture vidéo. */
    val localVideoTrack: VideoTrack? get() = media.localVideoTrack

    /**
     * Avant le décroché (vue P17) : ma caméra tourne pour MON aperçu seulement — sa piste n'est posée sur aucun pair, rien
     * n'en part. `null` : elle tourne ; sinon la raison pour laquelle il n'y a pas d'aperçu (accès refusé, aucune caméra).
     * [createConnection] referme cet aperçu et le rouvre si la réponse garde la vidéo ; sans effet une fois le pair ouvert.
     */
    fun startSelfPreview(): CallVideoFallback? = if (peerConnection != null && !warmPeer) null else media.prepareVideo()

    /** Ma caméra d'aperçu s'éteint (Caméra coupée dans la barre, écran quitté) : sans effet une fois le pair ouvert. */
    fun stopSelfPreview() {
        if (peerConnection == null || warmPeer) media.releaseVideo()
    }

    /**
     * Vrai tant que le pair a été ouvert à la SONNERIE ([createWarmConnection]) et n'a pas encore été pris par l'appel
     * ([commitWarmConnection]) : il collecte ses candidats, mais aucune piste n'y est posée et rien n'en part. L'aperçu de
     * ma caméra reste donc libre de s'ouvrir et de se fermer, comme avant l'ouverture du pair.
     */
    @Volatile
    var warmPeer: Boolean = false
        private set

    val localIceCandidates: SharedFlow<IceCandidate> = engineEvents.localIceCandidates
    val iceConnectionState: StateFlow<PeerConnection.IceConnectionState> = engineEvents.iceConnectionState
    val peerConnectionState: StateFlow<PeerConnection.PeerConnectionState> = engineEvents.peerConnectionState
    val remoteVideoTracks: SharedFlow<VideoTrack> = engineEvents.remoteTracks.video

    /** Canal de données, renégociation, état de connexion complet. */
    val events: SharedFlow<CallEngineEvent> = engineEvents.events

    /**
     * Le pair doit recevoir une offre : la direction de l'émetteur vidéo a changé (partage d'écran d'un
     * appel audio). Le négociateur de l'appel l'émet, comme iOS `screenShareNeedsRenegotiation`.
     */
    val renegotiationRequests: SharedFlow<Unit> = renegotiations.asSharedFlow()

    /** Vrai tant que la piste d'écran occupe l'émetteur vidéo. */
    val isScreenSharing: Boolean get() = screenShare.isSharing

    /** Trames reçues sur le canal de données « transcription », brutes (bye, ping, sous-titres). */
    val dataChannelMessages: SharedFlow<ByteArray> = dataMessages.asSharedFlow()

    /** Lecture du pair courant, `null` hors appel. */
    val peerHandle: CallPeerHandle?
        get() = peerConnection?.let { PeerConnectionHandle(it) { engineEvents.dataChannels } }

    /**
     * Ouvre un pair neuf configuré avec les serveurs ICE par utilisateur de la passerelle. Les pistes
     * locales naissent ici mais ne sont attachées qu'à [createOffer] (offreur) ou après
     * [setRemoteDescription] (répondeur). Rend `true` quand la vidéo demandée n'a pas pu démarrer ([videoFallback]).
     * @throws WebRtcError.ConfigureFailed si la fabrique ne rend pas de pair.
     * @throws WebRtcError.RelayRequired adresse masquée et aucun relais TURN servi (#22325) : aucun pair n'est ouvert.
     */
    fun createConnection(iceServers: List<SocketIceServer>, enableVideo: Boolean = false): Boolean {
        close()
        val config = rtcConfiguration(iceServers, ICE_CANDIDATE_POOL_SIZE, iceTransport())
        val peer = stack.value.factory.createPeerConnection(config, engineEvents.observer)
            ?: throw WebRtcError.ConfigureFailed("PeerConnectionFactory returned no peer connection")
        peerConnection = peer
        configuration = config
        activityGate.setActive(true)
        media.prepareAudio()
        videoFallback = startCallVideo(enableVideo)
        return videoFallback != null
    }

    /**
     * Pair de SONNERIE (iOS : pair configuré dès la sonnerie, `CallIncomingRing.startRingingPipeline`) : ouvert avec les
     * serveurs servis pour que la collecte ICE et le pool de candidats courent pendant que ça sonne. Ni caméra ni piste
     * posée : le décroché décide ([commitWarmConnection]). Même erreurs que [createConnection] ; hors appel décroché,
     * [close] le referme.
     */
    fun createWarmConnection(iceServers: List<SocketIceServer>) {
        createConnection(iceServers, enableVideo = false)
        warmPeer = true
    }

    /**
     * Le décroché prend le pair de sonnerie : la caméra demandée s'ouvre (déjà ouverte par l'aperçu : gardée), ou se ferme
     * si l'appel se décroche « sans vidéo ». Rend `true` quand la vidéo demandée n'a pas pu démarrer ([videoFallback]).
     * Sans effet sur un pair qui n'est pas de sonnerie.
     */
    fun commitWarmConnection(enableVideo: Boolean): Boolean {
        if (!warmPeer) return videoFallback != null
        warmPeer = false
        if (!enableVideo) media.releaseVideo()
        videoFallback = startCallVideo(enableVideo)
        return videoFallback != null
    }

    /** La caméra de l'ouverture de l'appel ; un refus part au journal réseau sous l'étape d'iOS `startLocalMedia`. */
    private fun startCallVideo(enableVideo: Boolean): CallVideoFallback? =
        (if (enableVideo) media.prepareVideo() else null).also { reportVideoFault(LOCAL_VIDEO_STAGE, it) }

    private fun reportVideoFault(stage: String, fallback: CallVideoFallback?) {
        val said = fallback?.let(CallMediaFault::description) ?: return
        mediaFaults.report(stage, said)
    }

    /**
     * Pourquoi la vidéo demandée à l'ouverture n'a pas démarré (`null` : elle tourne, ou n'était pas demandée).
     * [createConnection] rend `true` dans ce cas : l'appel continue en audio seul, jamais coupé.
     */
    var videoFallback: CallVideoFallback? = null
        private set

    /**
     * Audio vers vidéo en plein appel : la caméra est acquise, sa piste prend l'émetteur vidéo du pair et, quand la
     * ligne ne portait pas déjà notre envoi, une offre est demandée au négociateur ([renegotiationRequests]). `null` :
     * c'est fait (ou rien à faire pendant un partage d'écran, qui tient l'émetteur) ; sinon la raison pour laquelle
     * l'appel reste en audio.
     */
    fun upgradeToVideo(): CallVideoFallback? = attachCamera().also { reportVideoFault(CAMERA_STAGE, it) }

    private fun attachCamera(): CallVideoFallback? {
        val peer = peerConnection ?: return CallVideoFallback.NoCamera
        if (screenShare.isSharing) return null
        return when (val outcome = media.upgradeToVideo(peer)) {
            VideoUpgrade.Attached -> {
                applyCameraEncoding()
                renegotiations.tryEmit(Unit)
                null
            }
            VideoUpgrade.Replaced -> {
                applyCameraEncoding()
                null
            }
            VideoUpgrade.AlreadyAttached -> null
            is VideoUpgrade.Failed -> outcome.reason
        }
    }

    /** Vidéo vers audio : la caméra est libérée et le pair en est informé par une offre. `false` : rien à retirer. */
    fun downgradeFromVideo(): Boolean {
        val peer = peerConnection ?: return false
        if (screenShare.isSharing) return false
        val detached = media.downgradeFromVideo(peer)
        if (detached) renegotiations.tryEmit(Unit)
        return detached
    }

    /**
     * Change les serveurs ICE (rafraîchissement TURN) SANS reconnexion : `setConfiguration` sur le pair
     * vivant. `false` hors appel ou si libwebrtc refuse la configuration.
     */
    fun updateIceServers(iceServers: List<SocketIceServer>): Boolean {
        val peer = peerConnection ?: return false
        val config = configuration ?: return false
        return peer.refreshIceServers(config, iceServers)
    }

    /**
     * Ouvre le canal « transcription » côté offreur (idempotent : une renégociation repasse par
     * [createOffer] et ne doit jamais empiler un second canal). Le répondeur adopte celui du pair.
     */
    fun ensureDataChannel(): Boolean {
        if (dataChannel != null) return true
        val peer = peerConnection ?: return false
        val channel = peer.createDataChannel(CallDataChannel.LABEL, DataChannel.Init().apply { ordered = true })
            ?: return false
        dataChannel = newCallDataChannel(channel)
        return true
    }

    /** Envoie une trame sur le canal de données ; `false` s'il n'est pas ouvert. */
    fun sendDataChannelMessage(bytes: ByteArray): Boolean = dataChannel?.send(bytes) ?: false

    private fun adoptRemoteDataChannel(channel: DataChannel) {
        if (channel.label() != CallDataChannel.LABEL) return
        dataChannel?.close()
        dataChannel = newCallDataChannel(channel)
    }

    private fun newCallDataChannel(channel: DataChannel): CallDataChannel = CallDataChannel(
        channel = channel,
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Default),
        onMessage = { dataMessages.tryEmit(it) },
    )

    /** Le relais DTMF de l'appel en cours : les touches d'un clavier de voiture ou de montre vers le pair. */
    val dtmf: CallDtmf = CallDtmf { CallDtmf.lineOf(peerConnection) }

    fun setAudioEnabled(enabled: Boolean) = media.setAudioEnabled(enabled)

    fun setVideoEnabled(enabled: Boolean) = media.setVideoEnabled(enabled)

    /** La vie du capteur d'appel : retiré par le système, en erreur, gelé, ou première image après une reprise. */
    val cameraEvents: SharedFlow<CallCameraEvent> get() = media.cameraEvents

    /** La caméra de l'appel est-elle libre de nouveau (aucune autre application ne la tient) ? */
    fun cameraAvailability(): Flow<Boolean> = media.cameraAvailability()

    /** Relance la capture après une perte du capteur ; `true` quand il l'accepte (l'image se confirme par `FirstFrame`). */
    fun resumeCamera(): Boolean = media.resumeCapture()

    /** Les effets de ma caméra (flou du fond, lissage, teinte), sur l'image envoyée ; aucune renégociation. */
    fun setVideoEffects(config: VideoFilterConfig) = media.setVideoEffects(config)

    fun switchCamera(onSwitched: (isFront: Boolean?) -> Unit) = media.switchCamera(onSwitched)

    /**
     * Partage l'écran de [projection] à la place de ma caméra (#13332), sans renégocier quand l'émetteur
     * vidéo émettait déjà. @throws WebRtcError.NoPeerConnection hors appel, WebRtcError.ConfigureFailed si
     * la capture est refusée.
     */
    fun beginScreenShare(projection: MediaProjection) {
        val peer = peerConnection ?: throw WebRtcError.NoPeerConnection()
        if (screenShare.begin(peer, projection, media.localVideoTrack)) renegotiations.tryEmit(Unit)
        meshPeers.forEach { it.setScreenTrack(screenShare.track) }
    }

    /**
     * Arrête le partage : l'émetteur vidéo retrouve la caméra (et ses effets) ou repasse en réception, sur le pair de
     * l'appel comme sur chaque lien du maillage — avant que la piste d'écran ne soit libérée.
     */
    fun endScreenShare() {
        meshPeers.forEach { it.setScreenTrack(null) }
        if (peerConnection == null) return screenShare.release()
        if (screenShare.end()) renegotiations.tryEmit(Unit)
        applyCameraEncoding()
    }

    /**
     * Le palier de la caméra (#13767, iOS `applyVideoQuality`) : réécrit tout de suite sur l'émetteur vidéo, puis à
     * chaque négociation. [frozen] = plancher de survie, que le plafond du maillage ne touche pas (iOS
     * `applySurvivalFloorEncoding`). Pendant un partage d'écran, l'écran garde son encodage ; la caméra retrouve ce
     * palier à l'arrêt.
     */
    fun setCameraVideoBudget(budget: CallVideoBudget, frozen: Boolean = false) {
        cameraBudget = budget
        cameraFrozen = frozen
        applyCameraEncoding()
    }

    /**
     * Dans un appel de groupe, le pair de l'appel est un encodage parmi d'autres (#13752, iOS `setGroupVideoCeiling`) :
     * le maillage lui pose la même part du débit montant qu'à ses liens ; `null` lui rend son budget entier.
     */
    fun setGroupVideoCeiling(ceiling: CallVideoBudget?) {
        if (groupVideoCeiling == ceiling) return
        groupVideoCeiling = ceiling
        applyCameraEncoding()
    }

    /**
     * Le plafond de débit de l'émetteur audio (iOS `applyAudioEncoding`) : l'échelle de qualité sous le plafond Opus
     * voix du profil de données. Retenu et réécrit à chaque négociation, car l'émetteur naît avec l'offre ou la réponse.
     */
    fun setAudioMaxBitrate(bitrateBps: Int) {
        audioMaxBitrateBps = bitrateBps
        applyAudioEncoding()
    }

    private fun applyAudioEncoding() {
        val bitrate = audioMaxBitrateBps ?: return
        val sender = peerConnection?.let { peer ->
            runCatching { peer.transceivers }.getOrDefault(emptyList())
                .firstOrNull { it.mediaType == MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO && !it.isStopped }
        }?.sender ?: return
        runCatching { CallSenderTuner.applyAudio(sender, bitrate) }
    }

    /** La caméra sur l'émetteur vidéo du pair de l'appel, sous le plafond du maillage ; l'écran partagé garde le sien. */
    private fun applyCameraEncoding() {
        if (screenShare.isSharing) return
        val sender = primaryVideoSender() ?: return
        val camera = cameraBudget
        val budget = if (cameraFrozen) camera else groupVideoCeiling?.capping(camera) ?: camera
        runCatching { CallSenderTuner.applyVideo(sender, budget) }
    }

    private fun primaryVideoSender(): RtpSender? {
        val peer = peerConnection ?: return null
        val video = runCatching { peer.transceivers }.getOrDefault(emptyList())
            .filter { it.mediaType == MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO && !it.isStopped }
        val cameraId = media.localVideoTrack?.id()
        return (video.firstOrNull { cameraId != null && it.sender.track()?.id() == cameraId } ?: video.firstOrNull())?.sender
    }

    /** Le zoom de ma caméra (pincement, objectifs, retour à 1×). */
    val cameraZoom: me.meeshy.sdk.call.camera.CallCameraZoom get() = media.zoom

    suspend fun createOffer(): SessionDescription = createSdp(isOffer = true)

    suspend fun createAnswer(): SessionDescription = createSdp(isOffer = false)

    private suspend fun createSdp(isOffer: Boolean): SessionDescription {
        if (isOffer) {
            peerConnection?.let { media.attachForOffer(it) }
            applyCameraEncoding()
            applyAudioEncoding()
            ensureDataChannel()
        }
        val pc = peerConnection ?: throw WebRtcError.NoPeerConnection()
        return localSdpTransformer.transform(pc.awaitCreate(isOffer))
    }

    suspend fun setLocalDescription(desc: SessionDescription) {
        applyDescription(desc, local = true)
        applyCameraEncoding()
        applyAudioEncoding()
        if (desc.type == SessionDescription.Type.OFFER) remoteDescriptions.onLocalOfferSet()
        if (desc.type == SessionDescription.Type.ROLLBACK) remoteDescriptions.onLocalOfferRolledBack()
    }

    /**
     * Applique la description du pair. Un SDP invalide lève [WebRtcError.InvalidRemoteDescription] SANS
     * toucher le pair (l'appel sain continue) ; un doublon ou une réponse périmée (rejeu de la passerelle
     * après reconnexion) est ignoré sans échec. Répondeur : les pistes locales s'accrochent aux transceivers
     * de l'offre APRÈS l'application, puis les candidats arrivés trop tôt sont posés.
     */
    suspend fun setRemoteDescription(desc: SessionDescription) {
        val type = when (desc.type) {
            SessionDescription.Type.OFFER -> DescriptionType.Offer
            SessionDescription.Type.ANSWER -> DescriptionType.Answer
            else -> throw WebRtcError.UnsupportedDescription(desc.type.name)
        }
        WebRtcSdpRules.requireValidRemoteSdp(desc.description)
        if (remoteDescriptions.judge(type, desc.description) != Verdict.Apply) return
        applyDescription(desc, local = false)
        val pc = peerConnection ?: return
        if (type == DescriptionType.Offer) {
            media.attachForAnswer(pc)
            applyCameraEncoding()
            applyAudioEncoding()
        }
        remoteDescriptions.onApplied(type, desc.description).forEach { pc.addIceCandidate(it.toIceCandidate()) }
    }

    private suspend fun applyDescription(desc: SessionDescription, local: Boolean) {
        val pc = peerConnection ?: throw WebRtcError.NoPeerConnection()
        pc.awaitApply(desc, local)
    }

    /** Candidat du pair : refusé hors bornes, gardé tant que la description distante manque, sinon posé. */
    fun addIceCandidate(candidate: IceCandidate) {
        val pc = peerConnection ?: return
        val line = IceCandidateLine(candidate.sdpMid, candidate.sdpMLineIndex, candidate.sdp)
        if (remoteDescriptions.route(line) == CandidateRoute.ApplyNow) pc.addIceCandidate(candidate)
    }

    private fun IceCandidateLine.toIceCandidate() = IceCandidate(sdpMid, sdpMLineIndex, line)

    /**
     * Marque la connexion pour un redémarrage ICE : la prochaine [createOffer] porte de nouveaux
     * ufrag/pwd pour recollecter les candidats sur le réseau COURANT (bascule WiFi→LTE). Brique
     * pure — QUAND redémarrer relève de la politique du coordinateur applicatif.
     */
    fun restartIce() {
        peerConnection?.restartIce()
    }

    /**
     * Ouvre un lien d'aperçu avant décroché, À CÔTÉ du pair de l'appel (qu'il ne touche jamais). Chez
     * l'appelant, ses pistes sont tirées des sources de l'appel en cours ; un lien en réception seule
     * n'en tire aucune et survit à [close] (au décroché, il tient jusqu'à la connexion du vrai lien).
     * @throws WebRtcError.ConfigureFailed si la fabrique ne rend pas de pair.
     * @throws WebRtcError.RelayRequired adresse masquée et aucun relais TURN servi (#22325), avant toute piste.
     */
    fun openPreviewPeer(config: CallPreviewPeerConfig, listener: CallPreviewPeerListener): CallPreviewPeer {
        val peer = CallPreviewPeer(
            factory = stack.value.factory,
            config = config,
            transport = peerTransport(),
            listener = listener,
            audioSource = media.sharedAudioSource,
            videoSource = media.sharedVideoSource,
            onClosed = { previewPeers.remove(it) },
        )
        previewPeers += peer
        return peer
    }

    /**
     * Ouvre une connexion du maillage d'un appel de groupe (#13740), À CÔTÉ du pair de l'appel : ses pistes
     * sont tirées des sources de l'appel en cours (micro, caméra s'il y en a une, l'écran s'il est partagé —
     * #13755), et [close] la ferme avant elles. @throws WebRtcError.ConfigureFailed si la fabrique ne rend pas de pair.
     * @throws WebRtcError.RelayRequired adresse masquée et aucun relais TURN servi (#22325), avant toute piste.
     */
    fun openMeshPeer(config: CallMeshPeerConfig, listener: CallMeshPeerListener): CallMeshPeer {
        val peer = CallMeshPeer(
            factory = stack.value.factory,
            config = config,
            transport = peerTransport(),
            listener = listener,
            audioSource = media.sharedAudioSource,
            videoSource = media.sharedVideoSource,
            screenTrack = screenShare.track,
            onClosed = { meshPeers.remove(it) },
        )
        meshPeers += peer
        return peer
    }

    /** Un lien d'un appel en cours suit le transport de cet appel ; sans appel (aperçu de l'appelé), le réglage du moment. */
    private fun peerTransport(): CallIceTransport = configuration?.callTransport ?: iceTransport()

    fun close() {
        warmPeer = false
        // Les liens du maillage tirent leurs pistes des sources de l'appel : ils meurent AVANT elles.
        meshPeers.forEach { it.close() }
        // Un aperçu qui émet tire ses pistes des sources de l'appel : il meurt AVANT elles.
        previewPeers.filter { it.usesCallSources }.forEach { it.close() }
        dataChannel?.close()
        dataChannel = null
        screenShare.release()
        groupVideoCeiling = null
        cameraBudget = CallVideoBudget.CAMERA
        cameraFrozen = false
        audioMaxBitrateBps = null
        remoteDescriptions.reset()
        configuration = null
        media.releaseVideo()
        peerConnection?.dispose()
        peerConnection = null
        media.releaseAudio()
        // Le moteur est un @Singleton réutilisé par l'appel SUIVANT : sans oublier les pistes
        // distantes ici, un nouvel abonné à remoteVideoTracks se verrait rejouer la VideoTrack
        // disposée de l'appel qui vient de finir.
        engineEvents.reset()
        activityGate.setActive(false)
    }

    private companion object {
        const val ICE_CANDIDATE_POOL_SIZE = 4
        const val LOCAL_VIDEO_STAGE = "local-media.video"
        const val CAMERA_STAGE = "camera"

        @Volatile
        private var globalInitDone = false

        fun buildStack(context: Context, microphoneSamples: CallMicrophoneSamples, remoteSamples: CallRemoteAudioSamples): WebRtcStack {
            ensureGlobalInit(context)
            val egl = EglBase.create()
            val audioDevice = JavaAudioDeviceModule.builder(context)
                .setUseHardwareAcousticEchoCanceler(true)
                .setUseHardwareNoiseSuppressor(true)
                .setSamplesReadyCallback(microphoneSamples.callback)
                .also { remoteSamples.attachTo(it) }
                .createAudioDeviceModule()
            val factory = PeerConnectionFactory.builder()
                .setAudioDeviceModule(audioDevice)
                .setVideoEncoderFactory(DefaultVideoEncoderFactory(egl.eglBaseContext, true, true))
                .setVideoDecoderFactory(DefaultVideoDecoderFactory(egl.eglBaseContext))
                .createPeerConnectionFactory()
            return WebRtcStack(egl, factory)
        }

        /** `PeerConnectionFactory.initialize` doit tourner exactement une fois par processus. */
        @Synchronized
        fun ensureGlobalInit(context: Context) {
            if (globalInitDone) return
            PeerConnectionFactory.initialize(
                PeerConnectionFactory.InitializationOptions.builder(context.applicationContext)
                    .createInitializationOptions(),
            )
            globalInitDone = true
        }
    }
}

package me.meeshy.app.calls

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import me.meeshy.sdk.call.CallMeshPeerConfig
import me.meeshy.sdk.model.call.CallKeptConnectionLaw
import me.meeshy.sdk.model.call.CallLinkState
import me.meeshy.sdk.model.call.CallSignalEnvelope
import me.meeshy.sdk.model.call.CallVideoBudget
import me.meeshy.sdk.model.call.GroupMeshVideoBudget
import me.meeshy.sdk.model.call.SocketIceServer
import me.meeshy.sdk.model.call.group.ActiveSpeakerDetector
import me.meeshy.sdk.model.call.group.CallAudioLevels
import me.meeshy.sdk.model.call.group.GroupCallArrival
import me.meeshy.sdk.model.call.group.GroupCallDirectory
import me.meeshy.sdk.model.call.group.GroupCallEvidence
import me.meeshy.sdk.model.call.group.GroupCallLinkState
import me.meeshy.sdk.model.call.group.GroupCallMediaKind
import me.meeshy.sdk.model.call.group.GroupCallRoster
import me.meeshy.sdk.model.call.group.GroupCallTitle
import me.meeshy.sdk.model.call.group.GroupSignalDestination
import me.meeshy.sdk.model.call.group.GroupSignalRouting
import me.meeshy.sdk.model.call.group.named
import me.meeshy.sdk.model.call.group.withMediaFrom
import org.webrtc.VideoTrack

/** Ce que la scène lit du maillage : le registre, et la vidéo reçue de chaque membre du maillage. */
data class GroupCallMeshUi(
    val isActive: Boolean = false,
    val roster: GroupCallRoster = GroupCallRoster(localUserId = ""),
    val primaryUserId: String? = null,
    val isPrimaryVacated: Boolean = false,
    val videoTracks: Map<String, VideoTrack> = emptyMap(),
    /** Qui parle maintenant (#13751) : le principal et les membres du maillage, jamais moi. */
    val speakingUserIds: Set<String> = emptySet(),
    /** Le nom de l'appel une fois le siège du principal libéré (#13754, iOS `retitleIfVacated`) ; `null` avant. */
    val title: GroupCallTitle? = null,
)

/** Ce que le maillage émet : un `call:signal` adressé à UN membre. */
internal fun interface GroupMeshSignalSender {
    fun send(callId: String, to: String, from: String, signal: GroupMeshSignal)
}

/**
 * LE MAILLAGE D'UN APPEL DE GROUPE (#13740) — une connexion par membre distant AUTRE que le pair principal que la
 * connexion de l'appel négocie déjà. Miroir de iOS `GroupCallMeshCoordinator` (topologie, ordre des offres,
 * événements et charges identiques) : le membre déjà dans l'appel offre au nouveau venu à
 * `call:participant-joined` ; le nouveau venu répond aux offres qu'il reçoit ; une connexion qui échoue retire
 * son membre sans couper l'appel ; la fin de l'appel ferme tout.
 *
 * Le duo n'y entre jamais : tant qu'aucune preuve de groupe n'est vue ([GroupCallEvidence]), chaque signal va au
 * principal, exactement comme avant ce lot.
 */
internal class GroupCallMesh(
    private val factory: GroupMeshPeerFactory,
    private val sender: GroupMeshSignalSender,
    /** Les noms des membres et le titre du groupe, lus une fois par appel de groupe (#13754). */
    private val names: GroupCallNameSource = GroupCallNameSource.NONE,
    /** Les niveaux sonores de la liaison principale (le reçu du principal et le mien), UN relevé — iOS `primaryAudioLevels`. */
    private val primaryAudioLevels: suspend () -> CallAudioLevels? = { null },
    /** Micro coupé : ma vignette n'est jamais nommée parlante (P11.5). */
    private val isLocalMicMuted: () -> Boolean = { false },
    private val samplingIntervalMillis: Long = ActiveSpeakerDetector.SAMPLING_INTERVAL_MILLIS,
    /** La part du débit montant posée au pair principal tant que le maillage a des liens (#13752) ; `null` la retire. */
    private val primaryVideoCeiling: (CallVideoBudget?) -> Unit = {},
    /** La connexion de l'appel se cherche (coupure ICE en cours) — iOS `isGroupPrimaryReconnecting`. */
    private val isPrimaryReconnecting: () -> Boolean = { false },
    private val clock: () -> Long = { System.nanoTime() / NANOS_PER_MILLI },
) {
    private val _ui = MutableStateFlow(GroupCallMeshUi())
    val ui: StateFlow<GroupCallMeshUi> = _ui.asStateFlow()

    private var scope: CoroutineScope? = null
    private var callId: String = ""
    private var conversationId: String = ""
    private var selfId: String = ""
    private var isOutgoing: Boolean = false
    private var iceServers: List<SocketIceServer> = emptyList()
    private var sendsAudio: Boolean = true
    private var sendsVideo: Boolean = false

    private var primaryUserId: String? = null
    private var isGroupCall: Boolean = false
    private var inGroupConversation: Boolean = false
    private var primaryVacated: Boolean = false
    private var roster = GroupCallRoster(localUserId = "")
    private val links = LinkedHashMap<String, GroupPeerLink>()
    private val knownArrivals = HashMap<String, GroupCallArrival>()
    private val servedMemberIds = HashSet<String>()
    private val departedMemberIds = HashSet<String>()

    /** Les membres dont un événement a dit la caméra ou le micro : plus récent que toute lecture de la session. */
    private val mediaAsserted = HashSet<String>()
    private var directory = GroupCallDirectory.EMPTY
    private var namesJob: Job? = null
    private var groupProbeJob: Job? = null
    private var detector = ActiveSpeakerDetector()
    private var speakingUserIds: Set<String> = emptySet()
    private var samplingJob: Job? = null
    private val lastOfferAt = HashMap<String, Long>()

    /** Les offres retenues pour un membre revenu qui disait tenir sa connexion, à échéance d'une relance ICE (#26279). */
    private val keptFallbacks = HashMap<String, Job>()
    private var survivalFrozen = false

    val isGroup: Boolean get() = isGroupCall

    /**
     * L'appel est de groupe dès son départ quand sa conversation l'est (#23611, iOS `isGroupMeshCall =
     * groupMesh?.isGroupConversation(conversationId)`), ou dès qu'un tiers l'a prouvé. Ne gouverne ni le routage ni
     * les chiens de garde, qui attendent la preuve ([isGroup]) ; vrai dès la liaison quand la sonnerie l'a dit
     * (#23632) ou dès que la passerelle l'a rattaché au groupe des présents (#23633), sinon une fois la sonde répondue.
     */
    val isKnownGroupConversation: Boolean get() = isGroupCall || inGroupConversation

    /** L'appel ouvre sa connexion : le maillage se lie à lui (et oublie le précédent). */
    fun bind(
        scope: CoroutineScope,
        callId: String,
        selfId: String,
        isOutgoing: Boolean,
        primaryUserId: String?,
        iceServers: List<SocketIceServer>,
        sendsAudio: Boolean,
        sendsVideo: Boolean,
        conversationId: String = "",
        isGroupConversation: Boolean = false,
    ) {
        teardown()
        this.scope = scope
        this.callId = callId
        this.conversationId = conversationId
        this.selfId = selfId
        this.isOutgoing = isOutgoing
        this.primaryUserId = primaryUserId?.takeIf { it.isNotBlank() && it != selfId }
        this.iceServers = iceServers
        this.sendsAudio = sendsAudio
        this.sendsVideo = sendsVideo
        roster = GroupCallRoster(localUserId = selfId)
        publish()
        if (isGroupConversation) declareGroupConversation()
        readNamesOfKnownGroup()
    }

    /**
     * La sonnerie (ou le fil d'où l'on appelle) dit la conversation de groupe (#23632, iOS `markGroupConversation`) :
     * l'appel le sait dès sa liaison, et ses noms se lisent sans attendre la sonde. La sonde court quand même ; sa
     * réponse négative ne dédit jamais ce que la passerelle a dit.
     */
    private fun declareGroupConversation() {
        inGroupConversation = true
        readNames()
    }

    /**
     * Un appel dont la conversation est connue pour réunir plus de deux membres lit ses noms dès sa liaison (#13769,
     * iOS `syncWithHost`, #9092 « lue dès la sonnerie ») : quand le groupe se prouve, les membres déjà là sont nommés
     * sans attendre une première offre. Toujours une seule lecture par appel ([readNames]).
     */
    private fun readNamesOfKnownGroup() {
        val scope = scope ?: return
        val boundCall = callId
        val conversation = conversationId.takeIf { it.isNotBlank() } ?: return
        groupProbeJob?.cancel()
        groupProbeJob = scope.launch {
            val isGroupConversation = names.isGroupConversation(conversation)
            if (!isGroupConversation || boundCall != callId || conversation != conversationId) return@launch
            inGroupConversation = true
            readNames()
        }
    }

    /**
     * L'appel est rattaché au groupe des présents (`call:conversation-changed`, #19650) : ses noms et son titre se
     * relisent là, une fois et dès le mouvement ; la preuve qui suit ne les relit pas. La conversation où il arrive
     * est sondée à son tour (#23611). Le mouvement déclare le groupe (#23633, #23728, iOS `adoptCallConversation` →
     * `markGroupConversation`) : l'appel ne cesse jamais d'être de groupe, et la sonde ne le dédit pas. Un autre appel
     * ne déplace rien.
     */
    fun moveToConversation(callId: String, conversationId: String) {
        if (scope == null || callId != this.callId || conversationId.isBlank() || conversationId == this.conversationId) return
        this.conversationId = conversationId
        namesJob?.cancel()
        namesJob = null
        declareGroupConversation()
        readNamesOfKnownGroup()
    }

    /**
     * Un signal de l'appel arrive : `true` quand il appartient au maillage (ou à personne) et que la connexion de
     * l'appel ne doit pas le traiter. Le premier membre qui m'offre devient mon principal quand je réponds.
     */
    fun claims(envelope: CallSignalEnvelope): Boolean {
        if (scope == null || envelope.callId != callId) return false
        val signal = envelope.signal
        val from = signal.from
        if (primaryUserId == null && !isOutgoing && signal.type == OFFER && !from.isNullOrBlank() && from != selfId) {
            primaryUserId = from
            publish()
        }
        if (!isGroupCall && GroupCallEvidence.fromSignal(signal.type, from, selfId, primaryUserId)) becomeGroup()
        return when (val destination = GroupSignalRouting.destination(from, selfId, primaryUserId, isGroupCall, primaryVacated)) {
            GroupSignalDestination.Primary -> false
            GroupSignalDestination.Ignore -> true
            is GroupSignalDestination.Mesh -> {
                GroupMeshSignal.from(signal)?.let { receive(it, destination.userId) }
                true
            }
        }
    }

    /** L'état de chaque lien du maillage, pour ce que je déclare de ma connexion au retour du socket (#26279). */
    val linkStates: List<CallLinkState> get() = links.values.map { it.linkState }

    /**
     * `call:participant-joined` : `true` quand l'arrivée appartient au maillage — la connexion de l'appel ne doit
     * alors ni s'adresser à elle ni lui offrir. L'appelant d'un groupe désigne son principal au premier arrivant.
     * [keptConnection] : l'arrivant déclare tenir sa connexion ; chaque lien décide sur SON état. [primaryKept] :
     * celui de la connexion de l'appel tient, son principal n'est pas reconstruit.
     */
    fun claimsArrival(userId: String?, keptConnection: Boolean = false, primaryKept: Boolean = false): Boolean {
        if (scope == null || userId.isNullOrBlank() || userId == selfId) return false
        if (primaryUserId == null) {
            if (isOutgoing) {
                primaryUserId = userId
                publish()
            }
            return false
        }
        if (!isGroupCall && GroupCallEvidence.fromArrival(userId, selfId, primaryUserId)) becomeGroup()
        if (!isGroupCall) return false
        if (userId == primaryUserId && !primaryVacated) {
            if (primaryKept || !isPrimaryReconnecting()) return false
            primaryDidReturn(userId)
        }
        servedMemberIds += userId
        departedMemberIds -= userId
        if (userId !in roster && roster.isFull) return true
        admit(knownArrivals[userId] ?: discovered(userId))
        publish()
        if (GroupSignalRouting.shouldOfferToArrival(userId, selfId, primaryUserId, isInCall = true, primaryVacated)) {
            reach(userId, keptConnection)
        }
        return true
    }

    /**
     * Un membre revenu qui tient sa connexion, sur un lien qui tient, n'est pas renégocié : la relance ICE répare.
     * Le média qui ne revient pas dans son délai est offert à neuf, comme avant.
     */
    private fun reach(userId: String, keptConnection: Boolean) {
        keptFallbacks.remove(userId)?.cancel()
        val link = links[userId]
        if (link == null || !CallKeptConnectionLaw.spares(keptConnection, link.holdsExchange, link.linkState)) {
            return offer(userId)
        }
        val scope = scope ?: return
        keptFallbacks[userId] = scope.launch {
            delay(CallKeptConnectionLaw.FALLBACK_DELAY_MS)
            keptFallbacks.remove(userId)
            if (links[userId] === link && CallKeptConnectionLaw.fallsBack(link.linkState)) offer(userId)
        }
    }

    /** Le nom, l'avatar et les médias d'un arrivant (`call:participant-joined`, charge complète). */
    fun onArrivalDetails(callId: String, arrival: GroupCallArrival) {
        if (callId != this.callId || arrival.userId == selfId) return
        knownArrivals[arrival.userId] = arrival
        if (arrival.isAudioEnabled != null || arrival.isVideoEnabled != null) mediaAsserted += arrival.userId
        if (arrival.userId !in roster) return
        roster = roster.admitting(arrival, isPrimary = arrival.userId == primaryUserId && !primaryVacated)
        publish()
    }

    /** `call:participant-left` : un membre du maillage s'en va, ou le principal laisse son siège à un groupe qui continue. */
    fun onParticipantLeft(callId: String, userId: String?) {
        if (callId != this.callId || userId.isNullOrBlank()) return
        servedMemberIds -= userId
        departedMemberIds += userId
        if (userId == primaryUserId && !primaryVacated) {
            primaryDidLeave()
            return
        }
        dropMember(userId)
    }

    /**
     * Le principal s'en va (`participant-left` ou `bye` in-band). S'il reste des membres, son siège se libère et
     * l'appel continue par le maillage : `true`. Sinon `false` — un duo, ou plus personne : l'appel finit comme avant.
     */
    fun primaryDidLeave(): Boolean {
        if (!isGroupCall) return false
        if (primaryVacated) return true
        val primary = primaryUserId ?: return false
        val remains = roster.members.any { it.userId != primary } || servedMemberIds.any { it != primary }
        if (!remains) return false
        primaryVacated = true
        dropMember(primary)
        return true
    }

    val isPrimaryVacated: Boolean get() = primaryVacated

    /**
     * Le principal revient (plantage, coupure) pendant que sa connexion se cherche (#13756, iOS `primaryDidReturn`,
     * #9111) : l'ancienne PeerConnection ne le reverra jamais. Son siège se libère et le maillage lui offre à neuf,
     * comme à tout membre — sans exiger qu'il reste quelqu'un d'autre, à la différence d'un départ.
     */
    private fun primaryDidReturn(primary: String) {
        primaryVacated = true
        dropMember(primary)
    }

    fun onMediaToggled(callId: String, userId: String?, mediaType: String, enabled: Boolean): Boolean {
        if (callId != this.callId || !isGroupCall || userId.isNullOrBlank()) return false
        val kind = GroupCallMediaKind.fromWire(mediaType) ?: return false
        if (userId in roster) mediaAsserted += userId
        roster = roster.applying(kind, enabled, userId)
        publish()
        return primaryVacated || userId != primaryUserId
    }

    fun setSendsAudio(enabled: Boolean) {
        sendsAudio = enabled
        links.values.forEach { it.setSendsAudio(enabled) }
    }

    fun setSendsVideo(enabled: Boolean) {
        sendsVideo = enabled
        links.values.forEach { it.setSendsVideo(enabled) }
    }

    /** La survie vidéo de l'appel fige aussi chaque lien du maillage (#13752, iOS `setSurvivalFloor`). */
    fun setSurvivalFloor(frozen: Boolean) {
        if (scope == null && links.isEmpty()) return
        survivalFrozen = frozen
        rebudgetVideo()
    }

    /**
     * Chaque lien encode à sa juste taille (#13752, iOS `rebudgetVideo`, #11292) : le débit montant se partage entre
     * tous les encodages — le principal tant qu'il tient son siège et chaque lien du maillage.
     */
    private fun rebudgetVideo() {
        val budget = GroupMeshVideoBudget.of(links.size, hasPrimary = primaryUserId != null && !primaryVacated, survivalFrozen)
        links.values.forEach { it.applyVideoBudget(budget.link) }
        primaryVideoCeiling(budget.primaryCeiling)
    }

    fun updateIceServers(servers: List<SocketIceServer>) {
        if (servers.isEmpty()) return
        iceServers = servers
        links.values.forEach { it.updateIceServers(servers) }
    }

    /** La fin de l'appel ferme tout. */
    fun teardown() {
        samplingJob?.cancel()
        samplingJob = null
        namesJob?.cancel()
        namesJob = null
        groupProbeJob?.cancel()
        groupProbeJob = null
        directory = GroupCallDirectory.EMPTY
        departedMemberIds.clear()
        mediaAsserted.clear()
        conversationId = ""
        detector = ActiveSpeakerDetector()
        speakingUserIds = emptySet()
        links.values.forEach { it.close() }
        links.clear()
        lastOfferAt.clear()
        keptFallbacks.values.forEach { it.cancel() }
        keptFallbacks.clear()
        survivalFrozen = false
        primaryVideoCeiling(null)
        knownArrivals.clear()
        servedMemberIds.clear()
        scope = null
        callId = ""
        primaryUserId = null
        isGroupCall = false
        inGroupConversation = false
        primaryVacated = false
        roster = GroupCallRoster(localUserId = selfId)
        publish()
    }

    private fun becomeGroup() {
        isGroupCall = true
        startSampling()
        readNames()
        val primary = primaryUserId ?: return
        admit(knownArrivals[primary] ?: GroupCallArrival(primary), isPrimary = true)
        roster = roster.updatingLink(GroupCallLinkState.Connected, primary)
        publish()
    }

    /**
     * Un membre que rien n'a annoncé : ce que la session servie dit de lui (nom, caméra, micro), sinon rien — jamais
     * ma caméra à moi (#19650, iOS `receive` qui recopiait `isLocalVideoEnabled`). `call:media-toggled` complète.
     */
    private fun discovered(userId: String): GroupCallArrival = directory.names[userId] ?: GroupCallArrival(userId)

    /** Admet un membre, nommé par l'annuaire là où son arrivée ne l'a pas fait. */
    private fun admit(arrival: GroupCallArrival, isPrimary: Boolean = false) {
        roster = roster.admitting(arrival, isPrimary).named(directory)
    }

    /**
     * Un membre découvert par son offre n'a jamais été annoncé : son nom vient de la conversation en cache, puis de
     * l'appel actif, lus UNE fois par appel (iOS `enrichNamesIfNeeded`) et réappliqués à chaque membre admis ensuite.
     * Les présents de la passerelle comptent quand le principal part, sauf ceux déjà partis.
     */
    private fun readNames() {
        val scope = scope ?: return
        if (namesJob != null) return
        val boundCall = callId
        namesJob = scope.launch {
            names.directoryFor(conversationId, boundCall).collect { read ->
                if (boundCall != callId) return@collect
                directory = read
                servedMemberIds += read.presentIds.filter { it != selfId && it !in departedMemberIds }
                roster = roster.named(read).withMediaFrom(read, mediaAsserted)
                publish()
            }
        }
    }

    /**
     * Deux `participant-joined` d'un même retour (reconnexion du socket, puis « Rejoindre ») ne font qu'UNE offre : la
     * seconde trouverait la première en pleine négociation et la casserait (iOS `offerDebounce`).
     */
    private fun offer(userId: String) {
        val now = clock()
        val last = lastOfferAt[userId]
        if (links[userId] != null && last != null && now - last < OFFER_DEBOUNCE_MILLIS) return
        links.remove(userId)?.close()
        val link = makeLink(userId) ?: return
        lastOfferAt[userId] = now
        link.offer()
    }

    private fun receive(signal: GroupMeshSignal, userId: String) {
        val existing = links[userId]
        if (existing == null && signal.kind != GroupMeshSignalKind.Offer) return
        if (existing == null) {
            if (userId !in roster && roster.isFull) return
            admit(knownArrivals[userId] ?: discovered(userId))
            publish()
        }
        (existing ?: makeLink(userId))?.receive(signal)
    }

    private fun makeLink(userId: String): GroupPeerLink? {
        val scope = scope ?: return null
        val id = callId
        val config = CallMeshPeerConfig(iceServers, sendsAudio = sendsAudio, sendsVideo = sendsVideo)
        val link = GroupPeerLink(
            remoteUserId = userId,
            isPolite = GroupSignalRouting.isPolitePeer(selfId, userId),
            scope = scope,
            onEvent = { event -> handle(event, userId, id) },
            openPeer = { callbacks -> factory.open(config, callbacks) },
        )
        if (!link.isOpen) {
            dropMember(userId)
            return null
        }
        links[userId] = link
        rebudgetVideo()
        return link
    }

    private fun handle(event: GroupPeerLinkEvent, userId: String, eventCallId: String) {
        if (eventCallId != callId || links[userId] == null) return
        when (event) {
            is GroupPeerLinkEvent.Signal -> sender.send(callId, to = userId, from = selfId, signal = event.signal)
            is GroupPeerLinkEvent.State -> {
                roster = roster.updatingLink(event.state, userId)
                publish()
            }
            GroupPeerLinkEvent.Failed -> dropMember(userId)
            is GroupPeerLinkEvent.RemoteVideo -> publish()
        }
    }

    private fun dropMember(userId: String) {
        keptFallbacks.remove(userId)?.cancel()
        mediaAsserted -= userId
        links.remove(userId)?.close()
        rebudgetVideo()
        roster = roster.removing(userId)
        detector = detector.forgetting(userId)
        speakingUserIds = detector.speakers
        publish()
    }

    /**
     * Qui parle (#13751), miroir de iOS `GroupCallMeshCoordinator.sampleAudioLevels` : toutes les 400 ms, le niveau
     * reçu du principal et de chaque lien du maillage nourrit [ActiveSpeakerDetector] ; l'écran n'est republié que si
     * l'ensemble des locuteurs change. Un relevé par lien et par intervalle, jamais par trame audio.
     */
    private fun startSampling() {
        val scope = scope ?: return
        if (samplingJob != null) return
        samplingJob = scope.launch {
            while (isActive) {
                delay(samplingIntervalMillis)
                sampleAudioLevels()
            }
        }
    }

    private suspend fun sampleAudioLevels() {
        if (!isGroupCall) return
        val boundCall = callId
        val current = links.entries.map { it.key to it.value }
        val levels = HashMap<String, Double>(current.size + 1)
        current.forEach { (userId, link) -> link.audioLevel()?.let { levels[userId] = it } }
        val primary = primaryUserId?.takeIf { !primaryVacated }
        val primaryLevels = primaryAudioLevels()
        if (primary != null) primaryLevels?.inbound?.let { levels[primary] = it }
        if (boundCall != callId) return
        val present = primaryUserId?.takeIf { !primaryVacated }
        val me = selfId.takeIf { it.isNotBlank() && !isLocalMicMuted() }
        if (me != null) primaryLevels?.outbound?.let { levels[me] = it }
        levels.keys.retainAll { it in links || it == present || it == me }
        detector = detector.recording(levels, clock())
        if (me == null && selfId.isNotBlank()) detector = detector.forgetting(selfId)
        val speakers = detector.speakers
        if (speakers != speakingUserIds) {
            speakingUserIds = speakers
            publish()
        }
    }

    private fun publish() {
        _ui.value = GroupCallMeshUi(
            isActive = scope != null && isGroupCall,
            roster = roster,
            primaryUserId = primaryUserId,
            isPrimaryVacated = primaryVacated,
            videoTracks = links.mapNotNull { (id, link) -> link.remoteVideoTrack?.let { id to it } }.toMap(),
            speakingUserIds = speakingUserIds,
            title = if (primaryVacated) GroupCallTitle.of(roster, directory.groupTitle) else null,
        )
    }

    private companion object {
        const val OFFER = "offer"
        const val NANOS_PER_MILLI = 1_000_000L
        const val OFFER_DEBOUNCE_MILLIS = 3_000L
    }
}

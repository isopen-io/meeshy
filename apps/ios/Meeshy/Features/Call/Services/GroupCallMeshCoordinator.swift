import Foundation
import Combine
import MeeshySDK
import os

/// Ce que la grille et `CallManager` demandent au maillage (#3585).
protocol GroupCallMeshProviding: AnyObject {
    var roster: GroupCallRoster { get }
    var speakingUserIds: Set<String> { get }
    var isGroupCallActive: Bool { get }
    func isGroupConversation(_ conversationId: String?) -> Bool
    func groupTitle(for conversationId: String?) -> String?
    func markGroupConversation(_ conversationId: String, title: String?)
    /// `true` quand le signal appartient au maillage — `CallManager` ne doit
    /// alors pas le traiter.
    func consume(signal: CallSignalPayload, callId: String) -> Bool
    func videoTrack(for userId: String) -> Any?
}

/// LE MAILLAGE D'UN APPEL DE GROUPE (#3585) — une connexion par membre
/// distant AUTRE que le pair principal que `CallManager` négocie déjà.
///
/// Loi d'offre du web (`engine.ts`) : le membre déjà dans l'appel offre au
/// nouveau venu à `call:participant-joined` ; le nouveau venu répond aux
/// offres qu'il reçoit. Une connexion qui échoue retire son membre sans
/// couper l'appel ; la fin de l'appel ferme tout.
@MainActor
final class GroupCallMeshCoordinator: ObservableObject, GroupCallMeshProviding {
    nonisolated deinit {}

    static let shared = GroupCallMeshCoordinator()

    @Published private(set) var roster: GroupCallRoster {
        didSet { retitleIfVacated() }
    }
    @Published private(set) var speakingUserIds: Set<String> = []
    @Published private(set) var isGroupCallActive = false
    /// Change à chaque piste vidéo reçue : la grille relit `videoTrack(for:)`.
    @Published private(set) var videoRevision = 0

    private weak var host: (any GroupCallHostProviding)?
    private let linkFactory: any GroupPeerLinkFactoryProviding
    private let signaling: any GroupCallSignalingProviding
    private let activeCalls: any ActiveCallServiceProviding
    private let now: () -> Date
    private let samplingInterval: Duration
    /// #11292 — le pair principal est un encodage parmi d'autres : le maillage lui
    /// pose le même plafond que ses liens ; `nil` le lui rend entier.
    private let primaryVideoCeiling: @MainActor (CallVideoBudget?) -> Void
    /// #19650 — le nom que CallKit montre de l'appel (écran verrouillé, Récents).
    private let systemCallName: @MainActor (String) -> Void
    /// #26800 — un chat rangé dans le Kernel ne se nomme sur aucun écran d'appel.
    private let isInKernel: @MainActor (String) -> Bool

    private var links: [String: any GroupPeerLinkProviding] = [:]
    private var iceServers: [IceServer] = []
    private var groupConversations: [String: String?] = [:]

    /// Le vrai nom de l'appel que l'on a nommé au système, et celui que le système montre.
    private var systemNamed: (conversationId: String, name: String, shown: String)?
    private var boundCallId: String?
    private var appliedMicMuted: Bool?
    private var appliedVideoEnabled: Bool?
    /// La survie vidéo de l'appel fige aussi chaque lien du maillage (#11292).
    private var survivalFrozen = false
    private var detector = ActiveSpeakerDetector()
    private var samplingTask: Task<Void, Never>?
    /// Les appels déjà enrichis (titre, participants) — BORNÉS : le coordinateur vit toute la session et
    /// chaque appel de groupe y laissait son id. Un appel ancien n'a plus rien à dédoublonner.
    private var enrichedCallIds = BoundedFIFOMap<String, Bool>(capacity: GroupCallMeshCoordinator.enrichedCallCapacity)
    nonisolated static let enrichedCallCapacity = 64
    private var knownSession: ActiveCallSession?
    /// Un iPhone appelé REJOINT la salle dès la sonnerie : les membres déjà
    /// là lui offrent avant qu'il décroche, et les arrivants suivants
    /// l'attendent comme offrant. Ces offres et ces arrivées patientent ici
    /// jusqu'au décroché.
    private var pendingSignals: [String: [GroupCallIncomingSignal]] = [:]
    private var pendingArrivals: [String] = []
    private static let pendingSignalLimit = 64

    init(
        linkFactory: any GroupPeerLinkFactoryProviding = WebRTCGroupPeerLinkFactory.shared,
        signaling: any GroupCallSignalingProviding = MessageSocketManager.shared,
        activeCalls: any ActiveCallServiceProviding = ActiveCallService.shared,
        now: @escaping () -> Date = Date.init,
        samplingInterval: Duration = .milliseconds(400),
        primaryVideoCeiling: @escaping @MainActor (CallVideoBudget?) -> Void = { CallManagerHost.shared.manager?.builtWebRTCService?.setGroupVideoCeiling($0) },
        systemCallName: @escaping @MainActor (String) -> Void = { name in CallManagerHost.shared.manager.map { CallKitCallName.report(name, on: $0) } },
        isInKernel: @escaping @MainActor (String) -> Bool = { ConversationLockManager.shared.mayBeInKernel($0) }
    ) {
        self.linkFactory = linkFactory
        self.signaling = signaling
        self.activeCalls = activeCalls
        self.now = now
        self.samplingInterval = samplingInterval
        self.primaryVideoCeiling = primaryVideoCeiling
        self.systemCallName = systemCallName
        self.isInKernel = isInKernel
        self.roster = GroupCallRoster(localUserId: "")
    }

    func attach(host: any GroupCallHostProviding) {
        self.host = host
        syncWithHost()
    }

    func isAttached(to candidate: any GroupCallHostProviding) -> Bool {
        host === candidate
    }

    // MARK: - Nature de l'appel

    func markGroupConversation(_ conversationId: String, title: String?) {
        guard !conversationId.isEmpty else { return }
        groupConversations[conversationId] = .some(title)
    }

    func isGroupConversation(_ conversationId: String?) -> Bool {
        guard let conversationId else { return false }
        return groupConversations[conversationId] != nil
    }

    /// Le nom du groupe tel que l'appel le montre : écran, bannière réduite, montages, Live Activity, écran verrouillé.
    func groupTitle(for conversationId: String?) -> String? {
        guard let conversationId, let title = groupConversations[conversationId] else { return nil }
        return isInKernel(conversationId) ? ProtectedConversationName.neutral : title
    }

    /// Le nom reçu de l'écran qui lance ou rejoint l'appel : celui d'un groupe se tait, celui d'une personne reste.
    func screenName(_ name: String, in conversationId: String) -> String {
        isGroupConversation(conversationId) && isInKernel(conversationId) ? ProtectedConversationName.neutral : name
    }

    /// Le nom d'un appel que je lance, pour l'écran verrouillé et les Récents du téléphone, qui se lisent sans code.
    func systemName(_ name: String, in conversationId: String) -> String {
        let shown = isInKernel(conversationId) ? ProtectedConversationName.neutral : name
        systemNamed = (conversationId, name, shown)
        return shown
    }

    /// Le système garde le nom reçu au départ de l'appel, quel que soit celui de l'écran : il se corrige à part.
    private func renameForSystem(_ conversationId: String) {
        guard let named = systemNamed, named.conversationId == conversationId else { return }
        let shown = systemName(named.name, in: conversationId)
        if shown != named.shown { systemCallName(shown) }
    }

    /// La conversation entre dans le Kernel, ou en sort, pendant son appel : l'appel qui portait son nom en change.
    func conversationNamesDidChange() {
        guard let host, let conversationId = host.groupConversationId else { return }
        renameForSystem(conversationId)
        guard isGroupCall else { return }
        retitleIfVacated()
        let served = groupConversations[conversationId] ?? nil
        let isSilent = isInKernel(conversationId)
        guard let former = isSilent ? served : ProtectedConversationName.neutral,
              let current = isSilent ? ProtectedConversationName.neutral : served,
              host.groupPrimaryDisplayName == former else { return }
        host.groupCallTitleDidChange(current)
    }

    private var isGroupCall: Bool { isGroupConversation(host?.groupConversationId) }

    /// #19650 — l'appel lancé en tête-à-tête vit désormais dans le groupe des
    /// présents : réactions, messages et transcription y vont. Le groupe est
    /// marqué AVANT que l'hôte ne change de conversation : l'appel ne cesse
    /// jamais d'être de groupe, et le maillage reste lié au même `callId`,
    /// liens ouverts compris. Aucune navigation forcée.
    func adoptCallConversation(_ event: CallConversationChangedEvent) {
        guard let host, event.callId == host.groupCallId, !event.conversationId.isEmpty,
              host.groupConversationId != event.conversationId else { return }
        markGroupConversation(event.conversationId, title: event.conversationTitle)
        host.groupConversationId = event.conversationId
        syncWithHost()
        let title = roster.callTitle(groupTitle: event.conversationTitle)
        systemCallName(systemName(title, in: event.conversationId))
    }

    /// #9085 — le principal a quitté un groupe qui continue. Son siège reste
    /// vide jusqu'à la fin de l'appel : le maillage porte alors TOUS les
    /// membres, l'ancien principal compris s'il revient. Promouvoir un lien du
    /// maillage au rang de principal n'est pas possible : la PeerConnection de
    /// `CallManager` porte la capture locale que chaque lien du maillage partage.
    private(set) var isPrimaryVacated = false

    /// Le pair que `CallManager` négocie, tant que son siège est tenu.
    private var primaryUserId: String? {
        isPrimaryVacated ? nil : host?.groupPrimaryUserId
    }

    /// #9085 — le principal s'en va (`participant-left` ou `bye` in-band). S'il
    /// reste des membres, son siège se libère et l'appel continue : `true`.
    /// Sinon `false` — un 1:1, ou plus personne : l'appel finit comme avant.
    @discardableResult
    func primaryDidLeave() -> Bool {
        guard isGroupCall else { return false }
        if isPrimaryVacated { return true }
        guard let primary = primaryUserId, remainsAnyone(besides: primary) else { return false }
        isPrimaryVacated = true
        dropMember(primary)
        host?.groupPrimaryDidVacate()
        return true
    }

    /// #9092 — qui la passerelle dit dans l'appel, liens ouverts ou non : la
    /// session servie au rattachement, puis `participant-joined` / `-left`.
    /// Un départ vu ici l'emporte sur une session lue avant lui.
    private var servedMemberIds: Set<String> = []
    private var departedMemberIds: Set<String> = []

    private func remainsAnyone(besides primary: String) -> Bool {
        roster.members.contains { $0.userId != primary } || servedMemberIds.contains { $0 != primary }
    }

    private func noteServed(_ userId: String) {
        guard userId != host?.groupLocalUserId else { return }
        servedMemberIds.insert(userId)
        departedMemberIds.remove(userId)
    }

    private func noteDeparted(_ userId: String) {
        servedMemberIds.remove(userId)
        departedMemberIds.insert(userId)
    }

    private var announcedTitle: String?

    /// #9091 — le siège vide, l'appel se nomme par ceux qui restent ; annoncé
    /// seulement quand le nom CHANGE (une bascule de micro ne le rejoue pas).
    private func retitleIfVacated() {
        guard isPrimaryVacated else { return }
        let title = roster.callTitle(groupTitle: groupTitle(for: host?.groupConversationId))
        guard title != announcedTitle else { return }
        announcedTitle = title
        host?.groupCallTitleDidChange(title)
    }

    // MARK: - Événements de la passerelle

    func handleIncomingCall(_ event: CallOfferData) {
        // La passerelle pose `conversation.type` : tout ce qui n'est pas une
        // conversation directe peut réunir plus de deux membres — et une
        // invitation (`isGroup`) fait d'un duo un groupe (#9084).
        guard event.isGroupCall else { return }
        markGroupConversation(event.conversationId, title: event.conversationTitle)
        adoptIceServers(event.iceServers)
        syncWithHost()
    }

    func handleParticipantJoined(_ event: CallParticipantData) {
        guard let host, event.callId == host.groupCallId, let arrival = GroupCallArrival(event) else { return }
        let local = host.groupLocalUserId
        guard arrival.userId != local else { return }
        adoptIceServers(event.iceServers)
        let primary = primaryUserId
        // Dans un appel direct, le seul arrivant est le principal : un tiers
        // prouve que l'appel est de groupe (appel reçu par VoIP à froid, sans
        // `call:initiated`).
        if let conversationId = host.groupConversationId, let primary, !primary.isEmpty, arrival.userId != primary, !isGroupCall {
            markGroupConversation(conversationId, title: nil)
        }
        guard isGroupCall else { return }
        syncWithHost()
        guard boundCallId == event.callId else { return }
        if arrival.userId == primary, host.isGroupPrimaryReconnecting { primaryDidReturn(arrival.userId) }
        noteServed(arrival.userId)
        guard roster.contains(arrival.userId) || !roster.isFull else {
            Logger.webrtc.info("[GROUP] arrival ignored — mesh full (\(self.roster.capacity))")
            return
        }
        roster = roster.admitting(arrival, isPrimary: arrival.userId == primaryUserId)
        guard isGroupCallActive else {
            pendingArrivals = pendingArrivals.filter { $0 != arrival.userId } + [arrival.userId]
            return
        }
        offer(to: arrival.userId)
    }

    /// #9111 — le principal revient (plantage, coupure) pendant que sa liaison
    /// se cherche : son ancienne PeerConnection ne le reverra jamais. Son siège
    /// se libère et le maillage lui offre à neuf, comme à tout membre — sans
    /// exiger qu'il reste quelqu'un d'autre, à la différence d'un départ.
    private func primaryDidReturn(_ primary: String) {
        guard !isPrimaryVacated else { return }
        isPrimaryVacated = true
        dropMember(primary)
        host?.groupPrimaryDidVacate()
    }

    /// Deux `participant-joined` d'un même retour (reconnexion du socket, puis
    /// « Rejoindre ») ne font qu'UNE offre : la seconde trouverait la première
    /// en pleine négociation et la casserait.
    private var lastOfferAt: [String: Date] = [:]
    private static let offerDebounce: TimeInterval = 3

    private func offer(to userId: String) {
        guard let host, GroupSignalRouting.shouldOfferToArrival(
            arrivalUserId: userId,
            localUserId: host.groupLocalUserId,
            primaryUserId: primaryUserId,
            isInCall: host.isGroupCallEngaged,
            primaryVacated: isPrimaryVacated
        ) else { return }
        if links[userId] != nil, let last = lastOfferAt[userId], now().timeIntervalSince(last) < Self.offerDebounce { return }
        links[userId]?.close()
        links[userId] = nil
        guard let link = makeLink(to: userId) else { return }
        lastOfferAt[userId] = now()
        Task { await link.offer() }
    }

    func handleParticipantLeft(_ event: CallParticipantData) {
        guard let host, event.callId == host.groupCallId, let userId = event.userId else { return }
        noteDeparted(userId)
        if userId == primaryUserId, primaryDidLeave() { return }
        dropMember(userId)
    }

    func handleMediaToggled(_ event: CallMediaToggleData) {
        guard let host, event.callId == host.groupCallId, isGroupCall,
              let userId = event.userId, let kind = GroupCallMediaKind(rawValue: event.mediaType) else { return }
        roster = roster.applying(kind, enabled: event.enabled, for: userId)
    }

    func handleIceServersRefreshed(_ event: CallIceServersRefreshedData) {
        guard event.callId == host?.groupCallId else { return }
        adoptIceServers(event.iceServers)
        links.values.forEach { $0.updateIceServers(iceServers) }
    }

    func consume(signal: CallSignalPayload, callId: String) -> Bool {
        guard let host, callId == host.groupCallId else { return false }
        inferGroupFromOffer(signal, host: host)
        let destination = GroupSignalRouting.destination(
            from: signal.from,
            localUserId: host.groupLocalUserId,
            primaryUserId: primaryUserId,
            isGroupCall: isGroupCall,
            primaryVacated: isPrimaryVacated
        )
        switch destination {
        case .primary:
            return false
        case .ignore:
            return true
        case .mesh(let userId):
            guard let incoming = GroupCallIncomingSignal(signal) else { return true }
            receive(incoming, from: userId)
            return true
        }
    }

    /// Un appel direct n'a qu'un pair qui m'offre : l'offre d'un AUTRE membre du
    /// même appel, mon principal déjà désigné, prouve que l'appel est de groupe
    /// (#19238) — même preuve que le tiers de `handleParticipantJoined`.
    private func inferGroupFromOffer(_ signal: CallSignalPayload, host: any GroupCallHostProviding) {
        guard !isGroupCall, signal.type == GroupCallSignalKind.offer.rawValue,
              let conversationId = host.groupConversationId,
              let primary = primaryUserId, !primary.isEmpty,
              let from = signal.from, !from.isEmpty, from != primary, from != host.groupLocalUserId else { return }
        markGroupConversation(conversationId, title: nil)
    }

    private func receive(_ signal: GroupCallIncomingSignal, from userId: String) {
        syncWithHost()
        guard boundCallId != nil else { return }
        guard isGroupCallActive else {
            buffer(signal, from: userId)
            return
        }
        let existing = links[userId]
        guard existing != nil || signal.kind == .offer else { return }
        if existing == nil {
            guard roster.contains(userId) || !roster.isFull else { return }
            if !roster.contains(userId) { roster = roster.admitting(servedArrival(of: userId)) }
            enrichNamesIfNeeded()
        }
        guard let link = existing ?? makeLink(to: userId) else { return }
        Task { await link.receive(signal) }
    }

    /// Un membre découvert par son offre n'a rien annoncé de ses médias : la
    /// session servie dit les SIENS (#19650) ; sans elle, caméra éteinte jusqu'à
    /// son premier `media-toggled` — jamais MA caméra, qui ne dit rien de la sienne.
    private func servedArrival(of userId: String) -> GroupCallArrival {
        let served = knownSession?.participants.first { $0.userId == userId }
        return GroupCallArrival(
            userId: userId,
            isAudioEnabled: served?.isMuted.map { !$0 },
            isVideoEnabled: served?.isVideoOff.map { !$0 }
        )
    }

    private func buffer(_ signal: GroupCallIncomingSignal, from userId: String) {
        let queued = signal.kind == .offer ? [] : (pendingSignals[userId] ?? [])
        guard signal.kind == .offer || !queued.isEmpty else { return }
        pendingSignals[userId] = Array((queued + [signal]).suffix(Self.pendingSignalLimit))
    }

    // MARK: - Suivi de l'appel tenu par CallManager

    /// Relu à chaque changement d'état, de micro ou de caméra de `CallManager`.
    func syncWithHost() {
        guard let host, let callId = host.groupCallId, isGroupCall, host.isGroupCallLive else {
            teardown()
            return
        }
        if boundCallId != callId {
            teardown()
            boundCallId = callId
            roster = GroupCallRoster(localUserId: host.groupLocalUserId)
            // #9092 — lue dès la sonnerie : au décroché, la passerelle a déjà
            // dit qui est dans l'appel, même sans aucun lien ouvert.
            enrichNamesIfNeeded()
        }
        adoptPrimary(host)
        guard host.isGroupCallEngaged else { return }
        let becameActive = !isGroupCallActive
        if becameActive { isGroupCallActive = true }
        applyLocalMedia(host)
        startSampling()
        if becameActive {
            flushPending()
            enrichNamesIfNeeded()
        }
    }

    private func flushPending() {
        let signals = pendingSignals
        let arrivals = pendingArrivals
        pendingSignals = [:]
        pendingArrivals = []
        signals.forEach { userId, queued in queued.forEach { receive($0, from: userId) } }
        arrivals.filter { links[$0] == nil && roster.contains($0) }.forEach { offer(to: $0) }
    }

    private func adoptPrimary(_ host: any GroupCallHostProviding) {
        guard let primary = primaryUserId, !primary.isEmpty, primary != host.groupLocalUserId else { return }
        if let ancien = links.removeValue(forKey: primary) {
            ancien.close()
            rebudgetVideo()
        }
        let name = host.groupPrimaryDisplayName.flatMap { $0.isEmpty ? nil : $0 }
        let admitted = roster.admitting(GroupCallArrival(userId: primary, displayName: name), isPrimary: true)
        roster = admitted.updatingLink(host.isGroupPrimaryConnected ? .connected : .connecting, for: primary)
    }

    private func applyLocalMedia(_ host: any GroupCallHostProviding) {
        let muted = host.isLocalMicMuted
        let video = host.isLocalVideoEnabled
        if appliedMicMuted != muted {
            appliedMicMuted = muted
            links.values.forEach { $0.setAudioEnabled(!muted) }
        }
        if appliedVideoEnabled != video {
            appliedVideoEnabled = video
            let current = Array(links.values)
            Task { for link in current { await link.setVideoEnabled(video) } }
        }
    }

    // MARK: - Connexions

    private func makeLink(to userId: String) -> (any GroupPeerLinkProviding)? {
        guard let host, let callId = host.groupCallId else { return nil }
        let local = host.groupLocalUserId
        let configuration = GroupPeerLinkConfiguration(
            localUserId: local,
            remoteUserId: userId,
            iceServers: iceServers.isEmpty ? IceServer.defaultServers : iceServers,
            isPolite: CallNegotiationRules.isPolitePeer(localUserId: local, remoteUserId: userId),
            sendsAudio: !host.isLocalMicMuted,
            sendsVideo: host.isLocalVideoEnabled
        )
        let link = linkFactory.makeLink(configuration) { [weak self] event in
            self?.handle(event, from: userId, callId: callId)
        }
        links[userId] = link
        rebudgetVideo()
        return link
    }

    /// **Chaque lien encode à sa juste taille** (#11292) : le débit montant se
    /// partage entre tous les encodages — le principal et chaque lien du maillage.
    func setSurvivalFloor(_ frozen: Bool) {
        guard boundCallId != nil || !links.isEmpty else { return }
        survivalFrozen = frozen
        rebudgetVideo()
    }

    private func rebudgetVideo() {
        let encodes = links.count + (primaryUserId == nil ? 0 : 1)
        let share = CallVideoBudget.meshLink(encodes: encodes)
        let budget = survivalFrozen ? CallVideoBudget.survivalFloor : share
        links.values.forEach { $0.applyVideoBudget(budget) }
        primaryVideoCeiling(links.isEmpty ? nil : share)
    }

    private func handle(_ event: GroupPeerLinkEvent, from userId: String, callId: String) {
        guard boundCallId == callId, links[userId] != nil else { return }
        switch event {
        case .signal(let signal):
            guard let local = host?.groupLocalUserId else { return }
            signaling.emitCallSignal(callId: callId, type: signal.kind.rawValue, payload: signal.payload(from: local, to: userId))
        case .state(let state):
            roster = roster.updatingLink(state, for: userId)
        case .failed:
            Logger.webrtc.warning("[GROUP] mesh link failed — member dropped, call continues")
            dropMember(userId)
        case .remoteVideo:
            videoRevision += 1
        case .controlOpened, .control:
            // Le maillage n'ouvre aucun canal de contrôle : il sert l'aperçu.
            break
        }
    }

    private func dropMember(_ userId: String) {
        links[userId]?.close()
        links[userId] = nil
        rebudgetVideo()
        roster = roster.removing(userId)
        detector = detector.forgetting(userId)
        speakingUserIds = detector.speakers
    }

    func videoTrack(for userId: String) -> Any? {
        if let primary = primaryUserId, userId == primary { return host?.primaryRemoteVideoTrack }
        return links[userId]?.remoteVideoTrack
    }

    private func adoptIceServers(_ servers: [SocketIceServer]?) {
        guard let servers, !servers.isEmpty else { return }
        iceServers = servers.map(IceServer.init)
    }

    /// L'appareil qui REJOINT un groupe ne reçoit aucun `participant-joined`
    /// pour les membres déjà là : leurs noms et leurs médias viennent de la
    /// session de l'appel, lue par son id (#19650) — `GET /calls/:id` répond à
    /// l'invité qui n'est pas encore membre, là où la route de conversation lui
    /// répond 404. Lue UNE fois par appel, puis ses noms se réappliquent à
    /// chaque membre découvert plus tard.
    private func enrichNamesIfNeeded() {
        guard let callId = boundCallId else { return }
        if let knownSession, knownSession.id == callId {
            enrich(with: knownSession, callId: callId, appliesMedia: false)
            return
        }
        guard enrichedCallIds[callId] == nil else { return }
        enrichedCallIds[callId] = true
        Task { [weak self, activeCalls] in
            guard let session = try? await activeCalls.callSession(callId: callId) else { return }
            self?.enrich(with: session, callId: callId, appliesMedia: true)
        }
    }

    /// Les médias servis ne s'appliquent qu'à la LECTURE de la session : une
    /// session déjà lue ne revient jamais sur un `media-toggled` plus récent.
    private func enrich(with session: ActiveCallSession, callId: String, appliesMedia: Bool) {
        guard boundCallId == callId, session.id == callId else { return }
        knownSession = session
        session.participants
            .filter { !$0.hasLeft && !departedMemberIds.contains($0.userId) }
            .forEach { noteServed($0.userId) }
        roster = session.participants.reduce(roster) { current, participant in
            guard current.contains(participant.userId) else { return current }
            let name = participant.user?.displayName ?? participant.user?.username
            return current.admitting(GroupCallArrival(
                userId: participant.userId,
                displayName: name,
                avatarURL: participant.user?.avatar,
                isAudioEnabled: appliesMedia ? participant.isMuted.map { !$0 } : nil,
                isVideoEnabled: appliesMedia ? participant.isVideoOff.map { !$0 } : nil
            ))
        }
    }

    // MARK: - Qui parle

    private func startSampling() {
        guard samplingTask == nil else { return }
        let interval = samplingInterval
        samplingTask = Task { [weak self] in
            while !Task.isCancelled {
                guard await cancellableSleep(for: interval), !Task.isCancelled, let self else { return }
                await self.sampleAudioLevels()
            }
        }
    }

    func sampleAudioLevels() async {
        guard let host, isGroupCallActive else { return }
        let primary = primaryUserId
        let primaryLevels = await host.primaryAudioLevels()
        let current = links
        var levels: [String: Double] = [:]
        for (userId, link) in current {
            if let level = await link.audioLevel() { levels[userId] = level }
        }
        if let primary, let primaryLevel = primaryLevels?.primary { levels[primary] = primaryLevel }
        if let localLevel = primaryLevels?.local, !host.isLocalMicMuted { levels[host.groupLocalUserId] = localLevel }
        detector = detector.recording(levels, at: now())
        let speakers = detector.speakers
        if speakers != speakingUserIds { speakingUserIds = speakers }
    }

    // MARK: - Fin

    private func teardown() {
        samplingTask?.cancel()
        samplingTask = nil
        links.values.forEach { $0.close() }
        links = [:]
        survivalFrozen = false
        primaryVideoCeiling(nil)
        boundCallId = nil
        isPrimaryVacated = false
        lastOfferAt = [:]
        announcedTitle = nil
        servedMemberIds = []
        departedMemberIds = []
        knownSession = nil
        pendingSignals = [:]
        pendingArrivals = []
        appliedMicMuted = nil
        appliedVideoEnabled = nil
        detector = ActiveSpeakerDetector()
        if !speakingUserIds.isEmpty { speakingUserIds = [] }
        if !roster.members.isEmpty { roster = GroupCallRoster(localUserId: roster.localUserId) }
        if isGroupCallActive { isGroupCallActive = false }
    }
}

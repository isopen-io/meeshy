import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le cercle sur le profil d'un Ami ou d'un Proche (#13940) : le niveau COMMUN que `GET /relations` sert à l'appelant —
/// donc visible des deux seuls —, et la demande du cran suivant quand la loi de demande la laisse proposer.
///
/// - **Cache d'abord** : le même store que « Mes cercles » ; le niveau se peint avant le réseau.
/// - **Rien n'est fabriqué** : sans lien servi (ou sous Connaissance), `shownLevel` est `nil` et le profil garde son
///   badge d'avant.
/// - **Optimiste** : la demande s'applique localement avant la file durable, et se défait si la file y renonce.
/// - **Rétrograder / annuler le lien** (#14910) : un cran sous le niveau EFFECTIF à la fois, `public` à Connaissance ;
///   appliqué localement, envoyé, défait en cas d'échec ; le cache des liens est invalidé, l'amitié oubliée sous Ami.
@MainActor
final class ProfileCircleViewModel: ObservableObject {

    private static let requestsPage = 50

    let userId: String

    @Published private(set) var link: RelationLink?
    @Published private(set) var pendingLevel: RelationLevel?
    @Published var notice: String?
    /// La montée qui n'est pas partie (#19611, planche `Etat-Erreur` vue 2) : « Notre cercle » le dit, avec « Réessayer ».
    @Published private(set) var failedRaise: RelationLevel?
    @Published private(set) var isLowering = false
    @Published private(set) var didUnlink = false
    /// Le niveau auquel la passerelle juge les outils de cercle (`accessLevel`, #16623) ; `nil` tant qu'il n'est pas lu.
    @Published private(set) var toolLevel: RelationLevel?
    /// La proposition de cercle que CETTE personne m'a faite, au-dessus du commun (#19449) ; `nil` sinon.
    @Published private(set) var receivedProposal: ProfileCircleProposal?
    /// Un lien ou un verdict a été lu (cache, liste, détail), ou la lecture s'est achevée : le niveau d'outil est résolu.
    @Published private(set) var hasReadRelation = false
    /// Le verrou du Sang servi (#20361) : au Sang verrouillé, la position, la batterie et le reste sont partagés d'office
    /// — aucune demande ni offre de partage ne se montre. `.open` tant que le serveur ne le sert pas.
    @Published private(set) var bloodLock: RelationBloodLock = .open

    /// Les propositions répondues ou remises à plus tard ici : une relecture ne les ramène pas.
    private var setAside: Set<String> = []
    /// Le chargement en vol : la pilule, « Notre cercle » et la face Actions partagent ce modèle, un seul chargement part.
    private var loading: Task<Void, Never>?
    /// Une revalidation par ouverture de la fiche : remonter la face Actions ne relance rien.
    private var hasLoaded = false
    /// La lecture du verrou de ce chargement, partie dès que le lien s'est montré au Sang.
    private var lockReading: Task<Bool, Never>?
    /// Les gestes locaux sur le lien (baisse, acceptation) : un lien servi lu AVANT l'un d'eux ne l'écrase pas.
    private var linkEdits = 0
    private var linkEditsInFlight = 0

    private let relations: RelationsProviding
    private let friendService: FriendServiceProviding
    private let offlineQueue: OfflineQueueing
    private let networkMonitor: any NetworkMonitorProviding
    private let now: () -> Date
    private let linksStore: @concurrent @Sendable () async -> GRDBCacheStore<String, RelationLink>
    private let cachedReceived: @concurrent @Sendable () async -> [FriendRequest]
    private let forgetFriendship: @MainActor (String) async -> Void
    private let locks: BloodLockProviding

    init(
        userId: String,
        relations: RelationsProviding,
        friendService: FriendServiceProviding,
        offlineQueue: OfflineQueueing,
        networkMonitor: any NetworkMonitorProviding,
        now: @escaping () -> Date = { Date() },
        linksStore: @escaping @concurrent @Sendable () async -> GRDBCacheStore<String, RelationLink> = CirclesLinkStore.live,
        cachedReceived: @escaping @concurrent @Sendable () async -> [FriendRequest] = ReceivedCircleRequests.none,
        forgetFriendship: @escaping @MainActor (String) async -> Void,
        locks: BloodLockProviding? = nil
    ) {
        self.userId = userId
        self.relations = relations
        self.friendService = friendService
        self.offlineQueue = offlineQueue
        self.networkMonitor = networkMonitor
        self.now = now
        self.linksStore = linksStore
        self.cachedReceived = cachedReceived
        self.forgetFriendship = forgetFriendship
        self.locks = locks ?? BloodLockHolder.center()
        bloodLock = self.locks.lock(for: userId)
    }

    nonisolated deinit {}

    /// Le niveau commun, Connaissance et au-dessus ; `nil` sinon.
    var shownLevel: RelationLevel? {
        guard let level = link?.effectiveLevel, level >= .acquaintance else { return nil }
        return level
    }

    /// Le cran que l'on peut demander maintenant ; `nil` s'il est verrouillé, au sommet, ou déjà demandé.
    var offeredRaise: RelationLevel? {
        guard pendingLevel == nil, shownLevel != nil, case .available(let target)? = link?.raiseOffer(now: now()) else {
            return nil
        }
        return target
    }

    /// Le Bring se PROPOSE dès Ami, par le lien affiché ou par le verdict servi — entre deux comptes de l'équipe, Sang
    /// sans lien (#16623). La ligne ne s'affiche ensuite que si `GET /bring/:userId` l'ouvre : rien n'est déduit d'un rôle.
    var offersBring: Bool {
        max(shownLevel ?? .public, toolLevel ?? .public) >= .friend
    }

    /// Le talkie se PROPOSE dès Proche (D-4), par le lien affiché ou par le verdict servi. La passerelle rejuge à chaque
    /// appui ; un `TALKIE_NOT_ALLOWED` se dit sur la carte, qui ne disparaît plus (#16927, #19732).
    var offersTalkie: Bool {
        max(shownLevel ?? .public, toolLevel ?? .public) >= .close
    }

    /// « Regarder ou écouter ensemble » se PROPOSE dès Proche (feature `together`, #17011), par le lien affiché ou par le
    /// verdict servi. La passerelle rejuge à chaque invitation (#17097).
    var offersTogether: Bool {
        max(shownLevel ?? .public, toolLevel ?? .public) >= RelationFeature.together.minimumLevel
    }

    /// La batterie de la personne (#14147) : le détail et mon partage dès Proche (`device.battery`), la demande de
    /// relevé au Sang seulement (`device.battery.pull`). La passerelle rejuge à chaque lecture et à chaque demande.
    var offersBattery: Bool {
        effectiveToolLevel >= RelationFeature.deviceBattery.minimumLevel
    }

    var offersBatteryPull: Bool {
        effectiveToolLevel >= RelationFeature.deviceBatteryPull.minimumLevel
    }

    /// Entre Sangs, le partage est actif d'office ; à Proche, il se consent une fois.
    var batteryAsksConsent: Bool {
        effectiveToolLevel == .close
    }

    /// « Prévenir {name} si mon téléphone est injoignable » (#18737) : dès Proche (`device.unreachable`). La passerelle
    /// rejuge à chaque lecture.
    var offersPhoneReachability: Bool {
        effectiveToolLevel >= RelationFeature.deviceUnreachable.minimumLevel
    }

    /// Entre Sangs, le partage est actif d'office ; à Proche, il se consent une fois — comme la batterie.
    var phoneReachabilityAsksConsent: Bool {
        effectiveToolLevel == .close
    }

    /// « Prévenir si je ne réponds pas » (#18738) : entre Sangs (`safety.inactivity`), accordé par défaut et retirable.
    var offersInactivity: Bool {
        effectiveToolLevel >= RelationFeature.safetyInactivity.minimumLevel
    }

    /// « Montrer quand je suis en appel » (#18753) : entre Sangs et dans l'équipe (`device.call`), accordé par défaut
    /// et retirable.
    var offersPhoneCall: Bool {
        effectiveToolLevel >= RelationFeature.deviceCall.minimumLevel
    }

    /// « Partager mon sommeil » (#18740) : dès Proche (`device.sleep`), fermé par défaut, derrière l'accord global.
    var offersSleep: Bool {
        effectiveToolLevel >= RelationFeature.deviceSleep.minimumLevel
    }

    /// « Partager mon mode de déplacement » (#18742) : entre Sangs et dans l'équipe (`device.motion`), jamais pré-coché,
    /// derrière la coupure globale. Le détail se montre seulement si la personne me le partage.
    var offersMotion: Bool {
        effectiveToolLevel >= RelationFeature.deviceMotion.minimumLevel
    }

    /// « Prévenir si ma montre détecte une chute » (#18748) : entre Sangs (`health.fall`), accordé par défaut une fois mon
    /// accord donné, retirable.
    var offersFall: Bool {
        effectiveToolLevel >= RelationFeature.healthFall.minimumLevel
    }

    /// « Le prévenir si je ne me sens pas bien » (#18749) : entre Sangs (`health.unwell`), coché par défaut une fois mon
    /// accord donné, retirable, jamais verrouillé.
    var offersUnwell: Bool {
        effectiveToolLevel >= RelationFeature.healthUnwell.minimumLevel
    }

    /// « Partager mes pas du jour avec {nom} » (#18750) : entre Sangs (`health.activity`), coché par défaut une fois mon
    /// accord donné, retirable, jamais verrouillé.
    var offersDailyActivity: Bool {
        effectiveToolLevel >= RelationFeature.healthActivity.minimumLevel
    }

    /// « Lui montrer quand je suis dispo pour un appel » (#18743) : dès Ami (`presence.callAvailability`), coché par
    /// défaut, retirable, jamais verrouillé.
    var offersCallAvailability: Bool {
        effectiveToolLevel >= RelationFeature.presenceCallAvailability.minimumLevel
    }

    private var effectiveToolLevel: RelationLevel {
        max(shownLevel ?? .public, toolLevel ?? .public)
    }

    /// Le cercle auquel la face Actions juge ce qui reste fermé (#18870) : le même que celui qui PROPOSE les outils,
    /// pour qu'une opération ne soit jamais à la fois offerte et verrouillée.
    var toolGateLevel: RelationLevel { effectiveToolLevel }

    /// Ce que la fiche apprend du cercle (#18870) : le lien montré et le niveau d'outil, `nil` avant toute lecture. La
    /// fiche y juge si écrire part en demande — au niveau qui propose les outils.
    var standing: ProfileRelationStanding {
        ProfileRelationStanding(linked: claimsTheSlot, toolLevel: hasReadRelation ? toolGateLevel : nil)
    }

    /// « Partager ma position » se PROPOSE dès Ami (feature `location.temporary`, #16983), par le lien affiché ou par le
    /// verdict servi. La passerelle rejuge la loi à chaque envoi et ne sert rien sous Ami.
    var offersSharedLocation: Bool {
        max(shownLevel ?? .public, toolLevel ?? .public) >= RelationFeature.locationTemporary.minimumLevel
            && !bloodLock.locksPositionAndTitle
    }

    /// Le cercle occupe l'emplacement de la fiche : un lien est montré, ou vient d'être annulé ici.
    var claimsTheSlot: Bool { shownLevel != nil || didUnlink }

    /// Les gestes de baisse proposés (planche `Autre-Cercle`) : le cran sous le niveau affiché, puis l'annulation du lien
    /// dès qu'il est au-dessus de Connaissance ; à Connaissance, l'annulation seule.
    var offeredLowerings: [ProfileCircleLowering] {
        guard let level = shownLevel, let below = RelationRequestRule.rung(below: level) else { return [] }
        return below == .public ? [.unlink] : [.demote(below), .unlink]
    }

    /// Le premier geste de baisse : le cran inférieur, l'annulation du lien à Connaissance.
    var offeredLowering: ProfileCircleLowering? { offeredLowerings.first }

    /// « Notre cercle » (#18870) : seulement pour un lien montré, rien n'est fabriqué sans lui.
    var ourCircle: OurCircleSummary? {
        guard shownLevel != nil, let link else { return nil }
        return OurCircleSummary.make(link, pending: pendingLevel)
    }

    var summary: String? {
        link.flatMap { CircleProgressSummary.make($0, now: now()).text(levelTitle: CircleLevelNames.title(of:)) }
    }

    /// Regroupé : un appel pendant un chargement en vol l'attend, un appel après lui ne relance rien.
    func load() async {
        guard !hasLoaded else { return }
        if let loading {
            await loading.value
            return
        }
        let task = Task<Void, Never> { [weak self] in
            guard let self else { return }
            await self.performLoad()
        }
        loading = task
        await task.value
        loading = nil
        hasLoaded = true
    }

    /// Après un geste qui change le lien hors de ce modèle (le rituel du Sang scellé) : une relecture, même déjà chargé.
    func reload() async {
        await loading?.value
        hasLoaded = false
        await load()
    }

    private func performLoad() async {
        let relations = self.relations
        let userId = self.userId
        let edits = linkEdits
        async let detail = servedDetail()
        async let requests = pendingBetweenUs()
        let store = await linksStore()
        let loader = CacheFirstLoader(store: store, key: CirclesViewModel.cacheKey, networkMonitor: networkMonitor)
        let fetch: @Sendable () async throws -> [RelationLink] = { try await relations.links() }
        let apply: @MainActor @Sendable ([RelationLink]) -> Void = { [weak self] served in
            guard let self, self.servedLinkMayApply(since: edits) else { return }
            self.link = served.first { $0.userId == userId }
            self.hasReadRelation = true
            self.askBloodLockWithTheSheet()
        }
        let revalidation = await loader.load(fetch: fetch, setLoadState: { _ in }, apply: apply)
        let cached = await cachedReceived()
        paintProposal(from: cached)
        await revalidation?.value
        await applyServedDetail(await detail, since: edits)
        hasReadRelation = true
        askBloodLockWithTheSheet()
        let served = await requests
        applyPendingRequest(served, since: edits)
        paintProposal(from: served ?? cached)
        await settleBloodLock()
    }

    /// Le verrou se demande quand le lien SE MONTRE au Sang, l'instant où les rangées de sa fiche demandent leurs réglages :
    /// quand la face Actions est ouverte, une requête pour tous (#26646), que le lien vienne du cache, même expiré, ou du
    /// réseau. Une fiche ouverte sur la Vitrine n'a pas encore ces rangées : elles en font une de plus en paraissant.
    private func askBloodLockWithTheSheet() {
        guard lockReading == nil, effectiveToolLevel >= .blood else { return }
        lockReading = Task { [weak self] in await self?.loadBloodLock() ?? false }
    }

    /// Une réponse qu'un geste a écartée, ou une lecture en échec, se redemande une fois, si le lien est encore au Sang.
    private func settleBloodLock() async {
        let isLearned = await lockReading?.value ?? false
        lockReading = nil
        if !isLearned { _ = await loadBloodLock() }
    }

    /// Le verrou n'existe qu'au Sang : sous lui, aucune lecture de plus. Faux quand rien n'est appris : pas un Sang, un geste
    /// a déplacé le lien entre-temps, ou la lecture a échoué — la fiche garde alors ce que le centre sait.
    private func loadBloodLock() async -> Bool {
        guard effectiveToolLevel >= .blood else { return false }
        let edits = linkEdits
        let served = await locks.refresh(userId)
        guard servedLinkMayApply(since: edits) else { return false }
        bloodLock = served ?? locks.lock(for: userId)
        return served != nil
    }

    /// Faux dès qu'un geste local a touché le lien depuis le début de la lecture, ou en touche un maintenant.
    private func servedLinkMayApply(since edits: Int) -> Bool {
        linkEditsInFlight == 0 && linkEdits == edits
    }

    private func beginLinkEdit() {
        linkEdits += 1
        linkEditsInFlight += 1
    }

    private func endLinkEdit() {
        linkEditsInFlight -= 1
    }

    /// `GET /relations/:userId` : le niveau commun, le blocage de montée et le verdict d'outil, posés APRÈS la liste —
    /// le détail gagne sur une liste en cache dont la revalidation a échoué (une baisse silencieuse, RG-07) et
    /// invalide alors le cache des liens. Le lien lui-même quand la liste ne le portait pas. Un échec garde l'affiché.
    private func applyServedDetail(_ detail: RelationLink?, since edits: Int) async {
        guard let served = detail, servedLinkMayApply(since: edits) else { return }
        toolLevel = served.toolLevel
        hasReadRelation = true
        guard let current = link else {
            if served.effectiveLevel >= .acquaintance { link = served }
            return
        }
        link = Self.merged(current, with: served)
        guard served.effectiveLevel != current.effectiveLevel else { return }
        await linksStore().invalidate(for: CirclesViewModel.cacheKey)
    }

    /// Ma baisse, faite sur un autre de mes appareils (#19366) : le lien affiché la prend tout de suite, une lecture partie
    /// avant elle ne la défait pas, et le détail de cette seule personne se relit (ce qu'on peut encore demander ne voyage
    /// pas). L'écho de mon propre geste ne change rien.
    func receive(lowered event: RelationLevelLoweredEvent) async {
        guard linkEditsInFlight == 0, let current = link else { return }
        let lowered = current.lowered(by: event)
        guard lowered != current else { return }
        linkEdits += 1
        let edits = linkEdits
        link = lowered
        toolLevel = Self.toolLevelAfterLowering(toolLevel, link: current.effectiveLevel, to: event.effectiveLevel)
        if event.effectiveLevel < .blood {
            locks.record(.open, for: userId)
            bloodLock = .open
        }
        await applyServedDetail(await servedDetail(), since: edits)
    }

    /// Le lien de la liste, corrigé par le détail servi : son niveau commun, son blocage et son verdict d'outil ; sur un
    /// niveau qui a changé, la progression et le cran atteint sont ceux du détail, jamais ceux de l'ancien cercle.
    private static func merged(_ current: RelationLink, with served: RelationLink) -> RelationLink {
        let agrees = served.effectiveLevel == current.effectiveLevel
        return RelationLink(
            userId: current.userId,
            effectiveLevel: served.effectiveLevel,
            grantedByMe: current.grantedByMe,
            since: current.since,
            progress: agrees ? current.progress : served.progress,
            eligibleFor: agrees ? current.eligibleFor : served.eligibleFor,
            raiseBlockedUntil: served.raiseBlockedUntil ?? current.raiseBlockedUntil,
            canRaise: served.canRaise ?? current.canRaise,
            accessLevel: served.accessLevel ?? current.accessLevel
        )
    }

    /// Après MA baisse, le niveau d'outil suit le lien ; seul un verdict servi AU-DESSUS du lien (deux comptes de
    /// l'équipe, #16623) ne dépend pas de lui et reste.
    private static func toolLevelAfterLowering(_ tool: RelationLevel?, link: RelationLevel, to target: RelationLevel) -> RelationLevel? {
        guard let tool, tool <= link else { return tool }
        return min(tool, target)
    }

    /// `GET /relations/:userId` pour CETTE personne ; `nil` sur échec ou réponse d'une autre.
    private func servedDetail() async -> RelationLink? {
        guard let served = try? await relations.link(userId: userId), served.userId.lowercased() == userId.lowercased() else {
            return nil
        }
        return served
    }

    /// Les demandes en attente entre CETTE personne et moi, dans les deux sens et filtrées par la passerelle (#19450,
    /// #26653) : la fiche ne transporte pas les demandes des autres, et aucune ne se perd au-delà d'une première page.
    /// `nil` sur échec.
    private func pendingBetweenUs() async -> [FriendRequest]? {
        try? await friendService.friendRequests(
            direction: .any, status: "pending", q: nil, peerId: userId, cursor: nil, limit: Self.requestsPage
        ).data
    }

    private func applyPendingRequest(_ requests: [FriendRequest]?, since edits: Int) {
        guard let requests, pendingLevel == nil, servedLinkMayApply(since: edits) else { return }
        pendingLevel = requests.first { $0.status == "pending" && $0.receiverId == userId }?.requestedLevel
    }

    /// Instantané -> local -> file durable -> retour arrière.
    @discardableResult
    func requestRaise() async -> Bool {
        guard let target = offeredRaise else { return false }
        pendingLevel = target
        failedRaise = nil
        do {
            try await CircleRaiseSender(offlineQueue: offlineQueue).send(to: userId, level: target) { [weak self] in
                self?.pendingLevel = nil
                self?.failedRaise = target
                self?.notice = String(localized: "circles.notice.requestFailed", defaultValue: "Impossible d'envoyer la demande", bundle: .main)
                HapticFeedback.error()
            }
            HapticFeedback.success()
            return true
        } catch {
            pendingLevel = nil
            failedRaise = target
            notice = String(localized: "circles.notice.requestFailed", defaultValue: "Impossible d'envoyer la demande", bundle: .main)
            HapticFeedback.error()
            return false
        }
    }

    // MARK: - Une proposition reçue (#19449, planche `Autre-Cercle`)

    /// Une liste non servie garde ce que le cache a peint.
    private func paintProposal(from requests: [FriendRequest]) {
        receivedProposal = ProfileCircleProposal.received(in: requests, from: userId, common: shownLevel, setAside: setAside)
    }

    /// Instantané -> local -> file durable -> retour arrière. Une proposition de Sang ne s'accepte que par le rituel
    /// (le serveur refuse `PATCH accept` : `RELATION_RITUAL_REQUIRED`) : la carte reste jusqu'au scellement.
    func acceptProposal(name: String) async -> ProfileCircleProposalAnswer {
        guard let proposal = receivedProposal, let current = link else { return .notSent }
        guard proposal.level != .blood else { return .opensRitual(CircleRitualTarget(userId: userId, name: name)) }
        let pendingBefore = pendingLevel
        beginLinkEdit()
        defer { endLinkEdit() }
        setAside.insert(proposal.requestId)
        receivedProposal = nil
        link = Self.accepted(current, at: proposal.level)
        if let waiting = pendingLevel, waiting <= proposal.level { pendingLevel = nil }
        let restore: @MainActor () -> Void = { [weak self] in
            self?.restore(proposal, undoing: (link: current, pending: pendingBefore))
        }
        do {
            try await CircleAnswerSender(offlineQueue: offlineQueue).send(proposal.requestId, action: .accept, onExhausted: restore)
            await linksStore().invalidate(for: CirclesViewModel.cacheKey)
            HapticFeedback.success()
            return .answered
        } catch {
            restore()
            return .notSent
        }
    }

    /// Instantané -> local -> file durable -> retour arrière. Le refus ne se lit pas chez l'autre (RG-07).
    @discardableResult
    func declineProposal() async -> Bool {
        guard let proposal = receivedProposal else { return false }
        setAside.insert(proposal.requestId)
        receivedProposal = nil
        let restore: @MainActor () -> Void = { [weak self] in
            self?.restore(proposal)
        }
        do {
            try await CircleAnswerSender(offlineQueue: offlineQueue).send(proposal.requestId, action: .reject, onExhausted: restore)
            return true
        } catch {
            restore()
            return false
        }
    }

    /// « Plus tard » : rien ne part, la carte se range pour cette ouverture de la fiche.
    func postponeProposal() {
        guard let proposal = receivedProposal else { return }
        setAside.insert(proposal.requestId)
        receivedProposal = nil
    }

    /// La carte revient ; une acceptation défaite rend aussi le lien et ma demande d'avant.
    private func restore(_ proposal: ProfileCircleProposal,
                         undoing acceptance: (link: RelationLink, pending: RelationLevel?)? = nil) {
        setAside.remove(proposal.requestId)
        receivedProposal = proposal
        if let acceptance {
            link = acceptance.link
            pendingLevel = acceptance.pending
        }
        notice = String(localized: "circles.notice.respondFailed", defaultValue: "Impossible de répondre à la demande", bundle: .main)
        HapticFeedback.error()
    }

    /// Le lien après MON acceptation : la personne accorde déjà le cran proposé, le mien le rejoint.
    private static func accepted(_ link: RelationLink, at level: RelationLevel) -> RelationLink {
        RelationLink(
            userId: link.userId,
            effectiveLevel: max(link.effectiveLevel, level),
            grantedByMe: max(link.grantedByMe, level),
            since: link.since,
            progress: link.progress,
            eligibleFor: nil,
            raiseBlockedUntil: link.raiseBlockedUntil,
            canRaise: link.canRaise,
            accessLevel: link.accessLevel
        )
    }

    /// Instantané -> local -> réseau -> retour arrière. Silencieux pour l'autre (RG-07). Sans geste nommé, le cran
    /// inférieur ; un geste qui n'est pas proposé ne part pas.
    @discardableResult
    func lower(_ requested: ProfileCircleLowering? = nil) async -> Bool {
        guard !isLowering, let current = link, let lowering = requested ?? offeredLowering,
              offeredLowerings.contains(lowering) else { return false }
        let target = lowering.level
        let pendingBefore = pendingLevel
        let toolBefore = toolLevel
        isLowering = true
        beginLinkEdit()
        failedRaise = nil
        defer {
            isLowering = false
            endLinkEdit()
        }
        link = current.lowered(to: target)
        toolLevel = Self.toolLevelAfterLowering(toolBefore, link: current.effectiveLevel, to: target)
        if let waiting = pendingLevel, waiting > target { pendingLevel = nil }
        do {
            let served = try await relations.lower(userId: userId, to: target)
            link = served.effectiveLevel <= target ? served : current.lowered(to: target)
            didUnlink = target == .public
            if target < .blood {
                locks.record(.open, for: userId)
                bloodLock = .open
            }
            await linksStore().invalidate(for: CirclesViewModel.cacheKey)
            if target < .friend { await forgetFriendship(userId) }
            if let reread = await servedDetail() { toolLevel = reread.toolLevel }
            HapticFeedback.success()
            return true
        } catch {
            link = current
            toolLevel = toolBefore
            pendingLevel = pendingBefore
            bloodLock = locks.lock(for: userId)
            notice = String(localized: "circles.notice.lowerFailed", defaultValue: "La modification n'a pas pu être enregistrée.", bundle: .main)
            HapticFeedback.error()
            return false
        }
    }
}

/// Le geste de baisse d'un lien : un cran plus bas, ou la sortie du cercle à Connaissance.
nonisolated enum ProfileCircleLowering: Hashable {
    case demote(RelationLevel)
    case unlink

    var level: RelationLevel {
        switch self {
        case .demote(let level): return level
        case .unlink: return .public
        }
    }
}

/// Les libellés IMPÉRATIFS d'un lien (#14910, décision porteur) : une clé par cercle visé, jamais un gabarit
/// « Promouvoir en X » / « Rétrograder en X ». Monter : Soyons amis, Soyons proches, Devenons sang ; descendre : Restons
/// proches, Restons amis, Restons en contact ; à Connaissance, « Annuler le lien ».
enum ProfileCircleWording {
    static func promote(to level: RelationLevel) -> String? {
        switch level {
        case .friend: return String(localized: "circles.promote.friend", defaultValue: "Soyons amis", bundle: .main)
        case .close: return String(localized: "circles.promote.close", defaultValue: "Soyons proches", bundle: .main)
        case .blood: return String(localized: "circles.promote.blood", defaultValue: "Devenons sang", bundle: .main)
        case .public, .community, .acquaintance: return nil
        }
    }

    static func promoteAccessibility(to level: RelationLevel, name: String) -> String? {
        switch level {
        case .friend:
            return String(format: String(localized: "circles.promote.friend.a11y", defaultValue: "Soyons amis : demander le niveau Ami à %@", bundle: .main), name)
        case .close:
            return String(format: String(localized: "circles.promote.close.a11y", defaultValue: "Soyons proches : demander le niveau Proche à %@", bundle: .main), name)
        case .blood:
            return String(format: String(localized: "circles.promote.blood.a11y", defaultValue: "Devenons sang : demander le niveau Sang à %@", bundle: .main), name)
        case .public, .community, .acquaintance:
            return nil
        }
    }
}

extension ProfileCircleLowering {
    /// Le libellé du bouton ET de l'action destructive du dialogue.
    var label: String {
        switch self {
        case .demote(.close): return String(localized: "circles.demote.close", defaultValue: "Restons proches", bundle: .main)
        case .demote(.friend): return String(localized: "circles.demote.friend", defaultValue: "Restons amis", bundle: .main)
        case .demote: return String(localized: "circles.demote.acquaintance", defaultValue: "Restons en contact", bundle: .main)
        case .unlink: return String(localized: "circles.action.unlink", defaultValue: "Annuler le lien", bundle: .main)
        }
    }

    /// Ce que la baisse change, dit avant de la confirmer : silencieuse pour l'autre (RG-07), 30 jours avant sa demande.
    func confirmationBody(name: String, from level: RelationLevel) -> String {
        switch self {
        case .demote(let target):
            return String(
                format: String(localized: "circles.demote.confirm.body", defaultValue: "%1$@ passera de %2$@ à %3$@. Tu perdras ce que %2$@ partage. %1$@ n'en sera pas averti(e) et ne pourra pas te redemander de remonter avant 30 jours.", bundle: .main),
                name, CircleLevelNames.title(of: level), CircleLevelNames.title(of: target)
            )
        case .unlink:
            return String(format: String(localized: "circles.unlink.confirm.body", defaultValue: "Vous ne serez plus liés : plus aucun cercle commun. %@ n'en sera pas averti(e) et ne pourra pas te redemander de lien avant 30 jours.", bundle: .main), name)
        }
    }

    func confirmationTitle(name: String) -> String {
        switch self {
        case .demote(.close):
            return String(format: String(localized: "circles.demote.close.confirm.title", defaultValue: "Rester seulement proches avec %@ ?", bundle: .main), name)
        case .demote(.friend):
            return String(format: String(localized: "circles.demote.friend.confirm.title", defaultValue: "Rester seulement amis avec %@ ?", bundle: .main), name)
        case .demote:
            return String(format: String(localized: "circles.demote.acquaintance.confirm.title", defaultValue: "Rester seulement en contact avec %@ ?", bundle: .main), name)
        case .unlink:
            return String(format: String(localized: "circles.unlink.confirm.title", defaultValue: "Annuler le lien avec %@ ?", bundle: .main), name)
        }
    }
}

/// UN modèle de cercle par personne tant qu'une vue le tient (#18870) : la pilule sous le nom, « Notre cercle » et la
/// face Actions lisent le même lien — une baisse faite dans la feuille se voit aussitôt sur la fiche, jamais deux vérités.
/// Faible : la fiche fermée, le modèle s'en va.
@MainActor
enum ProfileCircleModels {
    private final class WeakModel {
        weak var model: ProfileCircleViewModel?
        init(_ model: ProfileCircleViewModel) { self.model = model }
        nonisolated deinit {}
    }

    private static var models: [String: WeakModel] = [:]

    static func model(for userId: String, make: () -> ProfileCircleViewModel) -> ProfileCircleViewModel {
        let key = userId.lowercased()
        if let held = models[key]?.model { return held }
        models = models.filter { $0.value.model != nil }
        let created = make()
        models[key] = WeakModel(created)
        return created
    }

    /// Le modèle qu'une vue tient en ce moment ; `nil` si la fiche est fermée.
    static func open(for userId: String) -> ProfileCircleViewModel? {
        models[userId.lowercased()]?.model
    }

    static func model(for userId: String) -> ProfileCircleViewModel {
        model(for: userId) { ProfileCircleViewModel(userId: userId) }
    }
}

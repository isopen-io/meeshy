import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

@MainActor
final class CommunityDetailViewModel: ObservableObject, CommunityDetailModeling {
    nonisolated deinit {}

    @Published var community: MeeshyCommunity?
    @Published var conversations: [APIConversation] = [] {
        didSet { conversationTitles = communityConversationTitles(conversations, readerId: currentUserId()) }
    }
    @Published private(set) var conversationTitles: [String: String] = [:]
    /// La passerelle sert les conversations par pages (#23601) : il en reste.
    @Published private(set) var hasMoreConversations = false
    @Published private(set) var isLoadingMoreConversations = false
    /// La page suivante a échoué : rien ne repart seul (aucune boucle hors
    /// ligne), « Réessayer » la redemande.
    @Published private(set) var conversationsPageFailed = false
    /// La première page a échoué sur une fiche lue (#21900) : l'onglet dit
    /// l'échec et « Réessayer » ; une liste déjà lue reste, sans rien dire.
    @Published private(set) var conversationsFirstPageFailed = false
    @Published private(set) var isLoadingConversations = false
    @Published var isMember = false
    @Published var isCreator = false
    @Published var isAdmin = false
    @Published var currentUserRole: MemberRole = .member
    @Published var isLoading = false
    @Published var errorMessage: String?
    @Published private(set) var loadFailure: CommunityLoadFailure?
    /// La communauté valide chaque entrée (#19429) : on y DEMANDE à entrer.
    @Published private(set) var requiresJoinApproval = false
    /// La demande du lecteur attend un administrateur ou un modérateur (#19869).
    @Published private(set) var joinRequestPending = false
    /// Un refus de la jonction dit dans la langue du lecteur (délai après un refus).
    @Published private(set) var joinRefusal: CommunityJoinRefusal?
    /// La demande du lecteur a été refusée (#19948) : « Demande refusée »
    /// jusqu'à cette date — servie par le détail ou annoncée en direct.
    @Published private(set) var joinDeclinedUntil: Date?
    /// Un intendant a mis en pause les arrivées par le lien (#19661) — servi
    /// par le détail, ou appris d'un refus `COMMUNITY_LINK_PAUSED`.
    @Published private(set) var joinLinkPaused = false
    /// Un signalement part (#21974) : un second toucher ne double rien.
    @Published private(set) var isReporting = false
    @Published private(set) var isLeaving = false
    @Published private(set) var leaveFailure: CommunityLeaveOutcome?
    @Published private(set) var isJoining = false
    @Published private(set) var joinFailure: CommunityJoinFailure?

    let communityId: String
    /// Le lecteur est arrivé par l'adresse partagée (`?via=link`, #20332) :
    /// rejoindre compte l'entrée comme venue du lien.
    let arrivesThroughLink: Bool
    private let service: CommunityServiceProviding
    /// Le signalement (#21974), remis par l'hôte : sans lui, rien ne s'offre.
    private let reports: ReportServiceProviding?
    private let currentUserId: @MainActor () -> String
    private let postsCache: @MainActor () async -> CommunityPostsCache?
    private let myCommunities: MyCommunitiesWrites
    private var liveUpdates: AnyCancellable?
    private var liveMembers: AnyCancellable?
    private var liveDeletions: AnyCancellable?
    private var liveDecisions: AnyCancellable?
    private let now: @MainActor () -> Date
    private let memberLane = OrderedEventLane()
    static let conversationsPageSize = 20
    private var conversationsOffset = 0
    /// Change à chaque première page ou oubli : une page suivante partie avant
    /// ne s'ajoute pas à une liste relue depuis.
    private var conversationsGeneration = 0

    /// `communityUpdates` : `community:updated` (#18439) réécrit l'identité
    /// affichée — nom, description, avatar, bannière, confidentialité,
    /// effectif — sans relance réseau ni toucher au rôle du lecteur.
    /// `memberChanges` : `community:member-*` (#18767) recopie l'effectif et
    /// fait suivre le rôle du lecteur quand le geste le concerne.
    /// `deletions` : `community:deleted` (#19591) rend la fiche indisponible
    /// sur-le-champ, puis la relit en silence.
    /// `joinDecisions` : `community:join-request-decided` (#19948) fait passer
    /// « Demande envoyée » à « Demande refusée » sans relecture.
    init(
        communityId: String,
        arrivesThroughLink: Bool = false,
        service: CommunityServiceProviding = CommunityService.shared,
        reports: ReportServiceProviding? = nil,
        currentUserId: @escaping @MainActor () -> String = { AuthManager.shared.currentUser?.id ?? "" },
        postsCache: @escaping @MainActor () async -> CommunityPostsCache? = { nil },
        communityUpdates: AnyPublisher<CommunityUpdatedEvent, Never> = CommunityUpdateChannel.live,
        memberChanges: AnyPublisher<CommunityMemberChange, Never> = CommunityMemberChannel.live,
        deletions: AnyPublisher<String, Never> = CommunityDeletedChannel.live,
        joinDecisions: AnyPublisher<CommunityJoinRequestDecidedEvent, Never> = CommunityJoinRequestChannel.liveDecisions,
        myCommunities: MyCommunitiesWrites = .live,
        now: @escaping @MainActor () -> Date = { Date() }
    ) {
        self.communityId = communityId
        self.arrivesThroughLink = arrivesThroughLink
        self.service = service
        self.reports = reports
        self.currentUserId = currentUserId
        self.postsCache = postsCache
        self.myCommunities = myCommunities
        self.now = now
        self.liveUpdates = communityUpdates
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in self?.apply(event) }
        self.liveMembers = memberChanges
            .relay(through: memberLane) { [weak self] change in await self?.apply(change) }
        self.liveDeletions = deletions
            .relay(through: memberLane) { [weak self] communityId in await self?.applyDisappearance(of: communityId) }
        self.liveDecisions = joinDecisions
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in self?.apply(event) }
    }

    /// Le refus de la demande du lecteur : la charge dit déjà la date, rien ne
    /// se relit. Une autre communauté, une charge illisible ou un lecteur déjà
    /// entré par une autre porte ne changent rien.
    func apply(_ decided: CommunityJoinRequestDecidedEvent) {
        guard decided.communityId == communityId, !isMember,
              let until = decided.refusedUntil, until > now() else { return }
        joinRequestPending = false
        joinDeclinedUntil = until
    }

    /// La communauté regardée a été supprimée ou désactivée : l'écran dit
    /// aussitôt qu'elle n'est plus disponible — plus aucun geste n'est offert —,
    /// oublie ses canaux et ses publications gardées, la retire de « mes
    /// communautés », puis la relit sans indicateur (un compte qui la lit
    /// encore la retrouve).
    func applyDisappearance(of disappearedId: String) async {
        guard disappearedId == communityId else { return }
        community = nil
        forgetConversations()
        isCreator = false
        adopt(role: nil)
        joinRequestPending = false
        joinDeclinedUntil = nil
        loadFailure = .refused
        await forgetCachedPosts()
        await myCommunities.remove(communityId)
        await loadServed(showsProgress: false)
    }

    func apply(_ event: CommunityUpdatedEvent) {
        guard let updated = community?.applying(event) else { return }
        community = updated
    }

    /// Un tiers : l'effectif seul. Le lecteur : son rôle suit — promu, il
    /// gère ; sorti (d'un autre appareil, ou retiré), il perd ses droits, ses
    /// canaux et les publications gardées, et la fiche se relit (une
    /// communauté privée cesse de lui être servie) ; entré d'ailleurs, la
    /// fiche se relit pour servir ce qu'un membre lit.
    func apply(_ change: CommunityMemberChange) async {
        guard change.communityId == communityId else { return }
        if let updated = community?.applying(change) { community = updated }
        guard change.concerns(readerId: currentUserId()) else { return }
        let wasMember = isMember
        adopt(role: change.role)
        switch (wasMember, isMember) {
        case (true, false):
            forgetConversations()
            await forgetCachedPosts()
            await myCommunities.remove(communityId)
            await loadServed()
        case (false, true):
            let reader = currentUserId()
            await forgetCachedPosts()
            if let joined = await loadServed() { await addToMyCommunities(joined, joinedBy: reader) }
        default:
            return
        }
    }

    func load() async {
        await loadServed()
    }

    /// Ce que le serveur sert de la communauté, `nil` sur un échec.
    @discardableResult
    private func loadServed(showsProgress: Bool = true) async -> APICommunity? {
        if showsProgress { isLoading = true }
        defer { if showsProgress { isLoading = false } }

        do {
            let apiCommunity = try await service.get(communityId: communityId)
            community = apiCommunity.toCommunity()
            applyMembership(of: apiCommunity)
            loadFailure = nil

            if isMember {
                await loadFirstConversationsPage()
            } else {
                hasMoreConversations = false
            }
            return apiCommunity
        } catch {
            loadFailure = Self.loadFailure(for: error)
            return nil
        }
    }

    /// La première page des conversations (#21900) : son échec ne fait pas
    /// tomber la fiche déjà lue. Une liste déjà lue reste affichée (rien ne
    /// s'efface hors ligne) ; une liste vide dit l'échec.
    private func loadFirstConversationsPage() async {
        do {
            let firstPage = try await service.getConversations(
                communityId: communityId, offset: 0, limit: Self.conversationsPageSize
            )
            adoptFirstConversationsPage(firstPage)
        } catch {
            conversationsFirstPageFailed = conversations.isEmpty
        }
    }

    /// « Réessayer » de l'onglet après une première page échouée.
    func retryConversations() async {
        guard isMember, conversationsFirstPageFailed, !isLoadingConversations else { return }
        isLoadingConversations = true
        defer { isLoadingConversations = false }
        await loadFirstConversationsPage()
    }

    private func adoptFirstConversationsPage(_ page: OffsetPaginatedAPIResponse<[APIConversation]>) {
        conversationsGeneration += 1
        conversations = page.data
        conversationsOffset = page.data.count
        hasMoreConversations = !page.data.isEmpty && page.pagination?.hasMore == true
        conversationsPageFailed = false
        conversationsFirstPageFailed = false
    }

    private func forgetConversations() {
        conversationsGeneration += 1
        conversations = []
        conversationsOffset = 0
        hasMoreConversations = false
        conversationsPageFailed = false
        conversationsFirstPageFailed = false
    }

    /// La page suivante, demandée en arrivant au bout de la liste (#23601).
    /// Une page à la fois ; une conversation déjà lue ne se double pas ; une
    /// page vide clôt la liste.
    func loadMoreConversations() async {
        guard isMember, hasMoreConversations, !isLoadingMoreConversations, !conversationsPageFailed else { return }
        let generation = conversationsGeneration
        let offset = conversationsOffset
        isLoadingMoreConversations = true
        defer { isLoadingMoreConversations = false }
        do {
            let page = try await service.getConversations(
                communityId: communityId, offset: offset, limit: Self.conversationsPageSize
            )
            guard generation == conversationsGeneration else { return }
            let known = Set(conversations.map(\.id))
            conversations += page.data.filter { !known.contains($0.id) }
            conversationsOffset = offset + page.data.count
            hasMoreConversations = !page.data.isEmpty && page.pagination?.hasMore == true
        } catch {
            guard generation == conversationsGeneration else { return }
            conversationsPageFailed = true
        }
    }

    func retryMoreConversations() async {
        guard conversationsPageFailed else { return }
        conversationsPageFailed = false
        await loadMoreConversations()
    }

    /// #7816 — la cause d'un échec se lit par la loi unique de l'app
    /// (`ContentFetchFailure.classify`), jamais par le message brut du serveur.
    nonisolated static func loadFailure(for error: Error) -> CommunityLoadFailure {
        switch ContentFetchFailure.classify(error) {
        case .forbidden, .notFound: return .refused
        case .network: return .network
        case .server: return .server
        }
    }

    /// `currentUserRole` (servi par le détail depuis #6378) fait foi ; `members`
    /// n'est lu que si un ancien serveur le portait, puis le créateur vaut admin.
    private func applyMembership(of apiCommunity: APICommunity) {
        let readerId = currentUserId()
        let creatorMatch = apiCommunity.createdBy == readerId
        let servedRole = apiCommunity.currentUserRole.flatMap(MemberRole.init(rawValue:))
        let recordRole = apiCommunity.members?.first(where: { $0.userId == readerId })?.communityRole
        isCreator = creatorMatch
        requiresJoinApproval = apiCommunity.requiresJoinApproval == true
        joinLinkPaused = apiCommunity.joinLinkPaused == true
        adopt(role: servedRole ?? recordRole)
        joinRequestPending = !isMember && apiCommunity.currentUserJoinRequest == "pending"
        joinDeclinedUntil = isMember ? nil : apiCommunity.joinDeclinedUntil(now: now())
    }

    /// Publier dans la communauté (#21455) : la règle de la passerelle
    /// (`mayPublishInCommunity`), lue sur l'appartenance servie.
    var mayPublish: Bool {
        CommunityPublication.offersCreation(isMember: isMember, isCreator: isCreator)
    }

    /// Inviter (#22349) : la règle de `POST /communities/:id/invite`, lue sur
    /// le rôle servi. Tant que la fiche n'est pas lue, rien n'est offert.
    var canInvite: Bool {
        guard let community, isMember else { return false }
        return CommunityInviteRule.mayInvite(role: currentUserRole, isPrivate: community.isPrivate)
    }

    /// Le créateur vaut admin quand aucun rôle n'est tenu.
    private func adopt(role served: MemberRole?) {
        let role = served ?? (isCreator ? .admin : nil)
        isMember = role != nil
        currentUserRole = role ?? .member
        isAdmin = currentUserRole.hasMinimumRole(.admin) || isCreator
        if isMember { joinRequestPending = false; joinDeclinedUntil = nil }
    }

    /// Une communauté qui valide chaque entrée dit « Demande envoyée » dès le
    /// toucher, et le défait si le serveur refuse. Une demande ne fait membre de
    /// rien : ni rôle, ni effectif, ni « mes communautés » avant l'acceptation,
    /// qui arrive par `community:member-joined`.
    ///
    /// #18290 N4 — une adhésion en vol ne repart pas, et un échec qui n'est pas
    /// un refus nommé se dit sous le bouton. Un 409 dit que le lecteur est déjà
    /// membre : l'état voulu est atteint, la fiche servie le montre.
    func joinCommunity() async {
        guard !isJoining, !joinRequestPending, !isDeclined else { return }
        let reader = currentUserId()
        let asksForEntry = requiresJoinApproval
        joinRefusal = nil
        joinFailure = nil
        isJoining = true
        if asksForEntry { joinRequestPending = true } else { isLoading = true }
        defer { isLoading = false; isJoining = false }
        do {
            switch try await service.join(communityId: communityId, viaLink: arrivesThroughLink) {
            case .pending:
                requiresJoinApproval = true
                joinRequestPending = !isMember
            case .joined:
                await settleJoined(by: reader)
            }
        } catch {
            joinRequestPending = false
            if Self.isAlreadyMember(error) { await settleJoined(by: reader); return }
            joinRefusal = CommunityJoinRefusal.classify(error)
            if joinRefusal == .linkPaused { joinLinkPaused = true }
            if joinRefusal == nil { joinFailure = Self.joinFailure(of: error) }
            errorMessage = error.localizedDescription
        }
    }

    private func settleJoined(by reader: String) async {
        joinRequestPending = false
        await forgetCachedPosts()
        // #18935 — la bande Communautés et le partage la voient au retour.
        if let joined = await loadServed() { await addToMyCommunities(joined, joinedBy: reader) }
    }

    private static func isAlreadyMember(_ error: Error) -> Bool {
        if case .server(409, _) = MeeshyError.from(error) { return true }
        return false
    }

    private static func joinFailure(of error: Error) -> CommunityJoinFailure {
        if case .network = MeeshyError.from(error) { return .offline }
        return .failed
    }

    /// La pause se dit AVANT le geste, et seulement à qui arrive par le lien :
    /// une communauté publique reste joignable par sa fiche.
    var linkArrivalPaused: Bool {
        arrivesThroughLink && joinLinkPaused && !isMember
    }

    /// Avant la date servie, une nouvelle demande serait refusée (403
    /// `COMMUNITY_JOIN_COOLDOWN`) : rien ne part.
    private var isDeclined: Bool {
        joinDeclinedUntil.map { $0 > now() } ?? false
    }

    /// #22354, #18290 N1 — l'écran ne se ferme que sur `left`. Un 404 dit que
    /// la communauté ou l'adhésion ne sont plus là : l'état voulu est atteint,
    /// l'appareil l'oublie comme après un départ servi.
    @discardableResult
    func leaveCommunity() async -> CommunityLeaveOutcome {
        guard !isLeaving else { return .ignored }
        isLeaving = true
        leaveFailure = nil
        defer { isLeaving = false }
        do {
            try await service.leave(communityId: communityId)
        } catch {
            let outcome = Self.leaveOutcome(of: error)
            guard outcome == .left else {
                leaveFailure = outcome
                return outcome
            }
        }
        await forgetCachedPosts()
        await myCommunities.remove(communityId)
        return .left
    }

    private static func leaveOutcome(of error: Error) -> CommunityLeaveOutcome {
        switch MeeshyError.from(error) {
        case .server(404, _): return .left
        case .network: return .offline
        default: return .failed
        }
    }

    /// Signaler la communauté (#21974) : tout lecteur sauf son créateur, la règle
    /// de la passerelle (#21973). Sans fiche lue, rien ne s'offre.
    var mayReport: Bool {
        reports != nil && community != nil && !isCreator
    }

    /// Le motif et le mot partent tels quels ; un 404 se lit « introuvable »
    /// sans dire pourquoi, tout autre échec rend la main pour renvoyer.
    func report(type: String, reason: String?) async -> CommunityReportOutcome {
        guard mayReport, !isReporting, let reports else { return .ignored }
        isReporting = true
        defer { isReporting = false }
        do {
            try await reports.reportCommunity(communityId: communityId, reportType: type, reason: reason)
            return .sent
        } catch {
            return ContentFetchFailure.classify(error) == .notFound ? .unreachable : .failed
        }
    }

    /// #19311 — « mes communautés » est celle du compte qui a fait le geste :
    /// un compte changé pendant l'aller-retour ne reçoit pas la communauté de
    /// l'autre (le magasin partagé est celui du compte CONNECTÉ à l'écriture).
    private func addToMyCommunities(_ joined: APICommunity, joinedBy reader: String) async {
        guard isMember, currentUserId() == reader else { return }
        await myCommunities.add(joined)
    }

    /// #16878 — les publications de l'onglet sont lues sous le rôle du
    /// lecteur : un départ ne laisse pas celles d'une communauté privée sur
    /// l'appareil, une adhésion fait relire ce qu'un membre peut lire.
    private func forgetCachedPosts() async {
        await postsCache()?.invalidate(for: CommunityPostsViewModel.cacheKey(communityId: communityId))
    }
}

/// Ce qu'un signalement de communauté a donné (#21974).
nonisolated enum CommunityReportOutcome: Equatable, Sendable {
    case sent
    /// La passerelle ne la trouve pas pour ce lecteur (404) : on ne dit pas pourquoi.
    case unreachable
    case failed
    /// Rien n'est parti : le créateur, ou un envoi déjà en cours.
    case ignored
}

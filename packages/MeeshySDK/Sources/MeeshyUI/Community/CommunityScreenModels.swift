import Foundation
import Combine
import MeeshySDK

@MainActor
public protocol CommunityListModeling: ObservableObject {
    var communities: [MeeshyCommunity] { get }
    var isLoading: Bool { get }
    var hasMore: Bool { get }
    var searchText: String { get set }

    func loadIfNeeded() async
    func refresh() async
    func loadMore() async
}

@MainActor
public protocol CommunityDetailModeling: ObservableObject {
    var communityId: String { get }
    var community: MeeshyCommunity? { get }
    var conversations: [APIConversation] { get }
    var conversationTitles: [String: String] { get }
    /// La passerelle sert les conversations par pages (#23601) : il en reste.
    var hasMoreConversations: Bool { get }
    var isLoadingMoreConversations: Bool { get }
    /// La page suivante a échoué : rien ne repart seul, « Réessayer » la redemande.
    var conversationsPageFailed: Bool { get }
    /// La première page des conversations a échoué alors que la fiche est lue
    /// (#21900) : l'onglet le dit, jamais « Aucune conversation ».
    var conversationsFirstPageFailed: Bool { get }
    /// La première page est relue après un échec.
    var isLoadingConversations: Bool { get }
    var isMember: Bool { get }
    var isCreator: Bool { get }
    var isAdmin: Bool { get }
    /// « Inviter » ne s'offre qu'à qui la passerelle l'accepte (#22349) :
    /// `CommunityInviteRule`.
    var canInvite: Bool { get }
    var isLoading: Bool { get }
    var loadFailure: CommunityLoadFailure? { get }
    var requiresJoinApproval: Bool { get }
    var joinRequestPending: Bool { get }
    var joinRefusal: CommunityJoinRefusal? { get }
    /// La demande du lecteur a été refusée (#19948) : « Demande refusée »
    /// jusqu'à cette date, puis « Demander à rejoindre ». `nil` sinon.
    var joinDeclinedUntil: Date? { get }
    /// Le lecteur arrive par le lien de la communauté et un intendant l'a mis
    /// en pause (#20332) : l'écran le dit avant le geste.
    var linkArrivalPaused: Bool { get }
    /// « Signaler la communauté » s'offre à ce lecteur (#21974).
    var mayReport: Bool { get }
    /// Un départ est en vol : « Quitter » ne repart pas (#18290 N1).
    var isLeaving: Bool { get }
    /// Le dernier départ n'est pas passé : l'écran le dit, sans se fermer.
    var leaveFailure: CommunityLeaveOutcome? { get }
    /// Une adhésion est en vol : « Rejoindre » ne repart pas (#18290 N4).
    var isJoining: Bool { get }
    /// La dernière adhésion n'est pas passée, sans refus nommé.
    var joinFailure: CommunityJoinFailure? { get }

    func load() async
    func loadMoreConversations() async
    func retryMoreConversations() async
    func retryConversations() async
    func joinCommunity() async
    func leaveCommunity() async -> CommunityLeaveOutcome
}

/// Les entrées du menu « … » du détail d'une communauté (#21974), dans leur ordre.
public nonisolated enum CommunityDetailMenuEntry: Hashable, Sendable {
    case settings
    /// L'action que l'hôte apporte (`CommunityHostAction`).
    case host
    case leave
    case report

    public nonisolated static func entries(isCreator: Bool, isMember: Bool, mayReport: Bool, hasHostAction: Bool = false) -> [CommunityDetailMenuEntry] {
        let settings: [CommunityDetailMenuEntry] = isCreator ? [.settings] : []
        let leave: [CommunityDetailMenuEntry] = isMember && !isCreator ? [.leave] : []
        let report: [CommunityDetailMenuEntry] = mayReport && !isCreator ? [.report] : []
        return settings + (hasHostAction ? [.host] : []) + leave + report
    }
}

/// Une entrée du menu « … » que l'hôte nomme et exécute : l'écran ne sait pas ce qu'elle fait.
public struct CommunityHostAction {
    public let title: String
    public let systemImage: String
    public let perform: @MainActor () -> Void

    public init(title: String, systemImage: String, perform: @escaping @MainActor () -> Void) {
        self.title = title
        self.systemImage = systemImage
        self.perform = perform
    }
}

/// Ce que dit l'onglet Conversations du détail (#21900). Une liste déjà lue
/// reste affichée pendant qu'on la relit ; une liste vide en lecture n'est pas
/// une communauté vide, et une première page échouée non plus.
public nonisolated enum CommunityConversationsPhase: Equatable, Sendable {
    case loading
    case failed
    case empty
    case listed

    public nonisolated static func of(conversationCount: Int, isLoading: Bool, firstPageFailed: Bool) -> CommunityConversationsPhase {
        if conversationCount > 0 { return .listed }
        if isLoading { return .loading }
        return firstPageFailed ? .failed : .empty
    }
}

extension CommunityDetailModeling {
    public var linkArrivalPaused: Bool { false }
    public var mayReport: Bool { false }
}

@MainActor
public protocol CommunityCreateModeling: ObservableObject {
    var name: String { get set }
    var identifier: String { get set }
    var description: String { get set }
    var selectedEmoji: String { get set }
    var isPrivate: Bool { get set }
    var isCreating: Bool { get }
    var showError: Bool { get set }
    var errorMessage: String? { get }
    var memberSearch: String { get set }
    var searchResults: [UserSearchResult] { get }
    var selectedMembers: [UserSearchResult] { get set }
    var isSearchingMembers: Bool { get }
    var accentColor: String { get }
    var isValid: Bool { get }

    func createCommunity() async -> MeeshyCommunity?
}

/// Ce que la feuille « Inviter » dit après une invitation refusée (#20664,
/// miroir de `inviteStatusOf` web) : le budget d'ajouts sans accord atteint
/// (« réessayez plus tard », sans dire qui est saturé), ou une panne ordinaire.
public enum CommunityInviteNotice: Equatable, Sendable {
    case throttled
    case failed

    public var text: String {
        switch self {
        case .throttled:
            String(localized: "community.invite.throttled", defaultValue: "Trop d’ajouts pour l’instant. Réessayez plus tard.", bundle: .module)
        case .failed:
            String(localized: "community.invite.failed", defaultValue: "L’invitation a échoué. Réessayez.", bundle: .module)
        }
    }

    public static func of(_ error: Error) -> CommunityInviteNotice {
        CommunityAdditionBudget.isThrottled(error) ? .throttled : .failed
    }
}

/// Ce que disent les gestes qui font entrer des personnes dans une communauté
/// (passer en privée, rattacher un salon) quand le budget d'ajouts les refuse
/// (#20704, #22208, miroir de `communityAdditionRefusalOf` web) : le plafond
/// SERVI, sans proposer de réessayer, ou « réessayez plus tard ».
public extension CommunityAdditionBudget.Refusal {
    var text: String {
        switch self {
        case .tooMany(let limit):
            String(format: String(localized: "community.addition.tooMany", defaultValue: "Au plus %lld personnes peuvent entrer d’un coup dans une communauté.", bundle: .module), limit)
        case .throttled:
            CommunityInviteNotice.throttled.text
        }
    }

    /// Le texte d'un refus du budget, ou celui que l'erreur porte déjà.
    static func text(of error: Error) -> String {
        CommunityAdditionBudget.refusal(of: error)?.text ?? error.localizedDescription
    }
}

@MainActor
public protocol CommunityInviteModeling: ObservableObject {
    var searchText: String { get set }
    var searchResults: [UserSearchResult] { get }
    var isSearching: Bool { get }
    var invitedUserIds: Set<String> { get }
    var recentlyInvited: [UserSearchResult] { get }
    var invitingUserId: String? { get }
    var inviteNotice: CommunityInviteNotice? { get }

    func searchUsers() async
    func inviteUser(userId: String) async
}

@MainActor
public protocol CommunityMembersModeling: ObservableObject {
    var sections: [CommunityMemberSection] { get }
    var isEmpty: Bool { get }
    var isLoading: Bool { get }
    var hasMore: Bool { get }
    var isCurrentUserAdmin: Bool { get }
    var canInvite: Bool { get }

    func loadIfNeeded() async
    func refresh() async
    func loadMore() async
    func updateRole(memberId: String, role: MemberRole) async
    func removeMember(userId: String) async
    /// Les gestes qu'une ligne offre au lecteur (#22354) : jamais un geste que
    /// la passerelle refuserait (rôle « créateur », soi-même, le créateur).
    func memberActions(for member: APICommunityMember) -> CommunityMemberActions
    /// Ce que la ligne d'un membre dit après un geste raté sur elle (#23565).
    var memberNotice: CommunityMemberNotice? { get }

    /// Les demandes d'entrée en attente (#19877) — vides pour tout lecteur
    /// qui n'est ni administrateur, ni modérateur, ni créateur.
    var joinRequests: [APICommunityJoinRequest] { get }
    var hasMoreJoinRequests: Bool { get }
    var decidingJoinRequestId: String? { get }
    var joinRequestNotice: CommunityJoinRequestNotice? { get }

    func loadMoreJoinRequests() async
    func decide(_ request: APICommunityJoinRequest, _ decision: CommunityJoinRequestDecision) async
}

/// Ce que l'écran dit après un geste sur une demande d'entrée : la personne
/// est entrée, la demande avait déjà été tranchée (par un autre intendant, un
/// blocage, un compte fermé), ou la réponse a échoué et rien n'a changé.
public enum CommunityJoinRequestNotice: Equatable, Sendable {
    case accepted(name: String)
    case gone
    case failed
}

/// Un changement de rôle ou un retrait qui n'est pas passé, dit sur la ligne
/// visée (#23565) : refusé par la passerelle (403, ou 404 d'un changement de
/// rôle — la ligne, la communauté ou le droit du lecteur sont partis), passerelle
/// injoignable, ou panne qu'un nouvel essai peut lever. Seule la panne invite à
/// réessayer.
public struct CommunityMemberNotice: Equatable, Sendable {
    public enum Kind: Equatable, Sendable {
        case refused
        case offline
        case failed
    }

    public let memberId: String
    public let kind: Kind

    public init(memberId: String, kind: Kind) {
        self.memberId = memberId
        self.kind = kind
    }
}

@MainActor
public protocol CommunitySettingsModeling: ObservableObject {
    var name: String { get set }
    var descriptionText: String { get set }
    var isPrivate: Bool { get set }
    var localColor: String { get set }
    var localEmoji: String { get set }
    var avatarUrl: String { get }
    var bannerUrl: String { get }
    var isUploadingAvatar: Bool { get }
    var isUploadingBanner: Bool { get }
    var isSaving: Bool { get }
    var showError: Bool { get set }
    var errorMessage: String? { get }
    var showDeleteConfirm: Bool { get set }
    var showLeaveConfirm: Bool { get set }
    /// Quitter garde les conversations rejointes d'une communauté publique vivante, telle qu'enregistrée (#18139).
    var leavingKeepsConversations: Bool { get }
    /// Passer de publique à privée fait sortir de ses conversations les anciens membres et les comptes
    /// qui ne peuvent pas y entrer, sans retour (#16723) : l'écran le dit avant d'enregistrer (#16787).
    var needsPrivacyConfirmation: Bool { get }
    var showPrivacyConfirm: Bool { get set }
    var isCreator: Bool { get }
    var hasChanges: Bool { get }

    func save() async -> MeeshyCommunity?
    func uploadCompressedAvatar(_ data: Data) async
    func uploadCompressedBanner(_ data: Data) async
    /// `true` quand la communauté est supprimée ; `false` sur un échec, que
    /// l'écran dit sans se fermer (#19311).
    func deleteCommunity() async -> Bool
    /// `true` quand le lecteur l'a quittée ; `false` sur un échec (#19311).
    func leaveCommunity() async -> Bool
}

@MainActor
public protocol CommunityAddChannelModeling: ObservableObject {
    var conversations: [APIConversation] { get }
    var titles: [String: String] { get }
    var isLoading: Bool { get }
    var isLoadingMore: Bool { get }
    var hasMore: Bool { get }
    var isAdding: String? { get }
    var errorMessage: String? { get }
    var searchText: String { get set }
    var showMoveConfirm: Bool { get set }
    var pendingMoveConversation: APIConversation? { get }

    func load() async
    func loadMore() async
    func handleTap(_ conversation: APIConversation)
    func confirmMove()
    func cancelMove()
}

public struct CommunitySettingsActions {
    public let onUpdated: (MeeshyCommunity) -> Void
    public let onDeleted: () -> Void
    public let onLeft: () -> Void

    public init(
        onUpdated: @escaping (MeeshyCommunity) -> Void,
        onDeleted: @escaping () -> Void,
        onLeft: @escaping () -> Void
    ) {
        self.onUpdated = onUpdated
        self.onDeleted = onDeleted
        self.onLeft = onLeft
    }
}

public nonisolated enum CommunitySettingsCopy {
    @MainActor public static var updatedToast: String { updatedToast(in: .module) }
    @MainActor public static var avatarUploadedToast: String { avatarUploadedToast(in: .module) }
    @MainActor public static var avatarFailedToast: String { avatarFailedToast(in: .module) }
    @MainActor public static var bannerUploadedToast: String { bannerUploadedToast(in: .module) }
    @MainActor public static var bannerFailedToast: String { bannerFailedToast(in: .module) }

    nonisolated static func updatedToast(in bundle: Bundle) -> String {
        String(localized: "community.settings.toast.updated", defaultValue: "Communauté mise à jour", bundle: bundle)
    }

    nonisolated static func avatarUploadedToast(in bundle: Bundle) -> String {
        String(localized: "community.settings.toast.avatarUploaded", defaultValue: "Avatar téléversé", bundle: bundle)
    }

    nonisolated static func avatarFailedToast(in bundle: Bundle) -> String {
        String(localized: "community.settings.toast.avatarFailed", defaultValue: "Échec du téléchargement de l'avatar", bundle: bundle)
    }

    nonisolated static func bannerUploadedToast(in bundle: Bundle) -> String {
        String(localized: "community.settings.toast.bannerUploaded", defaultValue: "Bannière téléversée", bundle: bundle)
    }

    nonisolated static func bannerFailedToast(in bundle: Bundle) -> String {
        String(localized: "community.settings.toast.bannerFailed", defaultValue: "Échec du téléchargement de la bannière", bundle: bundle)
    }
}

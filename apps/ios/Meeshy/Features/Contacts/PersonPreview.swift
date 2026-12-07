import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - L'aperçu d'une personne qui n'est pas (encore) mon amie (vue Amis v3, K1, #22739)
//
// Un appui long ouvre TOUJOURS la carte d'aperçu, son menu dessous, dans toutes les listes de personnes : « À
// répondre », « En attente », les suggestions, le carnet « Sur Meeshy ». La carte est celle d'un ami
// (`FriendPreviewCard`) ; le menu, lui, n'offre que les gestes de la relation : voir le profil, écrire, répondre à la
// demande reçue ou annuler celle que j'ai envoyée, bloquer. Une action n'est au menu que si l'hôte sait la faire.

/// Ce qu'est la personne pour moi, là où mon doigt se pose.
nonisolated enum PersonPreviewRelation: Equatable, Sendable {
    /// Elle m'a envoyé une demande : « À répondre ».
    case requestReceived
    /// Je lui ai envoyé une demande : « En attente ».
    case requestSent
    /// Aucun lien encore : une suggestion, une personne de mon carnet qui est sur Meeshy.
    case stranger
}

/// Une action du menu, dans l'ordre du menu.
nonisolated enum PersonPreviewAction: String, CaseIterable, Sendable {
    case profile, write
    case accept, ritual, decline, cancel
    case block
}

/// La loi du menu par relation : trois groupes séparés d'un trait — la joindre, la demande, la bloquer.
nonisolated enum PersonPreviewActions {
    static let order: [[PersonPreviewAction]] = [
        [.profile, .write],
        [.accept, .ritual, .decline, .cancel],
        [.block]
    ]

    /// Les groupes à montrer, chacun dans son ordre ; un groupe vide n'existe pas.
    /// - Parameter gestures: ce que l'hôte sait faire pour cette personne.
    static func groups(relation: PersonPreviewRelation, gestures: Set<PersonPreviewAction>) -> [[PersonPreviewAction]] {
        order
            .map { group in group.filter { offered($0, relation: relation, gestures: gestures) } }
            .filter { !$0.isEmpty }
    }

    static func offered(_ action: PersonPreviewAction, relation: PersonPreviewRelation,
                        gestures: Set<PersonPreviewAction>) -> Bool {
        guard gestures.contains(action) else { return false }
        switch action {
        case .profile, .write, .block:
            return true
        case .accept, .decline:
            return relation == .requestReceived
        case .ritual:
            return relation != .stranger
        case .cancel:
            return relation == .requestSent
        }
    }
}

/// Les mots et les glyphes du menu.
enum PersonPreviewCopy {
    static func title(_ action: PersonPreviewAction) -> String {
        switch action {
        case .profile: return FriendPreviewCopy.title(.profile)
        case .write: return FriendPreviewCopy.title(.write)
        case .accept: return FriendRequestAnswerCopy.accept
        case .ritual: return String(localized: "circles.requests.ritual", defaultValue: "Ouvrir le rituel", bundle: .main)
        case .decline: return FriendRequestAnswerCopy.decline
        case .cancel: return String(localized: "friends.preview.cancel-request", defaultValue: "Annuler la demande", bundle: .main)
        case .block: return FriendPreviewCopy.title(.block)
        }
    }

    static func symbol(_ action: PersonPreviewAction) -> String {
        switch action {
        case .profile: return FriendPreviewCopy.symbol(.profile)
        case .write: return FriendPreviewCopy.symbol(.write)
        case .accept: return "checkmark"
        case .ritual: return "drop"
        case .decline: return "xmark"
        case .cancel: return "arrow.uturn.backward"
        case .block: return FriendPreviewCopy.symbol(.block)
        }
    }
}

// MARK: - Le menu et son aperçu

/// Pose l'aperçu et son menu sur la ligne d'une personne — la ligne ENTIÈRE : l'hôte lui donne sa forme de contact
/// (`contentShape`) avant de le poser.
struct PersonPreviewMenu: ViewModifier {
    let person: FriendRequestUser
    let relation: PersonPreviewRelation
    var moodEmoji: String?
    var presence: PresenceState?
    /// Sa photo de bannière et sa couleur d'accent, quand la liste les sert (une suggestion).
    var bannerURL: String?
    var accentHex: String?
    var onOpen: (() -> Void)?
    /// Écrire ; `nil` : le chemin commun (`PersonMapReach`), qui ouvre ou crée la conversation directe.
    var onWrite: (() -> Void)?
    /// Les gestes de la demande que l'hôte sait faire : accepter, ouvrir le rituel, refuser, annuler.
    var onRequest: [PersonPreviewAction: () -> Void] = [:]

    @State private var confirmsBlock = false
    @Environment(\.avatarCircleLevels) private var circleLevels

    func body(content: Content) -> some View {
        content
            .contextMenu {
                menu
            } preview: {
                FriendPreviewCard(friend: person, moodEmoji: moodEmoji, presence: presence,
                                  circle: circleLevels.level(for: person.id), flameDays: nil,
                                  live: FriendLiveSignals(), bannerURL: bannerURL, accentHex: accentHex)
                    .environment(\.avatarCircleLevels, circleLevels)
            }
            .modifier(PersonBlockConfirmation(isPresented: $confirmsBlock, userId: person.id, name: person.shownName))
    }

    @ViewBuilder
    private var menu: some View {
        let write = onWrite ?? PersonMapReach.live.onWrite(userId: person.id)
        let groups = PersonPreviewActions.groups(relation: relation, gestures: gestures(canWrite: write != nil))
        ForEach(Array(groups.enumerated()), id: \.offset) { index, group in
            if index > 0 { Divider() }
            ForEach(group, id: \.self) { action in
                Button(role: action == .block ? .destructive : nil) {
                    perform(action, write: write)
                } label: {
                    Label(PersonPreviewCopy.title(action), systemImage: PersonPreviewCopy.symbol(action))
                }
                .accessibilityIdentifier("friends.preview.\(action.rawValue)")
            }
        }
    }

    private func gestures(canWrite: Bool) -> Set<PersonPreviewAction> {
        var gestures = Set(onRequest.keys)
        gestures.insert(.block)
        if onOpen != nil { gestures.insert(.profile) }
        if canWrite { gestures.insert(.write) }
        return gestures
    }

    private func perform(_ action: PersonPreviewAction, write: (() -> Void)?) {
        switch action {
        case .profile: onOpen?()
        case .write: write?()
        case .accept, .ritual, .decline, .cancel: onRequest[action]?()
        case .block: confirmsBlock = true
        }
    }
}

/// Pose l'aperçu d'une personne sur la ligne ENTIÈRE, quand la liste sait qui elle est ; sinon la ligne reste nue.
struct PersonPreview: ViewModifier {
    let menu: PersonPreviewMenu?

    init(_ menu: PersonPreviewMenu?) {
        self.menu = menu
    }

    @ViewBuilder
    func body(content: Content) -> some View {
        if let menu {
            content.contentShape(Rectangle()).modifier(menu)
        } else {
            content
        }
    }
}

/// L'aperçu d'une personne d'un de mes cercles (« Mes cercles ») : c'est une amie — la carte et le menu d'un ami, avec
/// ce qu'elle vit en direct (`FriendLive`). Sans personne servie avec le lien, la ligne reste nue.
struct CirclePersonPreview: ViewModifier {
    let person: CirclePerson?
    /// Le nom que je lui donne.
    let name: String
    let circle: RelationLevel?
    /// Voir son profil ; `nil` : la ligne ne sait pas l'ouvrir.
    var onOpen: (() -> Void)?

    @ViewBuilder
    func body(content: Content) -> some View {
        if let person {
            FriendLive(userId: person.id) { live in
                LivePresence {
                    content
                        .contentShape(Rectangle())
                        .modifier(FriendPreviewMenu(
                            friend: FriendRequestUser(previewing: person, name: name), moodEmoji: nil,
                            presence: PresenceManager.shared.knownPresenceState(for: person.id), circle: circle,
                            flameDays: nil, live: live, onOpen: onOpen,
                            onWrite: PersonMapReach.live.onWrite(userId: person.id), onRename: nil
                        ))
                }
            }
        } else {
            content
        }
    }
}

// MARK: - Bloquer, avec sa confirmation

/// « Bloquer » depuis un aperçu : la confirmation, puis le chemin de blocage existant (`BlockActionCoordinator`, file
/// hors ligne). Partagé par l'aperçu d'un ami et celui d'une personne qui ne l'est pas.
struct PersonBlockConfirmation: ViewModifier {
    @Binding var isPresented: Bool
    let userId: String
    let name: String

    func body(content: Content) -> some View {
        content
            .alert(FriendPreviewCopy.blockTitle, isPresented: $isPresented) {
                Button(FriendPreviewCopy.cancel, role: .cancel) {}
                Button(FriendPreviewCopy.blockConfirm, role: .destructive) { block() }
            } message: {
                Text(FriendPreviewCopy.blockMessage(name: name))
            }
    }

    private func block() {
        let target = userId
        Task {
            await BlockActionCoordinator.shared.block(userId: target)
            HapticFeedback.success()
        }
    }
}

// MARK: - La personne, telle que l'aperçu la lit

extension FriendRequestUser {
    /// Une personne proposée : son décor servi habille la carte.
    init(previewing suggestion: FriendSuggestion) {
        self.init(id: suggestion.id, username: suggestion.username, displayName: suggestion.name,
                  avatar: suggestion.avatarUrl, profileDecor: suggestion.profileDecor)
    }

    /// Une personne de mon carnet qui est sur Meeshy, sous le nom de mon carnet.
    init(previewing user: MatchedContactUser, contactName: String?) {
        self.init(id: user.id, username: user.username, firstName: user.firstName, lastName: user.lastName,
                  displayName: user.displayName, avatar: user.avatar, isOnline: user.isOnline,
                  lastActiveAt: user.lastActiveAt, profileDecor: user.profileDecor, contactName: contactName)
    }

    /// Une personne trouvée par la recherche : ce que la recherche sert d'elle.
    init(previewing user: UserSearchResult) {
        self.init(id: user.id, username: user.username, displayName: user.displayName, avatar: user.avatar,
                  isOnline: user.isOnline, profileDecor: user.profileDecor)
    }

    /// Une personne d'un de mes cercles : son contour servi, rien d'autre de son décor.
    init(previewing person: CirclePerson, name: String) {
        self.init(id: person.id, username: person.username ?? "", displayName: name, avatar: person.avatarURL,
                  profileDecor: person.ring.map { ServedProfileDecor(avatarRing: $0) })
    }
}

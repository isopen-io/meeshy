import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Le bouton d'un en-tête

/// Un bouton d'action d'en-tête et sa pastille de compte (#21316). Deux habits, ceux que les en-têtes portent
/// déjà : le disque de verre du kit (K02 — Chats, Feed iPhone, vue Amis) et le glyphe nu (Feed iPad).
/// La zone touchable fait 44 pt dans les deux cas.
struct HeaderActionButton: View {
    enum Chrome: Equatable {
        case glass
        case plain
    }

    private static let plainSide: CGFloat = 36

    let systemImage: String
    let label: String
    var value: String? = nil
    var badgeCount: Int = 0
    /// Les cercles à signaler, du plus haut au plus bas : leur icône tourne au coin bas de fin (#22736).
    var circleLevels: [RelationLevel] = []
    let chrome: Chrome
    let action: () -> Void

    var body: some View {
        switch chrome {
        case .glass: glass
        case .plain: plain
        }
    }

    @ViewBuilder
    private var glass: some View {
        let button = MeeshyGlassButton(
            systemImage: systemImage,
            label: label,
            value: value,
            size: .s40,
            tone: .theme,
            glyphTint: MeeshyColors.indigo500,
            action: action
        )
        // Les deux coins se peignent DANS la face, par-dessus le verre (#23518) : posés en `.overlay` hors du
        // bouton, ils passaient sous le verre d'un `MeeshyGlassGroup` (en-tête Chats).
        if Self.paintsCorners(badgeCount: badgeCount, circleLevels: circleLevels) {
            button.glassBadge { corners }
        } else {
            button
        }
    }

    /// La face porte ses coins dès qu'il y a une pastille ou un cercle à dire.
    static func paintsCorners(badgeCount: Int, circleLevels: [RelationLevel]) -> Bool {
        badgeCount > 0 || !circleLevels.isEmpty
    }

    /// Les coins, sur l'emprise du disque : la pastille en haut, le cercle en bas.
    private var corners: some View {
        let side = MeeshyGlassButtonSize.s40.diameter
        return Color.clear
            .frame(width: side, height: side)
            .overlay(alignment: .topTrailing) { badge }
            .overlay(alignment: .bottomTrailing) { circles }
    }

    private var plain: some View {
        Button {
            action()
        } label: {
            Image(systemName: systemImage)
                .font(MeeshyFont.relative(MeeshyIconSize.md, weight: .semibold))
                .foregroundStyle(MeeshyColors.indigo500)
                .frame(width: Self.plainSide, height: Self.plainSide)
                .overlay(alignment: .topTrailing) { badge }
                .overlay(alignment: .bottomTrailing) { circles }
                .contentShape(Rectangle())
                .meeshyTapTarget()
                .padding(-MeeshyTapTarget.inset(forVisualSide: Self.plainSide))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityValue(value ?? "")
    }

    @ViewBuilder
    private var badge: some View {
        if badgeCount > 0 {
            MeeshyBadge(.count(badgeCount), surface: .solid, kind: .err, size: .s18)
                .accessibilityHidden(true)
        }
    }

    @ViewBuilder
    private var circles: some View {
        if !circleLevels.isEmpty {
            FriendsCircleSignalBadge(levels: circleLevels)
                .equatable()
        }
    }
}

// MARK: - Le bouton Amis

/// Le bouton AMIS des en-têtes Chats et Feed (#21316) : il ouvre la vue Amis et porte la pastille
/// des demandes reçues en attente — celle que portait le barreau « Découvrir » du menu flottant.
///
/// Il porte aussi le jeu entre amis (#21604, `FriendsAttention`) : l'invitation en duo qui attend ma réponse entre
/// dans le chiffre, et VoiceOver dit le duo en cours dont ma part reste à faire. Le duo se lit dans le cache du bloc
/// `game` (`MenuActsRingStore`), sans requête ; « Jeu masqué » le retire.
///
/// Et les nouveaux amis suggérés (#26118) : les personnes proposées depuis la dernière ouverture de la vue Amis entrent
/// dans le chiffre ; l'ouvrir les en retire.
///
/// Au coin bas de fin, l'icône du cercle qui a quelque chose à dire (#22736, `FriendsCircleSignals`) : Sang et Proche
/// pour une demande de montée reçue ou un lien éligible, Ami pour une demande d'ami reçue, Connaissance pour une
/// promotion automatique non lue. Plusieurs cercles tournent toutes les trois secondes.
struct FriendsHeaderButton: View {
    static let accessibilityIdentifier = "header.friends"
    static let systemImage = "person.2.fill"

    let chrome: HeaderActionButton.Chrome
    @ObservedObject private var friendship: FriendshipCache
    @ObservedObject private var gamePrefs: GameDevicePrefsStore = .current()
    @StateObject private var game = MenuActsRingStore()
    @StateObject private var circles: FriendsCircleSignalsStore
    @StateObject private var suggested = NewFriendSuggestionsStore()
    @Environment(\.routerCommands) private var router

    init(chrome: HeaderActionButton.Chrome, friendship: FriendshipCache = .shared,
         circleSources: FriendsCircleSignalSourcesProviding = LiveFriendsCircleSignalSources()) {
        self.chrome = chrome
        self.friendship = friendship
        _circles = StateObject(wrappedValue: FriendsCircleSignalsStore(sources: circleSources))
    }

    var body: some View {
        let attention = FriendsAttention.of(
            pendingRequests: friendship.pendingReceivedCount,
            duo: game.duo,
            gameHidden: gamePrefs.prefs.hidden,
            newSuggestions: suggested.count
        )
        HeaderActionButton(
            systemImage: Self.systemImage,
            label: String(localized: "friends.header.open", defaultValue: "Amis", bundle: .main),
            value: Self.accessibilityValue(attention, circles: circles.levels),
            badgeCount: attention.count,
            circleLevels: circles.levels,
            chrome: chrome,
            action: { router.push(.peopleDiscovery()) }
        )
        .accessibilityIdentifier(Self.accessibilityIdentifier)
        .task(id: gamePrefs.prefs.hidden) { @MainActor in
            await game.activate(hidden: gamePrefs.prefs.hidden)
        }
        // Les demandes et les liens se relisent quand mes amis changent ou qu'un lien monte ; une notification ne relit que
        // les promotions (#26653).
        .task(id: friendship.version) { await circles.refresh() }
        .task { await suggested.refresh() }
        .onReceive(NotificationCenter.default.publisher(for: .friendSuggestionsServed)) { served in
            suggested.apply(served.object as? [FriendSuggestion] ?? [])
        }
        .onReceive(NotificationCenter.default.publisher(for: .friendSuggestionsSeen)) { _ in suggested.recount() }
        .onReceive(RelationEvents.levelRaised) { _ in Task { await circles.refresh() } }
        .onReceive(NotificationCoordinator.shared.$inAppNotificationUnread.removeDuplicates().dropFirst()) { _ in
            Task { await circles.refresh(.notifications) }
        }
    }

    /// Ce que VoiceOver lit après « Amis » : les demandes, l'invitation en duo, le duo en cours, les nouveaux amis suggérés, puis la
    /// raison de chaque cercle signalé, du plus haut au plus bas.
    static func accessibilityValue(_ attention: FriendsAttention, circles: [RelationLevel] = []) -> String? {
        let parts: [String?] = [
            pendingAccessibilityValue(attention.requests),
            attention.duoInvitation ? duoInvitationAccessibilityValue : nil,
            attention.play ? duoPlayAccessibilityValue : nil,
            newSuggestionsAccessibilityValue(attention.newSuggestions),
        ] + circles.map(circleAccessibilityValue)
        let said = parts.compactMap { $0 }
        return said.isEmpty ? nil : said.joined(separator: ", ")
    }

    /// La raison qu'un cercle a d'être signalé ; `nil` hors des quatre cercles du bouton.
    static func circleAccessibilityValue(_ level: RelationLevel) -> String? {
        switch level {
        case .blood:
            return String(localized: "friends.header.circle.blood.a11y", defaultValue: "une montée vers Sang t’attend", bundle: .main)
        case .close:
            return String(localized: "friends.header.circle.close.a11y", defaultValue: "une montée vers Proche t’attend", bundle: .main)
        case .friend:
            return String(localized: "friends.header.circle.friend.a11y", defaultValue: "une demande d’ami reçue", bundle: .main)
        case .acquaintance:
            return String(localized: "friends.header.circle.acquaintance.a11y", defaultValue: "une nouvelle Connaissance", bundle: .main)
        case .community, .public:
            return nil
        }
    }

    static var duoInvitationAccessibilityValue: String {
        String(localized: "friends.header.duo.invited.a11y", defaultValue: "une invitation en duo", bundle: .main)
    }

    static var duoPlayAccessibilityValue: String {
        String(localized: "friends.header.duo.play.a11y", defaultValue: "ton duo t’attend", bundle: .main)
    }

    /// Les nouveaux amis suggérés : rien sans nouveauté, le compte sinon (pluriel au catalogue).
    static func newSuggestionsAccessibilityValue(_ count: Int) -> String? {
        guard count > 0 else { return nil }
        return String(localized: "friends.header.suggestions.a11y", defaultValue: "\(count) nouveaux amis suggérés", bundle: .main)
    }

    /// Ce que VoiceOver lit après « Amis » : rien sans demande, le compte sinon (pluriel au catalogue).
    static func pendingAccessibilityValue(_ count: Int) -> String? {
        guard count > 0 else { return nil }
        return String(localized: "friends.header.pending.a11y", defaultValue: "\(count) demandes en attente", bundle: .main)
    }
}

// MARK: - Les nouveaux amis suggérés, pour la pastille du bouton Amis (#26118)

extension Notification.Name {
    /// La file des suggestions vient d'être lue ; `object` la porte (`[FriendSuggestion]`).
    static let friendSuggestionsServed = Notification.Name("friendSuggestionsServed")
    /// La vue Amis vient de montrer la file : ses personnes ne sont plus nouvelles.
    static let friendSuggestionsSeen = Notification.Name("friendSuggestionsSeen")
}

/// Le jour de la proposition la plus récente que la vue Amis a montrée, par compte et sur cet appareil. Aucun appel
/// réseau : le serveur ne sait pas ce qui a été regardé. Un jour ne recule jamais.
@MainActor
struct FriendSuggestionsSeen {
    let defaults: UserDefaults
    let userId: String

    init(defaults: UserDefaults = .standard, userId: String = AuthManager.shared.currentUser?.id ?? "") {
        self.defaults = defaults
        self.userId = userId
    }

    private var key: String { "friends.suggestions.seen-day.\(userId)" }

    var day: String? { userId.isEmpty ? nil : defaults.string(forKey: key) }

    func mark(_ shown: [FriendSuggestion]) {
        guard !userId.isEmpty, let newest = FriendsAttention.newestSuggestionDay(shown), newest > (day ?? "") else { return }
        defaults.set(newest, forKey: key)
        NotificationCenter.default.post(name: .friendSuggestionsSeen, object: nil)
    }
}

/// Combien de personnes ont été proposées depuis la dernière ouverture de la vue Amis. Lu dans le CACHE que la bande de
/// la liste et la vue Amis tiennent à jour : aucune requête ne part pour la pastille.
@MainActor
final class NewFriendSuggestionsStore: ObservableObject {
    nonisolated deinit {}

    @Published private(set) var count = 0

    private var suggestions: [FriendSuggestion] = []
    private let seen: @MainActor () -> FriendSuggestionsSeen

    init(seen: @escaping @MainActor () -> FriendSuggestionsSeen = { FriendSuggestionsSeen() }) {
        self.seen = seen
    }

    /// Le dernier cache connu, même périmé ; un cache vide n'annonce rien.
    func refresh() async {
        let cached = await CacheCoordinator.shared.friendSuggestions.load(for: FriendSuggestionsViewModel.cacheKey).snapshot()
        apply(cached ?? [])
    }

    func apply(_ served: [FriendSuggestion]) {
        suggestions = served
        recount()
    }

    func recount() {
        let next = FriendsAttention.newSuggestionCount(suggestions, seenDay: seen().day)
        if next != count { count = next }
    }
}

// MARK: - Le glyphe des entrées de carte

/// LE glyphe des boutons qui ouvrent une carte depuis un en-tête (Feed iPhone, Feed iPad, Chats) : un pin de carte 📍,
/// pas un plan replié. Le plan (`map.fill`) se lisait « plan / itinéraire » ; le pin dit « où sont les gens et les
/// publications », ce que la carte unifiée montre. Une seule valeur, pour que les trois en-têtes ne divergent pas.
enum MapPinGlyph {
    static let systemImage = MeeshySymbol.pin
}

// MARK: - Le bouton Carte des amis

/// Le bouton CARTE de l'en-tête Chats (#21316) : il ouvre la carte des amis et des proches.
/// Vue pure — l'hôte tient la présentation.
struct FriendsMapHeaderButton: View {
    static let accessibilityIdentifier = "header.friends-map"
    static let systemImage = MapPinGlyph.systemImage

    let chrome: HeaderActionButton.Chrome
    let action: () -> Void

    var body: some View {
        HeaderActionButton(
            systemImage: Self.systemImage,
            label: String(localized: "friends.header.map", defaultValue: "Carte des amis et des proches", bundle: .main),
            chrome: chrome,
            action: action
        )
        .accessibilityIdentifier(Self.accessibilityIdentifier)
    }
}

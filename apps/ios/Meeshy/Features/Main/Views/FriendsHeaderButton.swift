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
            HapticFeedback.light()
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
            gameHidden: gamePrefs.prefs.hidden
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
        // Relus quand mes demandes ou mes amis changent, quand un lien monte, et quand une notification arrive ou se lit.
        .task(id: friendship.version) { await circles.refresh() }
        .onReceive(RelationEvents.levelRaised) { _ in Task { await circles.refresh() } }
        .onReceive(NotificationCoordinator.shared.$inAppNotificationUnread.removeDuplicates().dropFirst()) { _ in
            Task { await circles.refresh() }
        }
    }

    /// Ce que VoiceOver lit après « Amis » : les demandes, puis l'invitation en duo, puis le duo en cours, puis la
    /// raison de chaque cercle signalé, du plus haut au plus bas.
    static func accessibilityValue(_ attention: FriendsAttention, circles: [RelationLevel] = []) -> String? {
        let parts: [String?] = [
            pendingAccessibilityValue(attention.requests),
            attention.duoInvitation ? duoInvitationAccessibilityValue : nil,
            attention.play ? duoPlayAccessibilityValue : nil,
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

    /// Ce que VoiceOver lit après « Amis » : rien sans demande, le compte sinon (pluriel au catalogue).
    static func pendingAccessibilityValue(_ count: Int) -> String? {
        guard count > 0 else { return nil }
        return String(localized: "friends.header.pending.a11y", defaultValue: "\(count) demandes en attente", bundle: .main)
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

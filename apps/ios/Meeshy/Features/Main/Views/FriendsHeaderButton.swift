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
    /// La flamme du jeu entre amis, sans chiffre, au coin bas de fin (#21604).
    var showsPlay: Bool = false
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
        Group {
            if badgeCount > 0 {
                button.glassBadge { badge }
            } else {
                button
            }
        }
        .overlay(alignment: .bottomTrailing) { play }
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
                .overlay(alignment: .bottomTrailing) { play }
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
    private var play: some View {
        if showsPlay {
            MeeshyBadge(.glyph, leading: .systemImage("flame.fill"), surface: .solid, kind: .warn, size: .s18)
                .accessibilityHidden(true)
                .allowsHitTesting(false)
        }
    }
}

// MARK: - Le bouton Amis

/// Le bouton AMIS des en-têtes Chats et Feed (#21316) : il ouvre la vue Amis et porte la pastille
/// des demandes reçues en attente — celle que portait le barreau « Découvrir » du menu flottant.
///
/// Il porte aussi le jeu entre amis (#21604, `FriendsAttention`) : l'invitation en duo qui attend ma réponse entre
/// dans le chiffre, le duo en cours dont ma part reste à faire pose une flamme sans chiffre. Le duo se lit dans le
/// cache du bloc `game` (`MenuActsRingStore`), sans requête ; « Jeu masqué » le retire.
///
/// Quand rien n'attend de réponse, la même flamme sans chiffre dit qu'une flamme d'amitié est à tenir aujourd'hui
/// (vue Amis v2, #22468) : la série d'une conversation directe avec un ami court, et aucun geste ne l'a encore
/// entretenue aujourd'hui. Les séries se lisent dans le cache de la liste et le magasin des points, sans requête.
struct FriendsHeaderButton: View {
    static let accessibilityIdentifier = "header.friends"
    static let systemImage = "person.2.fill"

    let chrome: HeaderActionButton.Chrome
    @ObservedObject private var friendship: FriendshipCache
    @ObservedObject private var gamePrefs: GameDevicePrefsStore = .current()
    @StateObject private var game = MenuActsRingStore()
    @StateObject private var flames = FriendFlameDirectory()
    @Environment(\.routerCommands) private var router

    init(chrome: HeaderActionButton.Chrome, friendship: FriendshipCache = .shared) {
        self.chrome = chrome
        self.friendship = friendship
    }

    var body: some View {
        let attention = FriendsAttention.of(
            pendingRequests: friendship.pendingReceivedCount,
            duo: game.duo,
            gameHidden: gamePrefs.prefs.hidden
        )
        let flameToKeep = friendshipFlameToKeep(at: Date())
        HeaderActionButton(
            systemImage: Self.systemImage,
            label: String(localized: "friends.header.open", defaultValue: "Amis", bundle: .main),
            value: Self.accessibilityValue(attention, friendshipFlameToKeep: flameToKeep),
            badgeCount: attention.count,
            showsPlay: FriendsHeaderFlame.shows(attention, friendshipFlameToKeep: flameToKeep),
            chrome: chrome,
            action: { router.push(.peopleDiscovery()) }
        )
        .accessibilityIdentifier(Self.accessibilityIdentifier)
        .task(id: gamePrefs.prefs.hidden) { @MainActor in
            await game.activate(hidden: gamePrefs.prefs.hidden)
        }
        // Relue quand mes amis changent : un nouvel ami amène sa conversation directe, donc sa série.
        .task(id: friendship.friendIds) { await flames.load() }
    }

    /// Une flamme d'amitié à tenir aujourd'hui, parmi mes amis.
    private func friendshipFlameToKeep(at now: Date) -> Bool {
        FriendFlameToKeep.any(
            flames.snapshots(of: friendship.friendIds, at: now),
            today: ConversationEngagementSnapshot.dayString(for: now)
        )
    }

    /// Ce que VoiceOver lit après « Amis » : les demandes, puis l'invitation en duo, puis le duo en cours, puis la
    /// flamme d'amitié à tenir quand rien n'attend de réponse.
    static func accessibilityValue(_ attention: FriendsAttention, friendshipFlameToKeep: Bool = false) -> String? {
        let parts: [String?] = [
            pendingAccessibilityValue(attention.requests),
            attention.duoInvitation ? duoInvitationAccessibilityValue : nil,
            attention.play ? duoPlayAccessibilityValue : nil,
            FriendsHeaderFlame.keepsFriendshipFlame(attention, friendshipFlameToKeep: friendshipFlameToKeep)
                ? friendshipFlameAccessibilityValue : nil,
        ]
        let said = parts.compactMap { $0 }
        return said.isEmpty ? nil : said.joined(separator: ", ")
    }

    static var duoInvitationAccessibilityValue: String {
        String(localized: "friends.header.duo.invited.a11y", defaultValue: "une invitation en duo", bundle: .main)
    }

    static var duoPlayAccessibilityValue: String {
        String(localized: "friends.header.duo.play.a11y", defaultValue: "ton duo t’attend", bundle: .main)
    }

    static var friendshipFlameAccessibilityValue: String {
        String(localized: "friends.header.flame.a11y", defaultValue: "une flamme à tenir aujourd’hui", bundle: .main)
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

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
        if badgeCount > 0 {
            button.glassBadge { badge }
        } else {
            button
        }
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
}

// MARK: - Le bouton Amis

/// Le bouton AMIS des en-têtes Chats et Feed (#21316) : il ouvre la vue Amis et porte la pastille
/// des demandes reçues en attente — celle que portait le barreau « Découvrir » du menu flottant.
struct FriendsHeaderButton: View {
    static let accessibilityIdentifier = "header.friends"
    static let systemImage = "person.2.fill"

    let chrome: HeaderActionButton.Chrome
    @ObservedObject private var friendship: FriendshipCache
    @Environment(\.routerCommands) private var router

    init(chrome: HeaderActionButton.Chrome, friendship: FriendshipCache = .shared) {
        self.chrome = chrome
        self.friendship = friendship
    }

    var body: some View {
        let pending = friendship.pendingReceivedCount
        HeaderActionButton(
            systemImage: Self.systemImage,
            label: String(localized: "friends.header.open", defaultValue: "Amis", bundle: .main),
            value: Self.pendingAccessibilityValue(pending),
            badgeCount: pending,
            chrome: chrome,
            action: { router.push(.peopleDiscovery()) }
        )
        .accessibilityIdentifier(Self.accessibilityIdentifier)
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
    static let systemImage = "mappin.and.ellipse"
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

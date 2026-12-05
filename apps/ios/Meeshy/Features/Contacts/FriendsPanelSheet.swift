import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La barre d'outils de la vue Amis

/// Un menu qui mène aux personnes bloquées (#21317). Le carnet s'ouvre par sa tuile « Mon réseau » (#21587).
struct FriendsToolbar: View {
    let onOpen: (FriendsPanel) -> Void

    var body: some View {
        Menu {
            Button {
                onOpen(.blocked)
            } label: {
                Label(String(localized: "friends.toolbar.blocked", defaultValue: "Personnes bloquées", bundle: .main), systemImage: "hand.raised.fill")
            }
        } label: {
            MeeshyGlassButtonFace(systemImage: "ellipsis", size: .s40, glyphTint: MeeshyColors.indigo500)
        }
        .accessibilityLabel(String(localized: "friends.toolbar.more", defaultValue: "Plus d'options", bundle: .main))
        .accessibilityIdentifier("friends.toolbar.more")
    }
}

// MARK: - Les tuiles « Mon réseau »

/// Ce qu'une tuile « Mon réseau » ouvre.
enum FriendsNetworkDoor: String, CaseIterable {
    case friends
    case circles
    case phonebook

    var title: String {
        switch self {
        case .friends:
            return String(localized: "friends.network.friends", defaultValue: "Amis", bundle: .main)
        case .circles:
            return String(localized: "friends.network.circles", defaultValue: "Cercles", bundle: .main)
        case .phonebook:
            return String(localized: "friends.network.phonebook", defaultValue: "Carnet", bundle: .main)
        }
    }

    var systemImage: String {
        switch self {
        case .friends: return "person.2.fill"
        case .circles: return "circle.circle.fill"
        case .phonebook: return "book.closed.fill"
        }
    }
}

/// Les trois tuiles « Mon réseau » de la vue Amis (#21587), en tête de liste et sous « Tout » seulement :
/// Amis ouvre « Mes amis », Cercles « Mes cercles », Carnet le carnet. Les écrans sont ceux d'avant,
/// réemployés.
struct FriendsNetworkTiles: View {
    let onOpen: (FriendsNetworkDoor) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            MeeshySectionHeader(title: String(localized: "friends.network.title", defaultValue: "Mon réseau", bundle: .main))
                .padding(.horizontal, MeeshySpacing.xl)
                .accessibilityIdentifier("friends.network")
            MeeshyActionGrid(columns: .fixed(FriendsNetworkDoor.allCases.count)) {
                ForEach(FriendsNetworkDoor.allCases, id: \.self) { door in
                    MeeshyLabeledAction(
                        title: door.title,
                        systemImage: door.systemImage,
                        tint: MeeshyColors.indigo500,
                        action: { onOpen(door) }
                    )
                    .accessibilityIdentifier("friends.network.\(door.rawValue)")
                }
            }
            .padding(.horizontal, MeeshySpacing.lg)
        }
    }
}

// MARK: - Les feuilles de la vue Amis

/// Le carnet (tuile « Carnet ») ou les personnes bloquées (menu), sous un titre et un bouton Fermer.
struct FriendsPanelSheet: View {
    let panel: FriendsPanel
    @ObservedObject var discoverViewModel: DiscoverViewModel
    @Environment(\.dismiss) private var dismiss
    private var theme: ThemeManager { ThemeManager.shared }

    private var title: String {
        switch panel {
        case .contacts:
            return String(localized: "friends.network.phonebook", defaultValue: "Carnet", bundle: .main)
        case .blocked:
            return String(localized: "friends.toolbar.blocked", defaultValue: "Personnes bloquées", bundle: .main)
        }
    }

    var body: some View {
        NavigationStack {
            Group {
                switch panel {
                case .contacts: FriendsContactsScreen(discoverViewModel: discoverViewModel)
                case .blocked: FriendsBlockedScreen()
                }
            }
            .background(theme.backgroundPrimary.ignoresSafeArea())
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(String(localized: "common.close", defaultValue: "Fermer", bundle: .main)) { dismiss() }
                }
            }
        }
    }
}

// MARK: - Le carnet

/// Le carnet de la vue Amis : l'invitation par e-mail, puis le répertoire — les contacts déjà sur Meeshy
/// d'abord (« Lui écrire »), ceux à inviter ensuite (« Inviter », par SMS).
struct FriendsContactsScreen: View {
    @ObservedObject var discoverViewModel: DiscoverViewModel
    @StateObject private var phonebook = PhonebookViewModel()
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            InviteByEmailCard(viewModel: discoverViewModel)
                .padding(.horizontal, MeeshySpacing.lg)
                .padding(.top, MeeshySpacing.sm)
            PhonebookListView(viewModel: phonebook, onOpenConversation: { dismiss() })
        }
    }
}

// MARK: - Les personnes bloquées

struct FriendsBlockedScreen: View {
    @StateObject private var viewModel = BlockedViewModel()

    var body: some View {
        BlockedTab(viewModel: viewModel)
    }
}

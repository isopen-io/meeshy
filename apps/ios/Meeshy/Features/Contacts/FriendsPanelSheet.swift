import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La barre d'outils de la vue Amis

/// Le carnet, et un menu qui mène aux personnes bloquées (#21317).
struct FriendsToolbar: View {
    let onOpen: (FriendsPanel) -> Void

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            HeaderActionButton(
                systemImage: "book.closed.fill",
                label: String(localized: "friends.toolbar.contacts", defaultValue: "Mes contacts", bundle: .main),
                hint: String(localized: "friends.toolbar.contacts.hint", defaultValue: "Ouvre le carnet : contacts sur Meeshy et personnes à inviter", bundle: .main),
                chrome: .glass,
                action: { onOpen(.contacts) }
            )
            .accessibilityIdentifier("friends.toolbar.contacts")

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
}

// MARK: - Les feuilles de la vue Amis

/// Ce que la barre d'outils ouvre : le carnet ou les personnes bloquées, sous un titre et un bouton Fermer.
struct FriendsPanelSheet: View {
    let panel: FriendsPanel
    @ObservedObject var discoverViewModel: DiscoverViewModel
    @Environment(\.dismiss) private var dismiss
    private var theme: ThemeManager { ThemeManager.shared }

    private var title: String {
        switch panel {
        case .contacts:
            return String(localized: "friends.toolbar.contacts", defaultValue: "Mes contacts", bundle: .main)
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

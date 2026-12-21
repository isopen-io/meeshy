import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La barre d'outils de la vue Amis

/// L'en-tête de la vue Amis, à droite : Cercles (« Mes cercles », dans la pile), Carnet (le carnet, en
/// feuille), puis un menu qui mène aux personnes bloquées (#21317). Trois boutons de verre de même taille.
struct FriendsToolbar: View {
    let onOpenCircles: () -> Void
    let onOpen: (FriendsPanel) -> Void

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Button(action: onOpenCircles) {
                MeeshyGlassButtonFace(systemImage: "circle.circle.fill", size: .s40, tone: .theme, glyphTint: MeeshyColors.indigo500)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(FriendsToolbarCopy.circles)
            .accessibilityIdentifier("friends.toolbar.circles")
            Button { onOpen(.contacts) } label: {
                MeeshyGlassButtonFace(systemImage: "book.closed.fill", size: .s40, tone: .theme, glyphTint: MeeshyColors.indigo500)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(FriendsToolbarCopy.phonebook)
            .accessibilityIdentifier("friends.toolbar.phonebook")
            moreMenu
        }
    }

    private var moreMenu: some View {
        Menu {
            Button {
                onOpen(.blocked)
            } label: {
                Label(String(localized: "friends.toolbar.blocked", defaultValue: "Personnes bloquées", bundle: .main), systemImage: "hand.raised.fill")
            }
        } label: {
            MeeshyGlassButtonFace(systemImage: "ellipsis", size: .s40, tone: .theme, glyphTint: MeeshyColors.indigo500)
        }
        .accessibilityLabel(String(localized: "friends.toolbar.more", defaultValue: "Plus d'options", bundle: .main))
        .accessibilityIdentifier("friends.toolbar.more")
    }
}

/// Les mots des boutons de l'en-tête de la vue Amis.
enum FriendsToolbarCopy {
    static var circles: String {
        String(localized: "friends.toolbar.circles", defaultValue: "Cercles", bundle: .main)
    }

    static var phonebook: String {
        String(localized: "friends.toolbar.phonebook", defaultValue: "Carnet", bundle: .main)
    }
}

// MARK: - Les feuilles de la vue Amis

/// Le carnet (bouton Carnet de l'en-tête) ou les personnes bloquées (menu), sous un titre et un bouton Fermer.
struct FriendsPanelSheet: View {
    let panel: FriendsPanel
    @ObservedObject var discoverViewModel: DiscoverViewModel
    @Environment(\.dismiss) private var dismiss
    private var theme: ThemeManager { ThemeManager.shared }

    private var title: String {
        switch panel {
        case .contacts:
            return FriendsToolbarCopy.phonebook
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
        // La feuille recouvre les disques flottants : ses listes ne réservent rien (#22115).
        .coversFloatingDiscs()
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

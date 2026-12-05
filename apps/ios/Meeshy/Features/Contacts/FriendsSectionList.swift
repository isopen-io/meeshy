import SwiftUI
import MeeshySDK
import MeeshyUI

/// Les sections de la vue Amis (#21317), dans l'ordre : « À répondre », « Suggestions », « En attente ».
/// Une section vide ne se dessine pas — ni son titre, ni un état vide. Sous une puce du rail, seule sa
/// section se dessine (`shown`).
struct FriendsSectionList: View {
    let sections: FriendsSections
    /// Les sections à dessiner : toutes sous « Tout », une seule sous sa puce.
    let shown: [FriendsSection]
    @ObservedObject var requestsViewModel: RequestsViewModel
    let isDark: Bool
    var onOpenProfile: (FriendSuggestion) -> Void = { _ in }
    var onWrite: (FriendSuggestion) -> Void = { _ in }
    var onDismiss: (FriendSuggestion) -> Void = { _ in }

    var body: some View {
        LazyVStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            if draws(.toAnswer) {
                header(.toAnswer)
                RequestsTab(viewModel: requestsViewModel, section: .received, requests: sections.toAnswer)
            }
            if draws(.suggestions) {
                header(.suggestions)
                suggestionRows
            }
            if draws(.pending) {
                header(.pending)
                RequestsTab(viewModel: requestsViewModel, section: .sent, requests: sections.pending)
            }
        }
    }

    private func draws(_ section: FriendsSection) -> Bool {
        shown.contains(section) && !sections.isEmpty(of: section)
    }

    private var suggestionRows: some View {
        ForEach(sections.suggestions) { suggestion in
            FriendSuggestionRow(
                suggestion: suggestion,
                isDark: isDark,
                onOpen: { onOpenProfile(suggestion) },
                onWrite: { onWrite(suggestion) },
                onDismiss: { onDismiss(suggestion) }
            )
            .equatable()
        }
    }

    private func header(_ section: FriendsSection) -> some View {
        MeeshySectionHeader(title: section.title, count: sections.count(of: section))
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.top, MeeshySpacing.md)
            .accessibilityIdentifier("friends.section.\(section.rawValue)")
    }
}

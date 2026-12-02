import SwiftUI
import MeeshySDK
import MeeshyUI

/// Les sections de la vue Amis (#21317), dans l'ordre : « À répondre », « Suggestions », « En attente ».
/// Une section vide ne se dessine pas — ni son titre, ni un état vide.
struct FriendsSectionList: View {
    let sections: FriendsSections
    @ObservedObject var requestsViewModel: RequestsViewModel
    let isDark: Bool
    var onOpenProfile: (FriendSuggestion) -> Void = { _ in }
    var onWrite: (FriendSuggestion) -> Void = { _ in }
    var onDismiss: (FriendSuggestion) -> Void = { _ in }

    var body: some View {
        LazyVStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            if !sections.toAnswer.isEmpty {
                header(
                    String(localized: "friends.section.to-answer", defaultValue: "À répondre", bundle: .main),
                    count: sections.toAnswer.count,
                    identifier: "friends.section.to-answer"
                )
                RequestsTab(viewModel: requestsViewModel, section: .received, requests: sections.toAnswer)
            }
            if !sections.suggestions.isEmpty {
                header(
                    String(localized: "friends.section.suggestions", defaultValue: "Suggestions", bundle: .main),
                    count: nil,
                    identifier: "friends.section.suggestions"
                )
                suggestionRows
            }
            if !sections.pending.isEmpty {
                header(
                    String(localized: "friends.section.pending", defaultValue: "En attente", bundle: .main),
                    count: sections.pending.count,
                    identifier: "friends.section.pending"
                )
                RequestsTab(viewModel: requestsViewModel, section: .sent, requests: sections.pending)
            }
        }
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

    private func header(_ title: String, count: Int?, identifier: String) -> some View {
        MeeshySectionHeader(title: title, count: count)
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.top, MeeshySpacing.md)
            .accessibilityIdentifier(identifier)
    }
}

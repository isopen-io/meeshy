import SwiftUI
import MeeshySDK
import MeeshyUI

/// Les sections de la vue Amis, dans l'ordre : « À répondre » (#21317), « Amis », « Suggestions ».
/// Une section vide ne se dessine pas — ni son titre, ni un état vide. Sous une puce du rail, seule sa
/// section se dessine (`shown`).
///
/// « Amis » porte mes amis (`FriendRow` : écrire, la caméra), puis les demandes que j'ai envoyées sous le
/// sous-titre « En attente », avec les lignes et les gestes de toujours (`RequestsTab(section: .sent)`).
struct FriendsSectionList: View {
    let sections: FriendsSections
    /// Les sections à dessiner : toutes sous « Tout », une seule sous sa puce.
    let shown: [FriendsSection]
    @ObservedObject var requestsViewModel: RequestsViewModel
    let isDark: Bool
    var onOpenProfile: (FriendSuggestion) -> Void = { _ in }
    var onWrite: (FriendSuggestion) -> Void = { _ in }
    var onDismiss: (FriendSuggestion) -> Void = { _ in }
    var onOpenFriend: (FriendRequestUser) -> Void = { _ in }
    /// Écrire à un ami (`nil`), ou ouvrir la caméra ou le plateau des pièces jointes de la conversation.
    var onReachFriend: (FriendRequestUser, ConversationComposerDoor?) -> Void = { _, _ in }
    @EnvironmentObject private var statusViewModel: StatusViewModel

    var body: some View {
        LazyVStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            if draws(.toAnswer) {
                header(.toAnswer)
                RequestsTab(viewModel: requestsViewModel, section: .received, requests: sections.toAnswer)
            }
            if draws(.friends) {
                header(.friends)
                friendRows
                pendingRequests
            }
            if draws(.suggestions) {
                header(.suggestions)
                suggestionRows
            }
        }
    }

    private func draws(_ section: FriendsSection) -> Bool {
        shown.contains(section) && !sections.isEmpty(of: section)
    }

    private var friendRows: some View {
        ForEach(sections.friends, id: \.id) { friend in
            LivePresence { FriendRow(
                user: friend,
                moodEmoji: statusViewModel.statusForUser(userId: friend.id)?.moodEmoji,
                presence: PresenceManager.shared.resolvedState(userId: friend.id, isOnline: friend.isOnline, lastActiveAt: friend.lastActiveAt),
                isDark: isDark,
                onOpen: { onOpenFriend(friend) },
                onMoodTap: statusViewModel.moodTapHandler(for: friend.id),
                onReach: { onReachFriend(friend, $0) }
            )
            .equatable() }
        }
    }

    /// Les demandes envoyées, sous leur sous-titre et leur compte, après les amis.
    @ViewBuilder
    private var pendingRequests: some View {
        if !sections.pending.isEmpty {
            MeeshySectionHeader(title: FriendsSections.pendingTitle, count: sections.pending.count, form: .overline)
                .padding(.horizontal, MeeshySpacing.xl)
                .padding(.top, MeeshySpacing.sm)
                .accessibilityIdentifier("friends.section.friends.pending")
            RequestsTab(viewModel: requestsViewModel, section: .sent, requests: sections.pending)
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

    private func header(_ section: FriendsSection) -> some View {
        MeeshySectionHeader(title: section.title, count: sections.count(of: section))
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.top, MeeshySpacing.md)
            .accessibilityIdentifier("friends.section.\(section.rawValue)")
    }
}

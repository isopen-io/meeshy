import SwiftUI
import MeeshySDK
import MeeshyUI

/// Les sections de la vue Amis, dans l'ordre : « À répondre » (#21317), « Amis », « Suggestions ».
/// Une section vide ne se dessine pas — ni son titre, ni un état vide. Sous une puce du rail, seule sa
/// section se dessine (`shown`).
///
/// « Amis » porte mes amis (`FriendRow` : écrire, la caméra), puis les demandes que j'ai envoyées sous le
/// sous-titre « En attente ». Une demande, reçue ou envoyée, a la ligne plate d'un ami (`FriendRequestRow`, #22108).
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
    /// La personne dont une demande de Sang attend le rituel : c'est le seul chemin vers ce niveau.
    @State private var ritualTarget: CircleRitualTarget?

    var body: some View {
        LazyVStack(alignment: .leading, spacing: 0) {
            if draws(.toAnswer) {
                header(.toAnswer)
                requestRows(.received, sections.toAnswer)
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
        .sheet(item: $ritualTarget) { target in
            BloodRitualView(target: target) {
                Task { await requestsViewModel.loadReceived(forceNetwork: true) }
            }
        }
    }

    private func requestRows(_ section: RequestFilter, _ requests: [FriendRequest]) -> some View {
        RequestsTab(
            viewModel: requestsViewModel,
            section: section,
            requests: requests,
            onOpen: onOpenFriend,
            onRitual: { ritualTarget = $0 }
        )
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
            MeeshySectionHeader(title: FriendsSections.pendingTitle, count: sections.pending.count)
                .padding(.horizontal, MeeshySpacing.xl)
                .padding(.top, MeeshySpacing.md)
                .accessibilityIdentifier("friends.section.friends.pending")
            requestRows(.sent, sections.pending)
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
            .padding(.vertical, MeeshySpacing.xs)
        }
    }

    private func header(_ section: FriendsSection) -> some View {
        MeeshySectionHeader(title: section.title, count: sections.count(of: section))
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.top, MeeshySpacing.md)
            .accessibilityIdentifier("friends.section.\(section.rawValue)")
    }
}

import SwiftUI
import MeeshySDK
import MeeshyUI

/// Les sections de la vue Amis, dans l'ordre : « À répondre » (#21317), « Amis », « Suggestions ».
/// Une section vide ne se dessine pas — ni son titre, ni un état vide. Sous une puce du rail, seule sa
/// section se dessine (`shown`).
///
/// « Amis » porte mes amis (`LiveFriendRow` : écrire, envoyer une photo ou un fichier), puis les demandes que j'ai
/// envoyées sous le sous-titre « En attente ». Une demande, reçue ou envoyée, a la ligne plate d'un ami
/// (`FriendRequestRow`, #22108). Mes amis se posent comme l'hôte les a rangés (vue Amis v3, L1–L5) : sous leurs lettres
/// sous l'alphabet, sous leurs cercles sous le cercle, sans en-tête ailleurs.
struct FriendsSectionList: View {
    let sections: FriendsSections
    /// Les sections à dessiner : toutes sous « Tout », une seule sous sa puce.
    let shown: [FriendsSection]
    @ObservedObject var requestsViewModel: RequestsViewModel
    /// La conversation directe de chaque ami, lue une fois par l'hôte dans le cache : sa flamme, sans requête par ligne.
    @ObservedObject var flames: FriendFlameDirectory
    let isDark: Bool
    var onOpenProfile: (FriendSuggestion) -> Void = { _ in }
    var onWrite: (FriendSuggestion) -> Void = { _ in }
    var onDismiss: (FriendSuggestion) -> Void = { _ in }
    var onOpenFriend: (FriendRequestUser) -> Void = { _ in }
    /// Écrire à un ami (`nil`), ou ouvrir le panneau d'ajout de la conversation.
    var onReachFriend: (FriendRequestUser, ConversationComposerDoor?) -> Void = { _, _ in }
    /// « Renommer » au menu de l'aperçu d'un ami ; `nil` : l'hôte ne le sait pas faire, l'action n'y paraît pas.
    var onRenameFriend: ((FriendRequestUser) -> Void)?
    /// « Écrire » au menu de l'aperçu d'une demande ; `nil` : le chemin commun de l'aperçu.
    var onWriteRequester: ((FriendRequestUser) -> Void)?
    /// Mes amis tels que l'hôte les a filtrés et rangés ; `nil` : l'ordre servi.
    var arrangedFriends: [FriendRequestUser]?
    /// Les amis rangés par lettre (C3), quand l'hôte les range ; `nil` : sans en-tête de lettre.
    var friendGroups: [AlphabetGroup<FriendRequestUser>]?
    /// Les amis rangés par cercle (L5), sous le tri par cercle ; `nil` : sans en-tête de cercle.
    var circleGroups: [FriendsOrderGroup<FriendRequestUser>]?
    /// Ce qui distingue les ancres de lettre de cette liste (`AlphabetIndex.anchor`).
    var indexScope = FriendsSectionList.indexScope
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
            onWrite: onWriteRequester,
            onRitual: { ritualTarget = $0 }
        )
    }

    private func draws(_ section: FriendsSection) -> Bool {
        shown.contains(section) && !sections.isEmpty(of: section)
    }

    /// Les ancres de lettre de la section Amis de la vue Amis.
    static let indexScope = "friends"

    /// Mes amis : rangés par lettre sous leurs en-têtes quand l'hôte les range (chaque groupe porte l'ancre où l'index
    /// mène), par cercle sous l'en-tête de chaque niveau sous le tri par cercle, dans l'ordre de l'hôte sinon.
    @ViewBuilder
    private var friendRows: some View {
        if let friendGroups {
            ForEach(AlphabetIndex.anchored(friendGroups, in: indexScope)) { anchored in
                VStack(alignment: .leading, spacing: 0) {
                    AlphabetLetterHeader(letter: anchored.group.letter).equatable()
                    ForEach(anchored.group.items, id: \.id) { friendRow($0) }
                }
                .id(anchored.id)
            }
        } else if let circleGroups {
            ForEach(Array(circleGroups.enumerated()), id: \.offset) { _, group in
                VStack(alignment: .leading, spacing: 0) {
                    if case .circle(let level)? = group.header {
                        FriendsCircleHeader(level: level).equatable()
                    }
                    ForEach(group.items, id: \.id) { friendRow($0) }
                }
            }
        } else {
            ForEach(arrangedFriends ?? sections.friends, id: \.id) { friendRow($0) }
        }
    }

    private func friendRow(_ friend: FriendRequestUser) -> some View {
        LiveFriendRow(
            friend: friend,
            flameDays: FriendRowFlame.days(flames.snapshot(for: friend.id)),
            isDark: isDark,
            onOpen: { onOpenFriend(friend) },
            onRename: onRenameFriend.map { rename -> () -> Void in { rename(friend) } },
            onReach: { onReachFriend(friend, $0) }
        )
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

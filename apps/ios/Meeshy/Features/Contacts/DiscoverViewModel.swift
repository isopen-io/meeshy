import SwiftUI
import MeeshySDK
import MeeshyUI

/// La recherche de personnes de la vue Amis et l'invitation par e-mail (#21317).
///
/// La recherche part à DEUX caractères au moins : la passerelle refuse une requête vide, et la liste
/// à requête vide d'autrefois est remplacée par les suggestions du jour (`FriendSuggestionsViewModel`).
@MainActor
final class DiscoverViewModel: ObservableObject {
    nonisolated static let minimumQueryLength = 2

    @Published var searchResults: [UserSearchResult] = []
    @Published var searchQuery: String = ""
    @Published var loadState: LoadState = .idle
    @Published var emailText: String = ""
    @Published var isSendingInvite = false

    var isSearching: Bool { loadState == .loading }

    /// Ce qui est tapé, sans ses blancs.
    var trimmedQuery: String { searchQuery.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Vrai quand la saisie est une recherche : les sections de la vue Amis lui cèdent la place.
    var isQueryActive: Bool { trimmedQuery.count >= Self.minimumQueryLength }

    private let friendService: FriendServiceProviding
    private let userService: UserServiceProviding

    init(
        friendService: FriendServiceProviding = FriendService.shared,
        userService: UserServiceProviding = UserService.shared
    ) {
        self.friendService = friendService
        self.userService = userService
    }

    nonisolated deinit {}

    // MARK: - Search

    /// Recherche réseau pour la saisie courante. Sous deux caractères, rien ne part et les résultats se vident.
    func performSearch() async {
        let query = trimmedQuery
        guard query.count >= Self.minimumQueryLength else {
            searchResults = []
            loadState = .idle
            return
        }
        loadState = .loading
        do {
            let results = try await userService.searchUsers(query: query, limit: 20, offset: 0)
            guard isCurrentQuery(query) else { return }
            searchResults = results
            loadState = .loaded
        } catch {
            guard isCurrentQuery(query) else { return }
            searchResults = []
            loadState = .error(error.localizedDescription)
        }
    }

    /// Chaque frappe lance sa recherche, et les réponses reviennent dans le
    /// désordre : celle de « ab » arrivée après « abc » remplaçait ses
    /// résultats, et une requête en vol remplissait un champ déjà vidé. Seule
    /// la réponse à ce qui est ENCORE tapé s'affiche.
    private func isCurrentQuery(_ query: String) -> Bool {
        trimmedQuery == query
    }

    // MARK: - Email Invitation

    func sendEmailInvitation() async {
        let email = emailText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !email.isEmpty else { return }
        isSendingInvite = true
        do {
            try await friendService.sendEmailInvitation(email: email)
            FeedbackToastManager.shared.showSuccess(String(localized: "contacts.discover.invite.sent", defaultValue: "Invitation envoyée à \(email)", bundle: .main))
            emailText = ""
            HapticFeedback.success()
        } catch {
            FeedbackToastManager.shared.showError(String(localized: "contacts.discover.invite.error", defaultValue: "Impossible d'envoyer l'invitation", bundle: .main))
            HapticFeedback.error()
        }
        isSendingInvite = false
    }
}

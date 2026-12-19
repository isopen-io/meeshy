import Foundation

// MARK: - Protocol

public protocol FriendSuggestionServiceProviding: Sendable {
    /// La sélection du jour (`GET /directory/suggestions`).
    func suggestions() async throws -> FriendSuggestionsResponse

    /// Écarter une personne proposée (`POST /directory/suggestions/{userId}/dismiss`) :
    /// elle ne revient pas avant le délai du serveur.
    func dismiss(userId: String) async throws
}

public final class FriendSuggestionService: FriendSuggestionServiceProviding, Sendable {
    public static let shared = FriendSuggestionService()
    private let api: APIClientProviding

    init(api: APIClientProviding = APIClient.shared) {
        self.api = api
    }

    public func suggestions() async throws -> FriendSuggestionsResponse {
        let response: APIResponse<FriendSuggestionsResponse> = try await api.request(DirectoryEndpoint.suggestions)
        return response.data
    }

    /// La réponse n'est lue que pour son succès : un type plus strict transformerait un
    /// succès serveur en échec client.
    public func dismiss(userId: String) async throws {
        let _: SimpleAPIResponse = try await api.request(
            DirectoryEndpoint.suggestionsByUserIdDismiss(userId: userId),
            method: "POST"
        )
    }
}

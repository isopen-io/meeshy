import Foundation

public extension PostServiceProviding {
    func setAllowKeeping(postId: String, allowed: Bool) async throws -> Bool {
        throw APIError.serverError(501, "setAllowKeeping not implemented by \(Self.self)")
    }
}

extension PostService {
    /// **L'auteur permet, ou ne permet plus, de garder le RENDU de sa publication** (#22821) — par l'édition,
    /// un seul champ : tout le reste est OMIS, donc inchangé. L'état servi en retour fait foi ; absent, il
    /// vaut refus.
    public func setAllowKeeping(postId: String, allowed: Bool) async throws -> Bool {
        let response: APIResponse<APIPost> = try await api.put(PostsEndpoint.byPostId(postId: postId),
                                                               body: UpdatePostRequest(allowKeeping: allowed))
        return response.data.allowKeeping ?? false
    }
}

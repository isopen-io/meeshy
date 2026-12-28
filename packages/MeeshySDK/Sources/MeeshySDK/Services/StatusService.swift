import Foundation

// MARK: - Protocol

public protocol StatusServiceProviding: Sendable {
    func list(mode: StatusService.Mode, cursor: String?, limit: Int) async throws -> PaginatedAPIResponse<[APIPost]>
    /// `mentions` fait partie de la REQUIREMENT et non d'un défaut concret :
    /// un protocole muet jetterait la déclaration avant le mock, et un test
    /// vert prouverait l'inverse de ce qu'il croit.
    ///
    /// Il n'y a pas de `viaUsername` ici, et ce n'est pas un oubli : le
    /// gateway ne l'a jamais lu (`CreatePostSchema` ne le déclare pas, et un
    /// `z.object()` écarte silencieusement les clés inconnues). L'attribution
    /// d'une republication voyage par `repostOfId`, seul. Le « via @X » qu'un
    /// composer affiche est un fait LOCAL, jamais une écriture.
    ///
    /// `originPosition` — la VILLE d'où part le mood (spec « ville des publications » § 1), déjà arrondie à la grille
    /// CITY ; dans la requirement pour la même raison que `mentions`. `nil` omet la clé.
    func create(moodEmoji: String, content: String?, originalLanguage: String?, visibility: String, visibilityUserIds: [String]?, audioUrl: String?, repostOfId: String?, mentions: [PostMentionInput]?, originPosition: PostOriginPosition?) async throws -> APIPost
    func delete(statusId: String) async throws
    func react(statusId: String, emoji: String) async throws
}

public final class StatusService: StatusServiceProviding, Sendable {
    public static let shared = StatusService()
    private let api: APIClientProviding
    /// #23301 — les statuts annoncent `identity-ref-feed` et complètent leurs auteurs réduits.
    private let identities: SurfaceIdentityHydrating

    init(api: APIClientProviding = APIClient.shared, identities: SurfaceIdentityHydrating = SurfaceIdentityHydrator.shared) {
        self.api = api
        self.identities = identities
    }

    public enum Mode: String, Sendable {
        case friends
        case discover

        /// Le fil de ce mode, lu par `SocialPostsRead`.
        var scope: SocialPostsRead.Scope { .statuses(discover: self == .discover) }

        /// L'adresse HISTORIQUE servant ce mode, relue sur un serveur plus ancien.
        ///
        /// Elle rendait deux chemins ÉCRITS À LA MAIN — et l'audit
        /// d'appariement ne les voyait pas, parce qu'il cherche
        /// `endpoint: "…"` au site d'APPEL et qu'ici le chemin vit dans une
        /// propriété calculée. Un chemin peut s'écrire ailleurs qu'à l'appel.
        public var endpoint: any MeeshyEndpoint {
            scope.alias
        }
    }

    public func list(mode: Mode = .friends, cursor: String? = nil, limit: Int = 20) async throws -> PaginatedAPIResponse<[APIPost]> {
        let statuses = SocialPostsRead(api: api)
        return try await identities.posts { try await statuses.page(mode.scope, cursor: cursor, limit: limit) }
    }

    public func create(moodEmoji: String, content: String?, originalLanguage: String? = nil, visibility: String = "PUBLIC", visibilityUserIds: [String]? = nil, audioUrl: String? = nil, repostOfId: String? = nil, mentions: [PostMentionInput]? = nil, originPosition: PostOriginPosition? = nil) async throws -> APIPost {
        let body = CreatePostRequest(content: content ?? "", type: "STATUS", visibility: visibility, moodEmoji: moodEmoji, visibilityUserIds: visibilityUserIds, audioUrl: audioUrl, originalLanguage: originalLanguage, repostOfId: repostOfId, mentions: mentions, originPosition: originPosition)
        let response: APIResponse<APIPost> = try await api.post(PostsEndpoint.root, body: body)
        return response.data
    }

    public func delete(statusId: String) async throws {
        let _: APIResponse<[String: Bool]> = try await api.delete(PostsEndpoint.byPostId(postId: statusId))
    }

    public func react(statusId: String, emoji: String) async throws {
        let body = ["emoji": emoji]
        let bodyData = try JSONSerialization.data(withJSONObject: body)
        let _: APIResponse<DiscardedResponseBody> = try await api.request(PostsEndpoint.byPostIdLike(postId: statusId), method: "POST", body: bodyData)
    }
}

import Foundation

/// LES FILS, LUS PAR LEUR ADRESSE CANONIQUE (#26655) : `GET /social/posts?scope=…`, celle que le web emploie déjà.
///
/// Un serveur plus ancien ne la monte pas : son 404 de ROUTE fait relire l'adresse historique du même fil, et l'absence
/// se retient (`GatewayCapability.socialPosts`) — un aller perdu une fois, pas à chaque page. Un 404 métier, un refus ou
/// un réseau absent remontent tels quels.
public struct SocialPostsRead: Sendable {

    /// Un fil de cette adresse, avec ce que LUI SEUL accepte : la passerelle refuse `updatedSince` ailleurs que sur les
    /// stories.
    public enum Scope: Sendable, Equatable {
        case home
        case reels(seed: String?)
        case stories(updatedSince: Date?)
        case statuses(discover: Bool)
        case bookmarks

        /// L'adresse historique du même fil.
        public var alias: any MeeshyEndpoint {
            switch self {
            case .home: return PostsEndpoint.feed
            case .reels: return PostsEndpoint.feedReels
            case .stories: return PostsEndpoint.feedStories
            case .statuses(let discover): return discover ? PostsEndpoint.feedStatusesDiscover : PostsEndpoint.feedStatuses
            case .bookmarks: return PostsEndpoint.bookmarks
            }
        }

        /// Ce qui désigne le fil sur l'adresse canonique ; sur l'historique, le chemin le dit déjà.
        var designation: [URLQueryItem] {
            switch self {
            case .home: return [Self.named("home")]
            case .reels: return [Self.named("reels")]
            case .stories: return [Self.named("stories")]
            case .statuses(let discover):
                return [Self.named("statuses")] + (discover ? [URLQueryItem(name: "audience", value: "public")] : [])
            case .bookmarks: return [Self.named("bookmarks")]
            }
        }

        /// Les paramètres que les deux adresses lisent sous le même nom.
        var parameters: [URLQueryItem] {
            switch self {
            case .reels(let seed?): return [URLQueryItem(name: "seed", value: seed)]
            case .stories(let since?): return [URLQueryItem(name: "updatedSince", value: WireDate.string(from: since))]
            default: return []
            }
        }

        private static func named(_ scope: String) -> URLQueryItem { URLQueryItem(name: "scope", value: scope) }
    }

    private let api: APIClientProviding
    private let capabilities: GatewayCapabilityMemory

    public init(api: APIClientProviding, capabilities: GatewayCapabilityMemory = .shared) {
        self.api = api
        self.capabilities = capabilities
    }

    public func page(_ scope: Scope, cursor: String?, limit: Int) async throws -> PaginatedAPIResponse<[APIPost]> {
        let paging = Self.paging(cursor: cursor, limit: limit) + scope.parameters
        let server = GatewayCapabilityMemory.origin(ofAPIBaseURL: api.baseURL)
        guard capabilities.isOffered(.socialPosts, origin: server) else {
            return try await read(scope.alias, paging)
        }
        do {
            let page = try await read(SocialEndpoint.posts, scope.designation + paging)
            guard case .stories = scope else { return page }
            return page.namingStoryTombstones()
        } catch where GatewayRouteAbsence.isRouteAbsent(error) {
            capabilities.learnAbsence(of: .socialPosts, origin: server)
            return try await read(scope.alias, paging)
        }
    }

    private func read(_ endpoint: any MeeshyEndpoint, _ query: [URLQueryItem]) async throws -> PaginatedAPIResponse<[APIPost]> {
        try await api.request(endpoint, method: "GET", body: nil, queryItems: query)
    }

    private static func paging(cursor: String?, limit: Int) -> [URLQueryItem] {
        [URLQueryItem(name: "limit", value: "\(limit)")] + (cursor.map { [URLQueryItem(name: "cursor", value: $0)] } ?? [])
    }
}

extension PaginatedAPIResponse {
    /// L'adresse canonique nomme `deletedIds` les disparitions que l'historique nommait `deletedStoryIds` : le plateau
    /// n'en lit qu'un nom. Sans elles, une story supprimée pendant que l'app était fermée resterait au plateau.
    func namingStoryTombstones() -> PaginatedAPIResponse<T> {
        guard let meta, meta.deletedStoryIds == nil, meta.deletedIds != nil else { return self }
        return PaginatedAPIResponse(
            success: success, data: data, pagination: pagination, error: error, meta: meta.namingStoryTombstones()
        )
    }
}

import Foundation

/// Lit en direct la publication ou la communauté d'un signet (#26059), comme n'importe quel écran : aucun en-tête du Kernel, aucune vue
/// comptée. Rien ne se pose sur l'appareil : ni base, ni cache d'images, ni cache HTTP. L'appelant tient la réponse en
/// mémoire et l'oublie avec ses clés. Une classe : sa session réseau se ferme avec elle.
public final class KernelLivePostReader: Sendable {
    public enum Reading: Sendable {
        case served(APIPost)
        case refused(KernelKeptCard)
    }

    /// Une communauté fermée, supprimée ou perdue répond pareil, exprès (#21978) : « indisponible », jamais « supprimée ».
    public enum CommunityReading: Sendable {
        case served(APICommunity)
        case refused(KernelKeptCard)
    }

    private enum Answer<Served: Decodable & Sendable>: Sendable {
        case served(Served)
        case refused(KernelKeptCard)
    }

    private struct Refusal: Decodable {
        let code: String?
        let reason: String?
    }

    private struct Envelope<Served: Decodable>: Decodable { let data: Served }

    /// Une image de carte plus lourde ne se tient pas en mémoire.
    private static let imageCeiling = 32 << 20

    private let api: APIClient
    private let network: URLSession

    public init(api: APIClient = .shared) {
        self.api = api
        network = KernelService.uncached(api.urlSession)
    }

    /// Une session qui a un délégué se retient, et le retient, tant qu'on ne la ferme pas.
    deinit { network.finishTasksAndInvalidate() }

    public func read(postId: String) async -> Reading {
        switch await answer(from: PostsEndpoint.byPostId(postId: postId).absoluteURLString(apiBaseURL: MeeshyConfig.shared.apiBaseURL), as: APIPost.self) {
        case .served(let post): .served(post)
        case .refused(let card): .refused(card)
        }
    }

    public func read(communityId: String) async -> CommunityReading {
        switch await answer(from: CommunitiesEndpoint.byId(id: communityId).absoluteURLString(apiBaseURL: MeeshyConfig.shared.apiBaseURL), as: APICommunity.self) {
        case .served(let community): .served(community)
        case .refused(let card): .refused(card)
        }
    }

    private func answer<Served: Decodable & Sendable>(from address: String, as served: Served.Type) async -> Answer<Served> {
        guard let token = await api.freshAuthToken(), !token.isEmpty else { return .refused(.signedOut) }
        guard let url = try? APIRequestBuilder.url(urlString: address, queryItems: nil) else { return .refused(.unreachable) }
        var request = APIRequestBuilder.request(
            url: url, method: "GET", clientHeaders: await ClientInfoProvider.shared.buildHeaders(),
            credential: .bearer(token), body: nil, headers: nil)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (data, response) = try? await network.data(for: request) else { return .refused(.unreachable) }
        let status = (response as? HTTPURLResponse)?.statusCode
        guard let status, (200...299).contains(status) else {
            let refusal = try? JSONDecoder().decode(Refusal.self, from: data)
            return .refused(.refused(status: status, code: refusal?.code, reason: refusal?.reason))
        }
        guard let served = await Self.decode(data, as: served) else { return .refused(.unreachable) }
        return .served(served)
    }

    /// Ce que dit la carte d'une publication servie. À relire à chaque affichage : l'échéance passe pendant que la carte
    /// est à l'écran.
    public static func card(of post: APIPost, viewerId: String?, now: Date = Date()) -> KernelKeptCard {
        KernelKeptCard.served(expiry: post.expiresAt, isMine: viewerId != nil && post.author.id == viewerId,
                              referenceAccess: post.referenceAccess, now: now)
    }

    /// Les octets d'une image, en mémoire seulement ; `nil` si elle ne se charge pas.
    public func image(_ address: String) async -> Data? {
        guard let url = MeeshyConfig.resolveMediaURL(address), !url.isFileURL else { return nil }
        var request = DiskCacheStore.networkRequest(for: url, apiOrigin: MeeshyConfig.shared.serverOrigin,
                                                    authToken: await api.freshAuthToken(), sessionToken: nil)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (data, response) = try? await network.data(for: request),
              let status = (response as? HTTPURLResponse)?.statusCode, (200...299).contains(status),
              !data.isEmpty, data.count <= Self.imageCeiling else { return nil }
        return data
    }

    @concurrent private static func decode<Served: Decodable & Sendable>(_ data: Data, as served: Served.Type) async -> Served? {
        try? MeeshyCoders.decoder(.api).decode(Envelope<Served>.self, from: data).data
    }
}

import Foundation

/// Lit en direct la publication d'un signet (#26059), comme n'importe quel écran : aucun en-tête du Kernel, aucune vue
/// comptée. Rien ne se pose sur l'appareil : ni base, ni cache d'images, ni cache HTTP. L'appelant tient la réponse en
/// mémoire et l'oublie avec ses clés. Une classe : sa session réseau se ferme avec elle.
public final class KernelLivePostReader: Sendable {
    public enum Reading: Sendable {
        case served(APIPost)
        case refused(KernelKeptCard)
    }

    private struct Refusal: Decodable {
        let code: String?
        let reason: String?
    }

    private struct Envelope: Decodable { let data: APIPost }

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
        guard let token = await api.freshAuthToken(), !token.isEmpty else { return .refused(.signedOut) }
        let address = PostsEndpoint.byPostId(postId: postId).absoluteURLString(apiBaseURL: MeeshyConfig.shared.apiBaseURL)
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
        guard let post = await Self.decode(data) else { return .refused(.unreachable) }
        return .served(post)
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

    @concurrent private static func decode(_ data: Data) async -> APIPost? {
        try? MeeshyCoders.decoder(.api).decode(Envelope.self, from: data).data
    }
}

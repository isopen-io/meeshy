import Foundation

/// Une réponse de la passerelle, telle que les magasins de stickers la lisent.
public struct StickerPackResponse: Sendable, Equatable {
    public let status: Int
    public let body: Data
    /// Le validateur servi (`ETag`), tel quel.
    public let etag: String?

    public init(status: Int, body: Data, etag: String?) {
        self.status = status
        self.body = body
        self.etag = etag
    }
}

/// Ce qui porte un `GET` vers la passerelle : la couture que les témoins remplacent.
public protocol StickerPackTransporting: Sendable {
    func get(_ url: URL, headers: [String: String]) async throws -> StickerPackResponse
}

/// **Le transport de production** : UNE session pour le processus, sous l'épinglage TLS de la passerelle, et
/// SANS cache — un actif ou un manifeste est gardé par son magasin, jamais par `URLCache`, et la liste des packs
/// installés se revalide par le magasin (`If-None-Match`).
public struct URLSessionStickerPackTransport: StickerPackTransporting {
    private let session: URLSession

    private static let sharedSession: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 15
        configuration.timeoutIntervalForResource = 60
        return URLSession(configuration: configuration, delegate: CertificatePinningDelegate(), delegateQueue: nil)
    }()

    public init() {
        self.session = Self.sharedSession
    }

    init(session: URLSession) {
        self.session = session
    }

    public func get(_ url: URL, headers: [String: String]) async throws -> StickerPackResponse {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = "GET"
        for (name, value) in headers {
            request.setValue(value, forHTTPHeaderField: name)
        }
        let (body, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return StickerPackResponse(status: http.statusCode, body: body, etag: http.value(forHTTPHeaderField: "ETag"))
    }
}

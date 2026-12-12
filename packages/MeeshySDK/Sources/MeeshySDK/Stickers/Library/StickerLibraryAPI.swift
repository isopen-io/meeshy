import Foundation

/// D'où vient une source rangée dans la bibliothèque — les valeurs que la passerelle admet (`STICKER_ORIGINS`).
public enum StickerLibraryOrigin: String, Sendable, CaseIterable {
    case upload, paste, lift, received
}

/// Une source neuve à ranger : les octets d'IMAGE à convertir (jamais le HEIC d'un Genmoji, qui reste sur
/// l'appareil), sa clé calculée AVANT toute conversion, et son type MIME.
public struct StickerLibraryUpload: Sendable, Equatable {
    public let sourceKey: StickerSourceKey
    public let bytes: Data
    public let mimeType: String
    public let origin: StickerLibraryOrigin

    public init(sourceKey: StickerSourceKey, bytes: Data, mimeType: String, origin: StickerLibraryOrigin) {
        self.sourceKey = sourceKey
        self.bytes = bytes
        self.mimeType = mimeType
        self.origin = origin
    }
}

/// **Le compte au nom duquel une opération de bibliothèque parle**, capturé UNE fois à son départ : un changement
/// de compte pendant qu'elle est en vol ne la fait jamais parler au nom de l'autre (#23150, revue adversariale).
public struct StickerLibraryAccount: Sendable, Hashable {
    public let userID: String
    public let bearerToken: String
    /// Le serveur qui a émis le jeton (#21244) : un jeton figé ne part jamais vers un autre environnement.
    public let serverOrigin: String

    public init(userID: String, bearerToken: String, serverOrigin: String) {
        self.userID = userID
        self.bearerToken = bearerToken
        self.serverOrigin = serverOrigin
    }
}

/// Ce que le client demande à la bibliothèque de stickers PAR RÉFÉRENCE (`/api/v1/stickers`, #23143, #23150).
public protocol StickerLibraryAPIProviding: Sendable {
    /// « Cette source, l'ai-je déjà ? », sans un octet : l'identifiant opaque, ou `nil` si ce compte ne l'a pas.
    func resolve(_ sourceKey: StickerSourceKey, account: StickerLibraryAccount) async throws -> String?
    /// Range une source neuve, UNE fois, et rend son identifiant opaque (200 si déjà rangée, 201 sinon).
    func upload(_ upload: StickerLibraryUpload, account: StickerLibraryAccount) async throws -> String
}

/// Une réponse de la bibliothèque que le client ne sait pas lire, ou un refus.
public enum StickerLibraryAPIError: Error, Equatable, Sendable {
    case invalidURL
    case status(Int)
    case malformedResponse
}

/// **La bibliothèque de production** : chaque requête part sous le jeton du compte CAPTURÉ, vers le serveur qui
/// l'a émis (`requestPinned` pour `resolve`, le même jeton et la même origine sur le multipart de `upload`),
/// jamais sous le jeton ni vers l'environnement courants du client — ceux-là changent avec le compte actif. La
/// passerelle lit `file`, `sourceKey` et `origin`.
public struct StickerLibraryAPI: StickerLibraryAPIProviding {
    public static let shared = StickerLibraryAPI()

    private let pinned: PinnedRequesting
    private let session: URLSession

    public init(pinned: PinnedRequesting = APIClient.shared, session: URLSession = .shared) {
        self.pinned = pinned
        self.session = session
    }

    private struct ResolveBody: Encodable { let sourceKey: String }
    private struct ResolvedID: Decodable { let id: String? }
    private struct Added: Decodable { let id: String }
    private struct AddedEnvelope: Decodable { let data: Added }

    public func resolve(_ sourceKey: StickerSourceKey, account: StickerLibraryAccount) async throws -> String? {
        let body = try JSONEncoder().encode(ResolveBody(sourceKey: sourceKey.rawValue))
        let response: APIResponse<ResolvedID> = try await pinned.requestPinned(
            StickersEndpoint.resolve, method: "POST", body: body, headers: [:], bearerToken: account.bearerToken,
            serverOrigin: account.serverOrigin)
        return response.data.id
    }

    public func upload(_ upload: StickerLibraryUpload, account: StickerLibraryAccount) async throws -> String {
        let apiBaseURL = MeeshyConfig.apiBaseURL(forOrigin: account.serverOrigin)
        guard let url = URL(string: StickersEndpoint.root.absoluteURLString(apiBaseURL: apiBaseURL)) else {
            throw StickerLibraryAPIError.invalidURL
        }
        let form = StickerLibraryMultipart(upload: upload)
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        for (name, value) in await ClientInfoProvider.shared.buildHeaders() {
            request.setValue(value, forHTTPHeaderField: name)
        }
        request.setValue(form.contentType, forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(account.bearerToken)", forHTTPHeaderField: "Authorization")
        request.httpBody = form.body
        let (data, response) = try await session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200...299).contains(status) else { throw StickerLibraryAPIError.status(status) }
        guard let added = try? JSONDecoder().decode(AddedEnvelope.self, from: data) else {
            throw StickerLibraryAPIError.malformedResponse
        }
        return added.data.id
    }
}

/// Le corps multipart d'un rangement : la clé et l'origine AVANT le fichier, comme la passerelle les lit.
struct StickerLibraryMultipart: Sendable {
    let boundary: String
    let body: Data

    var contentType: String { "multipart/form-data; boundary=\(boundary)" }

    init(upload: StickerLibraryUpload, boundary: String = "meeshy-sticker-\(UUID().uuidString)") {
        self.boundary = boundary
        var body = Data()
        func field(_ name: String, _ value: String) {
            body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".utf8))
        }
        field("sourceKey", upload.sourceKey.rawValue)
        field("origin", upload.origin.rawValue)
        let fileName = upload.mimeType == "image/gif" ? "sticker.gif" : "sticker.png"
        body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(fileName)\"\r\nContent-Type: \(upload.mimeType)\r\n\r\n".utf8))
        body.append(upload.bytes)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))
        self.body = body
    }
}

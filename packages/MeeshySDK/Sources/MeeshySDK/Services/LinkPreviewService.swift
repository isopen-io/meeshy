import Foundation

/// L'aperçu d'un site tel que la passerelle le rend (`GET /link-preview`, #25968) : elle lit la page à la place de
/// l'appareil et réencode son image. Le site n'apprend rien du lecteur.
public struct ServedLinkPreview: Decodable, Equatable, Sendable {

    /// Une image qui voyage DANS la réponse, en base64 : elle n'a pas d'adresse à elle.
    public struct Image: Decodable, Equatable, Sendable {
        public let data: String

        public init(data: String) {
            self.data = data
        }

        public var bytes: Data? { Data(base64Encoded: data).flatMap { $0.isEmpty ? nil : $0 } }
    }

    public let title: String?
    public let description: String?
    public let siteName: String?
    public let image: Image?

    public init(title: String?, description: String?, siteName: String?, image: Image?) {
        self.title = title
        self.description = description
        self.siteName = siteName
        self.image = image
    }
}

/// Ce que la passerelle a répondu pour une adresse.
public enum LinkPreviewAnswer: Equatable, Sendable {
    case read(ServedLinkPreview)
    /// Rien à montrer : page muette, lecture refusée ou trop longue. La passerelle ne dit pas laquelle.
    case silent
    /// Elle ne lit pas de page pour ce lecteur : passerelle plus ancienne, ou invité.
    case notOffered
    /// Pas de réponse : hors ligne, panne, trop de demandes.
    case failed
}

public protocol LinkPreviewServiceProviding: Sendable {
    func preview(of address: String) async -> LinkPreviewAnswer
}

public struct LinkPreviewService: LinkPreviewServiceProviding {
    public static let shared = LinkPreviewService()

    private struct Envelope: Decodable {
        let data: ServedLinkPreview?
    }

    private let api: APIClientProviding

    public init(api: APIClientProviding = APIClient.shared) {
        self.api = api
    }

    public func preview(of address: String) async -> LinkPreviewAnswer {
        do {
            let envelope: Envelope = try await api.request(
                LinkPreviewEndpoint.root, queryItems: [URLQueryItem(name: "url", value: address)])
            return envelope.data.map(LinkPreviewAnswer.read) ?? .silent
        } catch {
            return Self.answer(to: error)
        }
    }

    private static func answer(to error: Error) -> LinkPreviewAnswer {
        switch error {
        case MeeshyError.forbidden, MeeshyError.server(statusCode: 404, message: _): return .notOffered
        // 400 : cette adresse n'en est pas une que la passerelle accepte de lire.
        case MeeshyError.server(statusCode: 400, message: _): return .silent
        default: return .failed
        }
    }
}

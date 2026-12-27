import Foundation

/// Demander une traduction au serveur et relire celles que ce compte a demandées (#26314).
public protocol TranslationRequestsProviding: Sendable {
    /// Idempotent : redemander la même chose ne lance rien de plus.
    func ask(_ target: TranslationRequest.Target, language: String) async throws -> TranslationRequest
    func mine() async throws -> [TranslationRequest]
}

public final class TranslationRequestsService: TranslationRequestsProviding, Sendable {
    public static let shared = TranslationRequestsService()
    private let api: APIClientProviding

    init(api: APIClientProviding = APIClient.shared) {
        self.api = api
    }

    private struct Ask: Encodable, Sendable {
        let target: TranslationRequest.Target
        let targetLanguage: String
    }

    /// Une demande que cette version ne sait pas lire ne fait pas perdre les autres.
    private struct Readable: Decodable, Sendable {
        let request: TranslationRequest?

        init(from decoder: Decoder) throws {
            request = try? TranslationRequest(from: decoder)
        }
    }

    public func ask(_ target: TranslationRequest.Target, language: String) async throws -> TranslationRequest {
        let response: APIResponse<TranslationRequest> = try await api.post(
            TranslationRequestsEndpoint.root, body: Ask(target: target, targetLanguage: language))
        return response.data
    }

    public func mine() async throws -> [TranslationRequest] {
        let response: APIResponse<[Readable]> = try await api.request(TranslationRequestsEndpoint.root)
        return response.data.compactMap(\.request)
    }
}

public extension TranslationRequest.Failure {
    private struct Refusal: Decodable {
        let code: String?
    }

    /// Trop de demandes à la fois (#26658) : le serveur n'a rien dit de celle-ci, elle repart une fois la minute passée.
    static func isThrottled(_ error: Error) -> Bool {
        guard case MeeshyError.server(429, _) = error else { return false }
        return true
    }

    /// Ce que vaut une erreur d'envoi. `nil` : le serveur n'a pas répondu, la demande repartira.
    static func reading(_ error: Error) -> TranslationRequest.Failure? {
        guard let error = error as? MeeshyError else { return nil }
        switch error {
        case .network: return nil
        case .forbidden(_, let body):
            let code = body.flatMap { try? JSONDecoder().decode(Refusal.self, from: $0) }?.code
            return code == nil ? .notAllowed : TranslationRequest.Failure(serverCode: code)
        case .server(404, _): return .contentGone
        case .server(422, _): return .unsupportedPair
        case .server(0, _), .server(429, _): return nil
        case .server: return .unavailable
        default: return .unavailable
        }
    }
}

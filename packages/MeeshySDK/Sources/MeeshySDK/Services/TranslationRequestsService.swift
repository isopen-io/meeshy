import Foundation

/// Demander une traduction au serveur et relire celles que ce compte a demandées (#26314).
public protocol TranslationRequestsProviding: Sendable {
    /// Idempotent : redemander la même chose ne lance rien de plus.
    func ask(_ target: TranslationRequest.Target, language: String) async throws -> TranslationRequest
    /// Une suite de contenus dans une langue, en un seul envoi (#26658). Une réponse par cible, dans l'ordre ; ne lève que
    /// si rien n'a été répondu.
    func askAll(_ targets: [TranslationRequest.Target], language: String) async throws -> [Result<TranslationRequest, any Error>]
    func mine() async throws -> [TranslationRequest]
}

public extension TranslationRequestsProviding {
    /// Une demande par cible, ensemble : ce que fait un service, ou une passerelle, qui ne groupe pas.
    func askAll(_ targets: [TranslationRequest.Target], language: String) async throws -> [Result<TranslationRequest, any Error>] {
        await askEach(targets, language: language)
    }

    @concurrent
    internal func askEach(_ targets: [TranslationRequest.Target], language: String) async -> [Result<TranslationRequest, any Error>] {
        await withTaskGroup(of: (Int, Result<TranslationRequest, any Error>).self) { group in
            for (index, target) in targets.enumerated() {
                group.addTask {
                    do { return (index, .success(try await ask(target, language: language))) } catch { return (index, .failure(error)) }
                }
            }
            var answers: [Int: Result<TranslationRequest, any Error>] = [:]
            for await (index, answer) in group { answers[index] = answer }
            return targets.indices.map { answers[$0] ?? .failure(CancellationError()) }
        }
    }
}

public final class TranslationRequestsService: TranslationRequestsProviding, Sendable {
    public static let shared = TranslationRequestsService()
    /// Le nombre de cibles que la passerelle accepte en un envoi.
    public static let batchLimit = 20

    private let api: APIClientProviding
    /// Cette passerelle a refusé un envoi groupé : jusqu'au prochain lancement, une demande par cible.
    private let refusesBatches = Locked(false)

    init(api: APIClientProviding = APIClient.shared) {
        self.api = api
    }

    private struct Ask: Encodable, Sendable {
        let target: TranslationRequest.Target
        let targetLanguage: String
    }

    private struct AskAll: Encodable, Sendable {
        let targets: [TranslationRequest.Target]
        let targetLanguage: String
    }

    /// Le refus d'une cible se lit comme celui d'une demande seule.
    private struct Answer: Decodable, Sendable {
        struct Refusal: Codable, Sendable {
            let status: Int
            let code: String?
        }

        let target: TranslationRequest.Target?
        let result: Result<TranslationRequest, any Error>

        private enum CodingKeys: String, CodingKey { case target, request, refusal }

        init(from decoder: any Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            target = try? values.decode(TranslationRequest.Target.self, forKey: .target)
            if let request = try? values.decode(TranslationRequest.self, forKey: .request) {
                result = .success(request)
            } else if let refusal = try? values.decode(Refusal.self, forKey: .refusal) {
                result = .failure(refusal.status == 403
                    ? MeeshyError.forbidden(reason: nil, body: refusal.code == nil ? nil : try? JSONEncoder().encode(refusal))
                    : MeeshyError.server(statusCode: refusal.status, message: refusal.code ?? ""))
            } else {
                result = .failure(URLError(.cannotParseResponse))
            }
        }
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

    /// Une passerelle antérieure refuse `targets` en 400. Une cible sans réponse reste à envoyer.
    public func askAll(_ targets: [TranslationRequest.Target], language: String) async throws -> [Result<TranslationRequest, any Error>] {
        guard targets.count > 1, !refusesBatches.read({ $0 }) else { return await askEach(targets, language: language) }
        do {
            let response: APIResponse<[Answer]> = try await api.post(
                TranslationRequestsEndpoint.root, body: AskAll(targets: targets, targetLanguage: language))
            let answers = response.data.reduce(into: [TranslationRequest.Target: Result<TranslationRequest, any Error>]()) { known, answer in
                if let target = answer.target { known[target] = answer.result }
            }
            return targets.map { answers[$0] ?? .failure(URLError(.cannotParseResponse)) }
        } catch MeeshyError.server(statusCode: 400, _) {
            refusesBatches.mutate { $0 = true }
            return await askEach(targets, language: language)
        }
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

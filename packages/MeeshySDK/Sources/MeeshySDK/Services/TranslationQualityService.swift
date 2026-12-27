import Foundation

/// Ce qu'une personne fait d'une traduction, dit sans son contenu (#26319) : la paire de langues, le moteur et le type
/// de contenu. Ni texte, ni identifiant.
public struct TranslationQualityReport: Codable, Equatable, Sendable {
    public enum Signal: String, Codable, Sendable {
        case incorrect, shown, returned
    }

    public let signal: Signal
    public let sourceLanguage: String?
    public let targetLanguage: String
    public let engine: TranslationEngine
    public let kind: TranslationDisplay.ContentKind

    public init(
        signal: Signal, sourceLanguage: String?, targetLanguage: String,
        engine: TranslationEngine = .meeshy, kind: TranslationDisplay.ContentKind
    ) {
        self.signal = signal
        self.sourceLanguage = sourceLanguage
        self.targetLanguage = targetLanguage
        self.engine = engine
        self.kind = kind
    }
}

public protocol TranslationQualityProviding: Sendable {
    func send(_ report: TranslationQualityReport) async throws
}

public final class TranslationQualityService: TranslationQualityProviding, Sendable {
    public static let shared = TranslationQualityService()
    private let api: APIClientProviding

    init(api: APIClientProviding = APIClient.shared) {
        self.api = api
    }

    private struct Counted: Decodable, Sendable {
        let counted: Bool
    }

    public func send(_ report: TranslationQualityReport) async throws {
        let _: APIResponse<Counted> = try await api.post(TranslationQualityEndpoint.root, body: report)
    }
}

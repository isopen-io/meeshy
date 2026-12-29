import XCTest
@testable import Meeshy
import MeeshySDK

extension XCTestCase {
    /// La personne a choisi « Traduire automatiquement » : sans ce choix, tout écran montre l'original (#26310).
    @MainActor
    func translateAutomatically() {
        TranslationDisplayStore.shared.reset()
        TranslationDisplayStore.shared.adoptAccount("translated")
        addTeardownBlock { TranslationDisplayStore.shared.reset() }
    }
}

/// L'interface d'un témoin parle la langue qu'il dit, jamais celle du poste (#26454). `nil` : l'app n'a rien publié,
/// et la chaîne du mode automatique est alors le prisme du lecteur seul.
struct PinnedInterfaceLanguage: InterfaceLanguageProviding, Sendable {
    let publishedCode: String?

    init(_ publishedCode: String?) {
        self.publishedCode = publishedCode
    }

    func publish(_ code: String?) {}
}

final class MockTranslationRequestsService: TranslationRequestsProviding, @unchecked Sendable {
    struct Asked: Equatable {
        let target: TranslationRequest.Target
        let language: String
    }

    private let lock = NSLock()
    private var _asked: [Asked] = []
    private var _answer: Result<TranslationRequest.State, Error> = .success(.pending)
    private var _mine: [TranslationRequest] = []
    private var _answeredAt = Date(timeIntervalSince1970: 10_000)
    private var _listings = 0
    private var _envelopes: [Int] = []
    private var _refused: Set<String> = []

    /// Le nombre de cibles de chaque envoi, seul ou groupé.
    var envelopes: [Int] { lock.withLock { _envelopes } }
    /// Les contenus d'un envoi groupé que le serveur dit disparus.
    var refused: Set<String> {
        get { lock.withLock { _refused } }
        set { lock.withLock { _refused = newValue } }
    }
    var listings: Int { lock.withLock { _listings } }
    var asked: [Asked] { lock.withLock { _asked } }
    var answer: Result<TranslationRequest.State, Error> {
        get { lock.withLock { _answer } }
        set { lock.withLock { _answer = newValue } }
    }
    /// La date des réponses. Ancienne par défaut : une synchronisation juge alors la demande périmée.
    var answeredAt: Date {
        get { lock.withLock { _answeredAt } }
        set { lock.withLock { _answeredAt = newValue } }
    }
    var served: [TranslationRequest] {
        get { lock.withLock { _mine } }
        set { lock.withLock { _mine = newValue } }
    }

    func askAll(_ targets: [TranslationRequest.Target], language: String) async throws -> [Result<TranslationRequest, any Error>] {
        lock.withLock {
            _envelopes.append(targets.count)
            _asked += targets.map { Asked(target: $0, language: language) }
        }
        let state = try answer.get()
        return targets.map {
            refused.contains($0.id)
                ? .failure(MeeshyError.server(statusCode: 404, message: ""))
                : .success(.fixture($0, language: language, state: state, at: answeredAt))
        }
    }

    func ask(_ target: TranslationRequest.Target, language: String) async throws -> TranslationRequest {
        lock.withLock {
            _envelopes.append(1)
            _asked.append(Asked(target: target, language: language))
        }
        return .fixture(target, language: language, state: try answer.get(), at: answeredAt)
    }

    func mine() async throws -> [TranslationRequest] {
        lock.withLock { _listings += 1 }
        return served
    }
}

final class MockTranslationQualityService: TranslationQualityProviding, @unchecked Sendable {
    private let lock = NSLock()
    private var _sent: [TranslationQualityReport] = []

    var sent: [TranslationQualityReport] { lock.withLock { _sent } }

    func send(_ report: TranslationQualityReport) async throws {
        lock.withLock { _sent.append(report) }
    }
}

extension TranslationRequest {
    static func fixture(
        _ target: Target, language: String = "fr", state: State, failure: Failure? = nil,
        at date: Date = Date(timeIntervalSince1970: 10_000)
    ) -> TranslationRequest {
        let stage: Stage.State = switch state {
        case .pending: .pending
        case .running: .running
        case .partial, .ready: .ready
        case .failed, .cancelled: .failed
        }
        return TranslationRequest(
            target: target, sourceLanguage: "en", targetLanguage: language, contentVersion: "v1", engine: .meeshy,
            stages: [Stage(kind: .text, state: stage, failure: failure)], state: state, failure: failure,
            requestedAt: date, updatedAt: date
        )
    }
}

extension TranslationRequestLedger.Entry {
    /// La demande d'un message, reçue par Meeshy et pas encore commencée.
    static func underWay(message id: String, to language: String) -> Self {
        Self(request: .fixture(.init(kind: .message, id: id), language: language, state: .pending),
             place: .message(conversationId: "c1", messageId: id), isAnnounced: false, isUnsent: false)
    }

    /// La demande d'un message, qui a échoué et peut se retenter.
    static func failed(message id: String, to language: String) -> Self {
        Self(request: .fixture(.init(kind: .message, id: id), language: language, state: .failed, failure: .timeout),
             place: .message(conversationId: "c1", messageId: id), isAnnounced: true, isUnsent: false)
    }
}

@MainActor
final class RecordingTranslationAnnouncer: TranslationAnnouncing {
    struct Said: Equatable {
        let contentId: String
        let state: TranslationRequest.State
        let isVisible: Bool
        let isProtected: Bool
    }

    private(set) var said: [Said] = []
    private(set) var see: (() -> Void)?
    private(set) var retry: (() -> Void)?

    func announce(
        _ entry: TranslationRequestLedger.Entry, isVisible: Bool, isProtected: Bool,
        see: @escaping () -> Void, retry: @escaping () -> Void
    ) {
        said.append(Said(contentId: entry.contentId, state: entry.request.state, isVisible: isVisible, isProtected: isProtected))
        (self.see, self.retry) = (see, retry)
    }
}

@MainActor
extension TranslationRequestCenter {
    static func isolated(
        service: any TranslationRequestsProviding = MockTranslationRequestsService(),
        storage: UserDefaults? = nil,
        account: @escaping @MainActor () -> String? = { "lecteur" },
        now: @escaping () -> Date = Date.init,
        announcer: (any TranslationAnnouncing)? = nil,
        quality: MockTranslationQualityService = MockTranslationQualityService(),
        isAppActive: @escaping @MainActor () -> Bool = { true },
        sleep: @escaping @Sendable @concurrent (Duration) async -> Bool = { _ in false }
    ) -> TranslationRequestCenter {
        TranslationRequestCenter(
            service: service, storage: storage ?? UserDefaults(suiteName: "meeshy.tests.translation.\(UUID().uuidString)")!,
            currentAccount: account, now: now, announcer: announcer ?? RecordingTranslationAnnouncer(),
            quality: TranslationQualityReporter(service: quality, thank: {}), isAppActive: isAppActive, sleep: sleep
        )
    }
}

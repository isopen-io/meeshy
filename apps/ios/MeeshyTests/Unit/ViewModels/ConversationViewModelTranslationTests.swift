import XCTest
import Combine
import GRDB
@testable import Meeshy
import MeeshySDK

/// Exercises `ConversationViewModel.requestTextTranslation` /
/// `requestAudioTranslation` — the ViewModel-owned replacement for the
/// on-demand translation request that USED to live as `@State` inside
/// `MessageLanguageDetailView`. That state was destroyed every time the
/// language sheet was dismissed and re-presented, so a translation started
/// just before closing the sheet lost its "in progress" signal on reopen
/// (and for audio, lost the result itself). Moving ownership to the VM
/// — which survives the sheet's lifecycle — fixes both: the in-flight sets
/// below are `@Published` on the VM, not `@State` on the view.
@MainActor
final class ConversationViewModelTranslationTests: XCTestCase {

    private var mockAuthManager: MockAuthManager!
    private var mockMessageService: MockMessageService!
    private var mockConversationService: MockConversationService!
    private var mockReactionService: MockReactionService!
    private var mockReportService: MockReportService!
    private var mockMessageSocket: MockMessageSocket!
    private var cancellables: Set<AnyCancellable>!
    private let testConversationId = "000000000000000000000055"
    private let testUserId = "000000000000000000000066"
    private let testMessageId = "msg-under-test"

    override func setUp() async throws {
        try await super.setUp()
        mockAuthManager = MockAuthManager()
        mockMessageService = MockMessageService()
        mockConversationService = MockConversationService()
        mockReactionService = MockReactionService()
        mockReportService = MockReportService()
        mockMessageSocket = MockMessageSocket()
        cancellables = []
        MessageSocketManager.shared.isConnected = true
    }

    override func tearDown() async throws {
        MessageSocketManager.shared.isConnected = false
        mockAuthManager = nil
        mockMessageService = nil
        mockConversationService = nil
        mockReactionService = nil
        mockReportService = nil
        mockMessageSocket = nil
        cancellables = nil
        try await super.tearDown()
    }

    private func makeSUT(
        systemLanguage: String = "fr",
        translationSource: (any ConversationTranslationSourcing)? = nil
    ) -> ConversationViewModel {
        let user = MeeshyUser(id: testUserId, username: "test", displayName: "Test", systemLanguage: systemLanguage)
        mockAuthManager.simulateLoggedIn(user: user)
        let pool = try! makeInMemoryDBPool()
        let deps = ConversationDependencies(
            persistence: MessagePersistenceActor(dbWriter: pool)
        )
        let sut = ConversationViewModel(
            conversationId: testConversationId,
            authManager: mockAuthManager,
            messageService: mockMessageService,
            conversationService: mockConversationService,
            reactionService: mockReactionService,
            reportService: mockReportService,
            messageSocket: mockMessageSocket,
            dependencies: deps,
            translationSource: translationSource
        )
        sut.start()
        return sut
    }

    private func makeInMemoryDBPool() throws -> DatabaseQueue {
        let db = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: db)
        return db
    }

    // MARK: - hydrateTranslationsFromCache

    func test_cacheHydration_uncoveredIds_fallBackToPersistedTranslations() async {
        let source = MockConversationTranslationSource()
        source.cachedResult = ["covered": [TranslationData(
            id: "c1", messageId: "covered", sourceLanguage: "en", targetLanguage: "fr",
            translatedContent: "Depuis le cache", translationModel: "nllb"
        )]]
        source.persistedResult = ["uncovered": [TranslationRecord(
            id: "p1", messageLocalId: "uncovered", messageServerId: nil,
            targetLanguage: "fr", translatedContent: "Depuis GRDB",
            translationModel: "nllb", confidenceScore: nil, sourceLanguage: nil, receivedAt: Date()
        )]]
        let sut = makeSUT(systemLanguage: "fr", translationSource: source)

        await sut.hydrateTranslationsFromCache(messageIds: ["covered", "uncovered"])

        XCTAssertEqual(sut.messageTranslations["covered"]?.first?.translatedContent, "Depuis le cache")
        XCTAssertEqual(sut.messageTranslations["uncovered"]?.first?.translatedContent, "Depuis GRDB")
        XCTAssertEqual(source.persistedRequests, [["uncovered"]])
    }

    /// #24171 — l'ouverture hydrate jusqu'à 80 messages traduits : une publication par message réveillait
    /// la liste 80 fois et vidait 80 fois le cache de résolution. Les traductions se posent d'UN coup.
    func test_loadMessages_manyPersistedTranslations_arriveInOnePublication() async {
        let source = MockConversationTranslationSource()
        source.recentResult = Dictionary(uniqueKeysWithValues: (0..<80).map { index in
            ("m\(index)", [TranslationRecord(
                id: "p\(index)", messageLocalId: "m\(index)", messageServerId: nil,
                targetLanguage: "fr", translatedContent: "Bonjour \(index)",
                translationModel: "nllb", confidenceScore: nil, sourceLanguage: "en", receivedAt: Date()
            )])
        })
        let sut = makeSUT(systemLanguage: "fr", translationSource: source)
        var firstPublication: [String: [MessageTranslation]]?
        sut.$messageTranslations.dropFirst().first().sink { firstPublication = $0 }.store(in: &cancellables)

        await sut.loadMessages()

        XCTAssertEqual(firstPublication?.count, 80, "les 80 traductions de l'ouverture partent dans la PREMIÈRE publication")
        XCTAssertEqual(firstPublication?["m42"]?.first?.translatedContent, "Bonjour 42")
    }

    func test_cacheHydration_cacheThenPersisted_publishesOncePerSource() async {
        let source = MockConversationTranslationSource()
        source.cachedResult = Dictionary(uniqueKeysWithValues: (0..<10).map { index in
            ("c\(index)", [TranslationData(
                id: "c\(index)", messageId: "c\(index)", sourceLanguage: "en", targetLanguage: "fr",
                translatedContent: "Cache \(index)", translationModel: "nllb"
            )])
        })
        source.persistedResult = Dictionary(uniqueKeysWithValues: (0..<10).map { index in
            ("u\(index)", [TranslationRecord(
                id: "u\(index)", messageLocalId: "u\(index)", messageServerId: nil,
                targetLanguage: "fr", translatedContent: "Base \(index)",
                translationModel: "nllb", confidenceScore: nil, sourceLanguage: "en", receivedAt: Date()
            )])
        })
        let sut = makeSUT(systemLanguage: "fr", translationSource: source)
        var publications = 0
        sut.$messageTranslations.dropFirst().sink { _ in publications += 1 }.store(in: &cancellables)

        await sut.hydrateTranslationsFromCache(messageIds: (0..<10).flatMap { ["c\($0)", "u\($0)"] })

        XCTAssertEqual(publications, 2)
        XCTAssertEqual(sut.messageTranslations["u7"]?.first?.translatedContent, "Base 7")
        XCTAssertEqual(sut.messageTranslations["c3"]?.first?.translatedContent, "Cache 3")
    }

    func test_cacheHydration_everyIdCovered_neverReadsPersisted() async {
        let source = MockConversationTranslationSource()
        source.cachedResult = ["m1": [TranslationData(
            id: "c1", messageId: "m1", sourceLanguage: "en", targetLanguage: "fr",
            translatedContent: "Cache", translationModel: "nllb"
        )]]
        let sut = makeSUT(systemLanguage: "fr", translationSource: source)

        await sut.hydrateTranslationsFromCache(messageIds: ["m1"])

        XCTAssertTrue(source.persistedRequests.isEmpty)
    }

    func test_invalidateTranslations_purgesBothIdSpaces() async {
        let source = MockConversationTranslationSource()
        let sut = makeSUT(systemLanguage: "fr", translationSource: source)
        sut.pendingServerIds["temp_1"] = "srv_1"

        sut.invalidateTranslations(for: "temp_1")
        for _ in 0..<100 where source.purged.isEmpty { await Task.yield() }

        XCTAssertEqual(source.purged, [["temp_1", "srv_1"]])
    }
}

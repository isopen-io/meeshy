import XCTest
import Combine
@testable import MeeshySDK

/// #26646 — une reconnexion ne relit les catégories et les préférences de conversation que si elle a pu en manquer.
///
/// Les requêtes sont celles que `PreferenceService` envoie, et les réponses et les annonces ont la forme que sert la
/// passerelle de production (`GET /me/preferences/categories`, `GET /user-preferences/conversations`, `category:updated`,
/// `user:preferences-updated`), passées par les décodeurs de l'app.
@MainActor
final class ConversationCatchUpFreshnessTests: XCTestCase {

    // MARK: - Ce qui ne se relit plus

    func test_reconnection_twiceInARow_readsCategoriesAndPreferencesOnce() async {
        let env = await Env.connected()
        XCTAssertEqual(env.reads, .init(categories: 1, preferences: 1), "la première connexion lit tout")

        await env.reconnect(afterACutOf: 10)
        await env.reconnect(afterACutOf: 10)

        XCTAssertEqual(env.reads, .init(categories: 1, preferences: 1), "deux coupures de dix secondes ne relisent rien")
    }

    /// Le socket n'a pas décroché depuis une heure : ses annonces ont tout apporté, l'âge de la lecture ne dit rien.
    func test_reconnection_shortCutAfterALongQuietHour_readsNothingYet() async {
        let env = await Env.connected()
        env.clock.advance(by: 3_600)

        await env.reconnect(afterACutOf: 10)

        XCTAssertEqual(env.reads, .init(categories: 1, preferences: 1))
    }

    // MARK: - Ce qu'une coupure a fait manquer revient toujours

    func test_reconnection_afterAShortCut_showsWhatWasMissedWithinTheWindow() async {
        let env = await Env.connected()
        env.serve(categoryName: "Chantier", preferences: [Env.row(version: 3, isPinned: true)])

        await env.reconnect(afterACutOf: 10)
        XCTAssertEqual(env.pause.asked, [.seconds(290)], "la relecture attend cinq minutes depuis la coupure, pas depuis le retour")
        env.clock.advance(by: 290)
        env.pause.release()

        let caughtUp = await env.waitUntil {
            let name = await env.categoryStore.categories().first?.name
            let state = await env.store.conversation(id: "c1")?.userState
            return name == "Chantier" && state?.isPinned == true
        }
        XCTAssertTrue(caughtUp, "aucune annonce ne le rejoue : la relecture différée le ramène")
        XCTAssertEqual(env.reads, .init(categories: 2, preferences: 2))
    }

    func test_reconnection_afterALongCut_readsAtOnce() async {
        let env = await Env.connected()
        env.serve(categoryName: "Chantier", preferences: [Env.row(version: 3, isPinned: true)])

        await env.reconnect(afterACutOf: 300)

        let read = await env.waitUntil { env.reads == .init(categories: 2, preferences: 2) }
        XCTAssertTrue(read, "cinq minutes sans écouter : la reconnexion relit sans attendre")
        XCTAssertEqual(env.pause.asked, [])
    }

    /// `isConnected` peut rester vrai longtemps après la mort de la socket : c'est le dernier signe de vie qui date la coupure.
    func test_reconnection_whenTheCutIsNoticedAnHourLate_readsAtOnce() async {
        let env = await Env.connected()
        let lastSign = env.clock.now()
        env.clock.advance(by: 3_600)

        env.didDisconnect.send(lastSign)
        env.didConnect.send(())

        let read = await env.waitUntil { env.reads == .init(categories: 2, preferences: 2) }
        XCTAssertTrue(read)
        XCTAssertEqual(env.pause.asked, [])
    }

    /// Un réseau qui décroche toutes les minutes : une lecture par fenêtre, jamais une par connexion, et jamais aucune.
    func test_reconnection_onAFlappingNetwork_readsOncePerWindow() async {
        let env = await Env.connected()

        for _ in 0..<5 {
            env.clock.advance(by: 50)
            await env.reconnect(afterACutOf: 10)
        }
        XCTAssertEqual(env.reads, .init(categories: 1, preferences: 1))
        env.clock.advance(by: 50)
        await env.reconnect(afterACutOf: 10)

        let read = await env.waitUntil { env.reads == .init(categories: 2, preferences: 2) }
        XCTAssertTrue(read, "la première coupure a cinq minutes : la connexion paie ce qu'elle devait")
    }

    /// L'échéance tombe alors que le socket est coupé (l'app en arrière-plan) : rien ne part, le retour lit.
    func test_deferredRead_whileTheSocketIsCut_waitsForTheReturn() async {
        let env = await Env.connected()
        await env.reconnect(afterACutOf: 10)

        env.didDisconnect.send(nil)
        env.clock.advance(by: 290)
        env.pause.release()
        await env.settle()
        XCTAssertEqual(env.reads, .init(categories: 1, preferences: 1), "une lecture sans écoute ne tiendrait rien à jour")

        env.didConnect.send(())
        let read = await env.waitUntil { env.reads == .init(categories: 2, preferences: 2) }
        XCTAssertTrue(read)
    }

    // MARK: - Une annonce n'attend pas

    func test_announcement_afterAShortCut_readsItsOwnFamilyAtOnce() async {
        let env = await Env.connected()
        await env.reconnect(afterACutOf: 10)
        env.serve(categoryName: "Chantier", preferences: [Env.row(version: 3, isPinned: true)])

        env.announceCategory(name: "Chantier")
        let categoriesRead = await env.waitUntil { env.reads.categories == 2 }
        XCTAssertTrue(categoriesRead, "quelqu'un range ses catégories ailleurs : ce que la coupure a fait manquer se relit tout de suite")
        XCTAssertEqual(env.reads.preferences, 1, "une annonce de catégorie ne dit rien des préférences")

        env.announcePreferences(version: 4, isMuted: true)
        let preferencesRead = await env.waitUntil { env.reads.preferences == 2 }
        XCTAssertTrue(preferencesRead)
        XCTAssertEqual(env.reads.categories, 2)
    }

    /// L'annonce porte sa ligne : elle s'applique sans requête tant qu'aucune coupure n'a rien fait manquer.
    func test_announcement_whileTheSocketNeverDropped_appliesWithoutReading() async {
        let env = await Env.connected()

        env.announceCategory(name: "Chantier")
        env.announcePreferences(version: 4, isMuted: true)

        let applied = await env.waitUntil {
            let name = await env.categoryStore.categories().first?.name
            let state = await env.store.conversation(id: "c1")?.userState
            return name == "Chantier" && state?.isMuted == true
        }
        XCTAssertTrue(applied, "l'annonce s'applique")
        await env.settle()
        XCTAssertEqual(env.reads, .init(categories: 1, preferences: 1))
    }

    // MARK: - Un échec n'est pas une réponse

    func test_reconnection_afterAFailedRead_readsThatOneAgain() async {
        let api = MockAPIClient()
        api.errorForRequest = { $0.path == Env.categoriesPath ? MeeshyError.server(statusCode: 503, message: "down") : nil }
        let env = await Env.connected(api: api)
        XCTAssertEqual(env.reads, .init(categories: 1, preferences: 1))
        api.errorForRequest = nil

        await env.reconnect(afterACutOf: 10)

        let read = await env.waitUntil { env.reads.categories == 2 }
        XCTAssertTrue(read, "les catégories n'ont pas répondu : la connexion suivante les relit")
        XCTAssertEqual(env.reads.preferences, 1, "les préférences avaient répondu, elles")
    }

    // MARK: - Par compte

    /// Le pont est réactivé à chaque ouverture de session : rien de ce qu'un compte a lu ne dispense le suivant de lire.
    func test_activation_ofANewSession_readsAgain() async {
        let env = await Env.connected()

        env.bridge.deactivate()
        env.activate()
        env.didConnect.send(())

        let read = await env.waitUntil { env.reads == .init(categories: 2, preferences: 2) }
        XCTAssertTrue(read)
    }

    // MARK: - Les deux passerelles

    /// Le champ ajouté depuis la production (`translationDisplay`) voyage quand il est servi ; toutes les autres lignes de
    /// ce fichier sont servies sans lui, comme la production.
    func test_reconnection_withTheNewerGatewayRow_appliesItToo() async {
        let env = await Env.connected()
        env.serve(categoryName: "Travail", preferences: [Env.row(version: 3, isPinned: true, translationDisplay: "original")])

        await env.reconnect(afterACutOf: 300)

        let applied = await env.waitUntil {
            let state = await env.store.conversation(id: "c1")?.userState
            return state?.isPinned == true && state?.translationDisplay != nil
        }
        XCTAssertTrue(applied)
    }

    // MARK: - Ce qui part à chaque connexion

    /// L'écriture restée en file n'est pas une lecture : elle part dès que le réseau revient.
    func test_reconnection_afterAShortCut_stillSendsWhatWasWrittenOffline() async throws {
        let writer = MockPreferenceWriter()
        writer.errorToThrow = MeeshyError.server(statusCode: 503, message: "down")
        let env = await Env.connected(writer: writer)
        try await env.store.apply(.setMuted(true), for: "c1")
        let attempts = writer.calls.count

        await env.reconnect(afterACutOf: 10)

        let sent = await env.waitUntil { writer.calls.count > attempts }
        XCTAssertTrue(sent, "une sourdine posée pendant la coupure ne doit pas attendre cinq minutes")
        XCTAssertEqual(env.reads, .init(categories: 1, preferences: 1))
    }

    // MARK: - Le branchement réel

    /// `activate(socket:)`, tel que l'app l'appelle : le début d'une coupure se lit sur `MessageSocketManager`.
    func test_activate_onTheSharedSocket_seesTheCut() async {
        let (env, socket) = await Env.connectedToTheSharedSocket()
        defer { env.leave(socket) }

        await env.reconnect(socket, afterACutOf: 10)

        let deferred = await env.waitUntil { env.pause.asked.count == 1 }
        XCTAssertTrue(deferred, "la coupure est vue : la relecture est différée, pas refaite")
        XCTAssertEqual(env.reads, .init(categories: 1, preferences: 1))
    }

    /// L'app est suspendue avec sa socket ouverte : rien ne constate la coupure avant le retour, une heure plus tard.
    func test_activate_onTheSharedSocket_datesTheCutFromItsLastSignOfLife() async {
        let (env, socket) = await Env.connectedToTheSharedSocket()
        defer { env.leave(socket) }
        env.clock.advance(by: 3_600)

        await env.reconnect(socket, afterACutOf: 1)

        let read = await env.waitUntil { env.reads == .init(categories: 2, preferences: 2) }
        XCTAssertTrue(read, "une heure sans rien entendre n'est pas une coupure d'une seconde")
        XCTAssertEqual(env.pause.asked, [])
    }
}

// MARK: - Harnais

@MainActor
private struct Env {
    struct Reads: Equatable {
        let categories: Int
        let preferences: Int
    }

    nonisolated static let categoriesPath = "/me/preferences/categories"
    nonisolated static let preferencesPath = "/user-preferences/conversations"

    let api: MockAPIClient
    let clock = TestClock()
    let pause = HeldPause()
    let store: ConversationStore
    let categoryStore: UserCategoryStore
    let bridge: ConversationStoreSocketBridge
    let didConnect = PassthroughSubject<Void, Never>()
    let didDisconnect = PassthroughSubject<Date?, Never>()
    let categoryUpdated = PassthroughSubject<CategorySocketEvent, Never>()
    let preferencesUpdated = PassthroughSubject<UserPreferencesConversationUpdatedSocketEvent, Never>()

    private init(api: MockAPIClient, writer: MockPreferenceWriter) {
        self.api = api
        store = ConversationStore(
            preferenceService: writer,
            conversationService: MockLifecycleWriter(),
            outbox: ConversationStateOutbox(dbPath: FileManager.default.temporaryDirectory
                .appendingPathComponent("catch-up-freshness-\(UUID().uuidString).db").path))
        let service = PreferenceService(api: api)
        categoryStore = UserCategoryStore(service: ServedCategoryReader(service: service))
        let pause = self.pause
        bridge = ConversationStoreSocketBridge(
            store: store,
            categoryStore: categoryStore,
            currentUserId: { "me" },
            fetchChangedPreferences: { changedSince in try await service.conversationPreferences(changedSince: changedSince) },
            watermarkStore: .inMemory(),
            now: clock.now,
            sleep: { duration in await pause.hold(duration) })
        serve(categoryName: "Travail", preferences: [])
    }

    /// Une liste déjà affichée, un pont pas encore activé.
    static func make(api: MockAPIClient = MockAPIClient(), writer: MockPreferenceWriter = MockPreferenceWriter()) async -> Env {
        let env = Env(api: api, writer: writer)
        await env.store.hydrate(MeeshyConversation(
            id: "c1", identifier: "c1", type: .direct,
            lastMessageAt: Date(timeIntervalSince1970: 1_700_000_000),
            createdAt: Date(timeIntervalSince1970: 1_700_000_000),
            updatedAt: Date(timeIntervalSince1970: 1_700_000_000),
            userState: ConversationUserState(version: 1)))
        return env
    }

    /// La session ouverte et sa première connexion rattrapée.
    static func connected(api: MockAPIClient = MockAPIClient(), writer: MockPreferenceWriter = MockPreferenceWriter()) async -> Env {
        let env = await make(api: api, writer: writer)
        env.activate()
        env.didConnect.send(())
        _ = await env.waitUntil { env.reads.categories >= 1 && env.reads.preferences >= 1 }
        await env.settle()
        return env
    }

    /// Le pont branché sur la socket de l'app, à l'heure réelle : c'est elle que la socket note.
    static func connectedToTheSharedSocket() async -> (Env, MessageSocketManager) {
        let socket = MessageSocketManager.shared
        socket.disconnect()
        let env = await make()
        env.clock.advance(by: Date().timeIntervalSinceReferenceDate)
        env.bridge.activate(socket: socket)
        socket.handleTransportConnected()
        _ = await env.waitUntil { env.reads == Reads(categories: 1, preferences: 1) }
        await env.settle()
        return (env, socket)
    }

    func reconnect(_ socket: MessageSocketManager, afterACutOf seconds: TimeInterval) async {
        socket.handleTransportLost()
        _ = await waitUntil { !socket.isConnected }
        clock.advance(by: seconds)
        socket.handleTransportConnected()
        await settle()
    }

    func leave(_ socket: MessageSocketManager) {
        bridge.deactivate()
        socket.disconnect()
    }

    func activate() {
        bridge.activate(
            conversationUpdated: Empty().eraseToAnyPublisher(),
            conversationDeleted: Empty().eraseToAnyPublisher(),
            userPreferencesUpdated: preferencesUpdated.eraseToAnyPublisher(),
            userPreferencesReordered: Empty().eraseToAnyPublisher(),
            readStatusUpdated: Empty().eraseToAnyPublisher(),
            categoryCreated: Empty().eraseToAnyPublisher(),
            categoryUpdated: categoryUpdated.eraseToAnyPublisher(),
            categoryDeleted: Empty().eraseToAnyPublisher(),
            categoriesReordered: Empty().eraseToAnyPublisher(),
            didConnect: didConnect.eraseToAnyPublisher(),
            didDisconnect: didDisconnect.eraseToAnyPublisher())
    }

    var reads: Reads {
        let paths = api.requests.filter { $0.method == "GET" }.map(\.path)
        return Reads(
            categories: paths.filter { $0 == Self.categoriesPath }.count,
            preferences: paths.filter { $0 == Self.preferencesPath }.count)
    }

    func reconnect(afterACutOf seconds: TimeInterval) async {
        didDisconnect.send(nil)
        clock.advance(by: seconds)
        didConnect.send(())
        await settle()
    }

    /// Le rattrapage attend 250 ms de calme puis passe par une file : au-delà, ce qui devait partir est parti.
    func settle() async {
        try? await Task.sleep(nanoseconds: 400_000_000)
        await bridge.awaitPendingEvents()
    }

    func waitUntil(timeout: TimeInterval = 3, _ condition: () async -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if await condition() { return true }
            try? await Task.sleep(nanoseconds: 15_000_000)
        }
        return await condition()
    }

    // MARK: Ce que sert la passerelle

    func serve(categoryName: String, preferences rows: [String]) {
        api.stubWire(Self.categoriesPath, json: """
        {"success":true,"data":[\(Self.category(name: categoryName))],"pagination":{"total":1,"offset":0,"limit":50,"hasMore":false}}
        """)
        api.stubWire(Self.preferencesPath, json: """
        {"success":true,"data":[\(rows.joined(separator: ","))],"pagination":{"total":\(rows.count),"offset":0,"limit":100,"hasMore":false}}
        """)
    }

    nonisolated static func category(name: String) -> String {
        """
        {"id":"cat-1","userId":"me","name":"\(name)","color":"#3B82F6","icon":null,"order":0,"isExpanded":true,\
        "createdAt":"2026-12-20T08:00:00.000Z","updatedAt":"2026-12-24T08:00:00.000Z"}
        """
    }

    /// Une ligne de `GET /user-preferences/conversations`. `translationDisplay` n'existe pas en production (2026-12-24).
    nonisolated static func row(version: Int, isPinned: Bool, translationDisplay: String? = nil) -> String {
        let added = translationDisplay.map { #","translationDisplay":"\#($0)""# } ?? ""
        return """
        {"id":"pref-1","userId":"me","conversationId":"c1","isPinned":\(isPinned),"isMuted":false,"mentionsOnly":false,\
        "isArchived":false,"tags":[],"categoryId":null,"orderInCategory":null,"clearHistoryBefore":null,"customName":null,\
        "reaction":null,"readingMode":"auto","appearance":null,"isDefault":false,"version":\(version),\
        "createdAt":"2026-12-20T08:00:00.000Z","updatedAt":"2026-12-24T08:00:00.000Z","category":null\(added)}
        """
    }

    func announceCategory(name: String) {
        let subject = categoryUpdated
        SocketPayloadDecoder.decode(
            CategorySocketEvent.self, from: [#"{"userId":"me","category":\#(Self.category(name: name))}"#]
        ) { subject.send($0) }
    }

    func announcePreferences(version: Int, isMuted: Bool) {
        let subject = preferencesUpdated
        SocketPayloadDecoder.decode(UserPreferencesConversationUpdatedSocketEvent.self, from: ["""
        {"userId":"me","conversationId":"c1","version":\(version),"reset":false,"preferences":{"isPinned":false,\
        "isMuted":\(isMuted),"mentionsOnly":false,"isArchived":false,"tags":[],"categoryId":null,"orderInCategory":null,\
        "customName":null,"reaction":null,"readingMode":"auto","clearHistoryBefore":null}}
        """]) { subject.send($0) }
    }
}

/// Les catégories telles que l'app les lit : par `PreferenceService`. Ce fichier ne les écrit jamais.
private struct ServedCategoryReader: UserCategoryWriting {
    struct NotWritten: Error {}

    let service: PreferenceService

    func listCategories() async throws -> [ConversationCategory] { try await service.getCategories() }

    func createCategory(name: String, color: String?, icon: String?) async throws -> ConversationCategory { throw NotWritten() }

    func updateCategory(
        id: String, name: String?, color: String?, icon: String?, isExpanded: Bool?
    ) async throws -> ConversationCategory { throw NotWritten() }

    func deleteCategory(id: String) async throws { throw NotWritten() }

    func reorderCategories(_ updates: [(id: String, order: Int)]) async throws { throw NotWritten() }
}

/// L'attente d'une relecture différée : retenue jusqu'à ce que le test la libère, rendue `false` si elle est annulée.
private final class HeldPause: Sendable {
    private let state = Locked<(asked: [Duration], released: Int)>((asked: [], released: 0))

    var asked: [Duration] { state.read { $0.asked } }

    /// Libère toutes les attentes déjà demandées.
    func release() { state.mutate { $0.released = $0.asked.count } }

    func hold(_ duration: Duration) async -> Bool {
        let rank = state.mutate { state -> Int in
            state.asked.append(duration)
            return state.asked.count
        }
        while state.read({ $0.released }) < rank {
            guard await cancellableSleep(for: .milliseconds(5)) else { return false }
        }
        return true
    }
}

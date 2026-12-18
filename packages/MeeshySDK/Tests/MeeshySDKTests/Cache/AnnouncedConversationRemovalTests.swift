import XCTest
import GRDB
@testable import MeeshySDK

/// #24493 — `conversation:deleted`, `conversation:obsoleted` et les retraits
/// d'une synchronisation ne sont signés par aucun membre. Modèle de menace :
/// serveur compromis qui les annonce pour faire détruire la copie locale d'une
/// conversation chiffrée de bout en bout. La ligne quitte la liste ; le fil en
/// cache reste, sauf quand CET appareil vient de demander le retrait.
final class AnnouncedConversationRemovalTests: XCTestCase {
    private let sealed = "6ab16c0b67c87be0efa9a53a"
    private let clear = "6ab16c0b67c87be0efa9a53b"

    private func makeSUT() throws -> (CacheCoordinator, MockMessageSocket) {
        let db = try DatabaseQueue(configuration: Configuration())
        try AppDatabase.runMigrations(on: db)
        let socket = MockMessageSocket()
        return (CacheCoordinator(messageSocket: socket, socialSocket: MockSocialSocket(), db: db), socket)
    }

    private func conversation(_ id: String, endToEnd: Bool) -> MeeshyConversation {
        var conversation = TestFactories.makeConversation(id: id)
        conversation.encryptionMode = endToEnd ? E2EEWire.mode : nil
        return conversation
    }

    private func seedThread(_ id: String, in cache: CacheCoordinator) async throws {
        try await cache.messages.save([TestFactories.makeMessage(conversationId: id)], for: id)
    }

    private func holdsThread(_ id: String, in cache: CacheCoordinator) async -> Bool {
        await cache.messages.load(for: id).snapshot() != nil
    }

    func test_forgetAnnouncedRemoval_conversationListeeE2ee_gardeLeFilEnCache() async throws {
        let (cache, _) = try makeSUT()
        try await seedThread(sealed, in: cache)

        let forgotten = await cache.forgetAnnouncedRemoval(of: sealed, listed: [conversation(sealed, endToEnd: true)])

        XCTAssertFalse(forgotten)
        let held = await holdsThread(sealed, in: cache)
        XCTAssertTrue(held, "une annonce non signée ne détruit pas le fil d'une conversation chiffrée de bout en bout")
    }

    func test_forgetAnnouncedRemoval_conversationAppriseParLaMemoireDuCompte_gardeSansLireLaBase() async throws {
        let (cache, _) = try makeSUT()
        let learned = sealed
        let asked = AskedConversations()
        await cache.guardAnnouncedRemovals(remembered: { $0 == learned }, relinquish: { id in
            asked.note(id)
            return .forgotten
        })
        try await seedThread(sealed, in: cache)

        let forgotten = await cache.forgetAnnouncedRemoval(of: sealed, listed: [conversation(sealed, endToEnd: false)])

        XCTAssertFalse(forgotten, "la ligne de liste rétrogradée par la passerelle ne décide pas")
        XCTAssertEqual(asked.ids, [], "la base n'est pas invitée à retirer les lignes d'une conversation apprise chiffrée")
    }

    func test_forgetAnnouncedRemoval_baseQuiGardeDesLignesScellees_gardeLeFil() async throws {
        let (cache, _) = try makeSUT()
        await cache.guardAnnouncedRemovals(remembered: nil, relinquish: { _ in .keptSealed })
        try await seedThread(sealed, in: cache)

        let forgotten = await cache.forgetAnnouncedRemoval(of: sealed, listed: [conversation(sealed, endToEnd: false)])

        XCTAssertFalse(forgotten)
        let held = await holdsThread(sealed, in: cache)
        XCTAssertTrue(held)
    }

    func test_forgetAnnouncedRemoval_baseQuiNeRepondPas_neFaitRienOublier() async throws {
        let (cache, _) = try makeSUT()
        await cache.guardAnnouncedRemovals(remembered: nil, relinquish: { _ in nil })
        try await seedThread(clear, in: cache)

        let forgotten = await cache.forgetAnnouncedRemoval(of: clear, listed: [conversation(clear, endToEnd: false)])

        XCTAssertFalse(forgotten)
    }

    func test_forgetAnnouncedRemoval_conversationEnClair_oublieLeFil() async throws {
        let (cache, _) = try makeSUT()
        await cache.guardAnnouncedRemovals(remembered: nil, relinquish: { _ in .forgotten })
        try await seedThread(clear, in: cache)

        let forgotten = await cache.forgetAnnouncedRemoval(of: clear, listed: [conversation(clear, endToEnd: false)])

        XCTAssertTrue(forgotten)
        let held = await holdsThread(clear, in: cache)
        XCTAssertFalse(held)
    }

    func test_forgetAnnouncedRemoval_retraitDemandeParCetAppareil_effaceMemeUneConversationE2ee() async throws {
        let (cache, _) = try makeSUT()
        let requestedAt = Date(timeIntervalSince1970: 1_800_000_000)
        try await seedThread(sealed, in: cache)
        await cache.noteLocalRemoval(of: sealed, at: requestedAt)

        let forgotten = await cache.forgetAnnouncedRemoval(
            of: sealed, listed: [conversation(sealed, endToEnd: true)], at: requestedAt.addingTimeInterval(5)
        )

        XCTAssertTrue(forgotten)
        let held = await holdsThread(sealed, in: cache)
        XCTAssertFalse(held)
    }

    func test_forgetAnnouncedRemoval_gesteLocal_neCouvreQuUneAnnonce() async throws {
        let (cache, _) = try makeSUT()
        let requestedAt = Date(timeIntervalSince1970: 1_800_000_000)
        let listed = [conversation(sealed, endToEnd: true)]
        await cache.noteLocalRemoval(of: sealed, at: requestedAt)
        _ = await cache.forgetAnnouncedRemoval(of: sealed, listed: listed, at: requestedAt.addingTimeInterval(5))
        try await seedThread(sealed, in: cache)

        let forgotten = await cache.forgetAnnouncedRemoval(of: sealed, listed: listed, at: requestedAt.addingTimeInterval(10))

        XCTAssertFalse(forgotten, "une seconde annonce, que rien n'a demandée ici, ne détruit rien")
    }

    func test_forgetAnnouncedRemoval_gesteLocalTropAncienOuRetire_neCouvrePasLAnnonce() async throws {
        let (cache, _) = try makeSUT()
        let requestedAt = Date(timeIntervalSince1970: 1_800_000_000)
        let listed = [conversation(sealed, endToEnd: true)]
        try await seedThread(sealed, in: cache)

        await cache.noteLocalRemoval(of: sealed, at: requestedAt)
        let late = await cache.forgetAnnouncedRemoval(
            of: sealed, listed: listed, at: requestedAt.addingTimeInterval(AnnouncedConversationRemoval.localGestureWindow + 1)
        )
        await cache.noteLocalRemoval(of: sealed, at: requestedAt)
        await cache.withdrawLocalRemoval(of: sealed)
        let withdrawn = await cache.forgetAnnouncedRemoval(of: sealed, listed: listed, at: requestedAt.addingTimeInterval(5))

        XCTAssertFalse(late)
        XCTAssertFalse(withdrawn, "un retrait que la passerelle a refusé ne couvre aucune annonce")
    }

    func test_forgetObsoletedConversation_conversationE2ee_quitteLaListeMaisGardeSonFil() async throws {
        let (cache, _) = try makeSUT()
        try await cache.conversations.save([conversation(sealed, endToEnd: true), conversation(clear, endToEnd: false)], for: "list")
        try await seedThread(sealed, in: cache)

        await cache.forgetObsoletedConversation(sealed)

        let listed = await cache.conversations.load(for: "list").snapshot()?.map(\.id)
        XCTAssertEqual(listed, [clear], "la ligne quitte la liste : le fil est fermé et masqué")
        let held = await holdsThread(sealed, in: cache)
        XCTAssertTrue(held, "son contenu, que la passerelle ne sait pas resservir, reste sur l'appareil")
    }
}

private final class AskedConversations: @unchecked Sendable {
    private let lock = NSLock()
    private var asked: [String] = []

    func note(_ id: String) { lock.withLock { asked.append(id) } }
    var ids: [String] { lock.withLock { asked } }
}

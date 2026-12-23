import XCTest
import GRDB
@testable import MeeshySDK

/// #25945 — « vider le cache » vide aussi les documents, et tout rayon sur disque
/// ajouté demain : l'inventaire se lit par réflexion, jamais dans une liste de noms.
final class CachePurgeDocumentsTests: XCTestCase {

    private static let payload = Data(repeating: 7, count: 4_321)

    private func makeCoordinator() throws -> CacheCoordinator {
        let db = try DatabaseQueue(configuration: Configuration())
        try AppDatabase.runMigrations(on: db)
        return CacheCoordinator(messageSocket: MockMessageSocket(), socialSocket: MockSocialSocket(), db: db)
    }

    private func declaredDiskStores(of coordinator: CacheCoordinator) -> [(name: String, store: DiskCacheStore)] {
        Mirror(reflecting: coordinator).children.compactMap { child in
            (child.value as? DiskCacheStore).map { (child.label ?? "<sans nom>", $0) }
        }
    }

    private func address() -> String { "https://cdn.test/\(UUID().uuidString.lowercased()).pdf" }

    private func message(document fileUrl: String) -> MeeshyMessage {
        MeeshyMessage(
            id: "m-\(UUID().uuidString)", conversationId: "conv-doc", content: "",
            attachments: [MeeshyMessageAttachment(id: "p1", originalName: "contrat.pdf", mimeType: "application/pdf", fileUrl: fileUrl)]
        )
    }

    func test_everyDeclaredDiskStore_isMeasuredAndPurged() async throws {
        let coordinator = try makeCoordinator()
        let service = CachePurgeService(coordinator: coordinator)
        let stores = declaredDiskStores(of: coordinator)
        XCTAssertGreaterThanOrEqual(stores.count, 5, "la réflexion ne voit plus les rayons : ce témoin ne mesurerait rien")

        for (name, store) in stores {
            let before = await service.report()
            let key = address()
            await store.store(Self.payload, for: key)

            let after = await service.report()
            XCTAssertEqual(after.totalDiskBytes - before.totalDiskBytes, Self.payload.count, "\(name) absent du total")
            XCTAssertEqual(after.unattributedBytes - before.unattributedBytes, Self.payload.count, "\(name) absent du résidu")

            await service.purgeUnattributed()
            XCTAssertNil(store.cachedFileURL(for: key), "\(name) survit à la purge du résidu")
            await store.remove(for: key)
        }
    }

    func test_everyDeclaredDiskStore_isEmptiedForTheNextAccount() async throws {
        let coordinator = try makeCoordinator()
        for (name, store) in declaredDiskStores(of: coordinator) {
            let key = address()
            await store.store(Self.payload, for: key)

            await coordinator.reset()

            XCTAssertNil(store.cachedFileURL(for: key), "\(name) survit à la déconnexion")
        }
    }

    func test_conversationDocument_isMeasuredThenPurged() async throws {
        let coordinator = try makeCoordinator()
        let service = CachePurgeService(coordinator: coordinator)
        let served = "2026/10/68c07400/\(UUID().uuidString.lowercased()).pdf"
        let key = try XCTUnwrap(MeeshyConfig.resolveMediaURL(served)).absoluteString
        try await coordinator.messages.save([message(document: served)], for: "conv-doc")
        await coordinator.documents.store(Self.payload, for: key)

        let cell = await service.report().cell(.documents, .conversations)
        XCTAssertEqual(cell?.availability, .purgeable(bytes: Self.payload.count))

        let freed = await service.purge([CachePurgeCellID(kind: .documents, domain: .conversations)])
        XCTAssertEqual(freed, Self.payload.count)
        let documents = await coordinator.documents
        XCTAssertNil(documents.cachedFileURL(for: key))
        await coordinator.documents.remove(for: key)
    }

    func test_vanishingDocument_leavesNoCopy() async throws {
        let local = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).pdf")
        try Self.payload.write(to: local)
        defer { try? FileManager.default.removeItem(at: local) }
        let protections: [(viewOnce: Bool, flags: MessageEffectFlags)] = [
            (true, []), (false, .viewOnce), (false, .ephemeral), (false, .ephemeralAfterRead)
        ]
        for protection in protections {
            let served = "2026/10/68c07400/\(UUID().uuidString.lowercased()).pdf"
            func piece(_ url: String) -> MeeshyMessageAttachment {
                MeeshyMessageAttachment(id: "p1", mimeType: "application/pdf", fileUrl: url, isViewOnce: protection.viewOnce)
            }

            await SentMediaCopyCarry(
                from: [piece(local.absoluteString)], to: [piece(served)], messageFlags: protection.flags.rawValue
            ).perform()

            let key = try XCTUnwrap(MeeshyConfig.resolveMediaURL(served)).absoluteString
            XCTAssertNil(CacheCoordinator.documentLocalFileURL(for: key))
        }
    }
}

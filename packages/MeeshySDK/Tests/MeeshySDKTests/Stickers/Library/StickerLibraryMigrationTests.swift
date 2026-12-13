import Foundation
import XCTest
@testable import MeeshySDK

/// **La bibliothèque locale migre UNE fois vers les identifiants du serveur, sans double effet (#23150).**
final class StickerLibraryMigrationTests: XCTestCase {

    private let library: [String: Data] = [
        "kbd-aa": Data([1, 1, 1]),
        "0B7C6E2A-UUID": Data([2, 2, 2]),
        "src-cc": Data([3, 3, 3]),
    ]

    private func makeSUT(ledgerURL: URL? = nil) -> (sut: StickerLibraryMigration, api: MockStickerLibraryAPI, ledger: StickerLibraryLedger) {
        let api = MockStickerLibraryAPI()
        let ledger = StickerLibraryLedger(fileURL: ledgerURL)
        return (StickerLibraryMigration(uploader: StickerLibraryUploader(api: api), ledger: ledger), api, ledger)
    }

    private func loader(_ library: [String: Data]) -> @Sendable (String) async -> StickerLibraryImage? {
        { id in library[id].map { StickerLibraryImage(bytes: $0, mimeType: "image/png") } }
    }

    func test_migrate_portsEveryLocalSticker_underTheEmpreinteOfItsBytes() async {
        let (sut, api, _) = makeSUT()
        let ledger = await sut.migrate(localIDs: Array(library.keys), alt: "Sticker", account: .testA, limit: 50, origin: { _ in .paste }, load: loader(library))
        let uploads = await api.uploads
        XCTAssertEqual(ledger.count, 3)
        XCTAssertEqual(Set(uploads.map(\.sourceKey)), Set(library.values.map(StickerSourceKey.bytes)))
    }

    func test_migrate_replayed_hasNoSecondEffect() async {
        let (sut, api, _) = makeSUT()
        let first = await sut.migrate(localIDs: Array(library.keys), alt: "Sticker", account: .testA, limit: 50, origin: { _ in .paste }, load: loader(library))
        let second = await sut.migrate(localIDs: Array(library.keys), alt: "Sticker", account: .testA, limit: 50, origin: { _ in .paste }, load: loader(library))
        let uploads = await api.uploads
        let resolves = await api.resolveCallCount
        XCTAssertEqual(first, second)
        XCTAssertEqual(uploads.count, 3)
        XCTAssertEqual(resolves, 3, "un sticker déjà inscrit ne repart même pas en résolution")
    }

    func test_migrate_resumesAfterAnInterruption_andSurvivesARelaunch() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("ledger-\(UUID().uuidString).json")
        defer { try? FileManager.default.removeItem(at: url) }
        let (first, firstAPI, _) = makeSUT(ledgerURL: url)
        let partial = library.filter { $0.key != "src-cc" }
        _ = await first.migrate(localIDs: Array(library.keys), alt: "Sticker", account: .testA, limit: 50, origin: { _ in .paste }, load: loader(partial))
        let firstUploads = await firstAPI.uploads
        XCTAssertEqual(firstUploads.count, 2, "un sticker illisible reste local")

        let (relaunched, secondAPI, _) = makeSUT(ledgerURL: url)
        let ledger = await relaunched.migrate(localIDs: Array(library.keys), alt: "Sticker", account: .testA, limit: 50, origin: { _ in .paste }, load: loader(library))
        let secondUploads = await secondAPI.uploads
        XCTAssertEqual(ledger.count, 3)
        XCTAssertEqual(secondUploads.map(\.sourceKey), [StickerSourceKey.bytes(library["src-cc"]!)])
    }

    func test_migrate_isBoundedPerPass() async {
        let (sut, api, _) = makeSUT()
        let ledger = await sut.migrate(localIDs: Array(library.keys), alt: "Sticker", account: .testA, limit: 2,
                                       origin: { _ in .paste }, load: loader(library))
        let uploads = await api.uploads
        XCTAssertEqual(ledger.count, 2)
        XCTAssertEqual(uploads.count, 2)
    }

    func test_migrate_stopsAtTheFirstRefusal_withoutSpendingTheRest() async {
        let (sut, api, _) = makeSUT()
        await api.refuseUploads(after: 1)
        let ledger = await sut.migrate(localIDs: ["kbd-aa", "0B7C6E2A-UUID", "src-cc"], alt: "Sticker", account: .testA,
                                       limit: 50, origin: { _ in .paste }, load: loader(library))
        let resolves = await api.resolveCallCount
        XCTAssertEqual(ledger.count, 1)
        XCTAssertEqual(resolves, 2, "la passe s'arrête au refus : le troisième n'est même pas résolu")
    }

    func test_migrate_concurrentCalls_portOnce() async {
        let (sut, api, _) = makeSUT()
        let ids = Array(library.keys)
        let load = loader(library)
        async let first = sut.migrate(localIDs: ids, alt: "Sticker", account: .testA, limit: 50,
                                      origin: { _ in .paste }, load: load)
        async let second = sut.migrate(localIDs: ids, alt: "Sticker", account: .testA, limit: 50,
                                       origin: { _ in .paste }, load: load)
        _ = await (first, second)
        let uploads = await api.uploads
        let resolves = await api.resolveCallCount
        XCTAssertEqual(uploads.count, 3)
        XCTAssertEqual(resolves, 3, "la seconde migration rejoint la première au lieu de rejouer ses résolutions")
    }

    func test_migrate_passesTheOriginOfEachEntry() async {
        let (sut, api, _) = makeSUT()
        _ = await sut.migrate(localIDs: ["kbd-aa"], alt: "Sticker", account: .testA, limit: 50,
                              origin: { _ in .received }, load: loader(library))
        let origin = await api.uploads.first?.origin
        XCTAssertEqual(origin, .received)
    }

    func test_ledger_unreadableFile_startsEmpty() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("ledger-\(UUID().uuidString).json")
        defer { try? FileManager.default.removeItem(at: url) }
        try Data("{pas du json".utf8).write(to: url)
        let ledger = StickerLibraryLedger(fileURL: url)
        let snapshot = await ledger.snapshot()
        XCTAssertTrue(snapshot.isEmpty)
    }
}

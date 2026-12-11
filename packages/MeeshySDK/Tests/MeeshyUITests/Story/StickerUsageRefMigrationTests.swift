import XCTest
import Combine
@testable import MeeshyUI
@testable import MeeshySDK

/// **Les favoris et les récents hérités se traduisent UNE fois en références (#23147)** — par la route de la
/// passerelle, jamais par une table côté client.
@MainActor
final class StickerUsageRefMigrationTests: XCTestCase {

    final class MockStickerLegacyIdentityTranslator: StickerLegacyIdentityTranslating, @unchecked Sendable {
        private let lock = NSLock()
        private var _calls: [[String]] = []
        var calls: [[String]] { lock.withLock { _calls } }
        let result: Result<[String: StickerReference], Error>

        init(result: Result<[String: StickerReference], Error>) {
            self.result = result
        }

        func translate(_ keys: [String], account: StickerLibraryAccount) async throws -> [StickerReference?] {
            lock.withLock { _calls.append(keys) }
            let table = try result.get()
            return keys.map { table[$0] }
        }
    }

    struct Offline: Error {}

    private static let owner = "64b000000000000000000001"

    private func makeSUT(account: String? = owner) -> (StickerUsageStore, CurrentValueSubject<String?, Never>) {
        let changes = CurrentValueSubject<String?, Never>(account)
        let store = StickerUsageStore(defaults: UserDefaults(suiteName: "test.\(UUID().uuidString)")!,
                                      accountChanges: changes.eraseToAnyPublisher())
        return (store, changes)
    }

    private func account(_ id: String = owner) -> StickerLibraryAccount {
        StickerLibraryAccount(userID: id, bearerToken: "jeton", serverOrigin: "https://staging.meeshy.me")
    }

    private func packRef(_ pack: String, _ key: String) -> StickerReference {
        .pack(PackStickerRef(pack: pack, rev: 1, key: key, alt: "🙂")!)
    }

    func test_migrate_favoriHeriteTraduit_devientUneReferenceASaPlace() async {
        let (sut, _) = makeSUT()
        sut.toggleFavorite(.emoji("🔥"))
        sut.toggleFavorite(StickerUsageEntry(kind: .mee, value: "mee-coeur"))
        let translator = MockStickerLegacyIdentityTranslator(result: .success(["mee:mee-coeur": packRef("mee", "coeur")]))

        let report = await sut.migrateLegacyEntries(account: account(), translator: translator)

        XCTAssertEqual(report, StickerUsageMigrationReport(translated: 1, untranslated: 0))
        XCTAssertEqual(sut.favorites, [StickerUsageEntry(kind: .ref, value: "mee/coeur"), .emoji("🔥")])
        XCTAssertEqual(translator.calls, [["mee:mee-coeur"]], "un glyphe ne part pas à la passerelle")
    }

    func test_migrate_rejouee_neFaitRienUneSecondeFois() async {
        let (sut, _) = makeSUT()
        sut.noteUse(StickerUsageEntry(kind: .catalogue, value: "cat.chats.miaou"))
        let translator = MockStickerLegacyIdentityTranslator(result: .success([:]))

        _ = await sut.migrateLegacyEntries(account: account(), translator: translator)
        let second = await sut.migrateLegacyEntries(account: account(), translator: translator)

        XCTAssertNil(second)
        XCTAssertEqual(translator.calls.count, 1)
        XCTAssertEqual(sut.recents, [StickerUsageEntry(kind: .catalogue, value: "cat.chats.miaou")],
                       "une identité inconnue reste telle quelle")
    }

    func test_migrate_echecDuReseau_resteAFaire() async {
        let (sut, _) = makeSUT()
        sut.noteUse(StickerUsageEntry(kind: .mee, value: "mee-coeur"))
        let failing = MockStickerLegacyIdentityTranslator(result: .failure(Offline()))
        let working = MockStickerLegacyIdentityTranslator(result: .success(["mee:mee-coeur": packRef("mee", "coeur")]))

        let first = await sut.migrateLegacyEntries(account: account(), translator: failing)
        let second = await sut.migrateLegacyEntries(account: account(), translator: working)

        XCTAssertNil(first)
        XCTAssertEqual(second?.translated, 1)
        XCTAssertEqual(sut.recents, [StickerUsageEntry(kind: .ref, value: "mee/coeur")])
    }

    func test_migrate_compteQuiNEstPasCeluiDesListes_neFaitRien() async {
        let (sut, _) = makeSUT()
        sut.noteUse(StickerUsageEntry(kind: .mee, value: "mee-coeur"))
        let translator = MockStickerLegacyIdentityTranslator(result: .success([:]))

        let report = await sut.migrateLegacyEntries(account: account("64b000000000000000000002"), translator: translator)

        XCTAssertNil(report)
        XCTAssertTrue(translator.calls.isEmpty)
    }

    func test_migrate_deuxHeritesVersLaMemeReference_neLaRepetentPas() async {
        let (sut, _) = makeSUT()
        sut.noteUse(StickerUsageEntry(kind: .catalogue, value: "cat.mee.coeur"))
        sut.noteUse(StickerUsageEntry(kind: .mee, value: "mee-coeur"))
        let ref = packRef("mee", "coeur")
        let translator = MockStickerLegacyIdentityTranslator(
            result: .success(["mee:mee-coeur": ref, "catalogue:cat.mee.coeur": ref]))

        _ = await sut.migrateLegacyEntries(account: account(), translator: translator)

        XCTAssertEqual(sut.recents, [StickerUsageEntry(kind: .ref, value: "mee/coeur")])
    }

    func test_migrate_unStickerDeBibliotheque_garde_saNature() async {
        let (sut, _) = makeSUT()
        sut.noteUse(StickerUsageEntry(kind: .library, value: "64b0000000000000000000aa"))
        let translator = MockStickerLegacyIdentityTranslator(result: .success([:]))

        _ = await sut.migrateLegacyEntries(account: account(), translator: translator)

        XCTAssertTrue(translator.calls.flatMap { $0 }.isEmpty)
        XCTAssertEqual(sut.recents.map(\.kind), [.library])
    }

    func test_drawnBySheet_uneReferenceSansCible_nEstPasDessinee() {
        let entries = [StickerUsageEntry(kind: .ref, value: "mee/coeur"), StickerUsageEntry(kind: .ref, value: "retire/x")]
        let drawn = StickerUsageEntry.drawnBySheet(entries, hasMee: true, drawsRef: { $0 == "mee/coeur" })
        XCTAssertEqual(drawn.map(\.value), ["mee/coeur"])
    }
}

import Foundation
import XCTest
@testable import MeeshySDK

/// **Le cache pré-rempli (#23141 § 6, #23147)** : sa FORME est commune aux trois plateformes. L'index cite les
/// paires (slug, version) à la forme de `GET /sticker-packs/installed/revisions`, sans l'enveloppe ; seules
/// les paires citées se lisent.
final class StickerPrefilledCacheTests: XCTestCase {

    private var directories: [URL] = []

    override func tearDown() {
        directories.forEach { try? FileManager.default.removeItem(at: $0) }
        directories = []
        super.tearDown()
    }

    private func makeBuilder() throws -> StickerPrefilledCacheBuilder {
        let directory = try StickerStoreStub.directory()
        directories.append(directory)
        return StickerPrefilledCacheBuilder(directory: directory)
    }

    func test_revisions_readTheIndexInOrder_droppingWhatIsNotAPairAndWhatRepeats() throws {
        let index = Data("""
        {"revisions":[{"slug":"meo","rev":2},{"slug":"mee","rev":1},{"slug":"meo","rev":2},
        {"slug":"installed","rev":1},{"slug":"Mee","rev":1},{"slug":"mee","rev":0},{"slug":"mee","rev":1.5},
        {"slug":"mee-meo","rev":"3"},{"rev":4},"mee@1",{"slug":"mee-meo","rev":3}]}
        """.utf8)

        let cache = try makeBuilder().rawIndex(index).build()

        XCTAssertEqual(cache.revisions, [StickerStoreStub.key("meo", 2), StickerStoreStub.key("mee", 1),
                                         StickerStoreStub.key("mee-meo", 3)])
    }

    func test_revisions_withoutAReadableIndex_listNothing() throws {
        let unreadable = try makeBuilder().rawIndex(Data("pas du json".utf8)).build()
        let empty = try StickerStoreStub.directory()
        directories.append(empty)
        let missing = StickerPrefilledCache(directory: empty)

        XCTAssertEqual(unreadable.revisions, [])
        XCTAssertEqual(missing.revisions, [])
    }

    func test_bundled_withoutTheFolder_isAbsent() {
        XCTAssertNil(StickerPrefilledCache.bundled(in: Bundle(for: Self.self)))
    }

    func test_bundled_readsTheFolderOfTheBundle() throws {
        let root = try StickerStoreStub.directory()
        directories.append(root)
        let folder = root.appendingPathComponent(StickerPrefilledCache.bundleFolder, isDirectory: true)
        _ = try StickerPrefilledCacheBuilder(directory: folder)
            .manifest(StickerStoreStub.manifest("mee", rev: 1), as: StickerStoreStub.key("mee", 1)).build()
        let bundle = try XCTUnwrap(Bundle(url: root))

        let cache = try XCTUnwrap(StickerPrefilledCache.bundled(in: bundle))

        XCTAssertEqual(cache.revisions, [StickerStoreStub.key("mee", 1)])
    }
}

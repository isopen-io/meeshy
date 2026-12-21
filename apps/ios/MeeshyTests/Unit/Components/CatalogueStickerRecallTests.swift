import XCTest
@testable import Meeshy
import MeeshySDK

/// Un sticker du catalogue qui revient à l'écran ne clignote plus (#23119) : son film reste en mémoire BORNÉE, et
/// son image fixe — plus jamais l'emoji fantôme — se relit du disque dès le premier rendu.
@MainActor
final class CatalogueStickerRecallTests: XCTestCase {

    func test_filmRecall_servesAFilmAgain_andForgetsTheLeastRecentBeyondItsLimit() {
        let recall = StickerFilmRecall<String>(limit: 2)
        recall.keep("film-a", for: "a")
        recall.keep("film-b", for: "b")
        XCTAssertEqual(recall.film(for: "a"), "film-a", "relu, « a » devient le plus récent")
        recall.keep("film-c", for: "c")

        XCTAssertNil(recall.film(for: "b"), "au-delà de la borne, le moins récent s'oublie")
        XCTAssertEqual(recall.film(for: "a"), "film-a")
        XCTAssertEqual(recall.film(for: "c"), "film-c")
    }

    func test_filmKey_namesTheTemplateAndTheReaderLanguages() {
        XCTAssertNotEqual(StickerFilmRecall<String>.key(templateId: "cat.love", languages: ["fr"]),
                          StickerFilmRecall<String>.key(templateId: "cat.love", languages: ["en"]),
                          "un sticker écrit se joue dans la langue du lecteur : deux langues, deux films")
    }

    func test_still_keptOnce_isReadBackSynchronously_andFromDiskAfterARestart() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("stills-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let disk = DiskCacheStore(policy: .thumbnails, baseDirectory: root)
        let image = UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8)).image { context in
            UIColor.systemPink.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 8, height: 8))
        }

        let shelf = StickerStillShelf(disk: disk)
        XCTAssertNil(shelf.still(for: "cat.love|fr"))
        await shelf.keep(image, for: "cat.love|fr")
        XCTAssertNotNil(shelf.still(for: "cat.love|fr"), "gardée, l'image fixe se lit sans attendre")

        let restarted = StickerStillShelf(disk: disk)
        XCTAssertNil(restarted.still(for: "cat.love|fr"))
        let restored = await restarted.restore("cat.love|fr")
        XCTAssertNotNil(restored, "après un redémarrage, l'image fixe revient du disque")
        XCTAssertNotNil(restarted.still(for: "cat.love|fr"))
    }
}

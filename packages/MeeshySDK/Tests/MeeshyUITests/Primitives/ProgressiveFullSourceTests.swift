import XCTest
@testable import MeeshyUI

/// #25459 — le même média qui change d'adresse (accusé d'envoi, variante du
/// cache) garde son image ; une cellule recyclée pour un autre message, jamais.
final class ProgressiveFullSourceTests: XCTestCase {

    private func source(_ url: String?, _ hash: String?) -> ProgressiveFullSource {
        ProgressiveFullSource(url: url, thumbHash: hash)
    }

    func test_holdsImage_sameMedia_localThenServedAddress() {
        XCTAssertTrue(ProgressiveFullSource.holdsImage(from: source("file:///tmp/a.jpg", "HASH"), to: source("/api/v1/attachments/1/file", "HASH")))
    }

    func test_holdsImage_anotherMedia_dropsTheImage() {
        XCTAssertFalse(ProgressiveFullSource.holdsImage(from: source("file:///tmp/a.jpg", "HASH-A"), to: source("/b", "HASH-B")),
            "une cellule recyclée n'hérite jamais de l'image du message précédent")
    }

    func test_holdsImage_withoutFingerprint_dropsTheImage() {
        XCTAssertFalse(ProgressiveFullSource.holdsImage(from: source("/a", nil), to: source("/b", nil)))
        XCTAssertFalse(ProgressiveFullSource.holdsImage(from: source("/a", ""), to: source("/b", "")))
    }

    func test_holdsImage_nothingShownBefore_holdsNothing() {
        XCTAssertFalse(ProgressiveFullSource.holdsImage(from: source(nil, "HASH"), to: source("/b", "HASH")))
    }
}

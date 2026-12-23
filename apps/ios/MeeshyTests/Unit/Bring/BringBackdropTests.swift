import UIKit
import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Le fond d'un Bring qui sonne (#26023) : la bannière de la personne, à défaut sa photo, à défaut un fond signature
/// de l'app, tiré au hasard par Bring et stable tant qu'il sonne. Le fond signature est toujours là, dessous.
@MainActor
final class BringBackdropTests: XCTestCase {

    // MARK: - L'ordre des images

    func test_candidates_theBannerComesFirst_thenThePhoto() {
        XCTAssertEqual(BringBackdrop.candidates(banner: "b.jpg", photo: "p.jpg"),
                       [.init(url: "b.jpg", kind: .banner), .init(url: "p.jpg", kind: .photo)])
    }

    func test_candidates_withoutBanner_keepThePhotoAlone() {
        XCTAssertEqual(BringBackdrop.candidates(banner: nil, photo: "p.jpg"), [.init(url: "p.jpg", kind: .photo)])
        XCTAssertEqual(BringBackdrop.candidates(banner: "", photo: "p.jpg"), [.init(url: "p.jpg", kind: .photo)])
    }

    func test_candidates_withoutAnyImage_areEmpty_theSignatureStays() {
        XCTAssertTrue(BringBackdrop.candidates(banner: nil, photo: "").isEmpty)
    }

    // MARK: - Le repli quand une image ne charge pas

    func test_firstLoadable_whenTheBannerFails_fallsBackToThePhoto() async {
        let photo = UIImage()
        let shown = await BringBackdrop.firstLoadable(BringBackdrop.candidates(banner: "b.jpg", photo: "p.jpg")) { url in
            url == "p.jpg" ? photo : nil
        }
        XCTAssertEqual(shown?.kind, .photo)
        XCTAssertTrue(shown?.image === photo)
    }

    func test_firstLoadable_whenTheBannerLoads_neverAsksForThePhoto() async {
        let asked = Asked()
        let shown = await BringBackdrop.firstLoadable(BringBackdrop.candidates(banner: "b.jpg", photo: "p.jpg")) { url in
            asked.urls.append(url)
            return UIImage()
        }
        XCTAssertEqual(shown?.kind, .banner)
        XCTAssertEqual(asked.urls, ["b.jpg"])
    }

    func test_firstLoadable_whenNothingLoads_isNil_theSignatureStays() async {
        let shown = await BringBackdrop.firstLoadable(BringBackdrop.candidates(banner: "b.jpg", photo: "p.jpg")) { _ in nil }
        XCTAssertNil(shown)
    }

    // MARK: - Le fond signature

    func test_signature_theAppEmbedsElevenOfThem_inLightAndDark() {
        XCTAssertEqual(BringBackdrop.signatures().count, 11)
        XCTAssertTrue(BringBackdrop.signatures().allSatisfy { $0.key.hasPrefix("signature-") })
    }

    func test_signature_isStableForOneBring() {
        let first = BringBackdrop.signature(for: "b1")
        XCTAssertNotNil(first)
        for _ in 0..<20 { XCTAssertEqual(BringBackdrop.signature(for: "b1")?.key, first?.key) }
    }

    func test_signature_variesFromOneBringToTheNext_andReachesEveryDesign() {
        let drawn = Set((0..<600).compactMap { BringBackdrop.signature(for: "bring-\($0)")?.key })
        XCTAssertEqual(drawn.count, 11)
    }

    func test_signature_withoutCatalog_isNil_neverACrash() {
        XCTAssertNil(BringBackdrop.signature(for: "b1", in: []))
    }

    // MARK: - Le texte se lit sur toute photo

    /// Le pire cas : une photo toute blanche. L'encre blanche y tient 4,5:1 partout où l'écran écrit.
    func test_veil_holdsWhiteTextOnAWhitePhoto_whereverTheScreenWrites() {
        for position in stride(from: BringVeil.textStart, through: 1, by: 0.01) {
            let grey = 1 - BringVeil.opacity(at: position)
            let linear = grey <= 0.04045 ? grey / 12.92 : pow((grey + 0.055) / 1.055, 2.4)
            XCTAssertGreaterThanOrEqual(1.05 / (linear + 0.05), 4.5, "à \(position)")
        }
    }

    func test_veil_letsThePersonShow_aboveTheText() {
        XCTAssertLessThan(BringVeil.opacity(at: BringVeil.textStart / 2), 0.35)
    }

    private final class Asked { var urls: [String] = [] }
}

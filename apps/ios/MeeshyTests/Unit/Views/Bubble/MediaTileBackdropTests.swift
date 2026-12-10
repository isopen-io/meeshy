import XCTest
import SwiftUI
@testable import Meeshy

/// **Aucun fond noir sous une image qui porte de la transparence** (#23235). Un sticker du clavier, de KLIPY ou de
/// « Mes stickers » part en image : sous lui, le noir de la case se voyait partout où il est transparent. Une photo
/// opaque garde son fond noir, qui tient la place pendant le chargement et borde une vidéo.
final class MediaTileBackdropTests: XCTestCase {

    func test_uneImageAuFormatQuiPorteLAlpha_nAPasDeFondNoir() {
        ["image/png", "image/gif", "image/webp", "image/avif", "image/apng", "image/svg+xml"].forEach { mime in
            XCTAssertTrue(MediaTileBackdrop.showsThrough(mimeType: mime), mime)
        }
    }

    func test_lePrimeTypeSeLitSansCasseNiParametre() {
        XCTAssertTrue(MediaTileBackdrop.showsThrough(mimeType: "IMAGE/PNG; charset=binary"))
    }

    func test_unePhotoOpaque_garde_sonFondNoir() {
        ["image/jpeg", "image/heic", "image/heif", "", "application/octet-stream"].forEach { mime in
            XCTAssertFalse(MediaTileBackdrop.showsThrough(mimeType: mime), mime)
            XCTAssertEqual(MediaTileBackdrop.color(mimeType: mime), .black, mime)
        }
    }

    func test_uneVideo_garde_sonFondNoir() {
        XCTAssertEqual(MediaTileBackdrop.color(mimeType: "video/mp4"), .black)
    }

    func test_laCaseDUneImageTransparente_estClaire() {
        XCTAssertEqual(MediaTileBackdrop.color(mimeType: "image/png"), .clear)
    }

    /// La grille ne s'éclaircit que si TOUTES ses pièces laissent voir à travers : sinon ses joints restent noirs.
    func test_laGrille_nEstClaireQueSiToutesSesPiecesLeSont() {
        XCTAssertEqual(MediaTileBackdrop.color(mimeTypes: ["image/png"]), .clear)
        XCTAssertEqual(MediaTileBackdrop.color(mimeTypes: ["image/png", "image/webp"]), .clear)
        XCTAssertEqual(MediaTileBackdrop.color(mimeTypes: ["image/png", "image/jpeg"]), .black)
        XCTAssertEqual(MediaTileBackdrop.color(mimeTypes: []), .black)
    }

    /// Les trois sites qui posaient un noir sous l'image passent par la loi.
    func test_lesSitesDeLaBulle_passentParLaLoi() throws {
        let media = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift")
        let layout = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout.swift")
        XCTAssertTrue(media.contains("MediaTileBackdrop.color(mimeType: attachment.mimeType)"))
        XCTAssertTrue(media.contains("MediaTileBackdrop.color(mimeTypes:"))
        XCTAssertTrue(layout.contains("MediaTileBackdrop.color(mimeTypes:"))
    }
}

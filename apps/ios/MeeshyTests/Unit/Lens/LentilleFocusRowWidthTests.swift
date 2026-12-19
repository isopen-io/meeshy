import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #24919 — « la ligne en focus reste TOUJOURS dans le viewport, avec ses
/// marges gauche et droite ; ses tags passent à la ligne ou se resserrent au
/// lieu de déborder » (porteur, 2026-12-19, capture de « Meeshy Global » en
/// focus : « Classer » collé au bord, « eeshy Global », « hiffre Deux… », la
/// ligne des tags hors de l'écran des deux côtés).
///
/// La rangée ANNONCE toujours la largeur qu'on lui propose : le témoin porte
/// donc sur ce qu'elle DESSINE. Elle est rendue au milieu d'un cadre plus
/// large qu'elle, et aucun pixel opaque ne doit tomber hors de sa largeur —
/// la largeur du conteneur moins les deux marges de la liste.
///
/// Nommage : aucun jeton de `FINAL_PHASE_CLASS_PATTERN` — suite sans état
/// partagé, phase 1.
@MainActor
final class LentilleFocusRowWidthTests: XCTestCase {

    private static let pinnedDate = Date(timeIntervalSince1970: 1_700_000_000)
    private static let overflowBand: CGFloat = 40
    private static let renderScale: CGFloat = 2

    private func globalLikeConversation() -> MeeshyConversation {
        MeeshyConversation(
            id: "conv-focus-width",
            identifier: "conv-focus-width",
            type: .global,
            title: "Meeshy Global",
            memberCount: 415,
            lastMessageAt: Self.pinnedDate,
            createdAt: Self.pinnedDate,
            updatedAt: Self.pinnedDate,
            lastMessagePreview: "Chiffre Deux et Chiffre Un viennent d'arriver sur Meeshy, souhaitez-leur la bienvenue",
            tags: [
                MeeshyConversationTag(name: "communauté", color: "#FF0000"),
                MeeshyConversationTag(name: "annonces", color: "#00FF00"),
                MeeshyConversationTag(name: "recette", color: "#0000FF")
            ]
        )
    }

    private func focusedRow(width: CGFloat) -> LentilleConversationRow {
        LentilleConversationRow(
            conversation: globalLikeConversation(),
            availableWidth: width,
            magnification: LentilleMagnification(now: Self.pinnedDate)
        )
    }

    /// Pixels opaques dessinés HORS de `rowWidth`, à gauche et à droite : la
    /// vue est posée au centre d'un cadre élargi de `overflowBand` de chaque
    /// côté, et on compte ce qui tombe dans ces deux bandes.
    private func pixelsOutside<V: View>(_ view: V, rowWidth: CGFloat) throws -> (left: Int, right: Int) {
        let renderer = ImageRenderer(content: view.frame(width: rowWidth).frame(width: rowWidth + 2 * Self.overflowBand))
        renderer.scale = Self.renderScale
        let image = try XCTUnwrap(renderer.cgImage, "la vue doit se rendre")
        let bytes = try XCTUnwrap(rgba(image))
        let band = Int(Self.overflowBand * Self.renderScale) - 1
        let rightStart = image.width - band
        let opaque = (0..<image.height).flatMap { y in
            (0..<image.width).filter { x in (x < band || x >= rightStart) && bytes[(y * image.width + x) * 4 + 3] > 128 }
        }
        return (opaque.filter { $0 < band }.count, opaque.filter { $0 >= rightStart }.count)
    }

    private func pixelsOutside(containerWidth: CGFloat, dynamicTypeSize: DynamicTypeSize) throws -> (left: Int, right: Int) {
        let rowWidth = containerWidth - 2 * LentilleMetrics.Row.marginHorizontal
        return try pixelsOutside(focusedRow(width: rowWidth).environment(\.dynamicTypeSize, dynamicTypeSize), rowWidth: rowWidth)
    }

    private func rgba(_ image: CGImage) -> [UInt8]? {
        var bytes = [UInt8](repeating: 0, count: image.width * image.height * 4)
        let drawn: Bool = bytes.withUnsafeMutableBytes { buffer in
            guard let context = CGContext(
                data: buffer.baseAddress,
                width: image.width,
                height: image.height,
                bitsPerComponent: 8,
                bytesPerRow: image.width * 4,
                space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            ) else { return false }
            context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
            return true
        }
        return drawn ? bytes : nil
    }

    func test_focusedRow_neverDrawsOutsideTheContainerMinusItsMargins() throws {
        for containerWidth in [CGFloat(320), 393] {
            for size in [DynamicTypeSize.large, .accessibility2, .accessibility3] {
                let outside = try pixelsOutside(containerWidth: containerWidth, dynamicTypeSize: size)
                XCTAssertEqual(outside.left, 0, "écran de \(containerWidth) pt, texte \(size) : rien ne sort à GAUCHE de la rangée en focus")
                XCTAssertEqual(outside.right, 0, "écran de \(containerWidth) pt, texte \(size) : rien ne sort à DROITE de la rangée en focus")
            }
        }
    }

    func test_theWitness_countsNothingForADrawingOfTheRowWidth_andSeesOneThatLeavesIt() throws {
        let rowWidth: CGFloat = 200
        let fitting = try pixelsOutside(Color.black.frame(width: rowWidth, height: 10), rowWidth: rowWidth)
        XCTAssertEqual(fitting.left + fitting.right, 0, "un dessin à la largeur de la rangée ne sort pas")
        let overflowing = try pixelsOutside(Color.black.frame(width: rowWidth + 20, height: 10), rowWidth: rowWidth)
        XCTAssertGreaterThan(overflowing.left, 0, "10 pt de trop de chaque côté : vus à gauche…")
        XCTAssertGreaterThan(overflowing.right, 0, "… et à droite")
    }
}

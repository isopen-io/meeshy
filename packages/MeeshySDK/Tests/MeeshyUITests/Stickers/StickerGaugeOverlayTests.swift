import Foundation
import SwiftUI
import UIKit
import Testing
@testable import MeeshySDK
@testable import MeeshyUI

@Suite("Les jauges d'un item de pack se peignent sous ses textes (#23532)")
@MainActor
struct StickerGaugeOverlayTests {

    private static let teal = StickerGaugePaint.color("#0d9488")

    private static func bar(width: Double) -> StickerGaugePose {
        StickerGaugePose(matrix: nil, shapes: [.bar(x: 0, y: 0, width: width, height: 512, radius: 0, paint: teal, opacity: 1)])
    }

    /// Le carré de 512 rendu en 64 points : la part de la ligne du milieu que la jauge peint.
    private static func paintedShare(of pose: StickerGaugePose) throws -> Double {
        let renderer = ImageRenderer(content: StickerGaugeOverlay(gauges: [pose]).frame(width: 64, height: 64))
        renderer.scale = 1
        let image = try #require(renderer.cgImage)
        let side = image.width
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        let context = try #require(CGContext(data: &pixels, width: side, height: side, bitsPerComponent: 8,
                                              bytesPerRow: side * 4, space: CGColorSpaceCreateDeviceRGB(),
                                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
        let row = side / 2
        let painted = (0..<side).filter { pixels[(row * side + $0) * 4 + 3] > 127 }.count
        return Double(painted) / Double(side)
    }

    @Test("une barre posée au quart couvre le quart du carré, à moitié la moitié")
    func barCoversItsFraction() throws {
        #expect(abs(try Self.paintedShare(of: Self.bar(width: 128)) - 0.25) <= 1.0 / 32)
        #expect(abs(try Self.paintedShare(of: Self.bar(width: 256)) - 0.5) <= 1.0 / 32)
    }

    @Test("la matrice du dessin s'applique à ses pièces")
    func matrixScalesThePieces() throws {
        let pose = StickerGaugePose(matrix: [2, 0, 0, 1, 0, 0], shapes: Self.bar(width: 128).shapes)
        #expect(abs(try Self.paintedShare(of: pose) - 0.5) <= 1.0 / 32)
    }

    @Test("un dégradé sur une boîte plate ne se peint pas, comme sur le web ; une couleur se peint toujours")
    func gradientOnAFlatBoxIsNotPainted() {
        var line = Path()
        line.move(to: CGPoint(x: 10, y: 20))
        line.addLine(to: CGPoint(x: 90, y: 20))
        let gradient = StickerGaugePaint.gradient(from: "#db2777", to: "#f59e0b", x1: 0, y1: 0, x2: 1, y2: 1)
        #expect(StickerGaugePainter.shading(gradient, over: line) == nil)
        #expect(StickerGaugePainter.shading(Self.teal, over: line) != nil)
    }
}

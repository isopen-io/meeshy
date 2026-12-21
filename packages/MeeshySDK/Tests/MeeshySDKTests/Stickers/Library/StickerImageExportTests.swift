import CoreGraphics
import Foundation
import ImageIO
import XCTest
@testable import MeeshySDK

/// **« Copier » produit un PNG ou un GIF à la volée, et la forme décide sticker ou photo (#23150).**
final class StickerImageExportTests: XCTestCase {

    /// Une image `side` × `side` : un disque opaque centré sur fond transparent, ou un aplat opaque.
    private func image(side: Int = 64, cutOut: Bool) -> CGImage {
        let context = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
                                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.setFillColor(CGColor(red: 0.3, green: 0.4, blue: 0.9, alpha: 1))
        let full = CGRect(x: 0, y: 0, width: side, height: side)
        if cutOut {
            context.fillEllipse(in: full.insetBy(dx: CGFloat(side) / 4, dy: CGFloat(side) / 4))
        } else {
            context.fill(full)
        }
        return context.makeImage()!
    }

    private func frameCount(_ data: Data) -> Int {
        CGImageSourceCreateWithData(data as CFData, nil).map(CGImageSourceGetCount) ?? 0
    }

    func test_png_isAPNGThatDecodes() throws {
        let data = try XCTUnwrap(StickerImageExport.png(image(cutOut: true)))
        XCTAssertEqual([UInt8](data.prefix(4)), [0x89, 0x50, 0x4E, 0x47])
        XCTAssertEqual(frameCount(data), 1)
    }

    func test_gif_keepsEveryFrame() throws {
        let data = try XCTUnwrap(StickerImageExport.gif([image(cutOut: true), image(cutOut: false), image(cutOut: true)], frameDelay: 0.1))
        XCTAssertEqual([UInt8](data.prefix(4)), [0x47, 0x49, 0x46, 0x38])
        XCTAssertEqual(frameCount(data), 3)
    }

    func test_gif_withoutFrames_isNothing() {
        XCTAssertNil(StickerImageExport.gif([], frameDelay: 0.1))
    }

    func test_classify_cutOutSubject_isASticker() {
        XCTAssertEqual(StickerShapeVerdict.classify(image(cutOut: true)), .sticker)
    }

    func test_classify_opaqueToTheEdge_isAPhoto() {
        XCTAssertEqual(StickerShapeVerdict.classify(image(cutOut: false)), .photo)
    }
}

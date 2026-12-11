import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import XCTest
import MeeshySDK
@testable import Meeshy

/// **« Mes stickers » rejoint la bibliothèque du serveur (#23150)** : ce qui part, ce qui ne part jamais, et
/// « Copier ».
@MainActor
final class StickerLibrarySyncTests: XCTestCase {

    private func pngBytes() -> Data {
        let context = CGContext(data: nil, width: 8, height: 8, bitsPerComponent: 8, bytesPerRow: 32,
                                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.setFillColor(CGColor(red: 1, green: 0, blue: 0, alpha: 1))
        context.fill(CGRect(x: 2, y: 2, width: 4, height: 4))
        return StickerImageExport.png(context.makeImage()!)!
    }

    private func gifBytes(frames: Int) -> Data {
        let image = CGImageSourceCreateImageAtIndex(CGImageSourceCreateWithData(pngBytes() as CFData, nil)!, 0, nil)!
        return StickerImageExport.gif(Array(repeating: image, count: frames), frameDelay: 0.1)!
    }

    func test_copy_stillImage_producesAPNG() throws {
        let exported = try XCTUnwrap(StickerLibrarySync.pasteboardRepresentation(of: pngBytes()))
        XCTAssertEqual(exported.type, .png)
        XCTAssertEqual([UInt8](exported.data.prefix(4)), [0x89, 0x50, 0x4E, 0x47])
    }

    func test_copy_animation_producesAGIFWithEveryFrame() throws {
        let exported = try XCTUnwrap(StickerLibrarySync.pasteboardRepresentation(of: gifBytes(frames: 3)))
        XCTAssertEqual(exported.type, .gif)
        let source = try XCTUnwrap(CGImageSourceCreateWithData(exported.data as CFData, nil))
        XCTAssertEqual(CGImageSourceGetCount(source), 3)
    }

    func test_copy_undecodableBytes_copiesNothing() {
        XCTAssertNil(StickerLibrarySync.pasteboardRepresentation(of: Data([0, 1, 2])))
    }

    func test_mimeType_readsTheSignature() {
        XCTAssertEqual(StickerLibrarySync.mimeType(of: pngBytes()), "image/png")
        XCTAssertEqual(StickerLibrarySync.mimeType(of: gifBytes(frames: 2)), "image/gif")
        XCTAssertEqual(StickerLibrarySync.mimeType(of: Data([0xFF, 0xD8, 0xFF, 0xE0])), "image/jpeg")
    }

    /// Le HEIC d'un Genmoji reste sur l'appareil : ce qui part au rangement est le PNG RENDU du glyphe, et rien
    /// dans la voie du clavier ne lit son `imageContent`.
    func test_keyboardSticker_neverUploadsTheGenmojiHEIC() throws {
        let reader = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerKeyboardStickers.swift"))
        XCTAssertFalse(reader.contains("imageContent"), "le HEIC du glyphe n'est jamais lu")
        XCTAssertTrue(reader.contains("sticker.image.pngData()"), "le rendu détouré, en PNG")
        XCTAssertTrue(reader.contains("StickerLibraryImage(bytes: png, mimeType: \"image/png\")"))
        XCTAssertTrue(reader.contains("alt: sticker.alt"), "la description ne voyage que comme texte de remplacement")
    }

    /// Le collage et le sujet détouré entrent sous leur clé de source, jamais sous un identifiant par geste.
    func test_paste_keepsUnderTheSourceKey_neverAGestureUUID() throws {
        let paste = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Composer/StickerLibraryPaste.swift"))
        XCTAssertFalse(paste.contains("UUID().uuidString"), "plus d'identifiant par geste")
        XCTAssertTrue(paste.contains("StickerSourceKey.bytes(original)"), "la clé des octets REÇUS, avant conversion")
        XCTAssertTrue(paste.contains("StickerLibrarySync.migrateLocalLibraryInBackground"), "la bibliothèque locale migre")
    }
}

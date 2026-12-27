import XCTest
import ImageIO
import UniformTypeIdentifiers
import SwiftUI
import UIKit
@testable import MeeshySDK
@testable import MeeshyUI

/// #23147 (lot I2) — `StickerRefView`, la seule vue d'un sticker par sa référence : ce qu'elle peint sans
/// attendre, comment elle choisit entre une image animée et sa première image, ce qu'elle dit à VoiceOver, et
/// le cache pré-rempli qu'elle lit hors ligne.
@MainActor
final class StickerRefViewTests: XCTestCase {

    private static let labels = StickerRefLabels(unavailable: "Sticker indisponible")

    private func pack() throws -> StickerReference {
        .pack(try XCTUnwrap(PackStickerRef(pack: "mee", rev: 1, key: "salut", alt: "👋")))
    }

    // MARK: - Sans attendre

    func test_emoji_isPaintedFromTheInit_aPackNeverReadWaitsForItsReading() throws {
        StickerRefMemory.purge()
        let emoji = StickerReference.emoji(try XCTUnwrap(EmojiStickerRef(glyph: "🎉")))
        XCTAssertEqual(StickerRefDrawing.immediateArtwork(emoji, prism: ["fr"]), .glyph("🎉"))
        XCTAssertNil(StickerRefDrawing.immediateArtwork(try pack(), prism: ["fr"]))
        XCTAssertNil(StickerRefDrawing.atOnce(try pack(), prism: ["fr"]))
    }

    func test_equality_dependsOnTheReferenceThePrismAndTheLabels_neverOnTheLoader() throws {
        let one = StickerRefView(ref: try pack(), prism: ["fr"], labels: Self.labels, loader: StickerRefLoader())
        let other = StickerRefView(ref: try pack(), prism: ["fr"], labels: Self.labels, loader: StickerRefLoader())
        XCTAssertEqual(one, other)
        XCTAssertNotEqual(one, StickerRefView(ref: try pack(), prism: ["en"], labels: Self.labels))
    }

    // MARK: - VoiceOver

    func test_accessibility_saysTheAltTextAndUnavailable_whenNothingPaints() throws {
        let label = StickerRefAccessibility.label(for: try pack(), artwork: .unavailable(.of(try pack())), labels: Self.labels)
        XCTAssertEqual(label, "👋, Sticker indisponible")
    }

    func test_accessibility_saysTheTitleAndTheZoneTexts_ofAPack() throws {
        let zone = StickerPackTextZone(slot: "prenom", label: "Prénom", box: StickerTextBox(x: 64, y: 352, width: 384, height: 96),
                                       defaultText: "Toi", maxLength: 12, maxLines: 1, minFontSize: 20, maxFontSize: 64,
                                       color: "#1c1941", weight: .black, align: .center)
        let text = StickerZoneText(zone: zone, text: "Awa", layout: StickerTextLayout.layout("Awa", in: zone))
        let artwork = StickerRefArtwork.pack(StickerPackArtwork(format: .lottie, sha256: String(repeating: "a", count: 64),
                                                                data: Data(), texts: [text], title: "Salut"))
        XCTAssertEqual(StickerRefAccessibility.label(for: try pack(), artwork: artwork, labels: Self.labels), "Salut, Awa")
    }

    // MARK: - Image animée ou première image

    private func frame(_ gray: CGFloat) -> CGImage {
        UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8)).image { context in
            UIColor(white: gray, alpha: 1).setFill()
            context.fill(CGRect(x: 0, y: 0, width: 8, height: 8))
        }.cgImage!
    }

    private func animatedGIF() throws -> Data {
        let data = NSMutableData()
        let destination = try XCTUnwrap(CGImageDestinationCreateWithData(data as CFMutableData, UTType.gif.identifier as CFString, 2, nil))
        for gray in [0.2, 0.8] {
            CGImageDestinationAddImage(destination, frame(gray), [
                kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFUnclampedDelayTime: 0.1],
            ] as CFDictionary)
        }
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        return data as Data
    }

    func test_animatedImage_plays_aStillImageShowsItself_garbageShowsNothing() async throws {
        guard case .animated? = await StickerImagePresentation.decode(try animatedGIF()) else {
            return XCTFail("une image animée se joue")
        }
        guard case .still? = await StickerImagePresentation.decode(UIImage(cgImage: frame(0.5)).pngData()!) else {
            return XCTFail("une image fixe se montre")
        }
        let garbage = await StickerImagePresentation.decode(Data([0, 1, 2]))
        XCTAssertNil(garbage)
    }

    // MARK: - Zones

    func test_zoneColor_readsTheManifestHex_andFallsBackToBlack() {
        XCTAssertEqual(StickerZoneStyle.color("#1c1941"), Color(.sRGB, red: 0x1c / 255.0, green: 0x19 / 255.0, blue: 0x41 / 255.0, opacity: 1))
        XCTAssertEqual(StickerZoneStyle.color("bleu"), .black)
    }

    // MARK: - Cache pré-rempli

    /// Une entrée du registre des packs (`packages/shared/design/sticker-packs/packs.json`), réduite à ce que
    /// `scripts/build-ios-sticker-prefill.mjs` lit pour choisir ce que MeeshyUI embarque.
    private struct RegistryPack: Decodable {
        let slug: String
        let domain: String
        let origin: String
        let version: Int
    }

    /// Les packs de stickers INTÉGRÉS, dans l'ordre du registre et à SA version — la liste que le script de
    /// pré-remplissage écrit. Lue dans le registre, jamais recopiée : la liste écrite à la main ici disait encore
    /// `mee@1, meo@1, mee-et-meo@1` deux découpages et un recadrage plus tard.
    private func registryBuiltinStickerRevisions() throws -> [String] {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appendingPathComponent("packages/shared/design/sticker-packs/packs.json"))
        return try JSONDecoder().decode([RegistryPack].self, from: data)
            .filter { $0.domain == "sticker" && $0.origin == "builtin" }
            .map { "\($0.slug)@\($0.version)" }
    }

    func test_prefilledCache_carriesMeeMeoAndMeeEtMeo_atTheRegistryRevision() throws {
        let cache = try XCTUnwrap(StickerPrefill.cache, "MeeshyUI embarque son cache pré-rempli")
        let expected = try registryBuiltinStickerRevisions()
        XCTAssertFalse(expected.isEmpty, "le registre déclare des packs de stickers intégrés")
        XCTAssertEqual(cache.revisions.map(\.description), expected)
        for key in cache.revisions {
            XCTAssertTrue(cache.hasManifest(key), "\(key)")
            let data = try XCTUnwrap(cache.manifestData(key))
            let reading = StickerPackRevision.read(try JSONDecoder().decode(StickerJSONValue.self, from: data))
            let revision = try XCTUnwrap(reading.revision, "\(key) : \(reading.problems)")
            let first = try XCTUnwrap(revision.items.first?.variants.first)
            XCTAssertNotNil(cache.assetData(first), "\(key) porte l'actif de son premier item")
        }
    }
}

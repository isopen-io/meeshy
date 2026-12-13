import XCTest
import UIKit
@testable import MeeshyUI
@testable import MeeshySDK

/// **#23147, lot I3 (relecture) — un sticker posé sur une scène et sa RÉFÉRENCE.**
///
/// - une image PUBLIÉE reste servie par les chemins d'hier : l'export, la couverture et la miniature la gardent,
///   et elle porte déjà les textes des zones que l'auteur a vus ;
/// - la référence ne prend la main que pour un objet sans image publiée ; en rendu EN UN COUP, aucune tâche ;
/// - l'image fabriquée se garde : une couche reconfigurée à chaque image d'un geste ne relance rien ;
/// - les textes des zones se posent sur l'image fixe par la mise en page partagée.
@MainActor
final class StoryStickerLayerReferenceTests: XCTestCase {

    private let geometry = CanvasGeometry(renderSize: CGSize(width: 402, height: 715))

    private func square(_ gray: CGFloat, side: CGFloat = 8) -> UIImage {
        UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { context in
            UIColor(white: gray, alpha: 1).setFill()
            context.fill(CGRect(x: 0, y: 0, width: side, height: side))
        }
    }

    private func packRef() throws -> StickerReference {
        .pack(try XCTUnwrap(PackStickerRef(pack: "mee", rev: 1, key: "carte", alt: "💌", slots: ["prenom": "Awa"])))
    }

    /// #23146 — une image de KLIPY n'entre jamais dans la mémoire que lisent la couverture du brouillon (écrite
    /// sur disque) et l'export vers Photos : ces rendus peignent le repli, KLIPY interdisant de copier ses médias.
    func test_aProviderMedia_isNeverKeptForTheOneShotRenders() throws {
        let media = try XCTUnwrap(ProviderMediaRef(source: ProviderMediaSource(
            provider: "klipy", media: "gif", slug: "chat-roux", title: "Chat roux", width: 480, height: 350)))
        let ref = StickerReference.provider(media)
        XCTAssertNil(StickerRefStill.memoKey(ref, prism: ["fr"]))
        XCTAssertNotNil(StickerRefStill.memoKey(try packRef(), prism: ["fr"]), "un item de pack, lui, se garde")
    }

    /// #23146 — le canevas VIVANT du composer lit et anime un sticker par référence ; l'export, la couverture et
    /// l'instantané ne lancent aucune lecture. Le lecteur d'images le dit, jamais son type.
    func test_theLiveComposerCanvas_readsReferences_whileOneShotRendersDoNot() {
        let live = ComposerImageCacheReader(images: [:], version: 0, rendersOnce: false)
        let export = ComposerImageCacheReader(images: [:], version: 0)
        XCTAssertFalse(StoryStickerLayer.rendersOnce(live))
        XCTAssertTrue(StoryStickerLayer.rendersOnce(export))
        XCTAssertFalse(StoryStickerLayer.rendersOnce(nil), "un lecteur de story lit la référence")
    }

    func test_aPublishedImage_isStillServedFirst_byTheOneShotPath() throws {
        let published = square(0.2)
        let sticker = StorySticker(id: "st-1", emoji: "💌", postMediaId: "pm-1", ref: try packRef())
        let layer = StoryStickerLayer()

        layer.configure(with: sticker, geometry: geometry, mode: .play, renderScale: 2,
                        imageCache: ComposerImageCacheReader(images: ["pm-1": published], version: 1))

        XCTAssertNil(StoryStickerLayer.drawnReference(of: sticker), "une image publiée garde la main")
        let painted = try XCTUnwrap(layer.contents)
        XCTAssertTrue((painted as AnyObject) === published.cgImage, "l'export et la couverture gardent l'image publiée")
        XCTAssertNil(layer._currentImageLoadTaskForTesting())
    }

    func test_aReferenceWithoutPublishedImage_inAOneShotRender_launchesNoTask() throws {
        let sticker = StorySticker(id: "st-2", emoji: "💌", ref: try packRef())
        let layer = StoryStickerLayer()

        layer.configure(with: sticker, geometry: geometry, mode: .play, renderScale: 2,
                        imageCache: ComposerImageCacheReader(images: [:], version: 1))

        XCTAssertNotNil(layer.contents, "le repli tient la place")
        XCTAssertNil(layer._currentImageLoadTaskForTesting(), "un rendu en un coup ne lance aucune lecture")
    }

    func test_aRememberedStill_isPaintedAtOnce_withoutAnyTask() throws {
        let ref = try packRef()
        let still = try XCTUnwrap(square(0.6, side: 16).cgImage)
        StickerRefStill.remember(still, for: StickerRefStill.key(ref, prism: ["fr"]))
        let layer = StoryStickerLayer()

        layer.configure(with: StorySticker(id: "st-3", emoji: "💌", ref: ref), geometry: geometry, mode: .play,
                        renderScale: 2, readerLanguages: ["fr"])

        let painted = try XCTUnwrap(layer.contents)
        XCTAssertTrue((painted as AnyObject) === still)
        XCTAssertNil(layer._currentImageLoadTaskForTesting())
    }

    func test_reconfiguringTheSameReference_keepsTheLoadInFlight() throws {
        let ref = StickerReference.emoji(try XCTUnwrap(EmojiStickerRef(glyph: "🦉")))
        let sticker = StorySticker(id: "st-4", emoji: "🦉", ref: ref)
        let layer = StoryStickerLayer()

        layer.configure(with: sticker, geometry: geometry, mode: .play, renderScale: 2, readerLanguages: ["it"])
        let first = layer._currentImageLoadTaskForTesting()
        var moved = sticker
        moved.x = 0.7
        layer.configure(with: moved, geometry: geometry, mode: .play, renderScale: 2, readerLanguages: ["it"])

        XCTAssertNotNil(first)
        XCTAssertEqual(layer._currentImageLoadTaskForTesting(), first, "un geste ne relance pas la lecture")
        first?.cancel()
    }

    func test_zoneTexts_arePaintedOnTheStill_bySharedLayout() throws {
        let zone = StickerPackTextZone(slot: "prenom", label: "Prénom", box: StickerTextBox(x: 64, y: 352, width: 384, height: 96),
                                       defaultText: "Toi", maxLength: 12, maxLines: 1, minFontSize: 20, maxFontSize: 64,
                                       color: "#1c1941", weight: .black, align: .center)
        let text = StickerZoneText(zone: zone, text: "Awa", layout: StickerTextLayout.layout("Awa", in: zone))
        let base = square(1, side: 512)

        let withTexts = try XCTUnwrap(StickerRefStill.withZoneTexts(base, texts: [text]))
        let bare = try XCTUnwrap(StickerRefStill.withZoneTexts(base, texts: []))

        XCTAssertEqual(withTexts.width, StickerRefStill.pixelSide)
        XCTAssertEqual(bare.width, StickerRefStill.pixelSide, "les deux rendus sont au même carré de 512 px")
        XCTAssertNotEqual(UIImage(cgImage: withTexts).pngData(), UIImage(cgImage: bare).pngData(),
                          "les textes de la zone sont dessinés sur l'image fixe")
    }

    // MARK: - Relecture du second tour

    private func providerRef() throws -> StickerReference {
        let json: StickerJSONValue = .object([
            "kind": .string("provider"), "provider": .string("klipy"), "media": .string("sticker"),
            "slug": .string("chat-qui-danse"), "title": .string("Chat"), "width": .number(320), "height": .number(320),
        ])
        return try XCTUnwrap(StickerReference.read(json))
    }

    func test_aLibrarySticker_isNeverKeptInTheSceneCache() throws {
        let ref = StickerReference.user(try XCTUnwrap(UserStickerRef(id: "0f1e2d3c4b5a69788796a5b4c3d2e1f0", alt: "🐱")))
        XCTAssertNil(StickerRefStill.memoKey(ref, prism: ["fr"]), "un sticker de bibliothèque passe toujours par son magasin")
        StickerRefStill.remember(try XCTUnwrap(square(0.3).cgImage), for: StickerRefStill.memoKey(ref, prism: ["fr"]))
        XCTAssertNil(StickerRefStill.remembered(StickerRefStill.memoKey(ref, prism: ["fr"])))
    }

    func test_purge_forgetsEveryStill() throws {
        let ref = try packRef()
        let key = StickerRefStill.memoKey(ref, prism: ["de"])
        StickerRefStill.remember(try XCTUnwrap(square(0.4).cgImage), for: key)
        StickerRefStill.purge()
        XCTAssertNil(StickerRefStill.remembered(key))
    }

    func test_key_isStable_whateverTheOrderOfTheZoneTexts() throws {
        let a = try XCTUnwrap(PackStickerRef(pack: "mee", rev: 1, key: "carte", alt: "💌", slots: ["a": "1", "b": "2", "c": "3"]))
        let b = try XCTUnwrap(PackStickerRef(pack: "mee", rev: 1, key: "carte", alt: "💌", slots: ["c": "3", "a": "1", "b": "2"]))
        XCTAssertEqual(StickerRefStill.key(.pack(a), prism: ["fr"]), StickerRefStill.key(.pack(b), prism: ["fr"]))
        XCTAssertNotEqual(StickerRefStill.key(.pack(a), prism: ["fr"]), StickerRefStill.key(.pack(a), prism: ["en"]))
    }

    func test_sameReference_afterAFailedRead_readsAgain() async throws {
        let sticker = StorySticker(id: "st-5", emoji: "🐱", ref: try providerRef())
        let layer = StoryStickerLayer()

        layer.configure(with: sticker, geometry: geometry, mode: .play, renderScale: 2, readerLanguages: ["fr"])
        let first = try XCTUnwrap(layer._currentImageLoadTaskForTesting())
        await first.value
        XCTAssertNil(layer._currentImageLoadTaskForTesting(), "une lecture finie ne tient plus la couche en attente")

        layer.configure(with: sticker, geometry: geometry, mode: .play, renderScale: 2, readerLanguages: ["fr"])
        let second = try XCTUnwrap(layer._currentImageLoadTaskForTesting(), "la même référence se relit")
        XCTAssertNotEqual(second, first)
        second.cancel()
    }

    func test_sameReference_afterSuccessAndEviction_keepsThePaintedStill() async throws {
        let ref = StickerReference.emoji(try XCTUnwrap(EmojiStickerRef(glyph: "🦊")))
        let sticker = StorySticker(id: "st-6", emoji: "🦊", ref: ref)
        let layer = StoryStickerLayer()

        layer.configure(with: sticker, geometry: geometry, mode: .play, renderScale: 2, readerLanguages: ["pt"])
        await layer._currentImageLoadTaskForTesting()?.value
        let painted = try XCTUnwrap(layer.contents)
        StickerRefStill.purge()

        layer.configure(with: sticker, geometry: geometry, mode: .play, renderScale: 2, readerLanguages: ["pt"])

        XCTAssertTrue((try XCTUnwrap(layer.contents) as AnyObject) === (painted as AnyObject),
                      "l'image posée n'est pas recouverte par l'emoji d'attente")
        XCTAssertNil(layer._currentImageLoadTaskForTesting())
    }
}

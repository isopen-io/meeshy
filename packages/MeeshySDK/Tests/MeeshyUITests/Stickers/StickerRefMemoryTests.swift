import XCTest
import UIKit
@testable import MeeshySDK
@testable import MeeshyUI

/// #26351 — un sticker déjà sur l'appareil se dessine à la première image : ce qu'une référence a dessiné se
/// retrouve dès l'`init` d'une vue, une case qui revient ne repasse pas par le vide, une case réutilisée ne
/// montre jamais le dessin d'une autre, et le texte alternatif ne paraît qu'après un échec.
@MainActor
final class StickerRefMemoryTests: XCTestCase {

    private static let labels = StickerRefLabels(unavailable: "Sticker indisponible")

    private func pack(_ key: String = "salut") throws -> StickerReference {
        .pack(try XCTUnwrap(PackStickerRef(pack: "mee", rev: 1, key: key, alt: "👋")))
    }

    private func library() throws -> StickerReference {
        .user(try XCTUnwrap(UserStickerRef(id: "0f1e2d3c4b5a69788796a5b4c3d2e1f0", alt: "🐱")))
    }

    private func provider() throws -> StickerReference {
        let json: StickerJSONValue = .object([
            "kind": .string("provider"), "provider": .string("klipy"), "media": .string("sticker"),
            "slug": .string("chat-qui-danse"), "title": .string("Chat"), "width": .number(320), "height": .number(320),
        ])
        return try XCTUnwrap(StickerReference.read(json))
    }

    /// Un item de pack dessiné. En WebP : préchauffer un `.lottie` lirait son film, ce que ces témoins-ci ne
    /// mesurent pas.
    private func drawn(_ digit: String = "a", format: StickerAssetFormat = .webp) -> StickerRefArtwork {
        .pack(StickerPackArtwork(format: format, sha256: String(repeating: digit, count: 64),
                                 data: Data(digit.utf8), texts: [], title: "Salut"))
    }

    // MARK: - Dès l'init

    func test_aRememberedPack_isPaintedFromTheInit_forItsPrismOnly() throws {
        StickerRefMemory.purge()
        let ref = try pack()

        StickerRefMemory.remember(drawn(), for: ref, prism: ["fr"])

        XCTAssertEqual(StickerRefDrawing.immediateArtwork(ref, prism: ["fr"]), drawn())
        XCTAssertEqual(StickerRefDrawing.atOnce(ref, prism: ["fr"]),
                       StickerRefDrawing(ref: ref, prism: ["fr"], artwork: drawn()))
        XCTAssertNil(StickerRefDrawing.immediateArtwork(ref, prism: ["en"]), "une autre descente peut élire une autre variante")
    }

    // MARK: - Une case qui revient, une case réutilisée

    func test_show_sameReferenceAgain_keepsItsDrawing_evenOnceTheMemoryForgot() throws {
        StickerRefMemory.purge()
        let ref = try pack()
        let kept = StickerRefDrawing(ref: ref, prism: ["fr"], artwork: drawn())

        XCTAssertEqual(StickerRefDrawing.shown(kept, for: ref, prism: ["fr"]), drawn(),
                       "une lecture rejouée ne repasse pas par le vide")
    }

    func test_show_anotherReference_neverInheritsThePreviousDrawing() throws {
        StickerRefMemory.purge()
        let first = try pack("salut")
        let second = try pack("coucou")
        let kept = StickerRefDrawing(ref: first, prism: ["fr"], artwork: drawn("a"))

        XCTAssertNil(StickerRefDrawing.shown(kept, for: second, prism: ["fr"]), "une case réutilisée ne garde pas l'autre sticker")
        XCTAssertNil(StickerRefDrawing.shown(kept, for: first, prism: ["en"]), "ni le dessin d'un autre prisme")

        StickerRefMemory.remember(drawn("b"), for: second, prism: ["fr"])
        XCTAssertEqual(StickerRefDrawing.shown(kept, for: second, prism: ["fr"]), drawn("b"), "elle montre le sien dès qu'il est connu")
    }

    func test_show_aLibrarySticker_keepsItsOwnDrawing_andSeedsNothing() throws {
        StickerRefMemory.purge()
        let ref = try library()
        let kept = StickerRefDrawing(ref: ref, prism: ["fr"], artwork: .image(Data([1, 2, 3])))

        XCTAssertEqual(StickerRefDrawing.shown(kept, for: ref, prism: ["fr"]), .image(Data([1, 2, 3])))
        XCTAssertNil(StickerRefDrawing.shown(nil, for: ref, prism: ["fr"]), "une vue neuve attend toujours le magasin")
    }

    // MARK: - Ce qui ne se garde pas

    func test_memory_keepsNeitherALibrarySticker_norAProviderMedia_norAFallback() throws {
        StickerRefMemory.purge()
        let libraryRef = try library()
        let providerRef = try provider()
        guard case .provider(let media) = providerRef else { return XCTFail("une référence de fournisseur") }
        let packRef = try pack()

        StickerRefMemory.remember(.image(Data([1, 2, 3])), for: libraryRef, prism: ["fr"])
        StickerRefMemory.remember(.providerMedia(media, Data([4, 5, 6])), for: providerRef, prism: ["fr"])
        StickerRefMemory.remember(drawn(), for: libraryRef, prism: ["fr"])
        StickerRefMemory.remember(.unavailable(.of(packRef)), for: packRef, prism: ["fr"])

        XCTAssertNil(StickerRefMemory.artwork(for: libraryRef, prism: ["fr"]), "un sticker de bibliothèque passe toujours par son magasin")
        XCTAssertNil(StickerRefMemory.artwork(for: providerRef, prism: ["fr"]), "un média de fournisseur ne se garde pas")
        XCTAssertNil(StickerRefMemory.artwork(for: packRef, prism: ["fr"]), "une lecture manquée se retente")
        XCTAssertEqual(StickerRefDrawing.immediateArtwork(providerRef, prism: ["fr"]), .provider(media), "sa carte reste ce qui se peint sans lecture")
    }

    func test_purge_forgetsEveryDrawingAndEveryDecodedImage() throws {
        let ref = try pack()
        let sha = String(repeating: "c", count: 64)
        let image = UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4)).image { context in
            UIColor.black.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 4, height: 4))
        }
        StickerRefMemory.remember(drawn(), for: ref, prism: ["de"])
        StickerRefMemory.keep(.still(image), for: sha)
        guard case .still? = StickerRefMemory.image(for: sha) else { return XCTFail("une image décodée se retrouve sans attendre") }

        StickerRefMemory.purge()

        XCTAssertNil(StickerRefMemory.artwork(for: ref, prism: ["de"]))
        XCTAssertNil(StickerRefMemory.image(for: sha))
    }

    // MARK: - Le film

    func test_aFilmReadOnce_isFoundWithoutWaiting_untilThePurge() async throws {
        StickerRefMemory.purge()
        let cache = try XCTUnwrap(StickerPrefill.cache, "MeeshyUI embarque son cache pré-rempli")
        let key = try XCTUnwrap(cache.revisions.first)
        let manifest = try XCTUnwrap(cache.manifestData(key))
        let reading = StickerPackRevision.read(try JSONDecoder().decode(StickerJSONValue.self, from: manifest))
        let revision = try XCTUnwrap(reading.revision, "\(key) : \(reading.problems)")
        let variant = try XCTUnwrap(revision.items.flatMap(\.variants).first(where: { $0.format == .lottie }))
        let data = try XCTUnwrap(cache.assetData(variant))
        XCTAssertNil(StickerRefMemory.film(for: variant.sha256))

        let read = await StickerRefMemory.readFilm(data, sha256: variant.sha256)
        let film = try XCTUnwrap(read, "le film d'un actif embarqué se lit")

        XCTAssertTrue(StickerRefMemory.film(for: variant.sha256) === film, "le film lu revient tel quel, sans relecture")
        StickerRefMemory.purge()
        XCTAssertNil(StickerRefMemory.film(for: variant.sha256))
    }

    // MARK: - Lire avant de dessiner

    func test_warm_remembersWhatTheDeviceHolds_withoutEverReachingTheNetwork() async throws {
        StickerRefMemory.purge()
        let held = try pack("salut")
        let missing = try pack("coucou")
        let libraryRef = try library()
        let stub = StoredArtworkStub(kept: [held: drawn("d"), libraryRef: .image(Data([7]))])

        await StickerRefMemory.warm([held, missing, libraryRef], prism: ["fr"], loader: stub)

        XCTAssertEqual(StickerRefMemory.artwork(for: held, prism: ["fr"]), drawn("d"))
        XCTAssertNil(StickerRefMemory.artwork(for: missing, prism: ["fr"]), "ce que l'appareil n'a pas reste à lire par la vue")
        let storedReads = await stub.storedReads
        let networkReads = await stub.networkReads
        XCTAssertEqual(storedReads, [held, missing], "seuls les items de pack se lisent d'avance")
        XCTAssertEqual(networkReads, 0)
    }

    func test_warm_readsARememberedReferenceOnlyOnce() async throws {
        StickerRefMemory.purge()
        let held = try pack()
        let stub = StoredArtworkStub(kept: [held: drawn("e")])

        await StickerRefMemory.warm([held], prism: ["fr"], loader: stub)
        await StickerRefMemory.warm([held], prism: ["fr"], loader: stub)

        let storedReads = await stub.storedReads
        XCTAssertEqual(storedReads, [held])
    }

    // MARK: - En attendant

    func test_pending_holdsThePlace_andWritesNeitherTheAltNorUnavailable() throws {
        XCTAssertEqual(StickerFallbackDisplay.of(.of(try pack()), isPending: true), .reserved)
    }

    func test_afterAFailedRead_theFallbackSaysWhatTheStickerStandsFor() throws {
        XCTAssertEqual(StickerFallbackDisplay.of(.of(try pack()), isPending: false), .unavailable(alt: "👋", title: nil))
        XCTAssertEqual(StickerFallbackDisplay.of(StickerRefFallback(alt: "", title: "Chat"), isPending: false),
                       .unavailable(alt: nil, title: "Chat"))
    }

    func test_accessibility_readsTheAlt_whileNothingIsDrawnYet() throws {
        let label = StickerRefAccessibility.label(for: try pack(), artwork: nil, labels: Self.labels)
        XCTAssertEqual(label, "👋")
    }
}

/// Un chargeur qui ne rend que ce que « l'appareil » garde, et compte ce qu'on lui demande.
private actor StoredArtworkStub: StickerRefLoading {
    private let kept: [StickerReference: StickerRefArtwork]
    private(set) var storedReads: [StickerReference] = []
    private(set) var networkReads = 0

    init(kept: [StickerReference: StickerRefArtwork]) {
        self.kept = kept
    }

    func storedArtwork(for ref: StickerReference, prism: [String]) -> StickerRefArtwork? {
        storedReads.append(ref)
        return kept[ref]
    }

    func artwork(for ref: StickerReference, prism: [String]) -> StickerRefArtwork {
        networkReads += 1
        return kept[ref] ?? .unavailable(.of(ref))
    }
}

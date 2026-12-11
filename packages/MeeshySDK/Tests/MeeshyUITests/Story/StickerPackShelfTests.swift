import XCTest
import SwiftUI
@testable import MeeshyUI
@testable import MeeshySDK

/// **Les packs que l'hôte sert à la vue Stickers** (#9190, #23116) : un pack
/// intégré installé apporte sa distribution, un pack de créateur propose en
/// premier le complément de la moitié qui attend, et sa case le signale.
@MainActor
final class StickerPackShelfTests: XCTestCase {

    private func pack(_ slug: String, items: [StickerPackItem] = []) -> StickerPack {
        StickerPack(slug: slug, name: slug, isBuiltin: false, installed: true, items: items)
    }

    private let still = StickerPackItem(key: "a", title: "A", emoji: "✨", kind: .still,
                                        mimeType: "image/png", fileUrl: "/f/a.png", width: 512, height: 512)
    private let other = StickerPackItem(key: "b", title: "B", emoji: "✍️", kind: .still,
                                        mimeType: "image/png", fileUrl: "/f/b.png", width: 512, height: 512)

    /// Chaque distribution de Mee appartient à SON pack intégré : retirer le pack la retire de la vue.
    func test_eachCast_belongsToItsBuiltinPack_andBack() {
        for cast in [MeeSticker.Character.mee, .meo, .duo] {
            XCTAssertEqual(MeeStickerCatalog.cast(forPackSlug: StickerPickerView.builtinSlug(of: cast)), cast)
        }
        XCTAssertNil(MeeStickerCatalog.cast(forPackSlug: "chats"))
    }

    func test_theComplementsOfTheAwaitedHalf_leadTheirPack() {
        let shelf = StickerPackShelf(installed: nil, onPick: { _, _ in },
                                     completing: StickerPackComplements(slug: "ours", keys: ["b"]))
        XCTAssertEqual(shelf.offered(of: pack("ours", items: [still, other])).map(\.key), ["b", "a"])
        XCTAssertEqual(shelf.offered(of: pack("chats", items: [still, other])).map(\.key), ["a", "b"])
    }

    /// Les compléments sont en tête de leur pack ; leur case porte le signe qui dit pourquoi (#23048).
    func test_aComplementOfTheAwaitedHalf_isMarked_inItsOwnPackOnly() {
        let shelf = StickerPackShelf(installed: nil, onPick: { _, _ in },
                                     completing: StickerPackComplements(slug: "ours", keys: ["a"]))
        let ours = pack("ours", items: [still, other])

        XCTAssertTrue(shelf.completes(still, of: ours))
        XCTAssertFalse(shelf.completes(other, of: ours), "un sticker du même pack qui ne complète rien n'est pas marqué")
        XCTAssertFalse(shelf.completes(still, of: pack("chats", items: [still])),
                       "la même clé dans un autre pack ne complète rien")
    }

    func test_withoutAnAwaitedHalf_noCellIsMarked() {
        let shelf = StickerPackShelf(installed: nil, onPick: { _, _ in })

        XCTAssertFalse(shelf.completes(still, of: pack("ours", items: [still])))
    }

    /// Le catalogue de l'hôte propose ses compléments dans l'ordre de la table, et seulement ceux qu'il offre.
    func test_theCatalogueComplements_followTheTable_andSkipWhatIsNotOffered() {
        let a = StickerCatalogueEntry(id: "duo.a", pack: "meeshy-duos", title: "A", mood: "amour", category: "c", render: .svg)
        let b = StickerCatalogueEntry(id: "duo.b", pack: "meeshy-duos", title: "B", mood: "amour", category: "c", render: .svg)
        let shelf = StickerCatalogueShelf(entries: [a, b], moodOrder: [],
                                          completing: [b.templateId, "cat.absent", a.templateId],
                                          moodTitle: { $0 }, search: { _ in [] }, cell: { _, _, _ in AnyView(EmptyView()) })
        XCTAssertEqual(shelf.complements.map { $0.id }, ["duo.b", "duo.a"])
    }
}

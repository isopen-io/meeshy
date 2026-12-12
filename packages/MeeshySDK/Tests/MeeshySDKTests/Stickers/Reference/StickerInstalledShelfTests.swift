import Foundation
import Testing
@testable import MeeshySDK

/// **La feuille se nourrit des packs installés (#23147)** — les manifestes des vecteurs communs.
@Suite("StickerInstalledShelf — l'étagère des packs installés")
struct StickerInstalledShelfTests {

    typealias Vectors = StickerRevisionCombinationVectorTests

    static func revisions(_ names: [String]) throws -> [StickerPackRevision] {
        try Vectors.revisions(names.map(Vectors.ManifestCitation.named), in: Vectors.file())
    }

    static func shelf(_ names: [String], language: String = "fr") throws -> StickerInstalledShelf {
        StickerInstalledShelf(revisions: try revisions(names), language: language, lexicons: [])
    }

    @Test("les étagères sont les packs installés, dans leur ordre")
    func packsAreTheInstalledOnes() throws {
        let shelf = try Self.shelf(["chiens-fous", "mee", "chats-mignons"])
        #expect(shelf.packs.map(\.slug) == ["chiens-fous", "mee", "chats-mignons"])
        #expect(shelf.meeshyCharacterPacks.map(\.slug) == ["mee"])
        #expect(shelf.otherPacks.map(\.slug) == ["chiens-fous", "chats-mignons"])
    }

    @Test("un item rend sa référence à la version installée, sans variante ni texte")
    func itemCarriesItsReference() throws {
        let item = try #require(try Self.shelf(["chats-mignons"]).item(identity: "chats-mignons/miaou"))
        #expect(item.ref.pack == "chats-mignons")
        #expect(item.ref.rev == 3)
        #expect(item.ref.key == "miaou")
        #expect(item.ref.lang == nil)
        #expect(item.ref.slots.isEmpty)
        #expect(item.kind == .duo)
    }

    @Test("le sticker entier d'un duo n'est pas offert ; un item à zones est un Instant")
    func fusionIsNotOfferedAndZonesMakeAnInstant() throws {
        let shelf = try Self.shelf(["chats-mignons"])
        #expect(shelf.item(identity: "chats-mignons/bonne-nuit") == nil)
        #expect(shelf.item(identity: "chats-mignons/carte")?.kind == .instant)
    }

    @Test("un pack retiré quitte l'étagère, et son favori n'a plus de cible")
    func removedPackLeavesTheShelf() throws {
        let before = try Self.shelf(["mee", "chats-mignons"])
        let after = try Self.shelf(["mee"])
        #expect(before.item(identity: "chats-mignons/miaou") != nil)
        #expect(after.item(identity: "chats-mignons/miaou") == nil)
        #expect(!after.packs.contains { $0.slug == "chats-mignons" })
    }

    @Test("deux versions d'un pack n'en font qu'une étagère, la plus haute")
    func onlyTheCurrentRevision() throws {
        let file = try Vectors.file()
        let revisions = try Vectors.revisions([.copy(manifest: "chats-mignons", rev: 2, combinations: nil), .named("chats-mignons")], in: file)
        let shelf = StickerInstalledShelf(revisions: revisions, language: "fr", lexicons: [])
        #expect(shelf.packs.map(\.rev) == [3])
    }

    @Test("la recherche par mot-clé rend les identités des items offerts")
    func searchByKeyword() throws {
        let shelf = try Self.shelf(["chats-mignons", "mee"])
        #expect(shelf.hits(for: "invitation").contains("chats-mignons/carte"))
        #expect(!shelf.hits(for: "invitation").contains("chats-mignons/bonne-nuit"))
        #expect(shelf.hits(for: "  ").isEmpty)
    }

    @Test("sans lexique, la recherche par mot-clé vit encore : le français est toujours indexé")
    func searchWithoutLexicons() throws {
        let shelf = StickerInstalledShelf(revisions: try Self.revisions(["chats-mignons"]), language: "fr", lexicons: [])
        #expect(shelf.index.languages.contains("fr"))
    }

    @Test("le titre se lit dans la langue du lecteur, le français à défaut")
    func titleInReaderLanguage() throws {
        #expect(try Self.shelf(["chats-mignons"], language: "en").item(identity: "chats-mignons/miaou")?.title == "Meow")
        #expect(try Self.shelf(["chats-mignons"], language: "ar").item(identity: "chats-mignons/miaou")?.title == "Miaou")
    }
}

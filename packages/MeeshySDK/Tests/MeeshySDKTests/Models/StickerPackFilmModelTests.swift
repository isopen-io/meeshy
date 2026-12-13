import Testing
import Foundation
@testable import MeeshySDK

/// **Le film d'un sticker de pack et le sticker entier d'une fusion de créateur, tels que la passerelle les sert**
/// (#22861, #22862). Le format est celui de `packages/shared/types/sticker-pack.ts` ; ces témoins gardent ce
/// qu'iOS en lit, et ce qu'il refuse de lire.
struct StickerPackFilmModelTests {

    private static let sha = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

    private static func itemJSON(film: String?) -> String {
        let filmField = film.map { ", \"film\": \($0)" } ?? ""
        return """
        { "key": "calin-entier", "title": "Câlin", "emoji": "🤗", "kind": "cinematic", "mimeType": "image/png",
          "fileUrl": "/f/calin-entier.png", "width": 512, "height": 512, "zones": []\(filmField) }
        """
    }

    private static let publishedFilm = """
    { "sha256": "\(sha)", "bytes": 4096, "frames": 120, "loopFrom": 45,
      "fileUrl": "/f/calin-entier.lottie", "src": "0123456789abcdef.lottie" }
    """

    private func decode<T: Decodable>(_ json: String, as type: T.Type = T.self) throws -> T {
        try JSONDecoder().decode(T.self, from: Data(json.utf8))
    }

    // MARK: - Le film d'un sticker

    @Test("un sticker lit le film que son pack annonce")
    func anItemReadsItsFilm() throws {
        let item: StickerPackItem = try decode(Self.itemJSON(film: Self.publishedFilm))

        let film = try #require(item.film)
        #expect(film.sha256 == Self.sha)
        #expect(film.bytes == 4096)
        #expect(film.frames == 120)
        #expect(film.loopFrom == 45)
        #expect(film.src == "0123456789abcdef.lottie")
        #expect(film.fileName == "0123456789abcdef.lottie")
    }

    @Test("un sticker sans film se lit comme hier")
    func anItemWithoutFilmReadsAsBefore() throws {
        let item: StickerPackItem = try decode(Self.itemJSON(film: nil))

        #expect(item.film == nil)
        #expect(item.key == "calin-entier")
    }

    @Test("un film d'un pack en attente n'a pas encore d'adresse dans le magasin")
    func aPendingFilmHasNoStoreAddress() throws {
        let pending = """
        { "sha256": "\(Self.sha)", "bytes": 4096, "frames": 120, "loopFrom": 0, "fileUrl": "/f/calin.lottie" }
        """
        let item: StickerPackItem = try decode(Self.itemJSON(film: pending))

        let film = try #require(item.film)
        #expect(film.src == nil)
        #expect(film.fileUrl == "/f/calin.lottie")
    }

    static let malformedFilms: [String] = [
        "{ \"sha256\": \"abc\", \"bytes\": 4096, \"frames\": 120, \"loopFrom\": 0, \"fileUrl\": \"/f\" }",
        "{ \"sha256\": \"\(sha)\", \"bytes\": 4096, \"frames\": 0, \"loopFrom\": 0, \"fileUrl\": \"/f\" }",
        "{ \"sha256\": \"\(sha)\", \"bytes\": 4096, \"frames\": 120, \"loopFrom\": 120, \"fileUrl\": \"/f\" }",
        "{ \"sha256\": \"\(sha)\", \"bytes\": 4096, \"frames\": 120, \"loopFrom\": 0, \"fileUrl\": \"/f\", \"src\": \"ffffffffffffffff.lottie\" }",
        "{ \"sha256\": \"\(sha)\", \"bytes\": 4096, \"frames\": 120, \"loopFrom\": 0, \"fileUrl\": \"/f\", \"src\": \"0123456789abcdef.json\" }",
        "{ \"bytes\": 4096 }",
        "\"un film\"",
    ]

    @Test("un film mal formé retire le film, jamais le sticker", arguments: StickerPackFilmModelTests.malformedFilms)
    func aMalformedFilmDropsOnlyTheFilm(film: String) throws {
        let item: StickerPackItem = try decode(Self.itemJSON(film: film))

        #expect(item.film == nil)
        #expect(item.fileUrl == "/f/calin-entier.png")
    }

    @Test("un sticker gardé puis relu retrouve son film")
    func anItemKeepsItsFilmThroughTheCache() throws {
        let item: StickerPackItem = try decode(Self.itemJSON(film: Self.publishedFilm))

        let kept = try JSONEncoder().encode(item)
        let read = try JSONDecoder().decode(StickerPackItem.self, from: kept)

        #expect(read == item)
        #expect(read.film?.loopFrom == 45)
    }

    // MARK: - Le sticker entier d'une fusion de créateur

    private static func combinationJSON(fusionItem: String?) -> String {
        let itemField = fusionItem.map { ", \"fusionItem\": \($0)" } ?? ""
        return """
        { "key": "ours.calin", "a": "pack.ours.calin-a", "b": "pack.ours.calin-b",
          "fusion": "pack.ours.calin-entier"\(itemField) }
        """
    }

    @Test("une combinaison de créateur vient avec le sticker entier qu'elle affiche")
    func aCreatorCombinationCarriesItsWholeSticker() throws {
        let combination: StickerCombination = try decode(
            Self.combinationJSON(fusionItem: Self.itemJSON(film: Self.publishedFilm)))

        #expect(combination.key == "ours.calin")
        #expect(combination.fusion == "pack.ours.calin-entier")
        #expect(combination.fusionItem?.fileUrl == "/f/calin-entier.png")
        #expect(combination.fusionItem?.film?.frames == 120)
    }

    @Test("une combinaison du catalogue n'en porte pas")
    func aCatalogueCombinationCarriesNone() throws {
        let combination: StickerCombination = try decode(Self.combinationJSON(fusionItem: nil))

        #expect(combination.fusionItem == nil)
        #expect(combination == StickerCombination(
            key: "ours.calin", a: "pack.ours.calin-a", b: "pack.ours.calin-b", fusion: "pack.ours.calin-entier"))
    }

    @Test("un sticker entier illisible retire le sticker, jamais la combinaison")
    func anUnreadableWholeStickerDropsOnlyItself() throws {
        let combination: StickerCombination = try decode(Self.combinationJSON(fusionItem: "{ \"title\": \"sans clé\" }"))

        #expect(combination.fusionItem == nil)
        #expect(combination.key == "ours.calin")
    }

    @Test("une combinaison gardée puis relue retrouve son sticker entier")
    func aCombinationKeepsItsWholeStickerThroughTheCache() throws {
        let combination: StickerCombination = try decode(
            Self.combinationJSON(fusionItem: Self.itemJSON(film: Self.publishedFilm)))

        let kept = try JSONEncoder().encode(combination)
        let read = try JSONDecoder().decode(StickerCombination.self, from: kept)

        #expect(read == combination)
    }

    // MARK: - Les compléments d'un pack

    private static func item(_ key: String) -> StickerPackItem {
        StickerPackItem(key: key, title: key, emoji: "🐻", kind: .still, mimeType: "image/png",
                        fileUrl: "/f/\(key).png", width: 512, height: 512)
    }

    @Test("les compléments passent devant, dans l'ordre de la table, et le reste garde l'ordre du pack")
    func complementsLeadInTableOrder() {
        let items = ["salut", "calin-a", "danse", "calin-b"].map(Self.item)
        let complements = StickerPackComplements(slug: "ours", keys: ["calin-b", "calin-a"])

        #expect(complements.leading(items).map(\.key) == ["calin-b", "calin-a", "salut", "danse"])
    }

    @Test("une clé que le pack ne porte pas, ou répétée, ne déplace rien de plus")
    func unknownOrRepeatedKeysMoveNothingMore() {
        let items = ["salut", "calin-a", "danse"].map(Self.item)
        let complements = StickerPackComplements(slug: "ours", keys: ["absent", "calin-a", "calin-a"])

        #expect(complements.leading(items).map(\.key) == ["calin-a", "salut", "danse"])
        #expect(StickerPackComplements(slug: "ours", keys: []).leading(items) == items)
    }
}

import Foundation
import Testing
@testable import MeeshySDK

/// **Le nom d'un manifeste (#23147)** : la paire (slug, version) qu'une référence de pack cite. Elle nomme un
/// fichier sur l'appareil, donc elle ne se forme que d'un slug de pack et d'une version de `1…maxRev`.
@Suite struct StickerPackRevisionKeyTests {

    @Test(arguments: [("mee", 1), ("mee-meo", 3), ("a1", StickerPackRevisionLimits.maxRev)])
    func aPackSlugAndAVersion_makeAKey(slug: String, rev: Int) throws {
        let key = try #require(StickerPackRevisionKey(slug: slug, rev: rev))
        #expect(key.slug == slug)
        #expect(key.rev == rev)
        #expect(key.fileName == "\(slug)@\(rev).json")
    }

    @Test(arguments: [
        ("mee", 0), ("mee", -1), ("Mee", 1), ("-mee", 1), ("mee-", 1), ("../mee", 1), ("mee/1", 1), ("", 1),
        ("installed", 1), ("user", 1), ("klipy", 1), (String(repeating: "m", count: 25), 1),
    ])
    func anythingElse_makesNoKey(slug: String, rev: Int) {
        #expect(StickerPackRevisionKey(slug: slug, rev: rev) == nil)
    }

    @Test func aKey_travelsAsItsPair() throws {
        let key = try #require(StickerPackRevisionKey(slug: "meo", rev: 2))
        let data = try JSONEncoder().encode(key)
        let decoded = try JSONDecoder().decode(StickerPackRevisionKey.self, from: data)
        #expect(decoded == key)
        #expect(throws: DecodingError.self) {
            try JSONDecoder().decode(StickerPackRevisionKey.self, from: Data(#"{"slug":"installed","rev":1}"#.utf8))
        }
    }

    @Test func theKeyCitedByAPackReference() throws {
        let ref = try #require(PackStickerRef(pack: "mee", rev: 4, key: "coeur", alt: "💖"))
        let reserved = try #require(PackStickerRef(pack: "installed", rev: 1, key: "coeur", alt: "💖"))
        #expect(StickerPackRevisionKey(citedBy: ref) == StickerPackRevisionKey(slug: "mee", rev: 4))
        #expect(StickerPackRevisionKey(citedBy: reserved) == nil)
    }
}

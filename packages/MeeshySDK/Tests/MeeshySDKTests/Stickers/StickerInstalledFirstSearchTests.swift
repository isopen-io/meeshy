import Foundation
import Testing
@testable import MeeshySDK

/// Miroir des témoins de `searchStickersInstalledFirst` (`packages/shared/__tests__/sticker-search-installed-first.test.ts`).
struct StickerInstalledFirstSearchTests {

    private static func entry(_ id: String, pack: String, keyword: String, mood: String = "salut") -> String {
        "{\"id\":\"\(id)\",\"f\":\"\(pack)\",\"t\":\"\(id)\",\"m\":\"\(mood)\",\"c\":\"bonjour\",\"k\":[\"\(keyword)\"],\"e\":\"🙂\",\"r\":\"svg\"}"
    }

    private static func index() throws -> StickerSearchIndex {
        let stickers = [
            entry("kawaii.chat", pack: "meeshy-kawaii", keyword: "chat mignon"),
            entry("mee.chat", pack: "mee", keyword: "chat"),
            entry("archive.chat", pack: "meeshy-v1", keyword: "chat"),
            entry("geek.chat", pack: "meeshy-geek", keyword: "chat"),
            entry("mee.chien", pack: "mee", keyword: "chien", mood: "faim"),
        ].joined(separator: ",")
        let data = Data("{\"version\":1,\"count\":5,\"moods\":[\"salut\",\"faim\"],\"stickers\":[\(stickers)]}".utf8)
        let core = try #require(StickerCatalogueCore(data: data))
        return StickerSearchIndex(core: core, documents: [StickerCatalogueLanguageDocument(lang: "fr")])
    }

    private static func served(_ hits: [StickerSearchHit]) -> [String] {
        hits.map { "\($0.match.entry.id):\($0.installed)" }
    }

    @Test("les stickers installés d'abord, puis ceux des packs non installés, chacun marqué")
    func installedFirst() throws {
        let hits = try Self.index().searchInstalledFirst("chat", installed: ["mee", "meeshy-geek"])
        #expect(Self.served(hits) == ["mee.chat:true", "geek.chat:true", "archive.chat:false", "kawaii.chat:false"])
    }

    @Test("un pack masqué n'est jamais offert à qui ne l'a pas installé")
    func hiddenPackNeverOffered() throws {
        let hits = try Self.index().searchInstalledFirst("chat", installed: ["mee"], hidden: ["meeshy-v1"])
        #expect(Self.served(hits) == ["mee.chat:true", "geek.chat:false", "kawaii.chat:false"])
    }

    @Test("un pack masqué mais installé reste servi avec les installés")
    func hiddenButInstalled() throws {
        let hits = try Self.index().searchInstalledFirst("chat", installed: ["meeshy-v1"], hidden: ["meeshy-v1"])
        #expect(Self.served(hits).first == "archive.chat:true")
    }

    @Test("la borne s'applique au total, les installés passant d'abord")
    func boundCoversTheWhole() throws {
        let hits = try Self.index().searchInstalledFirst("chat", installed: ["meeshy-geek"], limit: 2)
        #expect(Self.served(hits) == ["geek.chat:true", "mee.chat:false"])
    }

    @Test("une requête vide ne rend rien")
    func emptyQuery() throws {
        #expect(try Self.index().searchInstalledFirst("   ", installed: ["mee"]).isEmpty)
    }
}

import Foundation
import Testing
@testable import MeeshySDK

@Suite("Film d'un sticker du catalogue — le gabarit et l'index")
struct StickerFilmIndexTests {

    private static func index(_ json: String) -> StickerFilmIndex? {
        StickerFilmIndex(data: Data(json.utf8))
    }

    private static func template(_ id: String) throws -> StickerCatalogueTemplate {
        try #require(StickerCatalogueTemplate(templateId: id))
    }

    @Test("un gabarit `cat.<dossier>.<nom>` se lit en dossier et nom, et se réécrit à l'identique")
    func parsesACatalogueTemplate() throws {
        let template = try Self.template("cat.animes.duo-calin-a")

        #expect(template.directory == "animes")
        #expect(template.name == "duo-calin-a")
        #expect(template.templateId == "cat.animes.duo-calin-a")
    }

    @Test("ce qui n'est pas un gabarit du catalogue ne se lit pas", arguments: [
        "mee.coeur", "cat.animes", "cat.animes.duo.calin", "cat..nom", "cat.animes.",
        "cat.Animes.nom", "cat.animes.../secret", "cat.animes.nom/..", "cat.animes.nom?x=1", "cat.animes.nom ", "",
    ])
    func refusesAnythingElse(templateId: String) {
        #expect(StickerCatalogueTemplate(templateId: templateId) == nil)
    }

    @Test("un gabarit absent ne se lit pas")
    func refusesAMissingTemplate() {
        #expect(StickerCatalogueTemplate(templateId: nil) == nil)
    }

    @Test("l'index rend, pour un sticker, où son film boucle et son empreinte")
    func readsAFilm() throws {
        let index = try #require(Self.index("""
        {"version":1,"fps":30,"films":{"animes":{"duo-calin":["a1b2c3d4",48,"0123456789abcdef"],"soleil":["ffffffff",0,"fedcba9876543210"]}}}
        """))
        let fusion = try #require(index.film(for: try Self.template("cat.animes.duo-calin")))

        #expect(index.framesPerSecond == 30)
        #expect(index.count == 2)
        #expect(fusion.loopFrom == 48)
        #expect(fusion.digest == "0123456789abcdef")
        #expect(fusion.fileName == "0123456789abcdef.lottie")
        #expect(fusion.path == "/stickers/catalogue/films/animes/duo-calin.lottie?v=0123456789abcdef")
        #expect(index.fileNames == ["0123456789abcdef.lottie", "fedcba9876543210.lottie"])
    }

    @Test("un sticker que l'index n'annonce pas n'a pas de film")
    func hasNoFilmForAnUnknownSticker() throws {
        let index = try #require(Self.index("""
        {"version":1,"fps":30,"films":{"animes":{"soleil":["ffffffff",0,"fedcba9876543210"]}}}
        """))

        #expect(index.film(for: try Self.template("cat.animes.lune")) == nil)
        #expect(index.film(for: try Self.template("cat.v1.soleil")) == nil)
    }

    @Test("une ligne illisible retire son film, jamais l'index")
    func dropsOnlyTheUnreadableEntry() throws {
        let index = try #require(Self.index("""
        {"version":1,"fps":30,"films":{"animes":{
          "bon":["ffffffff",0,"fedcba9876543210"],
          "empreinte-courte":["ffffffff",0,"fedcba98"],
          "empreinte-majuscule":["ffffffff",0,"FEDCBA9876543210"],
          "boucle-negative":["ffffffff",-1,"fedcba9876543210"],
          "boucle-fractionnaire":["ffffffff",1.5,"fedcba9876543210"],
          "ligne-courte":["ffffffff",0],
          "pas-une-ligne":"fedcba9876543210"
        },"pas-un-dossier":3}}
        """))

        #expect(index.count == 1)
        #expect(index.film(for: try Self.template("cat.animes.bon")) != nil)
        #expect(index.film(for: try Self.template("cat.animes.empreinte-courte")) == nil)
    }

    @Test("un index d'une autre version, sans cadence ou illisible ne se lit pas", arguments: [
        #"{"version":2,"fps":30,"films":{}}"#,
        #"{"fps":30,"films":{}}"#,
        #"{"version":1,"films":{}}"#,
        #"{"version":1,"fps":0,"films":{}}"#,
        #"{"version":1,"fps":30}"#,
        "<!doctype html><html></html>",
        "",
    ])
    func refusesAnUnreadableIndex(json: String) {
        #expect(Self.index(json) == nil)
    }
}

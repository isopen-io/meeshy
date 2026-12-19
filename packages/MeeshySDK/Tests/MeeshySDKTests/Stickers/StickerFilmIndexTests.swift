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

    // MARK: - Un sticker écrit se joue dans la langue du lecteur (#22995)

    private static let written = """
    {"version":1,"fps":30,"written":{"moqueurs":["fr","en","de","ar"]},"films":{\
    "moqueurs":{"mdr-bd":["aaaaaaaa",0,"0000000000000001"]},\
    "moqueurs/de":{"mdr-bd":["bbbbbbbb",0,"0000000000000002"]},\
    "moqueurs/ar":{"autre":["cccccccc",0,"0000000000000003"]},\
    "animes":{"soleil":["dddddddd",0,"0000000000000004"]}}}
    """

    @Test("un lecteur reçoit la variante de la première langue de son prisme où le sticker est dessiné")
    func servesTheReadersVariant() throws {
        let index = try #require(Self.index(Self.written))
        let film = try #require(index.film(for: try Self.template("cat.moqueurs.mdr-bd"), readerLanguages: ["ja", "de-CH", "fr"]))

        #expect(film.language == "de")
        #expect(film.digest == "0000000000000002")
        #expect(film.path == "/stickers/catalogue/films/moqueurs/de/mdr-bd.lottie?v=0000000000000002")
    }

    @Test("la langue d'écriture concourt à son rang : un lecteur fr puis de garde l'original")
    func keepsTheOriginalAtItsRank() throws {
        let index = try #require(Self.index(Self.written))
        let template = try Self.template("cat.moqueurs.mdr-bd")

        #expect(index.drawnLanguage(for: template, readerLanguages: ["fr", "de"]) == "fr")
        #expect(index.film(for: template, readerLanguages: ["fr", "de"])?.digest == "0000000000000001")
        #expect(index.film(for: template, readerLanguages: ["ja"])?.digest == "0000000000000001")
        #expect(index.film(for: template, readerLanguages: [])?.path == "/stickers/catalogue/films/moqueurs/mdr-bd.lottie?v=0000000000000001")
    }

    @Test("une variante que le tournage n'a pas filmée n'a pas de film : la bulle garde l'image")
    func hasNoFilmForAnUnfilmedVariant() throws {
        let index = try #require(Self.index(Self.written))

        #expect(index.film(for: try Self.template("cat.moqueurs.mdr-bd"), readerLanguages: ["en"]) == nil)
    }

    @Test("un pack dessiné dans une seule langue sert toujours son film, et un index sans packs écrits se lit comme hier")
    func ignoresLanguagesForASingleLanguagePack() throws {
        let index = try #require(Self.index(Self.written))
        let legacy = try #require(Self.index("""
        {"version":1,"fps":30,"films":{"moqueurs":{"mdr-bd":["aaaaaaaa",0,"0000000000000001"]}}}
        """))
        let template = try Self.template("cat.moqueurs.mdr-bd")

        #expect(index.drawnLanguage(for: try Self.template("cat.animes.soleil"), readerLanguages: ["de"]) == nil)
        #expect(index.film(for: try Self.template("cat.animes.soleil"), readerLanguages: ["de"])?.digest == "0000000000000004")
        #expect(legacy.film(for: template, readerLanguages: ["de"])?.digest == "0000000000000001")
    }
}


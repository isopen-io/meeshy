import Foundation
import Testing
@testable import MeeshySDK

@Suite("Catalogue des stickers — ce que le fichier dit, et ce qu'un fichier abîmé ne casse pas")
struct StickerCatalogueTests {

    private static func core(_ stickers: String, version: Int = 1) -> Data {
        Data("{\"version\":\(version),\"count\":3,\"moods\":[\"joie\",\"salut\"],\"stickers\":[\(stickers)]}".utf8)
    }

    private static let tkt = """
    {"id":"fait-main.jeune-tkt","f":"meeshy-fait-main","t":"TKT","m":"cool","c":"jeune","k":["t'inquiète","tkt"],"s":"tag","r":"svg"}
    """
    private static let coucou = """
    {"id":"mee.mee-coucou","f":"mee","t":"Coucou","m":"salut","c":"bonjour","k":["coucou"],"e":"👋","r":"mee"}
    """
    private static let calin = """
    {"id":"animes.duo-calin-a","f":"meeshy-animes","t":"Câlin ?","m":"tendresse","c":"duo","k":["câlin"],"u":{"key":"calin","role":"a"},"r":"svg"}
    """

    // MARK: - Le noyau

    @Test("une entrée se lit sous ses clés courtes")
    func readsAnEntry() throws {
        let core = try #require(StickerCatalogueCore(data: Self.core([Self.tkt, Self.coucou, Self.calin].joined(separator: ","))))

        #expect(core.moods == ["joie", "salut"])
        #expect(core.stickers.map(\.id) == ["fait-main.jeune-tkt", "mee.mee-coucou", "animes.duo-calin-a"])
        let tkt = core.stickers[0]
        #expect(tkt.pack == "meeshy-fait-main")
        #expect(tkt.title == "TKT")
        #expect(tkt.mood == "cool")
        #expect(tkt.category == "jeune")
        #expect(tkt.keywords == ["t'inquiète", "tkt"])
        #expect(tkt.style == "tag")
        #expect(tkt.render == .svg)
        #expect(tkt.duo == nil)
        #expect(core.stickers[1].emoji == "👋")
        #expect(core.stickers[2].duo == StickerCatalogueDuo(key: "calin", role: .a))
    }

    @Test("un sticker dessiné part sous `cat.<id>`, un Mee sous son gabarit historique")
    func namesTheMessageTemplate() throws {
        let core = try #require(StickerCatalogueCore(data: Self.core([Self.tkt, Self.coucou].joined(separator: ","))))

        #expect(core.stickers[0].templateId == "cat.fait-main.jeune-tkt")
        #expect(core.stickers[1].templateId == "mee.mee-coucou")
    }

    @Test("une ligne illisible retire un sticker, jamais le catalogue")
    func dropsOnlyTheUnreadableEntry() throws {
        let broken = "{\"id\":\"v1.sans-pack\",\"t\":\"?\",\"r\":\"svg\"}"
        let unknownRender = "{\"id\":\"v1.hologramme\",\"f\":\"meeshy-v1\",\"t\":\"?\",\"m\":\"joie\",\"c\":\"x\",\"r\":\"hologramme\"}"
        let core = try #require(StickerCatalogueCore(data: Self.core([Self.tkt, broken, unknownRender, "42", Self.coucou].joined(separator: ","))))

        #expect(core.stickers.map(\.id) == ["fait-main.jeune-tkt", "mee.mee-coucou"])
    }

    @Test("une moitié au rôle inconnu laisse le sticker dans le catalogue, seul")
    func keepsAStickerWhoseDuoRoleIsUnknown() throws {
        let future = "{\"id\":\"animes.trio-x\",\"f\":\"meeshy-animes\",\"t\":\"Trio\",\"m\":\"joie\",\"c\":\"duo\",\"u\":{\"key\":\"trio\",\"role\":\"c\"},\"r\":\"svg\"}"
        let core = try #require(StickerCatalogueCore(data: Self.core(future)))

        #expect(core.stickers.map(\.id) == ["animes.trio-x"])
        #expect(core.stickers[0].duo == nil)
        #expect(core.stickers[0].keywords.isEmpty)
    }

    @Test("le moment où un sticker est juste se lit sous `q` (#23125)")
    func readsTheMomentFace() throws {
        let mardi = "{\"id\":\"calendrier.jour-mardi\",\"f\":\"meeshy-calendrier\",\"t\":\"Mardi\",\"m\":\"defi\",\"c\":\"jour\",\"d\":\"date\",\"q\":{\"jour\":2},\"r\":\"svg\"}"
        let noel = "{\"id\":\"meteo-fetes.evenement-noel\",\"f\":\"meeshy-meteo-fetes\",\"t\":\"Joyeux Noël\",\"m\":\"fete\",\"c\":\"evenement\",\"q\":{\"fete\":\"12-25\"},\"r\":\"svg\"}"
        let core = try #require(StickerCatalogueCore(data: Self.core([mardi, noel, Self.tkt].joined(separator: ","))))

        #expect(core.stickers.map(\.moment) == [.jour(2), .fete("12-25"), nil])
    }

    @Test("une face de moment illisible laisse le sticker dans le catalogue, sans moment")
    func keepsAStickerWhoseMomentIsUnreadable() throws {
        let faces = ["{\"lune\":\"pleine\"}", "{\"jour\":9}", "{\"jour\":2,\"mois\":12}", "\"mardi\""]
        let entries = faces.enumerated().map { index, face in
            "{\"id\":\"calendrier.x\(index)\",\"f\":\"meeshy-calendrier\",\"t\":\"?\",\"m\":\"defi\",\"c\":\"jour\",\"q\":\(face),\"r\":\"svg\"}"
        }
        let core = try #require(StickerCatalogueCore(data: Self.core(entries.joined(separator: ","))))

        #expect(core.stickers.map(\.id) == ["calendrier.x0", "calendrier.x1", "calendrier.x2", "calendrier.x3"])
        #expect(core.stickers.allSatisfy { $0.moment == nil })
    }

    @Test("une version inconnue ou un fichier illisible ne rend rien")
    func refusesWhatItCannotRead() {
        #expect(StickerCatalogueCore(data: Self.core(Self.tkt, version: 2)) == nil)
        #expect(StickerCatalogueCore(data: Data("<html>503</html>".utf8)) == nil)
        #expect(StickerCatalogueCore(data: Data("{\"version\":1}".utf8)) == nil)
    }

    // MARK: - Le document d'une langue

    @Test("le document d'une langue traduit le titre et les mots-clés ; le français lit le catalogue lui-même")
    func translatesThroughTheLanguageDocument() throws {
        let core = try #require(StickerCatalogueCore(data: Self.core(Self.tkt)))
        let english = try #require(StickerCatalogueLanguageDocument(data: Data("""
        {"lang":"en","moods":{"cool":{"label":"Chill","words":["no worries"]}},"categories":{"jeune":"Youth"},
         "packs":{"meeshy-fait-main":{"name":"Handmade","description":"Tags."}},
         "titles":{"fait-main.jeune-tkt":"no worries"},"keywords":{"t'inquiète":["don't worry","no stress"]}}
        """.utf8)))
        let french = try #require(StickerCatalogueLanguageDocument(data: Data("{\"lang\":\"fr\"}".utf8)))
        let tkt = core.stickers[0]

        #expect(english.title(of: tkt) == "no worries")
        #expect(english.keywords(of: tkt) == ["don't worry", "no stress"])
        #expect(english.moods["cool"]?.label == "Chill")
        #expect(english.packs["meeshy-fait-main"]?.name == "Handmade")
        #expect(french.title(of: tkt) == "TKT")
        #expect(french.keywords(of: tkt) == ["t'inquiète", "tkt"])
        #expect(french.titles.isEmpty)
    }

    @Test("un titre non traduit retombe sur le titre français")
    func fallsBackToTheFrenchTitle() throws {
        let core = try #require(StickerCatalogueCore(data: Self.core(Self.tkt)))
        let spanish = StickerCatalogueLanguageDocument(lang: "es")

        #expect(spanish.title(of: core.stickers[0]) == "TKT")
        #expect(spanish.keywords(of: core.stickers[0]).isEmpty)
    }

    // MARK: - Les langues et les packs

    @Test("un lecteur indexe sa langue, puis le français et l'anglais, sans doublon")
    func indexesTheReaderLanguageFirst() {
        #expect(StickerCatalogueLanguages.indexed(for: "es") == ["es", "fr", "en"])
        #expect(StickerCatalogueLanguages.indexed(for: "fr") == ["fr", "en"])
        #expect(StickerCatalogueLanguages.indexed(for: "en-GB") == ["en", "fr"])
        #expect(StickerCatalogueLanguages.indexed(for: "pt_BR") == ["pt", "fr", "en"])
        #expect(StickerCatalogueLanguages.indexed(for: "ja") == ["en", "fr"])
        #expect(StickerCatalogueLanguages.indexed(for: "") == ["en", "fr"])
    }

    @Test("les packs se présentent dans l'ordre connu, puis ceux que le catalogue a gagnés ; un pack sans sticker n'a pas de puce")
    func offersPacksInOrder() throws {
        let nouveau = "{\"id\":\"neon.salut\",\"f\":\"meeshy-neon\",\"t\":\"Salut\",\"m\":\"salut\",\"c\":\"bonjour\",\"r\":\"svg\"}"
        let archive = "{\"id\":\"v1.coeur\",\"f\":\"meeshy-v1\",\"t\":\"Cœur\",\"m\":\"amour\",\"c\":\"amour\",\"r\":\"svg\"}"
        let core = try #require(StickerCatalogueCore(data: Self.core([nouveau, archive, Self.tkt, Self.calin].joined(separator: ","))))

        let packs = StickerCataloguePack.offered(for: core.stickers)

        #expect(packs.map(\.slug) == ["meeshy-animes", "meeshy-fait-main", "meeshy-v1", "meeshy-neon"])
        #expect(packs.map(\.stage) == [.stable, .stable, .archive, .stable])
    }

    // MARK: - L'index

    @Test("l'index retrouve une entrée par son identifiant et par le gabarit d'un message")
    func findsAnEntryByTemplate() throws {
        let core = try #require(StickerCatalogueCore(data: Self.core([Self.tkt, Self.coucou].joined(separator: ","))))
        let index = StickerSearchIndex(core: core, documents: [StickerCatalogueLanguageDocument(lang: "fr")])

        #expect(index.entry(id: "fait-main.jeune-tkt")?.title == "TKT")
        #expect(index.entry(templateId: "cat.fait-main.jeune-tkt")?.id == "fait-main.jeune-tkt")
        #expect(index.entry(templateId: "mee.mee-coucou")?.id == "mee.mee-coucou")
        #expect(index.entry(templateId: "cat.nulle-part.rien") == nil)
        #expect(index.entry(templateId: "pack.autre.chose") == nil)
        #expect(index.entry(templateId: nil) == nil)
    }

    @Test("l'index garde les humeurs dans l'ordre où le catalogue les range")
    func keepsMoodsInCatalogueOrder() throws {
        let core = try #require(StickerCatalogueCore(data: Self.core([Self.tkt, Self.coucou].joined(separator: ","))))
        let index = StickerSearchIndex(core: core, documents: [StickerCatalogueLanguageDocument(lang: "fr")])

        #expect(index.moods == ["joie", "salut"])
    }
}

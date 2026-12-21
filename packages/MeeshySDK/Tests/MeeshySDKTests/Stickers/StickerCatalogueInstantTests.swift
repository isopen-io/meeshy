import Foundation
import Testing
@testable import MeeshySDK

@Suite("Les Instants du catalogue écrivent leur donnée dans leur style — miroir de sticker-catalogue-instants (#23591)")
struct StickerCatalogueInstantTests {

    private static func line(
        slot: String? = "ligne.1",
        datum: String = "texte",
        text: String = "RÉVEIL",
        part: String = "null",
        up: Bool = false,
        size: Double = 15,
        width: Double = 50
    ) -> String {
        """
        {"slot":\(slot.map { "\"\($0)\"" } ?? "null"),"datum":"\(datum)","text":"\(text)","part":\(part),"up":\(up),\
        "font":"quicksand-700","size":\(size),"x":120,"y":60,"w":\(width),"ls":0,"m":[1,0,0,1,0,0],\
        "layers":[{"fill":"#1c1941","stroke":null,"sw":0,"opacity":1}],"pd":"00000000"}
        """
    }

    private static func index(items: String, version: Int = 1, fonts: String? = nil) -> StickerCatalogueInstantIndex? {
        let fonts = fonts ?? #"{"quicksand-700":{"file":"fonts/quicksand.ttf","weight":700}}"#
        return StickerCatalogueInstantIndex(data: Data("""
        {"v":\(version),"box":240,"fonts":\(fonts),"items":\(items)}
        """.utf8))
    }

    private static let flipItems = """
    {"instants.flip":{"src":"00000000","freeze":[],"lines":[\
    \(line(datum: "heure", text: "12", part: #"{"separator":":","index":0}"#)),\
    \(line(datum: "heure", text: "00", part: #"{"separator":":","index":1}"#)),\
    \(line(slot: nil, text: "FLIP"))]}}
    """

    private static func flip() throws -> StickerCatalogueInstant {
        let index = try #require(Self.index(items: flipItems))
        return try #require(index.instant(forTemplateId: "cat.instants.flip"))
    }

    private static func single(_ line: String) throws -> StickerCatalogueInstantLine {
        let index = try #require(Self.index(items: #"{"a.b":{"src":"0","freeze":[],"lines":["# + line + "]}}"))
        return try #require(index.instant(forTemplateId: "cat.a.b")?.lines.first)
    }

    @Test("les constantes sont celles de packages/shared")
    func constants() {
        #expect(StickerCatalogueInstant.path == "/stickers/catalogue/instants-lignes.json")
        #expect(StickerCatalogueInstant.supportedVersion == 1)
        #expect(StickerCatalogueInstant.linePrefix == "ligne.")
        #expect(StickerCatalogueInstant.minScale == 0.55)
        #expect(StickerCatalogueInstant.slack == 1.15)
    }

    @Test("ses emplacements sont ceux de ses lignes, les volets d'une heure n'en font qu'un")
    func slotsJoinTheirParts() throws {
        #expect(try Self.flip().slots == [StickerCatalogueInstantSlot(slot: "ligne.1", datum: "heure", text: "12:00")])
    }

    @Test("une ligne écrit la valeur saisie, ou le texte du dessin quand rien n'est saisi")
    func lineWritesTheTypedValue() throws {
        let line = try Self.single(Self.line())
        #expect(line.shown(in: ["ligne.1": "DEBOUT"]) == "DEBOUT")
        #expect(line.shown(in: [:]) == "RÉVEIL")
        #expect(line.shown(in: ["ligne.1": "   "]) == "RÉVEIL")
    }

    @Test("un volet écrit SA partie de la valeur")
    func partWritesItsPiece() throws {
        let lines = try Self.flip().lines
        #expect(lines[0].shown(in: ["ligne.1": "07:45"]) == "07")
        #expect(lines[1].shown(in: ["ligne.1": "07:45"]) == "45")
        #expect(lines[1].shown(in: ["ligne.1": "7"]) == "00")
    }

    @Test("une ligne écrite en capitales écrit la valeur saisie en capitales")
    func upperLineUppercases() throws {
        let line = try Self.single(Self.line(text: "RÉVISIONS", up: true))
        #expect(line.shown(in: ["ligne.1": "contrôle de maths"]) == "CONTRÔLE DE MATHS")
    }

    @Test("une ligne fixe garde son texte")
    func fixedLineKeepsItsText() throws {
        #expect(try Self.flip().lines[2].shown(in: ["ligne.1": "x"]) == "FLIP")
    }

    @Test("une valeur trop longue se coupe à quarante signes, points de suspension compris")
    func longValueIsClipped() throws {
        let line = try Self.single(Self.line())
        let shown = line.shown(in: ["ligne.1": String(repeating: "a", count: 60)])
        #expect(shown.unicodeScalars.count == StickerVivant.maxLength)
        #expect(shown.hasSuffix("…"))
    }

    @Test("la taille d'origine tient tant que la valeur a la place, puis rétrécit sans passer sous son plancher")
    func fittedSize() throws {
        let line = try Self.single(Self.line(size: 60, width: 100))
        #expect(line.fittedSize(natural: 110) == 60)
        #expect(abs(line.fittedSize(natural: 150) - 46) < 1e-9)
        #expect(abs(line.fittedSize(natural: 10_000) - 60 * StickerCatalogueInstant.minScale) < 1e-9)
    }

    @Test("un message n'écrit un Instant que s'il porte une valeur pour un de ses emplacements")
    func isWrittenBySlots() throws {
        let flip = try Self.flip()
        #expect(flip.isWritten(by: ["ligne.1": "07:45"]))
        #expect(!flip.isWritten(by: [:]))
        #expect(!flip.isWritten(by: ["ligne.1": " ", "top": "x"]))
    }

    @Test("un message se réécrit s'il porte une ligne ou s'il est parti en direct, jamais sur une plaque héritée")
    func writesOnlyLinesOrLive() {
        #expect(StickerCatalogueInstant.writes(["ligne.2": "On y va"]))
        #expect(StickerCatalogueInstant.writes(["vivant": "heure", "fuseau": "Europe/Paris"]))
        #expect(!StickerCatalogueInstant.writes([:]))
        #expect(!StickerCatalogueInstant.writes(["ligne.1": "  "]))
        #expect(!StickerCatalogueInstant.writes([StickerInstantPlate.value: "07:30", "vivant": "heure"]))
    }

    @Test("une valeur saisie part dans le PREMIER emplacement de sa donnée, et seulement s'il change le dessin")
    func sentSlotsFillTheFirstSlotOfTheirDatum() throws {
        let items = """
        {"a.b":{"src":"0","freeze":[],"lines":[\(Self.line(slot: "ligne.1", datum: "heure", text: "07:30")),\
        \(Self.line(slot: "ligne.2", datum: "texte", text: "DEBOUT")),\(Self.line(slot: "ligne.3", datum: "texte", text: "VITE"))]}}
        """
        let instant = try #require(Self.index(items: items)?.instant(forTemplateId: "cat.a.b"))
        #expect(instant.sentSlots(typed: [.texte: "  On y va  ", .heure: "07:30", .lieu: "Paris"]) == ["ligne.2": "On y va"])
        #expect(instant.sentSlots(typed: [:]).isEmpty)
        #expect(instant.livable == .heure)
    }

    @Test("parti en direct, l'heure porte le marqueur et le fuseau, et le lecteur la réécrit")
    func liveHourIsRewritten() throws {
        let instant = try Self.flip()
        let sent = instant.sentSlots(typed: [.heure: "18:42"], live: StickerLive(datum: .heure, timeZoneID: "Europe/Paris"))
        #expect(sent == ["ligne.1": "18:42", StickerLive.slot: "heure", StickerLive.timeZoneSlot: "Europe/Paris"])
        #expect(instant.shownSlots(sent, liveText: "19:05")["ligne.1"] == "19:05")
        #expect(instant.shownSlots(sent, liveText: nil)["ligne.1"] == "18:42")
    }

    @Test("parti en direct, chaque donnée de l'horloge que le dessin écrit se réécrit dans son emplacement (#23810)")
    func liveClockDataAreRewritten() throws {
        let items = """
        {"a.saison":{"src":"0","freeze":[],"lines":[\(Self.line(slot: "ligne.1", datum: "saison", text: "HIVER")),\
        \(Self.line(slot: "ligne.2", datum: "date", text: "21 DÉC.")),\(Self.line(slot: "ligne.3", datum: "texte", text: "BRR"))]}}
        """
        let instant = try #require(Self.index(items: items)?.instant(forTemplateId: "cat.a.saison"))
        #expect(instant.livable == .date)
        #expect(instant.refreshed == [.saison, .date])
        let sent = instant.sentSlots(typed: [.date: "13 déc."], live: StickerLive(datum: .date, timeZoneID: "Australia/Sydney"))
        #expect(sent == ["ligne.2": "13 déc.", StickerLive.slot: "date", StickerLive.timeZoneSlot: "Australia/Sydney"])
        let shown = instant.shownSlots(sent, liveTexts: [.saison: "Été", .date: "14 déc.", .lieu: "Ici"])
        #expect(shown["ligne.1"] == "Été")
        #expect(shown["ligne.2"] == "14 déc.")
        #expect(shown["ligne.3"] == nil)
    }

    @Test("une version inconnue retire tout l'index")
    func unknownVersionIsRefused() {
        #expect(Self.index(items: Self.flipItems, version: 2) == nil)
    }

    @Test("un dessin illisible, ou qui cite une police absente, est retiré seul")
    func lossyPerItem() throws {
        let items = """
        {"instants.flip":\(Self.flipItems.dropFirst(#"{"instants.flip":"#.count).dropLast()),\
        "a.casse":{"src":"0","lines":[{"slot":"ligne.1"}]},\
        "a.police":{"src":"0","freeze":[],"lines":[\(Self.line().replacingOccurrences(of: "quicksand-700", with: "inconnue"))]}}
        """
        let index = try #require(Self.index(items: items))
        #expect(index.count == 1)
        #expect(index.instant(forTemplateId: "cat.instants.flip") != nil)
        #expect(index.instant(forTemplateId: "cat.a.casse") == nil)
        #expect(index.instant(forTemplateId: "cat.a.police") == nil)
    }

    @Test("une police ne se sert que depuis le dossier des polices, sous un nom simple")
    func fontPathIsConfined() {
        #expect(StickerCatalogueInstantFont(file: "fonts/quicksand.ttf", weight: 700).path == "/stickers/catalogue/fonts/quicksand.ttf")
        #expect(StickerCatalogueInstantFont(file: "fonts/../secret.ttf", weight: nil).path == nil)
        #expect(StickerCatalogueInstantFont(file: "quicksand.ttf", weight: nil).path == nil)
        #expect(StickerCatalogueInstantFont(file: "fonts/Quicksand.otf", weight: nil).path == nil)
    }

    @Test("les films sans donnée vivent sur leur propre étagère, à côté de ceux du catalogue")
    func instantFilmsHaveTheirShelf() throws {
        let index = try #require(StickerFilmIndex(data: Data("""
        {"version":1,"fps":30,"films":{"instants":{"flip":["a1b2c3d4",0,"0123456789abcdef"]}}}
        """.utf8), shelf: .instants))
        let template = try #require(StickerCatalogueTemplate(templateId: "cat.instants.flip"))
        let film = try #require(index.film(for: template))
        #expect(film.path == "/stickers/catalogue/films-instants/instants/flip.lottie?v=0123456789abcdef")
        #expect(StickerFilmShelf.instants.indexPath == "/stickers/catalogue/films-instants.json")
        #expect(StickerFilmShelf.catalogue.indexPath == StickerFilmIndex.path)
    }
}

@Suite("Le magasin des Instants du catalogue (#23591)")
struct StickerCatalogueInstantStoreTests {

    private actor Fetcher: StickerCatalogueInstantFetching {
        private let served: [String: Data]
        private(set) var callCount = 0

        init(_ served: [String: Data]) { self.served = served }

        func fetch(_ path: String) async throws -> Data {
            callCount += 1
            guard let data = served[path] else { throw URLError(.badServerResponse) }
            return data
        }
    }

    private static let indexData = Data("""
    {"v":1,"box":240,"fonts":{"quicksand-700":{"file":"fonts/quicksand.ttf","weight":700}},"items":{"instants.reveil":{"src":"0","freeze":[],"lines":[\
    {"slot":"ligne.1","datum":"heure","text":"07:30","part":null,"up":false,"font":"quicksand-700","size":20,"x":120,"y":100,"w":60,"ls":0,\
    "m":[1,0,0,1,0,0],"layers":[{"fill":"#000000","stroke":null,"sw":0,"opacity":1}],"pd":"00000000"}]}}}
    """.utf8)

    private static func directory() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("instants-\(UUID().uuidString)", isDirectory: true)
    }

    @Test("l'index se télécharge une fois, puis se sert de la mémoire et du disque")
    func indexIsKept() async throws {
        let directory = Self.directory()
        let fetcher = Fetcher([StickerCatalogueInstant.path: Self.indexData])
        let store = StickerCatalogueInstantStore(directory: directory, fetcher: fetcher)
        let first = try #require(await store.instantIndex())
        _ = await store.instantIndex()
        #expect(first.instant(forTemplateId: "cat.instants.reveil") != nil)
        #expect(await fetcher.callCount == 1)

        let reopened = StickerCatalogueInstantStore(directory: directory, fetcher: Fetcher([:]))
        #expect(await reopened.instantIndex() == first)
    }

    @Test("une police se télécharge une fois et se garde sous son nom")
    func fontIsKept() async throws {
        let directory = Self.directory()
        let bytes = Data([0, 1, 0, 0, 42])
        let fetcher = Fetcher(["/stickers/catalogue/fonts/quicksand.ttf": bytes])
        let store = StickerCatalogueInstantStore(directory: directory, fetcher: fetcher)
        let font = StickerCatalogueInstantFont(file: "fonts/quicksand.ttf", weight: 700)
        #expect(await store.fontData(font) == bytes)
        #expect(await store.fontData(font) == bytes)
        #expect(await fetcher.callCount == 1)
    }

    @Test("un échec ne se retente pas avant le plancher")
    func failureWaitsForTheFloor() async {
        let fetcher = Fetcher([:])
        let moment = Date(timeIntervalSince1970: 1_797_000_000)
        let store = StickerCatalogueInstantStore(directory: Self.directory(), fetcher: fetcher, now: { moment })
        let first = await store.instantIndex()
        let second = await store.instantIndex()
        let calls = await fetcher.callCount
        #expect(first == nil)
        #expect(second == nil)
        #expect(calls == 1, "\(calls) requêtes pour deux demandes dans le plancher")
    }
}

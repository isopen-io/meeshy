import Foundation
import Testing
@testable import MeeshySDK

@Suite("Une heure s'écrit dans la forme de son dessin — miroir de catalogueInstantTimeTokens (#23607)")
struct StickerCatalogueInstantFormTests {

    private static func line(template: String, upper: Bool = false) -> String {
        """
        {"slot":"ligne.1","datum":"heure","text":"16","up":\(upper),"font":"f","size":20,"x":0,"y":0,"w":40,\
        "m":[1,0,0,1,0,0],"layers":[],"pd":"00000000","form":{"template":"\(template)","value":"16:30"}}
        """
    }

    private static func index(_ lines: String...) throws -> StickerCatalogueInstant {
        let json = """
        {"v":1,"box":240,"fonts":{"f":{"file":"fonts/f.ttf","weight":700}},"items":{"fait-main.heure-postit-21":{"src":"0","freeze":[],"lines":[\(lines.joined(separator: ","))]}}}
        """
        let index = try #require(StickerCatalogueInstantIndex(data: Data(json.utf8)))
        return try #require(index.instant(forTemplateId: "cat.fait-main.heure-postit-21"))
    }

    private static func words(_ value: String) -> String? {
        StickerCatalogueInstantForm(template: "{Heure} {heures} {minutes}", value: "00:00").text(for: value)
    }

    @Test("les quarts, la demie, l'heure pile, midi et minuit se disent comme on les dit")
    func spokenTimes() {
        #expect(Self.words("18:45") == "Dix-neuf heures moins le quart")
        #expect(Self.words("07:15") == "Sept heures et quart")
        #expect(Self.words("00:00") == "Minuit pile")
        #expect(Self.words("21:30") == "Vingt et une heures et demie")
        #expect(Self.words("12:30") == "Midi et demi")
        #expect(Self.words("23:45") == "Minuit moins le quart")
    }

    @Test("les minutes et les heures en lettres sont au féminin")
    func feminineNumbers() {
        #expect(Self.words("19:53") == "Dix-neuf heures cinquante-trois")
        #expect(Self.words("01:21") == "Une heure vingt et une")
        #expect(Self.words("09:05") == "Neuf heures cinq")
    }

    @Test("une phrase garde ses mots et reçoit l'heure en chiffres, même saisie sur 12 heures")
    func phraseTemplates() throws {
        let instant = try Self.index(Self.line(template: "Déjà {hh}"))
        let line = try #require(instant.lines.first)
        #expect(line.shown(in: ["ligne.1": "7:05 PM"]) == "Déjà 19")
        #expect(line.shown(in: ["ligne.1": "2:13"]) == "Déjà 02")
        #expect(line.shown(in: ["ligne.1": "bientôt"]) == "16")
        #expect(line.shown(in: [:]) == "16")
    }

    @Test("deux lignes en forme partagent un emplacement dont la valeur est l'heure du dessin")
    func slotCarriesTheDrawnTime() throws {
        let instant = try Self.index(Self.line(template: "Il est {h}"), Self.line(template: "h{mm}!", upper: true))
        #expect(instant.slots == [StickerCatalogueInstantSlot(slot: "ligne.1", datum: "heure", text: "16:30")])
        #expect(instant.lines.map { $0.shown(in: ["ligne.1": "19h05"]) } == ["Il est 19", "H05!"])
    }
}

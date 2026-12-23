import Foundation
import Testing
@testable import MeeshySDK

/// #26048 — le résumé et le détail d'un pack d'apparence servent `strings` : par langue, l'adresse du
/// fichier `<sha16>.json` qui nomme ses modèles. Additif et tolérant : un ancien serveur ne le sert pas,
/// et une langue illisible tombe seule.
@Suite("ShopPack — les chaînes servies d'un pack")
struct ShopPackStringsTests {

    private static let frSha = "e9f1556f0b9fbd1a" + String(repeating: "0", count: 48)
    private static let enSha = "ea5229890b951bc4" + String(repeating: "1", count: 48)

    private static func ref(_ sha: String) -> String {
        #"{"src":"\#(sha.prefix(16)).json","bytes":120,"sha256":"\#(sha)"}"#
    }

    private func decode(_ json: String) throws -> ShopPack {
        try JSONDecoder().decode(ShopPack.self, from: Data(json.utf8))
    }

    @Test("chaque langue désigne son fichier de noms")
    func decodesTheNamesFileOfEachLanguage() throws {
        let pack = try decode(#"{"slug":"nous-deux","strings":{"fr":\#(Self.ref(Self.frSha)),"en":\#(Self.ref(Self.enSha))}}"#)

        #expect(pack.strings.count == 2)
        #expect(pack.strings["fr"]?.src == "e9f1556f0b9fbd1a.json")
        #expect(pack.strings["en"]?.sha256 == Self.enSha)
    }

    @Test("un ancien serveur ne sert rien, une forme illisible ne fait pas tomber le pack")
    func toleratesAbsenceAndGarbage() throws {
        #expect(try decode(#"{"slug":"nous-deux"}"#).strings.isEmpty)
        #expect(try decode(#"{"slug":"nous-deux","strings":"x"}"#).strings.isEmpty)
        #expect(try decode(#"{"slug":"nous-deux","strings":null}"#).strings.isEmpty)
    }

    @Test("une langue illisible tombe seule")
    func anUnreadableLanguageDropsAlone() throws {
        let pack = try decode(#"""
        {"slug":"nous-deux","strings":{"fr":\#(Self.ref(Self.frSha)),"en":{"src":"../../etc/passwd","bytes":1,"sha256":"x"},"es":3}}
        """#)

        #expect(Array(pack.strings.keys) == ["fr"])
    }

    @Test("l'instantané garde les chaînes")
    func theSnapshotKeepsTheStrings() throws {
        let pack = try decode(#"{"slug":"nous-deux","strings":{"fr":\#(Self.ref(Self.frSha))}}"#)

        let reread = try JSONDecoder().decode(ShopPack.self, from: JSONEncoder().encode(pack))

        #expect(reread == pack)
        #expect(reread.strings["fr"]?.src == "e9f1556f0b9fbd1a.json")
    }
}

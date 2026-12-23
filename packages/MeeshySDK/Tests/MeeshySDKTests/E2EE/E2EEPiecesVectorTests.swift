import Foundation
import Testing
@testable import MeeshyE2EE
@testable import MeeshySDK

/// **Les pièces jointes (#10789) et le lieu fixe (#12526) scellés** : `attachments.vectors.json` et
/// `location.vectors.json` de `packages/shared/fixtures/e2ee-content`, lus par chemin relatif. Le contenu reste en
/// version 1 ; `text` est le repli d'un lecteur antérieur, `caption` ce que l'auteur a écrit.
@Suite("Vecteurs des pièces et du lieu scellés dans le contenu chiffré")
struct E2EEPiecesVectorTests {
    static let files = ["attachments.vectors.json", "location.vectors.json"]

    private func entries(_ key: String, of name: String) throws -> [[String: Any]] {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        url.appendPathComponent("packages/shared/fixtures/e2ee-content/\(name)")
        let object = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let list = try #require(object[key] as? [[String: Any]])
        #expect(!list.isEmpty, "\(key) vide : le banc ne mesurerait rien")
        return list
    }

    private func content(_ object: Any?) throws -> E2EEContent {
        try JSONDecoder().decode(E2EEContent.self, from: JSONSerialization.data(withJSONObject: try #require(object)))
    }

    private func bytes(_ base64: Any?) throws -> Data {
        try #require((base64 as? String).flatMap { Data(base64Encoded: $0) })
    }

    @Test(arguments: files)
    func eachCase_encodesToItsCanonicalBytes_andReadsBackIdentical(_ file: String) throws {
        for entry in try entries("cases", of: file) {
            let name = entry["name"] as? String ?? "?"
            let content = try content(entry["object"])
            #expect(content.attachments != nil || content.location != nil, "le cas \(name) tombe à la lecture")

            let encoded = try content.encoded()
            #expect(encoded == (try bytes(entry["canonicalBase64"])), "encodage : \(name) — \(String(decoding: encoded, as: UTF8.self))")
            let padded = try bytes((entry["padded"] as? [String: Any])?["base64"])
            #expect(try E2EEContent.decoded(from: padded) == content, "aller-retour rempli : \(name)")
        }
    }

    @Test(arguments: files)
    func eachCase_showsTheCaption_andKeepsTheFallbackForOlderReaders(_ file: String) throws {
        for entry in try entries("cases", of: file) {
            let object = try #require(entry["object"] as? [String: Any])
            let content = try content(object)
            #expect(content.text == object["caption"] as? String)
            #expect(content.fallbackText == object["text"] as? String)
        }
    }

    @Test(arguments: files)
    func eachReading_dropsWhatItCannotRead_andKeepsTheMessage(_ file: String) throws {
        for entry in try entries("readings", of: file) {
            let read = try E2EEContent.decoded(from: bytes(entry["plaintextBase64"]))
            #expect(read == (try content(entry["expected"])), "lecture tolérante : \(entry["name"] as? String ?? "?")")
        }
    }

    @Test(arguments: files)
    func eachRefusal_isNeverWrittenAsGiven(_ file: String) throws {
        for entry in try entries("refusals", of: file) {
            let given = try #require(entry["object"] as? [String: Any])
            guard let written = try? content(given).encoded(),
                  let object = try JSONSerialization.jsonObject(with: written) as? [String: Any] else { continue }
            #expect(!NSDictionary(dictionary: object).isEqual(to: given), "écrit hors contrat : \(entry["name"] as? String ?? "?")")
        }
    }

    // MARK: - Le lieu

    @Test func aPlace_becomesTheSealedPlace_withoutItsServerIdentifier() throws {
        let sealed = try #require(E2EESealedPlace(SharedPlace(latitude: 48.85837, longitude: 2.294481, name: " Tour Eiffel ", address: "", id: "srv")))
        #expect(sealed.place == SharedPlace(latitude: 48.85837, longitude: 2.294481, name: "Tour Eiffel"))
        #expect(sealed.fallbackText == "📍 Tour Eiffel (48.85837, 2.29448)")
    }

    @Test func aLivePosition_orImpossibleCoordinates_areNotAFixedPlace() {
        let live = SharedPlaceLive(durationMinutes: 60)
        #expect(E2EESealedPlace(SharedPlace(latitude: 1, longitude: 2, live: live)) == nil)
        #expect(E2EESealedPlace(SharedPlace(latitude: 91, longitude: 2)) == nil)
        #expect(E2EESealedPlace(SharedPlace(latitude: .nan, longitude: 2)) == nil)
    }

    @Test func aNameTooLong_isCut_neverRefused() throws {
        let sealed = try #require(E2EESealedPlace(SharedPlace(latitude: 1, longitude: 2, name: String(repeating: "é", count: 300))))
        #expect(sealed.name?.utf16.count == E2EESealedPlace.textMaxLength)
    }
}

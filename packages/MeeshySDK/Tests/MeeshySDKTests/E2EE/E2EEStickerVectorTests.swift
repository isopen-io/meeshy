import Foundation
import Testing
@testable import MeeshyE2EE
@testable import MeeshySDK

/// **Le sticker scellé (#23431)** : `packages/shared/fixtures/e2ee-content/sticker.vectors.json`, lu par
/// chemin relatif comme les vecteurs du contenu. Le JSON canonique trie aussi les clés du sticker et de ses
/// zones ; la lecture est TOLÉRANTE (un sticker qu'on ne sait pas lire tombe, le message reste) ; l'encodeur
/// n'écrit jamais ce qu'un lecteur ferait tomber.
@Suite("Vecteurs du sticker scellé dans le contenu chiffré")
struct E2EEStickerVectorTests {

    private static let vectors: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("packages/shared/fixtures/e2ee-content/sticker.vectors.json")
    }()

    private func file() throws -> [String: Any] {
        let object = try JSONSerialization.jsonObject(with: Data(contentsOf: Self.vectors))
        return try #require(object as? [String: Any])
    }

    private func entries(_ key: String) throws -> [[String: Any]] {
        let list = try #require(try file()[key] as? [[String: Any]])
        #expect(!list.isEmpty, "\(key) vide : le banc ne mesurerait rien")
        return list
    }

    private func json(_ object: Any?) throws -> Data {
        try JSONSerialization.data(withJSONObject: try #require(object))
    }

    private func bytes(_ base64: Any?) throws -> Data {
        try #require((base64 as? String).flatMap { Data(base64Encoded: $0) })
    }

    /// Le JSON comparé sans l'ordre des clés.
    private func sameJSON(_ lhs: Data, _ rhs: Data) throws -> Bool {
        let left = try JSONSerialization.jsonObject(with: lhs) as? NSDictionary
        let right = try JSONSerialization.jsonObject(with: rhs) as? NSDictionary
        return left == right
    }

    /// Ce que le coffre des clairs écrit (`E2EEPlaintextRecords` : un `JSONEncoder` nu), qui ne refuse rien.
    private func stored(_ content: E2EEContent) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return try encoder.encode(content)
    }

    @Test func aStickerWithoutFallbackText_isStoredWhenReceived_butRefusedWhenSent() throws {
        let received = Data(#"{"conversationId":"c1","sentAt":1,"sticker":{"key":"1f600","kind":"emoji"},"v":1}"#.utf8)
        let content = try E2EEContent.decoded(from: received)

        #expect(content.sticker != nil)
        #expect(throws: Never.self) { try stored(content) }
        #expect(throws: E2EEContentError.stickerWithoutFallbackText) { try content.encoded() }
    }

    @Test func theFileDeclaresTheSealableKinds() throws {
        let contract = try file()
        #expect(contract["contract"] as? String == "meeshy-e2ee-content-sticker")
        #expect(contract["sealableKinds"] as? [String] == ["pack", "emoji", "provider"])
    }

    @Test func eachCase_encodesToItsCanonicalBytes_andReadsBackIdentical() throws {
        for entry in try entries("cases") {
            let name = entry["name"] as? String ?? "?"
            let content = try JSONDecoder().decode(E2EEContent.self, from: json(entry["object"]))
            #expect(content.sticker != nil, "le sticker du cas \(name) tombe à la lecture")

            let encoded = try content.encoded()
            #expect(encoded == (try bytes(entry["canonicalBase64"])), "encodage : \(name) — \(String(decoding: encoded, as: UTF8.self))")

            let padded = try bytes((entry["padded"] as? [String: Any])?["base64"])
            #expect(try E2EEContent.decoded(from: padded) == content, "aller-retour rempli : \(name)")
        }
    }

    @Test func eachCase_withoutTheStickerKeys_isWhatAnOlderReaderAdmits() throws {
        for entry in try entries("cases") {
            let name = entry["name"] as? String ?? "?"
            let read = try E2EEContent.decoded(from: bytes((entry["padded"] as? [String: Any])?["base64"]))
            let legacy = try JSONDecoder().decode(E2EEContent.self, from: json(entry["legacyExpected"]))
            #expect(legacy.sticker == nil && legacy.stickerRevision == nil)
            #expect(read.text == legacy.text && read.sentAt == legacy.sentAt && read.conversationId == legacy.conversationId,
                    "repli d'un ancien lecteur : \(name)")
        }
    }

    @Test func eachReading_dropsWhatItCannotRead_andKeepsTheMessage() throws {
        for entry in try entries("readings") {
            let name = entry["name"] as? String ?? "?"
            let read = try E2EEContent.decoded(from: bytes(entry["plaintextBase64"]))
            let expected = try JSONDecoder().decode(E2EEContent.self, from: json(entry["expected"]))
            #expect(read == expected, "lecture tolérante : \(name)")
            #expect(try sameJSON(stored(read), json(entry["expected"])), "le contenu lu est exactement l'attendu : \(name)")
        }
    }

    @Test func eachRefusal_isNeverWrittenAsGiven() throws {
        for entry in try entries("refusals") {
            let name = entry["name"] as? String ?? "?"
            let given = try json(entry["object"])
            guard let written = try? JSONDecoder().decode(E2EEContent.self, from: given).encoded() else { continue }
            #expect(!(try sameJSON(written, given)), "l'encodeur a écrit un sticker hors contrat : \(name)")
        }
    }

    @Test func aStickerThatTheReaderWouldDrop_isNotSealable() throws {
        let user = try #require(UserStickerRef(id: "0123456789abcdef0123456789abcdef", alt: "x"))
        let pack = try #require(PackStickerRef(pack: "mee", rev: 3, key: "mee-coucou", alt: "👋"))
        let revision = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"

        #expect(!E2EEContent.isSealable(.user(user), revision: nil))
        #expect(!E2EEContent.isSealable(.pack(pack), revision: nil))
        #expect(!E2EEContent.isSealable(.pack(pack), revision: revision.uppercased()))
        #expect(E2EEContent.isSealable(.pack(pack), revision: revision))
    }
}

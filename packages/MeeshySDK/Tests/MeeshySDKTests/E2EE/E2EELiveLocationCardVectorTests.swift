import Foundation
import Testing
@testable import MeeshyE2EE
@testable import MeeshySDK

/// **La carte d'une position en direct, scellée dans le contenu (#24660)** :
/// `packages/shared/fixtures/e2ee-content/live-location-card.vectors.json`, lu par chemin relatif. La carte ne porte
/// aucune coordonnée ; sa lecture est TOLÉRANTE (une carte hors contrat tombe, le message se lit par son texte) ;
/// l'encodeur n'écrit jamais une carte qu'un lecteur ferait tomber, ni une carte sans texte de repli.
@Suite("Vecteurs de la carte de position en direct dans le contenu chiffré")
struct E2EELiveLocationCardVectorTests {

    private static let vectors: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("packages/shared/fixtures/e2ee-content/live-location-card.vectors.json")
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

    private func sameJSON(_ lhs: Data, _ rhs: Data) throws -> Bool {
        let left = try JSONSerialization.jsonObject(with: lhs) as? NSDictionary
        let right = try JSONSerialization.jsonObject(with: rhs) as? NSDictionary
        return left == right
    }

    private func stored(_ content: E2EEContent) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return try encoder.encode(content)
    }

    private func card(_ shareId: String = "q1w2e3r4t5y6u7i8o9p0AQ", minutes: Int = 60, expiresAt: Int64) -> E2EELiveLocationCard {
        E2EELiveLocationCard(shareId: shareId, durationMinutes: minutes, expiresAt: expiresAt)
    }

    private func content(text: String?, card: E2EELiveLocationCard) -> E2EEContent {
        E2EEContent(
            text: text, language: nil, replyTo: nil, conversationId: "64f0c0ffee00000000000c01", clientMessageId: nil,
            sentAt: Date(timeIntervalSince1970: 1_790_000_000), liveLocation: card
        )
    }

    @Test func theFileDeclaresTheContractThisSDKReads() throws {
        let contract = try file()
        #expect(contract["contract"] as? String == "meeshy-e2ee-content-live-location")
        #expect(contract["clockToleranceMs"] as? Int64 == E2EELiveLocationContract.clockToleranceMs)
    }

    @Test func eachCase_encodesToItsCanonicalBytes_andReadsBackIdentical() throws {
        for entry in try entries("cases") {
            let name = entry["name"] as? String ?? "?"
            let read = try JSONDecoder().decode(E2EEContent.self, from: json(entry["object"]))
            #expect(read.liveLocation != nil, "la carte du cas \(name) tombe à la lecture")

            let encoded = try read.encoded()
            #expect(encoded == (try bytes(entry["canonicalBase64"])), "encodage : \(name) — \(String(decoding: encoded, as: UTF8.self))")

            let padded = try bytes((entry["padded"] as? [String: Any])?["base64"])
            #expect(padded.count == (entry["padded"] as? [String: Any])?["length"] as? Int, "\(name)")
            #expect(try E2EEContent.decoded(from: padded) == read, "aller-retour rempli : \(name)")
        }
    }

    @Test func eachCase_withoutTheCard_isWhatAnOlderReaderAdmits() throws {
        for entry in try entries("cases") {
            let name = entry["name"] as? String ?? "?"
            let read = try E2EEContent.decoded(from: bytes((entry["padded"] as? [String: Any])?["base64"]))
            let legacy = try JSONDecoder().decode(E2EEContent.self, from: json(entry["legacyExpected"]))
            #expect(legacy.liveLocation == nil)
            #expect(read.text == legacy.text && read.sentAt == legacy.sentAt && read.conversationId == legacy.conversationId,
                    "repli d'un ancien lecteur : \(name)")
            #expect(!(read.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, "\(name) sans repli")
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
            #expect(!(try sameJSON(written, given)), "l'encodeur a écrit une carte hors contrat : \(name)")
        }
    }

    @Test func aCardWithoutFallbackText_isStoredWhenReceived_butRefusedWhenSent() throws {
        let sent = content(text: nil, card: card(expiresAt: 1_790_003_600_000))
        #expect(throws: Never.self) { try stored(sent) }
        #expect(throws: E2EEContentError.liveLocationWithoutFallbackText) { try sent.encoded() }
        #expect(throws: E2EEContentError.liveLocationWithoutFallbackText) {
            try content(text: " \u{FEFF}\n", card: card(expiresAt: 1_790_003_600_000)).encoded()
        }
    }

    @Test func aCardThatTheReaderWouldDrop_isNeverWritten() throws {
        let fallback = "📍 Position en direct · 1 h"
        let outside = [
            card(minutes: 0, expiresAt: 1_790_003_600_000),
            card(minutes: 481, expiresAt: 1_790_003_600_000),
            card("x", expiresAt: 1_790_003_600_000),
            card("q1w2e3r4t5y6u7i8o9p0Aa", expiresAt: 1_790_003_600_000),
            card(expiresAt: 1_790_003_660_001),
            card(expiresAt: 1_790_000_000_000),
            card(expiresAt: Int64.min),
            card(expiresAt: Int64.max),
        ]
        for refused in outside {
            #expect(throws: E2EEContentError.liveLocationOutsideContract, "\(refused)") {
                try content(text: fallback, card: refused).encoded()
            }
        }
        #expect(throws: Never.self) { try content(text: fallback, card: card(expiresAt: 1_790_003_660_000)).encoded() }
    }

    @Test func aCoordinateSlippedIntoTheCard_isNeverCopied() throws {
        let reading = try #require(try entries("readings").first { $0["name"] as? String == "coordinates-are-copied-out" })
        let read = try E2EEContent.decoded(from: bytes(reading["plaintextBase64"]))
        let written = String(decoding: try read.encoded(), as: UTF8.self)
        #expect(read.liveLocation != nil)
        #expect(!written.contains("latitude") && !written.contains("longitude") && !written.contains("48.8566"))
    }
}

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

    // MARK: - La protection d'une pièce (#26446)

    private struct Served: Decodable {
        let isViewOnce: Bool?
        let maxViewOnceCount: Int?
        let isBlurred: Bool?
        let effectFlags: UInt32?
    }

    private struct Effective: Decodable {
        let known: Bool
        let isViewOnce: Bool
        let isBlurred: Bool
        let effectFlags: UInt32
        let maxViewOnceCount: Int?
    }

    private func decoded<Value: Decodable>(_ type: Value.Type, _ object: Any?) throws -> Value {
        try JSONDecoder().decode(type, from: JSONSerialization.data(withJSONObject: try #require(object)))
    }

    @Test func eachUnion_appliesWhatEitherSideSays_andKnowsWhetherTheAuthorSpoke() throws {
        for entry in try entries("unions", of: "attachment-protection.vectors.json") {
            let name = Comment(rawValue: entry["name"] as? String ?? "?")
            let sealed = entry["sealed"] is NSNull ? nil : try decoded(E2EEAttachmentProtection.self, entry["sealed"])
            let served = try decoded(Served.self, entry["served"])
            let expected = try decoded(Effective.self, entry["expected"])
            let row = MeeshyMessageAttachment(
                isViewOnce: served.isViewOnce ?? false, maxViewOnceCount: served.maxViewOnceCount, viewOnceCount: 1,
                isBlurred: served.isBlurred ?? false, effectFlags: served.effectFlags
            )

            let piece = MeeshyMessageAttachment().protected(bySealed: sealed, served: row)

            #expect((piece.sealedProtectionUnknown == true) == !expected.known, name)
            #expect(piece.isViewOnce == expected.isViewOnce, name)
            #expect(piece.isBlurred == expected.isBlurred, name)
            #expect((piece.effectFlags ?? 0) == expected.effectFlags, name)
            #expect(piece.maxViewOnceCount == expected.maxViewOnceCount, name)
            #expect(piece.viewOnceCount == 1, "ce qui a été ouvert vient de la ligne servie")
        }
    }

    @Test func aServedCountAboveTheCeiling_isBroughtBackToIt() {
        let row = MeeshyMessageAttachment(isViewOnce: true, maxViewOnceCount: Int(Int32.max) + 1)
        #expect(row.servedProtection.maxViewOnceCount == Int(Int32.max))
    }

    @Test func anIntentWithNothingArmed_isStillSaid() {
        #expect(E2EEAttachmentProtection(MessageProtectionIntent.none) == E2EEAttachmentProtection(isViewOnce: false, isBlurred: false, effectFlags: 0))
    }

    @Test func anIntent_sealsItsOpenings_andItsFlame() {
        let twice = E2EEAttachmentProtection(MessageProtectionIntent(isViewOnce: true, maxViewOnceCount: 2))
        #expect(twice == E2EEAttachmentProtection(isViewOnce: true, maxViewOnceCount: 2, isBlurred: false, effectFlags: MessageEffectFlags.viewOnce.rawValue))
        let flame = E2EEAttachmentProtection(MessageProtectionIntent(ephemeralAfterRead: true))
        #expect(MessageEffectFlags(rawValue: flame.effectFlags).isSuperset(of: [.ephemeral, .ephemeralAfterRead]))
    }

    @Test func thePiecesShown_neverStoreTheUnknownMark_norLoseTheServedProtection() {
        let row = MeeshyMessageAttachment(isViewOnce: true, maxViewOnceCount: 2, viewOnceCount: 1, encryptionMode: E2EEWire.mode)

        let stored = EndToEndDiskPlaintextLaw.opaque(row.protected(bySealed: nil, served: row))

        #expect(stored.sealedProtectionUnknown == nil)
        #expect(stored.isViewOnce)
        #expect(stored.maxViewOnceCount == 2)
        #expect(stored.viewOnceCount == 1)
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

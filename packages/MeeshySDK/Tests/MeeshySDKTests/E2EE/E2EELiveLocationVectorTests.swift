import Foundation
import Testing
@testable import MeeshyE2EE
@testable import MeeshySDK

/// **La position en direct chiffrée (#24660)** : `packages/shared/fixtures/e2ee-signal/live-location.vectors.json`,
/// lu par chemin relatif, rejoué EN ENTIER — l'écriture canonique à l'octet, le remplissage par paire, la lecture d'un
/// client antérieur, les verdicts du contrat (`readings`), ceux du canal par paire (`pairwiseReadings`) et ceux du
/// canal des points. Un écart qui tombe se corrige dans le SDK, jamais dans le fichier : le fichier est le contrat.
@Suite("Vecteurs des signaux de position en direct chiffrés")
struct E2EELiveLocationVectorTests {

    struct VectorError: Error, CustomStringConvertible {
        let description: String
    }

    static let vectors: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("packages/shared/fixtures/e2ee-signal/live-location.vectors.json")
    }()

    static func file() throws -> [String: Any] {
        let object = try JSONSerialization.jsonObject(with: Data(contentsOf: vectors))
        return try #require(object as? [String: Any])
    }

    static func entries(_ list: Any?, _ name: String) throws -> [[String: Any]] {
        let entries = try #require(list as? [[String: Any]], "\(name) absent")
        #expect(!entries.isEmpty, "\(name) vide : le banc ne mesurerait rien")
        return entries
    }

    static func bytes(_ base64: Any?) throws -> Data {
        try #require((base64 as? String).flatMap { Data(base64Encoded: $0) }, "base64 illisible dans les vecteurs")
    }

    static func json(_ object: Any?) throws -> Data {
        try JSONSerialization.data(withJSONObject: try #require(object))
    }

    /// Le signal qu'un objet des vecteurs décrit, lu par la lecture structurelle du SDK (sans contrat).
    static func signal(_ object: Any?) throws -> E2EELiveLocationSignal {
        try #require(E2EELiveLocationWire.signal(from: json(object)), "objet illisible : \(String(describing: object))")
    }

    static func point(_ object: Any?) throws -> E2EELiveLocationPoint {
        guard case .point(let point) = try signal(object) else { throw VectorError(description: "pas un point") }
        return point
    }

    static func origin(_ entry: [String: Any]) throws -> E2EELiveLocationOrigin {
        let envelope = try #require(entry["envelope"] as? [String: Any])
        return E2EELiveLocationOrigin(
            conversationId: try #require(envelope["conversationId"] as? String),
            senderUserId: try #require(envelope["senderUserId"] as? String),
            senderDeviceId: UInt32(try #require(envelope["senderDeviceId"] as? Int))
        )
    }

    static func ordinary(_ value: Any?) throws -> E2EEOrdinaryOpening {
        let opening = try #require(value as? [String: Any])
        if opening["payload"] as? String == "message" { return .message }
        switch opening["verdict"] as? String {
        case "misattributed-conversation": return .misattributedConversation
        case "misattributed-author": return .misattributedAuthor
        case "unreadable": return .unreadable
        default: throw VectorError(description: "verdict ordinaire inconnu : \(opening)")
        }
    }

    static func expectedOpening(_ value: Any?) throws -> E2EELiveLocationOpening {
        let expected = try #require(value as? [String: Any])
        switch expected["verdict"] as? String {
        case "admitted": return .admitted(try signal(expected["signal"]))
        case "invalid-fields": return .invalidFields
        case "other": return .other(try ordinary(expected["opening"]))
        default: throw VectorError(description: "verdict inconnu : \(expected)")
        }
    }

    // MARK: - Le contrat

    @Test func theFileDeclaresTheContractThisSDKReads() throws {
        let contract = try Self.file()
        let bytes = try #require(contract["distributionBytes"] as? [String: Int])

        #expect(contract["contract"] as? String == "meeshy-e2ee-live-location")
        #expect(contract["version"] as? Int == E2EESignal.currentVersion)
        #expect(contract["kinds"] as? [String] == E2EELiveLocationContract.kinds)
        #expect(contract["shareIdPattern"] as? String == E2EELiveLocationContract.shareIdPattern)
        #expect(contract["distributionIdPattern"] as? String == E2EELiveLocationContract.distributionIdPattern)
        #expect(bytes["min"] == E2EELiveLocationContract.distributionBytes.lowerBound)
        #expect(bytes["max"] == E2EELiveLocationContract.distributionBytes.upperBound)
        #expect(contract["distributionVersionByte"] as? Int == Int(E2EELiveLocationContract.senderKeyVersionByte))
        #expect(contract["epochMax"] as? Int == Int(UInt32.max))
        #expect(contract["clockToleranceMs"] as? Int == Int(E2EELiveLocationContract.clockToleranceMs))
        #expect(contract["maxWindowMs"] as? Int == Int(E2EELiveLocationContract.maxWindowMs))
        #expect(contract["batteryStep"] as? Int == E2EELiveLocationContract.batteryStep)
    }

    /// Le motif du fichier et la lecture octet par octet du SDK disent la même chose, suffixe par suffixe.
    @Test func everyShareIdSuffix_isJudgedLikeThePatternOfTheFile() throws {
        let pattern = try NSRegularExpression(pattern: try #require(try Self.file()["shareIdPattern"] as? String))
        let alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_+/="
        for last in alphabet {
            let id = "q1w2e3r4t5y6u7i8o9p0A\(last)"
            let matches = pattern.firstMatch(in: id, range: NSRange(id.startIndex..., in: id)) != nil
            #expect(E2EELiveLocationContract.isShareId(id) == matches, "suffixe \(last)")
        }
        #expect(!E2EELiveLocationContract.isShareId("q1w2e3r4t5y6u7i8o9p0AQ\n"))
    }

    @Test func everyDistributionIdOfTheFile_isJudgedLikeItsPattern() throws {
        let contract = try Self.file()
        let pattern = try NSRegularExpression(pattern: try #require(contract["distributionIdPattern"] as? String))
        let written = try Self.entries(contract["readings"], "readings").compactMap { entry -> String? in
            let object = try JSONSerialization.jsonObject(with: Self.bytes(entry["plaintextBase64"])) as? [String: Any]
            return object?["distributionId"] as? String
        }
        let ids = Set(written + ["7D1F5A2C-3B4E-4C6D-9E8F-0A1B2C3D4E5F", "7d1f5a2c3b4e4c6d9e8f0a1b2c3d4e5f", ""])
        #expect(ids.count > 4, "le banc doit juger plusieurs formes")
        for id in ids {
            let matches = pattern.firstMatch(in: id, range: NSRange(id.startIndex..., in: id)) != nil
            #expect(E2EELiveLocationContract.isDistributionId(id) == matches, "identifiant \(id)")
        }
    }

    // MARK: - L'écriture canonique et la relecture

    @Test func eachCase_encodesToItsCanonicalBytes_andPadsLikeAnyPairwiseSignal() throws {
        for entry in try Self.entries(try Self.file()["cases"], "cases") {
            let name = entry["name"] as? String ?? "?"
            let encoded = try Self.signal(entry["object"]).encoded()
            let canonical = try Self.bytes(entry["canonicalBase64"])
            #expect(encoded == canonical, "encodage : \(name) — \(String(decoding: encoded, as: UTF8.self))")
            #expect(String(decoding: encoded, as: UTF8.self) == entry["canonicalJson"] as? String, "JSON : \(name)")
            #expect(encoded.count == entry["canonicalLength"] as? Int, "longueur : \(name)")

            let padded = try #require(entry["padded"] as? [String: Any])
            let recipients = try #require(padded["recipients"] as? Int)
            #expect(E2EEPadding.padded(canonical, recipients: recipients) == (try Self.bytes(padded["base64"])), "remplissage : \(name)")
        }
    }

    @Test func eachCase_readsBackIdentical_underItsEnvelope() throws {
        for entry in try Self.entries(try Self.file()["cases"], "cases") {
            let name = entry["name"] as? String ?? "?"
            let padded = try Self.bytes((entry["padded"] as? [String: Any])?["base64"])
            let opening = E2EELiveLocationReader.open(padded, from: try Self.origin(entry))
            #expect(opening == .admitted(try Self.signal(entry["object"])), "aller-retour : \(name) — \(opening)")
        }
    }

    @Test func eachCase_aForeignKeyIsNeverWritten() throws {
        for entry in try Self.entries(try Self.file()["cases"], "cases") {
            var object = try #require(entry["object"] as? [String: Any])
            object["address"] = "5 rue de Rivoli"
            object["chainKey"] = "AAAA"
            #expect(try Self.signal(object).encoded() == (try Self.bytes(entry["canonicalBase64"])), "\(entry["name"] ?? "?")")
        }
    }

    /// Exigence 4 du lot 2 : un lecteur qui ne connaît pas ces genres (l'ouverture ordinaire, la loi des signaux) les
    /// règle en genre inconnu, sans erreur visible, et n'en garde que l'en-tête — aucune coordonnée, aucune clé.
    @Test func eachCase_anOlderReaderSettlesItAsAnUnknownKind_keepingNoSecret() throws {
        for entry in try Self.entries(try Self.file()["cases"], "cases") {
            let name = entry["name"] as? String ?? "?"
            let legacy = try #require(entry["legacy"] as? [String: Any])
            let header = try #require(legacy["header"] as? [String: Any])
            let origin = try Self.origin(entry)
            let read = try E2EESignal.decoded(from: Self.bytes((entry["padded"] as? [String: Any])?["base64"]))

            let kind = try #require(header["kind"] as? String)
            let sentAt = try #require(header["sentAt"] as? Int)
            #expect(legacy["verdict"] as? String == "admitted-unknown-kind")
            #expect(read.action == .unknown(kind: kind), "genre : \(name)")
            #expect(read.belongs(to: origin.conversationId) && read.isAuthored(by: origin.senderUserId, deviceId: origin.senderDeviceId))
            #expect(read.sentAt == Int64(sentAt), "en-tête : \(name)")
            let kept = String(decoding: try read.encoded(), as: UTF8.self)
            for secret in ["latitude", "distribution", "epoch", "shareId", "device"] {
                #expect(!kept.contains(secret), "\(name) : un lecteur antérieur garde \(secret)")
            }
            let received = E2EEReceivedSignal(
                signalId: "s-\(name)", conversationId: origin.conversationId,
                senderUserId: origin.senderUserId, senderDeviceId: origin.senderDeviceId, signal: read
            )
            #expect(E2EESignalAuthority.verdict(for: received, localUserId: "64f0c0ffee0000000000dddd", target: nil) == .reject(.unsupported))
        }
    }

    // MARK: - Le contrat seul, le canal par paire

    @Test func eachReading_isTheVerdictOfTheFile() throws {
        for entry in try Self.entries(try Self.file()["readings"], "readings") {
            let name = entry["name"] as? String ?? "?"
            let opening = E2EELiveLocationReader.open(try Self.bytes(entry["plaintextBase64"]), from: try Self.origin(entry))
            #expect(opening == (try Self.expectedOpening(entry["expected"])), "\(name) — \(opening)")
        }
    }

    @Test func eachAdmittedReading_isRewrittenIdentically() throws {
        let admitted = try Self.entries(try Self.file()["readings"], "readings").filter {
            ($0["expected"] as? [String: Any])?["verdict"] as? String == "admitted"
        }
        #expect(!admitted.isEmpty)
        for entry in admitted {
            let signal = try Self.signal((entry["expected"] as? [String: Any])?["signal"])
            #expect(E2EELiveLocationReader.open(try signal.encoded(), from: try Self.origin(entry)) == .admitted(signal), "\(entry["name"] ?? "?")")
        }
    }

    /// L'encodeur refuse tout ce que le lecteur refuse ; ce que les types Swift ne savent même pas porter (une époque
    /// négative, un réseau d'une version ultérieure) ne s'écrit pas du tout.
    @Test func eachInvalidReading_isRefusedByTheEncoder() throws {
        let invalid = try Self.entries(try Self.file()["readings"], "readings").filter {
            ($0["expected"] as? [String: Any])?["verdict"] as? String == "invalid-fields"
        }
        let written = try invalid.compactMap { entry -> (String, E2EELiveLocationSignal)? in
            E2EELiveLocationWire.signal(from: try Self.bytes(entry["plaintextBase64"])).map { (entry["name"] as? String ?? "?", $0) }
        }
        #expect(written.count >= invalid.count / 2, "le banc doit écrire la plupart des refus")
        for (name, signal) in written {
            #expect(throws: E2EELiveLocationError.outsideContract, "\(name)") { try signal.encoded() }
        }
    }

    @Test func aDeviceStateOffItsStep_isRefusedByTheEncoder_evenThoughTheReaderDropsItAlone() throws {
        let cases = try Self.entries(try Self.file()["cases"], "cases")
        let minimal = try Self.point(cases.first { $0["name"] as? String == "point-minimal" }?["object"])
        let offStep = E2EELiveLocationPoint(
            header: minimal.header, shareId: minimal.shareId, seq: minimal.seq, window: minimal.window,
            latitude: minimal.latitude, longitude: minimal.longitude, device: E2EELiveLocationDevice(battery: 57)
        )
        #expect(throws: E2EELiveLocationError.outsideContract) { try E2EELiveLocationSignal.point(offStep).encoded() }
    }

    @Test func eachPairwiseReading_isTheVerdictOfTheFile() throws {
        for entry in try Self.entries(try Self.file()["pairwiseReadings"], "pairwiseReadings") {
            let name = entry["name"] as? String ?? "?"
            let expected = try #require(entry["expected"] as? [String: Any])
            let opening = E2EELiveLocationReader.openPairwise(try Self.bytes(entry["canonicalBase64"]), from: try Self.origin(entry))
            switch (expected["verdict"] as? String, opening) {
            case ("refused", .wrongChannel):
                #expect(expected["reason"] as? String == "wrong-channel", "\(name)")
            case ("admitted", .stop(let stop)):
                #expect(try Self.signal(expected["signal"]) == .stop(stop), "\(name)")
            case ("admitted", .key(let key)):
                #expect(try Self.signal(expected["signal"]) == .key(key), "\(name)")
            default:
                Issue.record("\(name) — \(opening)")
            }
        }
    }

    @Test func anOrdinaryMessage_goesToTheOrdinaryOpening_onEveryChannel() throws {
        let message = Data(#"{"conversationId":"64f0c0ffee00000000000c01","sentAt":1,"text":"bonjour","v":1}"#.utf8)
        let origin = E2EELiveLocationOrigin(conversationId: "64f0c0ffee00000000000c01", senderUserId: "64f0c0ffee0000000000aaaa", senderDeviceId: 3)
        #expect(E2EELiveLocationReader.open(message, from: origin) == .other(.message))
        #expect(E2EELiveLocationReader.openPairwise(message, from: origin) == .other(.message))
    }
}

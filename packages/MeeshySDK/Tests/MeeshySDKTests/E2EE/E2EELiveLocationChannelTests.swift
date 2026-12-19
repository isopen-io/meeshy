import Foundation
import Testing
@testable import MeeshyE2EE
@testable import MeeshySDK

/// **Le canal des points, la clé répétée, la distribution confrontée (#24660)** : le canal des points n'admet qu'un
/// point rempli au palier exact ; un clair qui répète une clé ne s'ouvre sur aucun canal, quel que soit le parseur ;
/// le `distributionId` d'une clé est celui que porte sa distribution libsignal (vecteur `key`, une distribution RÉELLE).
@Suite("Canaux de la position en direct chiffrée")
struct E2EELiveLocationChannelTests {
    private typealias Vectors = E2EELiveLocationVectorTests

    private static let origin = E2EELiveLocationOrigin(
        conversationId: "64f0c0ffee00000000000c01", senderUserId: "64f0c0ffee0000000000aaaa", senderDeviceId: 3
    )

    private func entry(_ list: String, _ name: String) throws -> [String: Any] {
        let entries = try Vectors.entries(try Vectors.file()[list], list)
        return try #require(entries.first { $0["name"] as? String == name }, "\(name) absent de \(list)")
    }

    private func paddingEntries(_ key: String) throws -> [[String: Any]] {
        let padding = try #require(try Vectors.file()["pointPadding"] as? [String: Any])
        return try Vectors.entries(padding[key], key)
    }

    /// Le JSON suivi d'espaces jusqu'à `total` octets.
    private func spaces(after json: Data, to total: Int) -> Data {
        json + Data(repeating: 0x20, count: max(total - json.count, 0))
    }

    // MARK: - Le canal des points

    @Test func eachPaddedCase_isAdmittedOnThePointChannel_andByTheContract() throws {
        for vector in try paddingEntries("cases") {
            let name = vector["name"] as? String ?? "?"
            let padded = try Vectors.bytes((vector["padded"] as? [String: Any])?["base64"])
            let point = try Vectors.point(vector["object"])
            let origin = try Vectors.origin(vector)
            #expect(padded.count == E2EELiveLocationContract.paddedPointBytes, "\(name)")
            #expect(E2EELiveLocationReader.openSealedPoint(padded, from: origin) == .admitted(point), "\(name)")
            #expect(E2EELiveLocationReader.open(padded, from: origin) == .admitted(.point(point)), "\(name)")
        }
    }

    @Test func aPlaintextOtherThanTheTier_isRefusedAsNotPadded() throws {
        let json = try Vectors.bytes(try entry("cases", "point-full")["canonicalBase64"])
        for total in [511, 513] {
            #expect(E2EELiveLocationReader.openSealedPoint(spaces(after: json, to: total), from: Self.origin) == .refused(.notPadded))
        }
    }

    @Test func aStopOrAKeyPaddedToTheTier_isRefusedOnThePointChannel() throws {
        for name in ["stop", "key"] {
            let json = try Vectors.bytes(try entry("cases", name)["canonicalBase64"])
            let opening = E2EELiveLocationReader.openSealedPoint(spaces(after: json, to: 512), from: Self.origin)
            #expect(opening == .refused(.notAPoint), "\(name) — \(opening)")
        }
    }

    @Test func aPointOutsideTheContract_paddedToTheTier_isRefusedWhole() throws {
        let json = try Vectors.bytes(try entry("readings", "latitude-out-of-range")["plaintextBase64"])
        #expect(E2EELiveLocationReader.openSealedPoint(spaces(after: json, to: 512), from: Self.origin) == .refused(.invalidFields))
    }

    @Test func aPointWrittenForAnotherAuthor_isJudgedByTheOrdinaryOpening() throws {
        let json = try Vectors.bytes(try entry("readings", "foreign-author")["plaintextBase64"])
        let opening = E2EELiveLocationReader.openSealedPoint(spaces(after: json, to: 512), from: Self.origin)
        #expect(opening == .refused(.other(.misattributedAuthor)))
    }

    // MARK: - Une clé répétée

    /// `JSON.parse` garde la dernière valeur d'une clé répétée ; un autre parseur peut garder la première. Un même
    /// chiffré ne montre jamais deux positions : il est refusé, au premier niveau comme dans l'état du téléphone, et
    /// sous un échappement.
    @Test func aRepeatedKey_isRefusedOnEveryChannel() throws {
        let minimal = String(decoding: try Vectors.bytes(try entry("cases", "point-minimal")["canonicalBase64"]), as: UTF8.self)
        let forged = [
            minimal.replacingOccurrences(of: #""latitude":"#, with: #""latitude":0,"latitude":"#),
            minimal.replacingOccurrences(of: #""latitude":"#, with: #""l\u0061titude":0,"latitude":"#),
            minimal.replacingOccurrences(of: #""longitude":"#, with: #""device":{"battery":5,"battery":10},"longitude":"#),
        ]
        for json in forged {
            #expect(json != minimal)
            let plaintext = Data(json.utf8)
            #expect(E2EELiveLocationReader.open(plaintext, from: Self.origin) == .invalidFields, "\(json)")
            #expect(E2EELiveLocationReader.openPairwise(plaintext, from: Self.origin) == .invalidFields, "\(json)")
            #expect(E2EELiveLocationReader.openSealedPoint(spaces(after: plaintext, to: 512), from: Self.origin) == .refused(.invalidFields))
        }
    }

    @Test func theSameKeyInTwoObjects_isNotARepetition() {
        #expect(!E2EEJSONDuplicateKeys.appear(in: Data(#"{"a":{"b":1},"c":{"b":2},"d":["b","b"]}"#.utf8)))
        #expect(!E2EEJSONDuplicateKeys.appear(in: Data(#"{"a":"\"b\":","b":1}"#.utf8)))
        #expect(E2EEJSONDuplicateKeys.appear(in: Data(#"{"a":[{"b":1,"b":2}]}"#.utf8)))
        #expect(!E2EEJSONDuplicateKeys.appear(in: Data(#"{"a":"b","b":1}"#.utf8)))
    }

    /// Un champ d'un AUTRE genre est une clé étrangère : il ne se lit pas, même mal typé, comme en TypeScript.
    @Test func aFieldOfAnotherKind_isCopiedOut_likeTheContract() {
        let stop = Data(#"{"authorDeviceId":3,"authorUserId":"64f0c0ffee0000000000aaaa","conversationId":"64f0c0ffee00000000000c01","kind":"live-location-stop","s":1,"sentAt":1790000000000,"seq":"x","shareId":"q1w2e3r4t5y6u7i8o9p0AQ","startedAt":"y"}"#.utf8)
        guard case .stop = E2EELiveLocationReader.openPairwise(stop, from: Self.origin) else {
            Issue.record("arrêt refusé pour un champ du point")
            return
        }
    }

    // MARK: - La distribution confrontée (libsignal)

    @Test func theKeyOfTheFile_carriesItsOwnDistributionId() throws {
        guard case .key(let key) = try Vectors.signal(try entry("cases", "key")["object"]) else {
            Issue.record("le cas key n'est pas une clé")
            return
        }
        #expect(E2EELiveLocationDistribution.carries(key))
    }

    @Test func aKeyNamingAnotherDistribution_doesNotCarryIt() throws {
        guard case .key(let key) = try Vectors.signal(try entry("cases", "key")["object"]) else {
            Issue.record("le cas key n'est pas une clé")
            return
        }
        let renamed = E2EELiveLocationKey(
            header: key.header, shareId: key.shareId, distributionId: "0e1f5a2c-3b4e-4c6d-9e8f-0a1b2c3d4e5f",
            epoch: key.epoch, distribution: key.distribution, window: key.window
        )
        #expect(E2EELiveLocationContract.isDistributionId(renamed.distributionId))
        #expect(!E2EELiveLocationDistribution.carries(renamed))
    }

    /// Une distribution qui a la FORME du contrat sans être un message libsignal ne porte aucun identifiant.
    @Test func aDistributionThatOnlyHasTheShape_carriesNothing() throws {
        guard case .key(let key) = try Vectors.signal((try entry("readings", "key-distribution-shortest")["expected"] as? [String: Any])?["signal"]) else {
            Issue.record("le cas key-distribution-shortest n'est pas une clé")
            return
        }
        #expect(key.holdsContract)
        #expect(!E2EELiveLocationDistribution.carries(key))
    }

    // MARK: - Les nombres comme JavaScript les écrit

    @Test(arguments: [
        (35.0, "35"), (1e-7, "1e-7"), (-1e-7, "-1e-7"), (1e21, "1e+21"), (1e20, "100000000000000000000"),
        (123_456_789_012_345_680.0, "123456789012345680"), (0.000001, "0.000001"), (1.234e-6, "0.000001234"),
        (5e-324, "5e-324"), (Double.greatestFiniteMagnitude, "1.7976931348623157e+308"), (-0.0, "0"), (0.1, "0.1"),
        (48.8566, "48.8566"), (999_999_999.9, "999999999.9"), (1.5e21, "1.5e+21"), (-89.1234568, "-89.1234568"),
        (9_007_199_254_740_991.0, "9007199254740991"), (0.0000015, "0.0000015"), (1.23456e-8, "1.23456e-8"),
        (Double.nan, "NaN"), (Double.infinity, "Infinity"), (-Double.infinity, "-Infinity"),
    ])
    func aDouble_isWrittenLikeJavaScriptWritesIt(value: Double, written: String) {
        #expect(E2EEJavaScriptNumber.format(value) == written)
    }

    @Test func aString_isEscapedLikeJSONStringify() {
        #expect(E2EELiveLocationJSON.quoted("a\"b\\c/d\u{08}\u{0C}\n\r\t\u{01}\u{1F}é📍") == #""a\"b\\c/d\b\f\n\r\t\u0001\u001fé📍""#)
    }
}

import Foundation
import LibSignalClient
import XCTest
@testable import MeeshyE2EE

/// **Le numéro de sécurité est le MÊME calcul sur les trois clients** (#12520) :
/// `packages/shared/fixtures/e2ee-safety-number/safety-number-v1.vectors.json`,
/// produit par libsignal (Node) et rejoué ici par libsignal (Swift), lu par
/// chemin relatif comme les autres vecteurs E2EE.
///
/// Paramètres fixés : `NumericFingerprintGenerator` version 2, 5 200
/// itérations, identifiant `meeshy-safety-number:v1:<userId>.<deviceId>`, QR
/// `meeshy-safety-number:v1:<base64url>`.
final class E2EESafetyNumberVectorTests: XCTestCase {
    private struct Vectors: Decodable {
        struct Parameters: Decodable {
            let fingerprintVersion: Int
            let iterations: Int
        }

        struct Official: Decodable {
            let localIdentifier: String
            let localKeyHex: String
            let remoteIdentifier: String
            let remoteKeyHex: String
            let displayable: String
            let scannableHex: String
        }

        struct Device: Decodable {
            let userId: String
            let deviceId: UInt32
            let identityKey: String
        }

        struct Side: Decodable {
            let identifier: String
            let scannableBase64: String
            let qrPayload: String
        }

        struct Pair: Decodable {
            let name: String
            let local: String
            let remote: String
            let displayable: String
            let localSide: Side
            let remoteSide: Side
        }

        struct Properties: Decodable {
            let sameNumber: [[String]]
            let distinctNumbers: [String]
        }

        struct Scan: Decodable {
            let name: String
            let scanner: String
            let contactDevice: String
            let scanned: String
            let expected: String
        }

        let parameters: Parameters
        let officialLibsignalVector: Official
        let devices: [String: Device]
        let pairs: [Pair]
        let properties: Properties
        let scans: [Scan]
    }

    private static let fileURL: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("packages/shared/fixtures/e2ee-safety-number/safety-number-v1.vectors.json")
    }()

    private func vectors() throws -> Vectors {
        try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: Self.fileURL))
    }

    private func device(_ name: String, in vectors: Vectors) throws -> E2EESafetyNumberComputation.Device {
        let listed = try XCTUnwrap(vectors.devices[name], "appareil inconnu des vecteurs : \(name)")
        let key = try XCTUnwrap(Data(base64Encoded: listed.identityKey), "clé illisible : \(name)")
        return E2EESafetyNumberComputation.Device(userId: listed.userId, deviceId: listed.deviceId, identityKey: key)
    }

    private func fingerprint(_ local: String, _ remote: String, in vectors: Vectors) throws -> Fingerprint {
        try E2EESafetyNumberComputation.fingerprint(local: try device(local, in: vectors), remote: try device(remote, in: vectors))
    }

    private func bytes(hex: String) throws -> Data {
        let digits = Array(hex)
        XCTAssertEqual(digits.count % 2, 0)
        return Data(try stride(from: 0, to: digits.count - 1, by: 2).map { index in
            try XCTUnwrap(UInt8(String(digits[index...index + 1]), radix: 16))
        })
    }

    func test_parameters_areTheOnesTheSDKUses() throws {
        let parameters = try vectors().parameters

        XCTAssertEqual(parameters.fingerprintVersion, E2EEFingerprint.version)
        XCTAssertEqual(parameters.iterations, E2EEFingerprint.iterations)
    }

    func test_officialLibsignalVector_replays() throws {
        let official = try vectors().officialLibsignalVector

        let fingerprint = try E2EEFingerprint.between(
            local: (Data(official.localIdentifier.utf8), try PublicKey(try bytes(hex: official.localKeyHex))),
            remote: (Data(official.remoteIdentifier.utf8), try PublicKey(try bytes(hex: official.remoteKeyHex)))
        )

        XCTAssertEqual(fingerprint.displayable.formatted, official.displayable)
        XCTAssertEqual(fingerprint.scannable.encoding, try bytes(hex: official.scannableHex))
    }

    func test_everyPair_bothWays_givesTheSameDigits_andEachSideItsOwnCode() throws {
        let vectors = try vectors()
        XCTAssertFalse(vectors.pairs.isEmpty, "aucune paire : le banc ne mesurerait rien")

        for pair in vectors.pairs {
            let fromLocal = try fingerprint(pair.local, pair.remote, in: vectors)
            let fromRemote = try fingerprint(pair.remote, pair.local, in: vectors)
            let local = try device(pair.local, in: vectors)
            let remote = try device(pair.remote, in: vectors)

            XCTAssertEqual(fromLocal.displayable.formatted, pair.displayable, pair.name)
            XCTAssertEqual(fromRemote.displayable.formatted, pair.displayable, pair.name)
            XCTAssertEqual(fromLocal.scannable.encoding, Data(base64Encoded: pair.localSide.scannableBase64), pair.name)
            XCTAssertEqual(fromRemote.scannable.encoding, Data(base64Encoded: pair.remoteSide.scannableBase64), pair.name)
            XCTAssertEqual(E2EESafetyNumberPayload.encode(fromLocal.scannable.encoding), pair.localSide.qrPayload, pair.name)
            XCTAssertEqual(E2EESafetyNumberPayload.encode(fromRemote.scannable.encoding), pair.remoteSide.qrPayload, pair.name)
            XCTAssertEqual(
                E2EEFingerprint.safetyNumberIdentifier(userId: local.userId, deviceId: local.deviceId), Data(pair.localSide.identifier.utf8), pair.name
            )
            XCTAssertEqual(
                E2EEFingerprint.safetyNumberIdentifier(userId: remote.userId, deviceId: remote.deviceId), Data(pair.remoteSide.identifier.utf8), pair.name
            )
            XCTAssertEqual(E2EESafetyNumberPayload.read(pair.remoteSide.qrPayload), .scannable(fromRemote.scannable.encoding), pair.name)
        }
    }

    func test_properties_caseFoldsTheAccount_andEveryOtherChangeChangesTheNumber() throws {
        let vectors = try vectors()
        let digits = Dictionary(uniqueKeysWithValues: vectors.pairs.map { ($0.name, $0.displayable) })

        for group in vectors.properties.sameNumber {
            XCTAssertEqual(Set(group.map { digits[$0] }).count, 1, "\(group)")
        }
        let distinct = vectors.properties.distinctNumbers.map { digits[$0] }
        XCTAssertFalse(distinct.contains(nil))
        XCTAssertEqual(Set(distinct).count, distinct.count)
        XCTAssertGreaterThan(distinct.count, 1)
    }

    func test_everyScan_givesTheExpectedVerdict() throws {
        let vectors = try vectors()
        let verdicts = try vectors.scans.map { scan -> String in
            let expected = try fingerprint(scan.scanner, scan.contactDevice, in: vectors)
            return E2EESafetyNumberComputation.verdict(of: scan.scanned, against: expected).rawValue
        }

        XCTAssertEqual(
            Dictionary(uniqueKeysWithValues: zip(vectors.scans.map(\.name), verdicts)),
            Dictionary(uniqueKeysWithValues: vectors.scans.map { ($0.name, $0.expected) })
        )
        XCTAssertEqual(Set(vectors.scans.map(\.expected)), ["match", "mismatch", "unsupported-version", "unreadable"], "les quatre verdicts sont mesurés")
    }

    /// La preuve du rouge : une AUTRE clé servie sous l'adresse du contact, et
    /// son vrai code ne correspond plus.
    func test_aSubstitutedContactKey_turnsTheMatchIntoAMismatch() throws {
        let vectors = try vectors()
        let pair = try XCTUnwrap(vectors.pairs.first)
        let local = try device(pair.local, in: vectors)
        let remote = try device(pair.remote, in: vectors)
        let other = try device("carol.1", in: vectors)
        let substituted = E2EESafetyNumberComputation.Device(userId: remote.userId, deviceId: remote.deviceId, identityKey: other.identityKey)

        let honest = try E2EESafetyNumberComputation.fingerprint(local: local, remote: remote)
        let attacked = try E2EESafetyNumberComputation.fingerprint(local: local, remote: substituted)

        XCTAssertEqual(E2EESafetyNumberComputation.verdict(of: pair.remoteSide.qrPayload, against: honest), .match)
        XCTAssertEqual(E2EESafetyNumberComputation.verdict(of: pair.remoteSide.qrPayload, against: attacked), .mismatch)
        XCTAssertNotEqual(attacked.displayable.formatted, pair.displayable)
    }
}

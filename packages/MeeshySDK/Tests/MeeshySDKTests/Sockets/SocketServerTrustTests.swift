import Security
import XCTest
@testable import MeeshySDK

/// #26648 — en WebSocket d'abord, le jeton du compte part dans la PREMIÈRE requête, sur une connexion TLS que
/// Starscream ouvre lui-même : c'est `SocketServerTrust` qui refuse un certificat inconnu.
final class SocketServerTrustTests: XCTestCase {

    /// Auto-signé pour `gate.meeshy.test`, EC P-256, serverAuth, du 2026-12-27 au 2029-03-06 : absent de tout magasin.
    private static let certificateBase64 = [
        "MIIBzzCCAXWgAwIBAgIURBISEeK5SXdQszGvbc8DbHPvhCowCgYIKoZIzj0EAwIwGzEZMBcGA1UEAwwQZ2F0ZS5tZWVzaHkudGVz",
        "dDAeFw0yNjEyMjcwMDU0MzVaFw0yOTAzMDYwMDU0MzVaMBsxGTAXBgNVBAMMEGdhdGUubWVlc2h5LnRlc3QwWTATBgcqhkjOPQIB",
        "BggqhkjOPQMBBwNCAARpZy9FJ4/db2+Jnst7FfQ1syyOANiOPe9f4oLpe8jViOasbCcPsRJFpTEVknYQ0PHLH1OPuPNLd5hyshRh",
        "Zj84o4GWMIGTMB0GA1UdDgQWBBRjMmGGbaWxy3aHl6eRX+3nCICEIzAfBgNVHSMEGDAWgBRjMmGGbaWxy3aHl6eRX+3nCICEIzAb",
        "BgNVHREEFDASghBnYXRlLm1lZXNoeS50ZXN0MBMGA1UdJQQMMAoGCCsGAQUFBwMBMA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/",
        "BAQDAgKEMAoGCCqGSM49BAMCA0gAMEUCIDtewn65zNxqRKn0BIFACYRjTwtwV1isgVRV6uLh2ioeAiEA667GcXscL91GQ7yvQb9H",
        "SfrZfZa4d2EdzrjvMDw1UpY=",
    ].joined()
    private static let certificatePin = "pniKTB1txhOS4Y/F+2jem+QLKDZcAfEcofm+fMII+kY="
    private static let host = "gate.meeshy.test"

    private func makeTrust(anchored: Bool) throws -> SecTrust {
        let der = try XCTUnwrap(Data(base64Encoded: Self.certificateBase64))
        let certificate = try XCTUnwrap(SecCertificateCreateWithData(nil, der as CFData))
        var trust: SecTrust?
        let status = SecTrustCreateWithCertificates(certificate, SecPolicyCreateBasicX509(), &trust)
        XCTAssertEqual(status, errSecSuccess)
        let created = try XCTUnwrap(trust)
        let insideValidity = Date(timeIntervalSince1970: 1_800_000_000)
        SecTrustSetVerifyDate(created, insideValidity as CFDate)
        if anchored {
            SecTrustSetAnchorCertificates(created, [certificate] as CFArray)
        }
        return created
    }

    func test_unknownCertificate_isRefused_evenWithoutAnyPin() throws {
        let sut = SocketServerTrust(pinSetProvider: { [] })

        XCTAssertFalse(try sut.accepts(makeTrust(anchored: false), host: Self.host))
    }

    func test_trustedChain_withoutPins_isAccepted() throws {
        let sut = SocketServerTrust(pinSetProvider: { [] })

        XCTAssertTrue(try sut.accepts(makeTrust(anchored: true), host: Self.host))
    }

    func test_trustedChain_forAnotherHost_isRefused() throws {
        let sut = SocketServerTrust(pinSetProvider: { [] })

        XCTAssertFalse(try sut.accepts(makeTrust(anchored: true), host: "gate.example.test"))
    }

    func test_trustedChain_missingTheConfiguredPin_isRefused() throws {
        let sut = SocketServerTrust(pinSetProvider: { ["AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="] })

        XCTAssertFalse(try sut.accepts(makeTrust(anchored: true), host: Self.host))
    }

    func test_trustedChain_matchingTheConfiguredPin_isAccepted() throws {
        let sut = SocketServerTrust(pinSetProvider: { [Self.certificatePin] })

        XCTAssertTrue(try sut.accepts(makeTrust(anchored: true), host: Self.host))
    }
}

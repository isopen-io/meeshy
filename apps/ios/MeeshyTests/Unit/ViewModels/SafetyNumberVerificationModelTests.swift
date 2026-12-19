import Combine
import MeeshyE2EE
import XCTest
@testable import Meeshy

/// **Le numéro de sécurité d'un contact se lit du coffre, et « vérifié » ne se
/// dit qu'après un code lu qui correspond** (#12520). Le calcul et la marque
/// sont tenus par le SDK (`E2EESafetyNumberTests`) ; ici, ce que l'écran en dit.
@MainActor
final class SafetyNumberVerificationModelTests: XCTestCase {

    private final class StubNumbers: EndToEndSafetyNumberProviding, @unchecked Sendable {
        private let lock = NSLock()
        private var served: [E2EESafetyNumber]?
        private var scans: [String: E2EESafetyNumberScan]
        private var asked: [(payload: String, peer: String, account: String)] = []
        /// Ce que le coffre rend APRÈS un code identique.
        var afterMatch: [E2EESafetyNumber]?
        let subject = PassthroughSubject<Void, Never>()

        init(_ served: [E2EESafetyNumber]?, scans: [String: E2EESafetyNumberScan] = [:]) {
            self.served = served
            self.scans = scans
        }

        func safetyNumbers(of peerUserId: String, as account: String) async -> [E2EESafetyNumber]? {
            lock.withLock { served }
        }

        func verifySafetyNumber(scanned payload: String, of peerUserId: String, as account: String) async -> E2EESafetyNumberScan? {
            lock.withLock {
                asked.append((payload, peerUserId, account))
                let scan = scans[payload]
                if scan?.verdict == .match, let afterMatch { served = afterMatch }
                return scan
            }
        }

        func serve(_ numbers: [E2EESafetyNumber]?) { lock.withLock { served = numbers } }

        var securityRevisions: AnyPublisher<Void, Never> { subject.eraseToAnyPublisher() }
        var askedPayloads: [String] { lock.withLock { asked.map { $0.payload } } }
        var askedPeers: [String] { lock.withLock { asked.map { $0.peer } } }
        var askedAccounts: [String] { lock.withLock { asked.map { $0.account } } }
    }

    private func number(_ deviceId: UInt32, verified: Bool = false) -> E2EESafetyNumber {
        E2EESafetyNumber(
            deviceId: deviceId, identityKey: Data([UInt8(deviceId)]), displayable: String(repeating: "\(deviceId)", count: 60),
            qrPayload: "qr-\(deviceId)", verifiedAt: verified ? Date(timeIntervalSince1970: 1) : nil
        )
    }

    private func model(_ stub: StubNumbers, peer: String = "bob", account: String = "alice") -> SafetyNumberVerificationModel {
        SafetyNumberVerificationModel(peerUserId: peer, account: account, provider: stub)
    }

    // MARK: - Lecture

    func test_load_knownDevices_showsTheirNumbers_unverified() async {
        let sut = model(StubNumbers([number(1)]))

        await sut.load()

        XCTAssertEqual(sut.loadState, .loaded)
        XCTAssertEqual(sut.numbers, [number(1)])
        XCTAssertEqual(sut.standing, .unverified)
    }

    func test_load_noDeviceOrSilentVault_isUnavailable_neverVerified() async {
        let silent: [[E2EESafetyNumber]?] = [[], nil]
        for served in silent {
            let sut = model(StubNumbers(served))

            await sut.load()

            XCTAssertEqual(sut.loadState, .unavailable)
            XCTAssertEqual(sut.numbers, [])
            XCTAssertEqual(sut.standing, .unavailable)
        }
    }

    func test_load_withoutPeerOrAccount_isUnavailable() async {
        for (peer, account) in [("", "alice"), ("bob", "")] {
            let sut = model(StubNumbers([number(1, verified: true)]), peer: peer, account: account)

            await sut.load()

            XCTAssertEqual(sut.loadState, .unavailable)
            XCTAssertEqual(sut.numbers, [])
        }
    }

    /// La clé a changé pendant que l'écran était ouvert : le coffre relu rend
    /// un numéro qui n'est plus vérifié, et l'écran le suit.
    func test_load_again_afterAKeyChange_dropsVerified() async {
        let stub = StubNumbers([number(1, verified: true)])
        let sut = model(stub)
        await sut.load()
        let before = sut.standing
        stub.serve([number(1)])

        await sut.load()

        XCTAssertEqual(before, .verified)
        XCTAssertEqual(sut.standing, .unverified)
    }

    func test_standing_anAddedDeviceBesideAVerifiedOne_isPartial() async {
        let sut = model(StubNumbers([number(1, verified: true), number(2)]))

        await sut.load()

        XCTAssertEqual(sut.standing, .partiallyVerified)
    }

    // MARK: - Le code lu

    func test_scanned_matchingCode_saysVerified_andRereadsTheVault() async {
        let stub = StubNumbers([number(1)], scans: ["good": E2EESafetyNumberScan(verdict: .match, deviceId: 1)])
        stub.afterMatch = [number(1, verified: true)]
        let sut = model(stub)
        await sut.load()

        await sut.scanned("good")

        XCTAssertEqual(sut.notice, .verified)
        XCTAssertEqual(sut.standing, .verified)
        XCTAssertEqual(stub.askedPeers, ["bob"])
        XCTAssertEqual(stub.askedAccounts, ["alice"])
    }

    func test_scanned_everyOtherVerdict_saysSo_andVerifiesNothing() async {
        let cases: [(E2EESafetyNumberScan?, SafetyNumberScanNotice)] = [
            (E2EESafetyNumberScan(verdict: .mismatch, deviceId: nil), .different),
            (E2EESafetyNumberScan(verdict: .unsupportedVersion, deviceId: nil), .unsupportedVersion),
            (E2EESafetyNumberScan(verdict: .unreadable, deviceId: nil), .unreadable),
            (nil, .failed),
        ]
        for (scan, expected) in cases {
            let stub = StubNumbers([number(1)], scans: scan.map { ["code": $0] } ?? [:])
            let sut = model(stub)
            await sut.load()

            await sut.scanned("code")

            XCTAssertEqual(sut.notice, expected)
            XCTAssertEqual(sut.standing, .unverified, "\(expected)")
        }
    }

    /// La caméra reste pointée : tant que le verdict est affiché, un code de
    /// plus n'est pas comparé.
    func test_scanned_whileAVerdictIsShown_isNotCompared() async {
        let stub = StubNumbers([number(1)], scans: ["first": E2EESafetyNumberScan(verdict: .mismatch, deviceId: nil)])
        let sut = model(stub)
        await sut.load()
        await sut.scanned("first")

        await sut.scanned("second")
        sut.notice = nil
        await sut.scanned("third")

        XCTAssertEqual(stub.askedPayloads, ["first", "third"])
    }

    func test_notice_onlyAMatchIsVerified() {
        XCTAssertEqual(SafetyNumberScanNotice.of(E2EESafetyNumberScan(verdict: .match, deviceId: 2)), .verified)
        XCTAssertEqual(SafetyNumberScanNotice.of(nil), .failed)
        let titles = [SafetyNumberScanNotice.verified, .different, .unsupportedVersion, .unreadable, .failed].map(\.title)
        XCTAssertEqual(Set(titles).count, titles.count, "chaque verdict a ses mots")
    }

    func test_standingText_everyStateHasItsOwnWords() {
        let labels = [E2EEPeerVerificationStanding.unavailable, .unverified, .partiallyVerified, .verified].map(SafetyNumberStandingText.label)

        XCTAssertEqual(Set(labels).count, labels.count)
        XCTAssertFalse(labels.contains(""))
    }
}

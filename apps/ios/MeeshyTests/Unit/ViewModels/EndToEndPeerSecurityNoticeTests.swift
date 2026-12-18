import Combine
import MeeshyE2EE
import XCTest
@testable import Meeshy

/// **Un changement chez un contact se DIT dans le fil, jusqu'à ce qu'il soit lu**
/// (#13196, #24342) : clé de sécurité remplacée ou appareil ajouté, dans un
/// tête-à-tête chiffré de bout en bout seulement ; « Compris » ne marque lu que
/// ce qui était affiché.
@MainActor
final class EndToEndPeerSecurityNoticeTests: XCTestCase {

    private final class StubSecurity: EndToEndPeerSecurityProviding, @unchecked Sendable {
        private let lock = NSLock()
        private var changes: [String: [E2EEPeerIdentityChange]]
        private var acknowledged: [Set<String>] = []
        /// Ce qui survient PENDANT que le bandeau est affiché, posé à la première lecture.
        var arrivingAfterFirstRead: [E2EEPeerIdentityChange] = []
        let subject = PassthroughSubject<Void, Never>()

        init(_ changes: [String: [E2EEPeerIdentityChange]] = [:]) { self.changes = changes }

        func unreadSecurityChanges(of peerUserId: String, as account: String) async -> [E2EEPeerIdentityChange] {
            lock.withLock {
                let read = changes[peerUserId] ?? []
                changes[peerUserId] = read + arrivingAfterFirstRead
                arrivingAfterFirstRead = []
                return read
            }
        }

        func markSecurityChangesRead(_ ids: Set<String>, of peerUserId: String, as account: String) async {
            lock.withLock {
                acknowledged.append(ids)
                changes[peerUserId] = (changes[peerUserId] ?? []).filter { !ids.contains($0.id) }
            }
        }

        func securityStanding(of peerUserId: String, as account: String) async -> EndToEndPeerStanding {
            lock.withLock { EndToEndPeerStanding(devicesKnown: true, hasUnreadChange: !(changes[peerUserId] ?? []).isEmpty) }
        }

        var securityRevisions: AnyPublisher<Void, Never> { subject.eraseToAnyPublisher() }
        var acknowledgedIds: [Set<String>] { lock.withLock { acknowledged } }
    }

    private func change(_ id: String, _ kind: E2EEPeerIdentityChange.Kind, device: UInt32 = 1, at seconds: TimeInterval = 0) -> E2EEPeerIdentityChange {
        E2EEPeerIdentityChange(id: id, kind: kind, deviceId: device, changedAt: Date(timeIntervalSince1970: seconds))
    }

    // MARK: - La règle du bandeau

    func test_notice_unreadKeyChangeInAnEndToEndDirect_saysTheKeyChanged() {
        let notice = EndToEndPeerSecurityBannerRule.notice(sealsEndToEnd: true, isDirect: true, unread: [change("a", .keyReplaced)])

        XCTAssertEqual(notice, .keyChanged)
    }

    func test_notice_onlyAnAddedDevice_saysADeviceWasAdded() {
        let notice = EndToEndPeerSecurityBannerRule.notice(sealsEndToEnd: true, isDirect: true, unread: [change("a", .deviceAdded, device: 2)])

        XCTAssertEqual(notice, .deviceAdded)
    }

    func test_notice_addedDeviceBesideAReplacedKey_saysTheKeyChanged() {
        let unread = [change("a", .deviceAdded, device: 2), change("b", .keyReplaced)]

        XCTAssertEqual(EndToEndPeerSecurityBannerRule.notice(sealsEndToEnd: true, isDirect: true, unread: unread), .keyChanged)
    }

    func test_notice_nothingUnreadOrNotAnEndToEndDirect_saysNothing() {
        let unread = [change("a", .keyReplaced)]

        XCTAssertNil(EndToEndPeerSecurityBannerRule.notice(sealsEndToEnd: true, isDirect: true, unread: []))
        XCTAssertNil(EndToEndPeerSecurityBannerRule.notice(sealsEndToEnd: false, isDirect: true, unread: unread))
        XCTAssertNil(EndToEndPeerSecurityBannerRule.notice(sealsEndToEnd: true, isDirect: false, unread: unread))
    }

    // MARK: - Le contact dont le bandeau ouvre le numéro de sécurité (#12520)

    func test_verificationTarget_endToEndDirectWithAPeer_isThatPeerForThatAccount() {
        let target = EndToEndPeerVerificationTarget.of(sealsEndToEnd: true, isDirect: true, peerUserId: "bob", account: "alice")

        XCTAssertEqual(target, EndToEndPeerVerificationTarget(peerUserId: "bob", account: "alice"))
    }

    func test_verificationTarget_anythingElse_isNone() {
        XCTAssertNil(EndToEndPeerVerificationTarget.of(sealsEndToEnd: false, isDirect: true, peerUserId: "bob", account: "alice"))
        XCTAssertNil(EndToEndPeerVerificationTarget.of(sealsEndToEnd: true, isDirect: false, peerUserId: "bob", account: "alice"))
        XCTAssertNil(EndToEndPeerVerificationTarget.of(sealsEndToEnd: true, isDirect: true, peerUserId: nil, account: "alice"))
        XCTAssertNil(EndToEndPeerVerificationTarget.of(sealsEndToEnd: true, isDirect: true, peerUserId: "", account: "alice"))
        XCTAssertNil(EndToEndPeerVerificationTarget.of(sealsEndToEnd: true, isDirect: true, peerUserId: "bob", account: ""))
    }

    func test_title_namedPeer_usesTheFirstNameOnly() {
        for notice in [EndToEndPeerSecurityNotice.keyChanged, .deviceAdded] {
            let title = EndToEndPeerSecurityBannerRule.title(notice, peerName: "Mama Ngono")

            XCTAssertTrue(title.contains("Mama"))
            XCTAssertFalse(title.contains("Ngono"))
        }
    }

    func test_title_unnamedPeer_isASentenceWithoutPlaceholder() {
        for notice in [EndToEndPeerSecurityNotice.keyChanged, .deviceAdded] {
            let title = EndToEndPeerSecurityBannerRule.title(notice, peerName: nil)

            XCTAssertFalse(title.isEmpty)
            XCTAssertFalse(title.contains("%@"))
        }
    }

    func test_title_theTwoNotices_doNotSayTheSameThing() {
        XCTAssertNotEqual(
            EndToEndPeerSecurityBannerRule.title(.keyChanged, peerName: "Mama"),
            EndToEndPeerSecurityBannerRule.title(.deviceAdded, peerName: "Mama")
        )
    }

    // MARK: - Ce que le fil sait, et ce que « Compris » marque lu

    func test_follow_peerWithAnUnreadChange_publishesIt() async {
        let security = StubSecurity(["peer": [change("a", .keyReplaced)]])
        let sut = EndToEndPeerSecurityAlertModel(security: security)

        await sut.follow(peerUserId: "peer", account: "me")

        XCTAssertEqual(sut.unread.map(\.id), ["a"])
    }

    func test_follow_anotherPeer_neverShowsThePreviousPeersChange() async {
        let security = StubSecurity(["peer": [change("a", .keyReplaced)]])
        let sut = EndToEndPeerSecurityAlertModel(security: security)
        await sut.follow(peerUserId: "peer", account: "me")

        await sut.follow(peerUserId: "someone-else", account: "me")

        XCTAssertEqual(sut.unread, [])
    }

    func test_follow_noPeer_showsNothing() async {
        let security = StubSecurity(["": [change("a", .keyReplaced)]])
        let sut = EndToEndPeerSecurityAlertModel(security: security)

        await sut.follow(peerUserId: "", account: "me")

        XCTAssertEqual(sut.unread, [])
    }

    func test_markShownRead_acknowledgesWhatWasShown_andTheBannerLeaves() async {
        let security = StubSecurity(["peer": [change("a", .keyReplaced), change("b", .deviceAdded, device: 2)]])
        let sut = EndToEndPeerSecurityAlertModel(security: security)
        await sut.follow(peerUserId: "peer", account: "me")

        await sut.markShownRead()

        XCTAssertEqual(security.acknowledgedIds, [["a", "b"]])
        XCTAssertEqual(sut.unread, [])
    }

    func test_markShownRead_changeArrivedWhileShown_staysUnread() async {
        let security = StubSecurity(["peer": [change("a", .keyReplaced)]])
        security.arrivingAfterFirstRead = [change("b", .keyReplaced, at: 10)]
        let sut = EndToEndPeerSecurityAlertModel(security: security)
        await sut.follow(peerUserId: "peer", account: "me")

        await sut.markShownRead()

        XCTAssertEqual(security.acknowledgedIds, [["a"]], "seul ce qui était affiché est marqué lu")
        XCTAssertEqual(sut.unread.map(\.id), ["b"], "le changement survenu depuis reste à lire")
    }

    func test_markShownRead_nothingShown_acknowledgesNothing() async {
        let security = StubSecurity()
        let sut = EndToEndPeerSecurityAlertModel(security: security)
        await sut.follow(peerUserId: "peer", account: "me")

        await sut.markShownRead()

        XCTAssertEqual(security.acknowledgedIds, [])
    }

    func test_refresh_changeLearnedAfterTheThreadOpened_appears() async {
        let security = StubSecurity()
        let sut = EndToEndPeerSecurityAlertModel(security: security)
        await sut.follow(peerUserId: "peer", account: "me")
        security.arrivingAfterFirstRead = [change("a", .deviceAdded, device: 2)]
        _ = await security.unreadSecurityChanges(of: "peer", as: "me")

        await sut.refresh()

        XCTAssertEqual(sut.unread.map(\.id), ["a"])
    }
}

import XCTest
import MeeshySDK
@testable import Meeshy

/// #23276 — l'app annonce `identity-ref` derrière un drapeau qu'on peut couper.
final class IdentityRefAnnouncementTests: XCTestCase {

    private func makeIsolatedDefaults() -> UserDefaults {
        UserDefaults(suiteName: "IdentityRefAnnouncementTests-\(UUID().uuidString)")!
    }

    override func tearDown() {
        for capability in IdentityRefAnnouncement.capabilities { ClientCapabilities.setEnabled(capability, false) }
        super.tearDown()
    }

    func test_isEnabled_noOverride_isOnByDefault() {
        XCTAssertTrue(IdentityRefAnnouncement.isEnabled(defaults: makeIsolatedDefaults(), environment: [:]))
    }

    func test_isEnabled_environmentOne_primesOverUserDefaultsFalse() {
        let defaults = makeIsolatedDefaults()
        defaults.set(false, forKey: IdentityRefAnnouncement.userDefaultsKey)
        XCTAssertTrue(IdentityRefAnnouncement.isEnabled(defaults: defaults, environment: [IdentityRefAnnouncement.environmentKey: "1"]))
    }

    func test_isEnabled_userDefaultsFalse_turnsItOff() {
        let defaults = makeIsolatedDefaults()
        defaults.set(false, forKey: IdentityRefAnnouncement.userDefaultsKey)
        XCTAssertFalse(IdentityRefAnnouncement.isEnabled(defaults: defaults, environment: [:]))
    }

    func test_isEnabled_environmentZero_primesOverUserDefaults() {
        let defaults = makeIsolatedDefaults()
        defaults.set(true, forKey: IdentityRefAnnouncement.userDefaultsKey)
        XCTAssertFalse(IdentityRefAnnouncement.isEnabled(defaults: defaults, environment: [IdentityRefAnnouncement.environmentKey: "0"]))
    }

    func test_apply_enabled_announcesIdentityRef() {
        IdentityRefAnnouncement.apply(defaults: makeIsolatedDefaults(), environment: [IdentityRefAnnouncement.environmentKey: "1"])
        XCTAssertTrue(ClientCapabilities.headerValue().split(separator: ",").contains("identity-ref"))
    }

    func test_apply_cutOff_withdrawsIdentityRef() {
        IdentityRefAnnouncement.apply(defaults: makeIsolatedDefaults(), environment: [IdentityRefAnnouncement.environmentKey: "1"])
        IdentityRefAnnouncement.apply(defaults: makeIsolatedDefaults(), environment: [IdentityRefAnnouncement.environmentKey: "0"])
        XCTAssertFalse(ClientCapabilities.headerValue().split(separator: ",").contains("identity-ref"))
    }

    func test_apply_enabled_announcesSurfaceCapabilitiesOnlyInsideTheirReads() async {
        IdentityRefAnnouncement.apply(defaults: makeIsolatedDefaults(), environment: [IdentityRefAnnouncement.environmentKey: "1"])
        let outside = ClientCapabilities.headerValue().split(separator: ",").map(String.init)
        let inside = await ClientCapabilities.announcing(.identityRefFeed) {
            ClientCapabilities.headerValue().split(separator: ",").map(String.init)
        }

        XCTAssertFalse(outside.contains("identity-ref-feed"))
        XCTAssertTrue(inside.contains("identity-ref-feed"))
        XCTAssertFalse(inside.contains("identity-ref-messages"))
    }

    func test_apply_cutOff_withdrawsSurfaceCapabilitiesEvenInsideTheirReads() async {
        IdentityRefAnnouncement.apply(defaults: makeIsolatedDefaults(), environment: [IdentityRefAnnouncement.environmentKey: "1"])
        IdentityRefAnnouncement.apply(defaults: makeIsolatedDefaults(), environment: [IdentityRefAnnouncement.environmentKey: "0"])
        let inside = await ClientCapabilities.announcing(.identityRefMessages) {
            ClientCapabilities.headerValue().split(separator: ",").map(String.init)
        }

        XCTAssertFalse(inside.contains("identity-ref-messages"))
    }
}

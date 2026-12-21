import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// Accessibility guard for the friend row in `ContactsListTab` (`FriendRow`).
///
/// The row applies `.accessibilityElement(children: .combine)` and then an
/// explicit `.accessibilityLabel`, which (per SwiftUI semantics) REPLACES the
/// combined children. The composed label must therefore restate everything the
/// row shows visually — the display name, the `@username`, and the presence
/// detail ("en ligne" / "vu il y a X" / "hors ligne") — otherwise VoiceOver
/// users only hear the name and a generic online/offline flag while sighted
/// users also read the handle and when the contact was last seen.
///
/// The composition moved to `FriendRowSpeech` (vue Amis v2, #22468), a pure
/// law: the row is checked at source level, the label behaviourally.
@MainActor
final class ContactsListTabAccessibilityTests: XCTestCase {

    private func contactsListTabSource() throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Contacts/ContactsListTab.swift")
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    private let lastActive = Date(timeIntervalSinceNow: -720)

    private func label(presence: PresenceState, lastActiveAt: Date?) -> String {
        let detail = FriendRowDetail.parts(circle: nil, distance: nil, presence: presence,
                                           lastActiveAt: lastActiveAt, at: Date())
        return FriendRowSpeech.label(name: "Awa", username: "awa", presence: presence, detail: detail,
                                     flameDays: nil, battery: nil, listening: nil)
    }

    func test_contactRow_composesAccessibilityLabelViaFriendRowSpeech() throws {
        let source = try contactsListTabSource()
        guard let range = source.range(of: ".accessibilityLabel(FriendRowSpeech.label(") else {
            XCTFail("The friend row must compose its VoiceOver label via FriendRowSpeech.label(…)"); return
        }
        let call = String(source[range.lowerBound...].prefix(400))
        XCTAssertTrue(
            call.contains("presence: presence,"),
            "The label must reuse the same resolved presence state (PresenceManager.resolvedState) as the " +
            "avatar dot — never the raw user.isOnline flag, which would contradict the dot on the 1/3/5 boundary."
        )
        XCTAssertTrue(call.contains("username: user.username,"), "The label must restate the @username.")
        XCTAssertTrue(call.contains("detail: parts,"), "The label must say the detail line the row shows.")
    }

    func test_contactRowAccessibilityLabel_restatesHandleAndPresence() {
        let online = label(presence: .online, lastActiveAt: lastActive)
        XCTAssertTrue(online.hasPrefix("Awa, @awa"), "The label must restate the @username the row shows visually.")
        XCTAssertTrue(online.contains(String(localized: "contacts.list.online.lower", defaultValue: "en ligne", bundle: .main)))
        XCTAssertFalse(online.contains(FriendRowDetail.lastSeenText(lastActive)), "online: the dot says it, no last seen")

        let offline = label(presence: .offline, lastActiveAt: lastActive)
        XCTAssertTrue(
            offline.contains(FriendRowDetail.lastSeenText(lastActive)),
            "The composed label must restate the 'last seen X' relative time that the row shows visually " +
            "when the contact is offline (WCAG 1.3.1)."
        )

        let unknown = label(presence: .offline, lastActiveAt: nil)
        XCTAssertTrue(unknown.contains(String(localized: "contacts.list.offline.lower", defaultValue: "hors ligne", bundle: .main)))
    }
}

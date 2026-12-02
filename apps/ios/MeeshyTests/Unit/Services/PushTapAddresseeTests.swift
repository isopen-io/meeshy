import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// ios-systeme-6 (#18911) — le compte que désigne un toucher de bannière.
///
/// Au toucher, l'application marque la charge du compte que l'appareil désigne
/// alors : `nil` après une déconnexion, le compte persisté au lancement à froid.
/// Une charge qui NOMME son destinataire (FCM) pour un autre compte n'est
/// adressée à personne.
@MainActor
final class PushTapAddresseeTests: XCTestCase {

    func test_resolve_withASession_marksTheTapWithTheActiveAccount() {
        XCTAssertEqual(PushTapAddressee.resolve(userInfo: ["type": "message"], currentUserId: "user-B"), "user-B")
    }

    func test_resolve_withoutASession_marksNothing() {
        XCTAssertNil(PushTapAddressee.resolve(userInfo: ["type": "message"], currentUserId: nil))
    }

    func test_resolve_whenThePayloadNamesAnotherRecipient_marksNothing() {
        XCTAssertNil(PushTapAddressee.resolve(
            userInfo: ["type": "message", "recipientUserId": "user-A"], currentUserId: "user-B"))
    }

    func test_resolve_whenThePayloadNamesTheActiveAccount_marksIt() {
        XCTAssertEqual(PushTapAddressee.resolve(
            userInfo: ["type": "message", "recipientUserId": "user-B"], currentUserId: "user-B"), "user-B")
    }

    // MARK: - Le compte qu'un toucher OUVRE (#21300)

    private func route(recipient: String?, active: String? = "user-B", kept: Set<String> = ["user-A"],
                       saved: [String] = ["user-A", "user-B", "user-C"]) -> PushTapAccountRoute {
        PushTapAccountRoute.resolve(recipient: recipient, activeUserId: active, savedAccountIds: saved,
                                    hasPreservedSession: { kept.contains($0) })
    }

    func test_route_aPayloadThatNamesNoRecipient_opensUnderTheActiveAccount() {
        XCTAssertEqual(route(recipient: nil), .activeAccount)
    }

    func test_route_aPayloadForTheActiveAccount_opensDirectly() {
        XCTAssertEqual(route(recipient: "user-B"), .activeAccount)
    }

    func test_route_aPayloadForAKeptAccount_switchesToIt() {
        XCTAssertEqual(route(recipient: "user-A"), .keptAccount(id: "user-A"))
    }

    func test_route_aPayloadForASavedAccountWithoutSession_asksItsSignIn() {
        XCTAssertEqual(route(recipient: "user-C"), .signedOutAccount(id: "user-C"))
    }

    func test_route_aPayloadForAnUnknownAccount_opensNothing() {
        XCTAssertEqual(route(recipient: "user-Z"), .unknownAccount)
    }

    func test_route_withoutAnActiveSession_aKeptAccountIsStillOpened() {
        XCTAssertEqual(route(recipient: "user-A", active: nil), .keptAccount(id: "user-A"))
    }

    func test_recipient_readsEitherKeyAndIgnoresBlanks() {
        XCTAssertEqual(PushTapAccountRoute.recipient(of: ["recipientUserId": " user-A "]), "user-A")
        XCTAssertEqual(PushTapAccountRoute.recipient(of: ["recipientId": "user-A"]), "user-A")
        XCTAssertNil(PushTapAccountRoute.recipient(of: ["recipientUserId": "  "]))
    }

    // MARK: - Le toucher, de bout en bout

    private final class SwitchRecorder {
        var events: [String] = []
        var published: [(conversationId: String?, addressee: String?)] = []
    }

    private func tapSwitch(_ recorder: SwitchRecorder, active: String? = "user-B", switchSucceeds: Bool = true) -> PushTapAccountSwitch {
        PushTapAccountSwitch(
            activeUserId: { active },
            savedAccountIds: { ["user-A", "user-B", "user-C"] },
            hasPreservedSession: { $0 == "user-A" },
            switchAccount: { id in
                recorder.events.append("switch:\(id)")
                return switchSucceeds
            },
            presentSignIn: { id in recorder.events.append("signIn:\(id)") },
            publish: { userInfo, addressee in
                recorder.events.append("publish:\(addressee ?? "nil")")
                recorder.published.append((userInfo["conversationId"] as? String, addressee))
            }
        )
    }

    private func message(for recipient: String?) -> [AnyHashable: Any] {
        var userInfo: [AnyHashable: Any] = ["type": "new_message", "conversationId": "conv-1"]
        if let recipient { userInfo["recipientUserId"] = recipient }
        return userInfo
    }

    func test_open_forTheActiveAccount_publishesAtOnceUnderIt() async {
        let recorder = SwitchRecorder()

        await tapSwitch(recorder).open(message(for: "user-B"))?.value

        XCTAssertEqual(recorder.events, ["publish:user-B"])
    }

    func test_open_forAKeptAccount_switchesThenOpensTheConversationUnderIt() async {
        let recorder = SwitchRecorder()

        await tapSwitch(recorder).open(message(for: "user-A"))?.value

        XCTAssertEqual(recorder.events, ["switch:user-A", "publish:user-A"],
                       "la permutation d'abord, la conversation ensuite, sous le compte destinataire")
        XCTAssertEqual(recorder.published.first?.conversationId, "conv-1")
    }

    func test_open_whenTheSwitchFails_neverOpensTheConversationUnderTheActiveAccount() async {
        let recorder = SwitchRecorder()

        await tapSwitch(recorder, switchSucceeds: false).open(message(for: "user-A"))?.value

        XCTAssertEqual(recorder.events, ["switch:user-A"])
        XCTAssertTrue(recorder.published.isEmpty, "la conversation de A ne s'ouvre jamais dans la session de B")
    }

    func test_open_forASignedOutAccount_presentsItsSignInWithoutOpeningAnything() async {
        let recorder = SwitchRecorder()

        await tapSwitch(recorder).open(message(for: "user-C"))?.value

        XCTAssertEqual(recorder.events, ["signIn:user-C"])
    }

    func test_open_forAnUnknownAccount_doesNothing() async {
        let recorder = SwitchRecorder()

        await tapSwitch(recorder).open(message(for: "user-Z"))?.value

        XCTAssertEqual(recorder.events, [])
    }

    func test_open_aPayloadThatNamesNoRecipient_keepsOpeningUnderTheActiveAccount() async {
        let recorder = SwitchRecorder()

        await tapSwitch(recorder).open(message(for: nil))?.value

        XCTAssertEqual(recorder.events, ["publish:user-B"])
    }
}

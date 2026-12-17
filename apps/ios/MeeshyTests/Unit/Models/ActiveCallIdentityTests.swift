import XCTest
@testable import Meeshy

/// #24185 — une surface qui annonce un appel en cours sait si CET appareil y est déjà : la ligne de
/// liste et la bulle du fil disent alors « Vous êtes dans l'appel » (le geste ramène l'écran d'appel,
/// `LiveCallJoiner`), et ne proposent rien pendant que l'appareil sonne (le bandeau porte la réponse).
@MainActor
final class ActiveCallIdentityTests: XCTestCase {

    private func identity(_ state: CallState, call: String? = "call1", conversation: String? = "conv1") -> ActiveCallIdentity {
        ActiveCallIdentity(callId: call, conversationId: conversation, state: state)
    }

    func test_inAnEstablishedCall_theDeviceIsIn_byCallAndByConversation() {
        for state: CallState in [.connected, .connecting, .offering, .reconnecting(attempt: 1), .ringing(isOutgoing: true)] {
            let id = identity(state)
            XCTAssertEqual(id.presence(callId: "call1"), .inTheCall, "\(state)")
            XCTAssertEqual(id.presence(conversationId: "conv1"), .inTheCall, "\(state)")
            XCTAssertEqual(id.presence(callId: "other"), .notIn)
            XCTAssertEqual(id.presence(conversationId: "other"), .notIn)
        }
    }

    func test_whileThisDeviceRings_theSurfaceOffersNothing() {
        let id = identity(.ringing(isOutgoing: false))
        XCTAssertEqual(id.presence(callId: "call1"), .ringingHere)
        XCTAssertEqual(id.presence(conversationId: "conv1"), .ringingHere)
    }

    func test_withoutACall_nothingIsHeld() {
        XCTAssertEqual(ActiveCallIdentity.none.presence(callId: "call1"), .notIn)
        XCTAssertEqual(identity(.idle).presence(conversationId: "conv1"), .notIn)
        XCTAssertEqual(identity(.ended(reason: .remote)).presence(callId: "call1"), .notIn)
        XCTAssertEqual(identity(.connected, call: nil, conversation: nil).presence(conversationId: "conv1"), .notIn)
    }

    func test_theBubbleSaysYouAreInTheCall_andTheWordIsTranslated() {
        XCTAssertEqual(LiveCallSelfCopy.inTheCall, String(localized: "call.live.self.in", bundle: .main))
        XCTAssertNotEqual(LiveCallSelfCopy.inTheCall, "call.live.self.in")
    }

    /// #24305 — « Joindre » (actionnable) en couleur primaire ; « Dedans » (informatif) au vert de la ligne.
    func test_theListRowSaysItShort_andVoiceOverKeepsTheSentence() throws {
        XCTAssertLessThan(LiveCallSelfCopy.inTheCallShort.count, LiveCallSelfCopy.inTheCall.count)
        XCTAssertNotEqual(LiveCallSelfCopy.inTheCallShort, "call.list.inside")
        XCTAssertNotEqual(LiveCallSelfCopy.enter, "call.list.enter")
        let line = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationPreviewLine.swift"))
        XCTAssertTrue(line.contains("Text(joinPresence == .inTheCall ? LiveCallSelfCopy.inTheCallShort : LiveCallSelfCopy.enter)"))
        XCTAssertTrue(line.contains(".background(Capsule().fill(joinPresence == .inTheCall ? MeeshyColors.success : MeeshyColors.brandPrimary))"))
        XCTAssertFalse(line.contains("CallDurationTick"), "#24312 — la ligne ne dit pas la durée : le bandeau d'appel la porte, la ligne ne se redessine pas à la seconde")
        XCTAssertTrue(line.contains("? LiveCallSelfCopy.inTheCall\n"))
    }

    /// #24312 — la pastille « Joindre » / « Dedans » se range à DROITE de la ligne, le texte à gauche.
    func test_theJoinChip_sitsOnTheRightOfTheRow() throws {
        let line = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationPreviewLine.swift"))
        let guarded = try XCTUnwrap(line.range(of: "if preview.offersJoin, let onJoin, joinPresence != .ringingHere {"))
        let chip = try XCTUnwrap(line.range(of: "Button(action: onJoin)", range: guarded.upperBound ..< line.endIndex))
        let between = line[guarded.upperBound ..< chip.lowerBound]
        XCTAssertTrue(between.contains("Spacer(minLength:"), "un ressort pousse la pastille au bord droit")
    }

    func test_surfacesReadTheIdentity_fromTheRootOnly() throws {
        let layer = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/RootLayers/CallPresentationLayer.swift"))
        XCTAssertTrue(layer.contains(".environment(\\.activeCallIdentity, ActiveCallIdentity(of: callManager))"))
        let line = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationPreviewLine.swift"))
        XCTAssertTrue(line.contains("activeCallIdentity.presence(conversationId: conversation.id)"))
        let bubble = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/Bubble/BubbleCallNoticeView.swift"))
        XCTAssertTrue(bubble.contains("activeCallIdentity.presence(callId: notice.summary.callId)"))
    }
}

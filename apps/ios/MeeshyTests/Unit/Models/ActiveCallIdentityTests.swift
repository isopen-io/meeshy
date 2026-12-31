import SwiftUI
import XCTest
import MeeshyUI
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
        XCTAssertEqual(identity(.connected, call: nil, conversation: nil).presence(conversationId: "conv1"), .notIn)
    }

    /// #24323 — l'appel vient de finir SUR cet appareil : la liste garde encore l'appel en cours du
    /// serveur une fraction de seconde. La surface ne propose alors rien (ni « Joindre » ni « Dedans ») :
    /// proposer de joindre un appel qui vient de finir est un état faux.
    func test_rightAfterTheCallEndsHere_theSurfaceOffersNothing() {
        let id = identity(.ended(reason: .remote))
        XCTAssertEqual(id.presence(callId: "call1"), .endedHere)
        XCTAssertEqual(id.presence(conversationId: "conv1"), .endedHere)
        XCTAssertEqual(id.presence(callId: "other"), .notIn)
        XCTAssertFalse(ActiveCallIdentity.Presence.endedHere.showsListChip)
        XCTAssertFalse(ActiveCallIdentity.Presence.ringingHere.showsListChip)
        XCTAssertTrue(ActiveCallIdentity.Presence.inTheCall.showsListChip)
        XCTAssertTrue(ActiveCallIdentity.Presence.notIn.showsListChip)
    }

    /// #24323 — l'identité posée à la racine garde l'appel qui vient de finir pendant son état `.ended`.
    func test_theRootIdentity_keepsTheCallThatJustEnded() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Models/ActiveCallIdentity.swift"))
        XCTAssertTrue(source.contains("guard let manager, manager.callState.isActive || manager.callState.isEnded else {"))
    }

    /// #24323 — la pastille ne disparaît pas d'un coup : elle se résorbe en fondu, au bord droit.
    func test_theJoinChip_fadesAway_neverVanishesDry() throws {
        let line = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationPreviewLine.swift"))
        XCTAssertTrue(line.contains(".transition(.opacity.combined(with: .scale(scale: 0.85, anchor: .trailing)))"))
        XCTAssertTrue(line.contains(".animation(MeeshyMotion.animation(.rise, reduce: reduceMotion), value: joinPresence)"))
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
        XCTAssertTrue(line.contains(".background(Capsule().fill(joinPresence.listChipFill))"))
        XCTAssertTrue(line.contains(".foregroundStyle(joinPresence.listChipInk)"))
        XCTAssertFalse(line.contains("CallDurationTick"), "#24312 — la ligne ne dit pas la durée : le bandeau d'appel la porte, la ligne ne se redessine pas à la seconde")
        XCTAssertTrue(line.contains("? LiveCallSelfCopy.inTheCall\n"))
    }

    /// #26823 — « Dedans » s'écrivait en blanc sur le vert (1,92:1). Le vert ne change pas, l'encre si ; les deux sont
    /// les mêmes en clair et en sombre, la pastille peignant son propre fond.
    func test_insideChip_isReadableOnItsGreen_inBothThemes() {
        let inside = ActiveCallIdentity.Presence.inTheCall
        XCTAssertEqual(inside.listChipFill, MeeshyColors.success, "le vert de la ligne ne change pas")
        XCTAssertLessThan(CallBannerContrast.contrastRatio(.white, inside.listChipFill), 4.5, "le blanc n'y tient pas")
        for style in [UIUserInterfaceStyle.light, .dark] {
            let traits = UITraitCollection(userInterfaceStyle: style)
            let ink = Color(uiColor: UIColor(inside.listChipInk).resolvedColor(with: traits))
            let fill = Color(uiColor: UIColor(inside.listChipFill).resolvedColor(with: traits))
            XCTAssertGreaterThanOrEqual(CallBannerContrast.contrastRatio(ink, fill), 4.5, "\(style)")
        }
    }

    func test_joinChip_keepsItsActionableColour() {
        XCTAssertEqual(ActiveCallIdentity.Presence.notIn.listChipFill, MeeshyColors.brandPrimary)
        XCTAssertEqual(ActiveCallIdentity.Presence.notIn.listChipInk, .white)
    }

    /// #24312 — la pastille « Joindre » / « Dedans » se range à DROITE de la ligne, le texte à gauche.
    func test_theJoinChip_sitsOnTheRightOfTheRow() throws {
        let line = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationPreviewLine.swift"))
        let guarded = try XCTUnwrap(line.range(of: "if preview.offersJoin, let onJoin, joinPresence.showsListChip {"))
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

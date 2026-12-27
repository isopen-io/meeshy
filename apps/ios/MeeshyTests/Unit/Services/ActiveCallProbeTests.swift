import XCTest
import MeeshySDK
@testable import Meeshy

/// #26649 : ouvrir un fil ne demande plus « un appel est-il en cours ? » quand la ligne de la liste le dit déjà.
@MainActor
final class ActiveCallProbeTests: XCTestCase {

    private func row(activeCall: ConversationActiveCall? = nil) -> Conversation {
        var conversation = Conversation(id: "conv-1", identifier: "c1", type: .direct)
        conversation.activeCall = activeCall
        return conversation
    }

    private func makeSUT(listIsCurrent: Bool, row: Conversation?) -> ActiveCallProbe {
        ActiveCallProbe(listIsCurrent: { listIsCurrent }, row: { id in row?.id == id ? row : nil })
    }

    func test_currentRowWithoutACall_asksNothing() async {
        let needed = await makeSUT(listIsCurrent: true, row: row()).isNeeded(in: "conv-1")
        XCTAssertFalse(needed)
    }

    func test_rowAnnouncingACall_asks() async {
        let call = ConversationActiveCall(id: "call-1", kind: "audio", participantCount: 2, startedAt: Date())
        let needed = await makeSUT(listIsCurrent: true, row: row(activeCall: call)).isNeeded(in: "conv-1")
        XCTAssertTrue(needed, "rejoindre demande la session complète, et une fin manquée laisserait la ligne mentir")
    }

    func test_listNotCaughtUp_asks() async {
        let needed = await makeSUT(listIsCurrent: false, row: row()).isNeeded(in: "conv-1")
        XCTAssertTrue(needed, "un appel né pendant la coupure n'est pas encore sur la ligne")
    }

    func test_threadWithoutARow_asks() async {
        let needed = await makeSUT(listIsCurrent: true, row: nil).isNeeded(in: "conv-1")
        XCTAssertTrue(needed, "ouvert par une notification ou un lien : la passerelle est la seule source")
    }
}

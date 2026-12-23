import XCTest
@testable import Meeshy

/// #26055 — « Ajouter au Kernel » sur un message entier : le serveur le permet et le message se garde, ou l'entrée manque.
@MainActor
final class KernelKeptMenuTests: XCTestCase {
    private func menu(_ change: (inout MessageMenuContext) -> Void) -> [PrimaryAction] {
        var context = MessageMenuContext(isMine: false, canEdit: false, canDelete: false, hasText: true, hasMedia: false,
                                         hasTimebasedMedia: false, isPinned: false, isStarred: false, isEdited: false, hasEditRevisions: false)
        context.offersKernel = true
        change(&context)
        return MessageActionResolver.primaryActions(context)
    }

    func test_text_isKeptWhole_onlyWhenTheServerCan() {
        XCTAssertTrue(menu { $0.keepsWholeMessage = true }.contains(.keepInKernel))
        XCTAssertFalse(menu { $0.keepsWholeMessage = false }.contains(.keepInKernel), "sans dossier servi, un texte n'a rien à garder")
    }

    func test_withoutKernel_nothingIsOffered() {
        XCTAssertFalse(menu { $0.keepsWholeMessage = true; $0.offersKernel = false }.contains(.keepInKernel))
    }

    func test_onePiece_isStillKeptAlone_onAnOlderServer() {
        XCTAssertTrue(menu { $0.saveableAttachmentCount = 1 }.contains(.keepInKernel))
        XCTAssertFalse(menu { $0.saveableAttachmentCount = 3 }.contains(.keepInKernel))
    }

    func test_theEntryAppearsOnce() {
        let actions = menu { $0.saveableAttachmentCount = 1; $0.keepsWholeMessage = true }
        XCTAssertEqual(actions.filter { $0 == .keepInKernel }.count, 1)
    }

    /// Un message chargé : répondre, éditer, sélectionner, traduire, copier, imager, et garder.
    private func crowded(_ context: inout MessageMenuContext) {
        context = MessageMenuContext(isMine: true, canEdit: true, canDelete: true, hasText: true, hasMedia: false, hasTimebasedMedia: false,
                                     isPinned: false, isStarred: false, isEdited: false, hasEditRevisions: false)
        context.offersKernel = true
        context.keepsWholeMessage = true
    }

    func test_beyondSix_theKernelYields_neverCopyNorReply() {
        var without: [PrimaryAction] = []
        let actions = menu { crowded(&$0); var bare = $0; bare.keepsWholeMessage = false; without = MessageActionResolver.primaryActions(bare) }

        XCTAssertTrue(actions.contains(.copy))
        XCTAssertTrue(actions.contains(.reply))
        XCTAssertFalse(actions.contains(.keepInKernel))
        XCTAssertEqual(actions, without, "garder un message ne déplace aucun geste quotidien")
    }

    func test_theMoreSheet_offersWhatTheListGaveUp() {
        var context = MessageMenuContext.closed
        crowded(&context)

        guard case .actions(let items)? = MessageActionResolver.moreSections(context).first else { return XCTFail("« Plus… » a ses actions") }

        XCTAssertTrue(items.contains(.keepInKernel))
        XCTAssertEqual(MoreItem.keepInKernel.verb, PrimaryAction.keepInKernel.verb)
    }

    func test_onePhoto_keepsItsCurrentPlace_whateverTheServer() {
        let older = menu { crowded(&$0); $0.saveableAttachmentCount = 1; $0.keepsWholeMessage = false }
        let newer = menu { crowded(&$0); $0.saveableAttachmentCount = 1 }

        XCTAssertEqual(newer, older)
        XCTAssertTrue(newer.contains(.keepInKernel))
    }
}

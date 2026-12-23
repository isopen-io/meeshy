import MeeshySDK
import SwiftUI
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

    // MARK: - La feuille « Envoyer » (#26192)

    private func context(_ change: (inout MessageMenuContext) -> Void = { _ in }) -> MessageMenuContext {
        var context = MessageMenuContext(isMine: false, canEdit: false, canDelete: false, hasText: true, hasMedia: false,
                                         hasTimebasedMedia: false, isPinned: false, isStarred: false, isEdited: false, hasEditRevisions: false)
        context.offersKernel = true
        change(&context)
        return context
    }

    private func piece(_ id: String, _ mimeType: String) -> MessageAttachment {
        MessageAttachment(id: id, mimeType: mimeType, fileUrl: "https://gate.meeshy.me/f/\(id)")
    }

    private func sending(_ message: Message, piece: String? = nil) -> ConversationComposerState {
        var state = ConversationComposerState()
        state.forward([message])
        state.forwardPieceId = piece
        return state
    }

    private func message(_ attachments: [MessageAttachment] = []) -> Message {
        Message(id: "m1", conversationId: "c1", senderId: "u2", content: "https://meeshy.me", originalLanguage: "fr", attachments: attachments)
    }

    func test_sendSheet_offersALink_onlyWhenTheServerKeepsMessages() {
        XCTAssertTrue(sending(message()).offersKernelKeep(menu: context { $0.keepsWholeMessage = true }))
        XCTAssertFalse(sending(message()).offersKernelKeep(menu: context()))
    }

    func test_sendSheet_offersASinglePhotoOrDocument_onAnyServer() {
        for mimeType in ["image/jpeg", "application/pdf", "audio/mp4"] {
            let state = sending(message([piece("a1", mimeType)]))
            XCTAssertTrue(state.offersKernelKeep(menu: context { $0.saveableAttachmentCount = 1 }), mimeType)
        }
    }

    func test_sendSheet_offersTheChosenPiece_whateverItsKind() {
        let album = message([piece("a1", "image/jpeg"), piece("a2", "application/pdf")])
        for id in ["a1", "a2"] {
            XCTAssertTrue(sending(album, piece: id).offersKernelKeep(menu: context { $0.saveableAttachmentCount = 2 }), id)
        }
        XCTAssertFalse(sending(album, piece: "ailleurs").offersKernelKeep(menu: context { $0.saveableAttachmentCount = 2 }))
    }

    func test_sendSheet_protectedOrWithoutKernelOrSeveralMessages_offersNothing() {
        let photo = message([piece("a1", "image/jpeg")])
        let served = context { $0.saveableAttachmentCount = 1; $0.keepsWholeMessage = true }
        let withheld: [(inout MessageMenuContext) -> Void] = [
            { $0.offersKernel = false }, { $0.isViewOnce = true }, { $0.isBlurred = true }, { $0.isGone = true },
        ]
        for change in withheld {
            var menu = served
            change(&menu)
            XCTAssertFalse(sending(photo).offersKernelKeep(menu: menu))
        }
        var several = ConversationComposerState()
        several.forward([photo, message()])
        XCTAssertFalse(several.offersKernelKeep(menu: served))
    }

    func test_sendSheet_tapHoldsWhatWasSent_untilTheSheetIsGone() {
        let host = StateBox(sending(message([piece("a1", "image/jpeg"), piece("a2", "application/pdf")]), piece: "a2"))
        let keep = host.binding.kernelKeep(menu: context { $0.saveableAttachmentCount = 2 })

        XCTAssertEqual(keep?.title, MessageActionVerb.keepInKernel.label, "le mot du menu")
        host.state.closeForward()
        keep?.perform(.text(""))

        XCTAssertNil(host.state.forwardMessage)
        XCTAssertEqual(host.state.pendingKernelKeep?.message.id, "m1")
        XCTAssertEqual(host.state.pendingKernelKeep?.pieceId, "a2")
    }

    @MainActor
    private final class StateBox {
        var state: ConversationComposerState
        init(_ state: ConversationComposerState) { self.state = state }
        nonisolated deinit {}
        var binding: Binding<ConversationComposerState> { Binding(get: { self.state }, set: { self.state = $0 }) }
    }
}

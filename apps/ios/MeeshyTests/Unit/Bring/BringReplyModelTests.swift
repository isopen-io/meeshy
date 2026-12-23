import Combine
import UIKit
import XCTest
import MeeshySDK
@testable import Meeshy

/// Répondre sans quitter la sonnerie (#26050) : envoyer arrête le Bring puis envoie une fois ; ce qui ne part pas reste
/// dans le panneau ; une conversation chiffrée ne reçoit jamais de clair.
@MainActor
final class BringReplyModelTests: XCTestCase {

    private static let bringId = "00000000000000000000b126"

    private final class Journal {
        var steps: [String] = []
        var account: String? = "me"
    }

    private struct Rig {
        let sut: BringReplyModel
        let words: FakeBringWords
        let share: FakeShareDelivery
        let journal: Journal
    }

    private func makeRig(sealed: Bool? = false, openError: Error? = nil) -> Rig {
        let words = FakeBringWords(sealed: sealed)
        let share = FakeShareDelivery()
        let journal = Journal()
        let sut = BringReplyModel(
            bring: BringRing(bringId: Self.bringId, fromUserId: "alice", toUserId: "me", sentAt: "", expiresAt: ""),
            words: words, share: { share }, account: { journal.account },
            stop: { journal.steps.append("arrêt") }, finish: { journal.steps.append("fermé") },
            leave: { journal.steps.append("quitté") },
            open: { userId in
                if let openError { throw openError }
                journal.steps.append("conversation \(userId)")
            })
        return Rig(sut: sut, words: words, share: share, journal: journal)
    }

    private func photo() -> ProfileQuickPiece {
        ProfileQuickPiece(id: "p1", fileURL: URL(fileURLWithPath: "/tmp/p1.jpg"), mimeType: "image/jpeg", bytes: 4, name: "p1.jpg")
    }

    private func sticker() -> PendingSticker {
        let image = UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8)).image { $0.fill(CGRect(x: 0, y: 0, width: 8, height: 8)) }
        return PendingSticker(image: image, sticker: .emoji("👋"))
    }

    func test_text_stopsTheBring_thenLeavesOnce_andClosesThePanel() async throws {
        let rig = makeRig()
        await rig.sut.composer.resolveRoute()

        await rig.sut.send(text: "  Je sors du métro ")

        XCTAssertEqual(rig.journal.steps, ["arrêt", "fermé"])
        XCTAssertEqual(rig.words.sent.map(\.text), ["Je sors du métro"])
        XCTAssertEqual(rig.words.sent.first?.link, .reply(to: Self.bringId))
        XCTAssertTrue(rig.share.requests.isEmpty)
        XCTAssertNil(rig.sut.failure)
    }

    func test_doubleTouch_sendsOneMessage() async {
        let rig = makeRig()
        rig.words.delay = 50_000_000

        let sut = rig.sut
        async let first: Void = sut.send(text: "J’arrive")
        async let second: Void = sut.send(text: "J’arrive")
        _ = await (first, second)

        XCTAssertEqual(rig.words.sent.count, 1)
    }

    /// Clé absente ou chiffrement en échec : rien ne part ailleurs, le texte reste, et la reprise renvoie le même message.
    func test_sealingFails_keepsTheText_andRetriesTheSameMessage() async {
        let rig = makeRig(sealed: true)
        rig.words.error = EndToEndSendRefusal.sessionUnavailable
        await rig.sut.composer.resolveRoute()

        await rig.sut.send(text: "Code 4512")

        XCTAssertEqual(rig.sut.composer.text, "Code 4512")
        XCTAssertNotNil(rig.sut.failure)
        XCTAssertEqual(rig.journal.steps, ["arrêt"], "le panneau reste ouvert")
        XCTAssertTrue(rig.share.requests.isEmpty, "aucun autre chemin n'a pris le texte")

        rig.words.error = nil
        await rig.sut.retry()

        XCTAssertEqual(rig.journal.steps.last, "fermé")
        XCTAssertNil(rig.sut.failure)
        XCTAssertEqual(Set(rig.words.sent.map(\.clientMessageId)).count, 1, "une reprise ne double pas le message")
    }

    func test_sealedOrUnknownConversation_offersTextOnly() async {
        for sealed in [true, nil] as [Bool?] {
            let rig = makeRig(sealed: sealed)
            await rig.sut.composer.resolveRoute()

            rig.sut.composer.add(photo())

            XCTAssertFalse(rig.sut.composer.offersAttachments)
            XCTAssertTrue(rig.sut.composer.pieces.isEmpty)
        }
    }

    func test_photo_leavesByTheSharedPath_linkedToTheBring() async throws {
        let rig = makeRig()
        await rig.sut.composer.resolveRoute()
        rig.sut.composer.add(photo())

        await rig.sut.send(text: "Regarde")

        let request = try XCTUnwrap(rig.share.requests.first)
        XCTAssertEqual(request.bringLink, .reply(to: Self.bringId))
        XCTAssertNil(request.sticker)
        XCTAssertTrue(rig.words.sent.isEmpty)
        XCTAssertEqual(rig.journal.steps, ["arrêt", "fermé"])
    }

    func test_refusedPhoto_staysInThePanel() async {
        let rig = makeRig()
        await rig.sut.composer.resolveRoute()
        rig.sut.composer.add(photo())
        rig.share.outcome = .failed(reason: "refusé")

        await rig.sut.send(text: "")

        XCTAssertEqual(rig.sut.composer.pieces.map(\.id), ["p1"])
        XCTAssertEqual(rig.sut.failure, "refusé")
    }

    func test_sticker_leavesAsASticker_neverAsAPlainPicture() async throws {
        let rig = makeRig()

        await rig.sut.send(sticker())

        let request = try XCTUnwrap(rig.share.requests.first)
        XCTAssertEqual(request.sticker, .emoji("👋"))
        XCTAssertEqual(request.bringLink, .reply(to: Self.bringId))
        guard case .incoming(let incoming) = request.subject else { return XCTFail("le sticker part avec son image") }
        XCTAssertEqual(incoming.media.map(\.mimeType), ["image/png"])
        XCTAssertEqual(rig.journal.steps, ["arrêt", "fermé"])
    }

    func test_sticker_whileATextIsBegun_keepsTheDraftOnScreen() async {
        let rig = makeRig()
        rig.sut.composer.text = "Je finis"

        await rig.sut.send(sticker())

        XCTAssertEqual(rig.journal.steps, ["arrêt"])
        XCTAssertEqual(rig.sut.composer.text, "Je finis")
    }

    /// Texte, pièce, sticker, conversation : rien ne part ni ne s'arrête sous un autre compte que celui qui a commencé.
    func test_accountChanged_nothingLeavesThePanel() async {
        let rig = makeRig()
        await rig.sut.composer.resolveRoute()
        rig.words.error = EndToEndSendRefusal.sessionUnavailable
        await rig.sut.send(text: "J’arrive")
        rig.words.error = nil
        let sent = rig.words.sent.count
        rig.journal.steps = []
        rig.journal.account = "autre"

        await rig.sut.retry()
        await rig.sut.send(sticker())
        rig.sut.composer.add(photo())
        await rig.sut.send(text: "Regarde")
        await rig.sut.openConversation()

        XCTAssertEqual(rig.words.sent.count, sent)
        XCTAssertTrue(rig.share.requests.isEmpty)
        XCTAssertTrue(rig.journal.steps.isEmpty)
    }

    func test_openConversation_stopsWithoutAReply_thenOpensIt() async {
        let rig = makeRig()

        await rig.sut.openConversation()

        XCTAssertEqual(rig.journal.steps, ["arrêt", "conversation alice", "quitté"])
        XCTAssertTrue(rig.words.sent.isEmpty)
    }

    func test_openConversation_whenItCannotBeFound_saysSo() async {
        let rig = makeRig(openError: URLError(.notConnectedToInternet))

        await rig.sut.openConversation()

        XCTAssertNotNil(rig.sut.failure)
        XCTAssertFalse(rig.journal.steps.contains("quitté"))
    }
}

/// Le régime se lit au moment d'envoyer : jamais supposé « en clair ».
@MainActor
final class BringWordsSenderTests: XCTestCase {

    private static let conversationId = "000000000000000000000c26"
    private let link = BringLink.reply(to: "00000000000000000000b126")

    private final class EmptyQueue: NotificationReplyQueueing {
        private(set) var items: [OfflineQueueItem] = []
        func enqueue(_ item: OfflineQueueItem) async throws { items.append(item) }
        @discardableResult
        func enqueue<P: Codable & Sendable>(_ kind: OutboxKind, payload: P, conversationId: String?) async throws -> String { "" }
        @discardableResult
        func enqueueComment(_ comment: CreateCommentPayload, ownerId: String?) async throws -> String { "" }
    }

    private final class NoBubble: OptimisticMessagePersisting {
        func insertOptimistic(_ record: MessageRecord) async throws {}
        func markOptimisticFailed(localId: String, reason: String) async throws {}
    }

    private struct Rig {
        let sut: BringWordsSender
        let messages: MockMessageService
        let endToEnd: MockEndToEndMessaging
        let queue: EmptyQueue
    }

    /// `served` : ce que le serveur rend à l'envoi ; `cached` : ce que la liste de l'appareil savait.
    private func makeRig(served: String?, cached: String?? = .none, remembering: [String] = []) -> Rig {
        let conversations = MockConversationService()
        let mode = served.map { #","encryptionMode":"\#($0)""# } ?? ""
        conversations.findDirectWithResult = .success(JSONStub.decode("""
        {"id":"\(Self.conversationId)","type":"direct","createdAt":"2026-01-01T00:00:00.000Z"\(mode)}
        """))
        let messages = MockMessageService()
        let endToEnd = MockEndToEndMessaging()
        let queue = EmptyQueue()
        let destination = EndToEndDestinationGuard.isolated(remembering: remembering)
        let messenger = MoodReplySender(conversations: conversations, messages: messages, endToEnd: endToEnd, replyQueue: queue,
                                        messagePersistence: NoBubble(), currentUserId: { "me-1" }, writingAccount: { "me-1" }, prepareReplyQueue: {},
                                        composingLanguages: { ["fr"] }, destinationGuard: destination)
        let list = cached.map { mode in
            [MeeshyConversation(id: Self.conversationId, identifier: Self.conversationId, type: .direct, encryptionMode: mode, participantUserId: "alice")]
        } ?? []
        return Rig(sut: BringWordsSender(messenger: messenger, destinationGuard: destination, loaded: { list }, currentUserId: { "me-1" }),
                   messages: messages, endToEnd: endToEnd, queue: queue)
    }

    func test_inClear_theWordsLeaveWithTheirLink() async throws {
        let rig = makeRig(served: nil)

        try await rig.sut.send(BringWords(text: "J’arrive", link: link), to: "alice")

        XCTAssertEqual(rig.messages.lastSendRequest?.content, "J’arrive")
        XCTAssertEqual(rig.messages.lastSendRequest?.bringLink, link)
        XCTAssertEqual(rig.queue.items.first?.bringLink, link)
    }

    func test_sealed_neverLeavesInClear_andKeepsItsLink() async throws {
        let rig = makeRig(served: "e2ee")

        try await rig.sut.send(BringWords(text: "Code 4512", link: link), to: "alice")

        let request = try XCTUnwrap(rig.messages.lastSendRequest)
        XCTAssertNil(request.content)
        XCTAssertEqual(request.encryptionProtocol, "libsignal-v1")
        XCTAssertEqual(request.bringLink, link)
        XCTAssertTrue(rig.queue.items.isEmpty)
    }

    /// La liste la disait en clair ; elle est devenue chiffrée pendant la saisie.
    func test_becomesSealedWhileWriting_neverLeavesInClear() async throws {
        let rig = makeRig(served: "e2ee", cached: .some(nil))

        try await rig.sut.send(BringWords(text: "Code 4512", link: link), to: "alice")

        XCTAssertNil(rig.messages.lastSendRequest?.content)
        XCTAssertTrue(rig.queue.items.isEmpty)
    }

    func test_wordsOfAnotherAccount_neverLeave() async {
        for served in [nil, "e2ee"] as [String?] {
            let rig = makeRig(served: served)
            for (author, count) in [("autre", 0), ("me-1", 1)] {
                try? await rig.sut.send(BringWords(text: "J’arrive", link: link, author: author), to: "alice")
                XCTAssertEqual(rig.messages.lastSendRequest == nil ? 0 : 1, count)
                XCTAssertEqual(rig.queue.items.count, served == nil ? count : 0)
            }
        }
    }

    func test_sealingFails_throws_andNothingLeaves() async {
        let rig = makeRig(served: "e2ee")
        rig.endToEnd.sealError = EndToEndSendRefusal.sessionUnavailable

        do {
            try await rig.sut.send(BringWords(text: "Code 4512", link: link), to: "alice")
            XCTFail("un chiffrement impossible se dit")
        } catch {}

        XCTAssertNil(rig.messages.lastSendRequest)
        XCTAssertTrue(rig.queue.items.isEmpty)
    }

    func test_regime_isUnknownWithoutTheConversation_andSealedOnceSeen() async {
        let unknown = await makeRig(served: nil).sut.isSealed(with: "alice")
        XCTAssertNil(unknown)
        let sealed = await makeRig(served: nil, cached: .some("e2ee")).sut.isSealed(with: "alice")
        XCTAssertEqual(sealed, true)
        let seen = await makeRig(served: nil, cached: .some(nil), remembering: [Self.conversationId]).sut.isSealed(with: "alice")
        XCTAssertEqual(seen, true, "vue chiffrée une fois, elle le reste")
        let clear = await makeRig(served: nil, cached: .some(nil)).sut.isSealed(with: "alice")
        XCTAssertEqual(clear, false)
    }

    func test_sendIfSealed_leavesAClearConversationToTheServer() async throws {
        for cached in [String??.none, .some(nil)] {
            let rig = makeRig(served: nil, cached: cached)
            try await rig.sut.sendIfSealed(BringWords(text: "Rappelle-moi", link: .sent("00000000000000000000b126")), to: "alice")
            XCTAssertNil(rig.messages.lastSendRequest)
            XCTAssertTrue(rig.queue.items.isEmpty)
        }
        let sealed = makeRig(served: "e2ee")
        try await sealed.sut.sendIfSealed(BringWords(text: "Rappelle-moi", link: .sent("00000000000000000000b126")), to: "alice")
        XCTAssertEqual(sealed.messages.lastSendRequest?.bringLink, .sent("00000000000000000000b126"))
    }
}

@MainActor
final class FakeBringWords: BringWordsSending {
    var sealed: Bool?
    var error: Error?
    var delay: UInt64 = 0
    private(set) var sent: [BringWords] = []
    private(set) var sentIfSealed: [BringWords] = []

    nonisolated deinit {}

    init(sealed: Bool?) { self.sealed = sealed }

    func isSealed(with userId: String) async -> Bool? { sealed }

    func send(_ words: BringWords, to userId: String) async throws {
        sent.append(words)
        if delay > 0 { try await Task.sleep(nanoseconds: delay) }
        if let error { throw error }
    }

    func sendIfSealed(_ words: BringWords, to userId: String) async throws {
        sentIfSealed.append(words)
        if let error { throw error }
    }

    func conversation(with userId: String) async throws -> MeeshyConversation {
        MeeshyConversation(id: "c1", identifier: "c1", type: .direct)
    }
}

@MainActor
final class FakeShareDelivery: ShareDelivering {
    var outcome: ShareDeliveryOutcome = .queued(conversationId: "c1")
    private(set) var requests: [ShareSendRequest] = []

    nonisolated deinit {}

    func deliver(_ request: ShareSendRequest, to recipient: ShareRecipient) async -> ShareDeliveryOutcome {
        requests.append(request)
        return outcome
    }
}

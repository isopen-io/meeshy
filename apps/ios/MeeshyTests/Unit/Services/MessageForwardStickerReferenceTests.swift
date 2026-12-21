import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// **Transférer un sticker PAR SA RÉFÉRENCE transfère la référence** (#23147, lot I-send) : un message `sticker`
/// n'a aucune pièce que la passerelle recopierait, et elle ignore une référence posée sur un transfert. Le
/// transfert part donc comme un nouvel envoi de la même référence — sans pièce, sans `forwardedFromId` —, en
/// ligne comme en file, et jamais vers une destination chiffrée.
@MainActor
final class MessageForwardStickerReferenceTests: XCTestCase {

    private let target = "6a0000000000000000000011"
    private let sourceConvId = "6a0ad86a6e21a483b4443d98"

    private func makeSUT(online: Bool = true, encrypted: [String] = []) -> (MessageForwardService, MockAPIClientForApp, FakeOfflineMessageQueue) {
        let api = MockAPIClientForApp()
        let queue = FakeOfflineMessageQueue()
        let sut = MessageForwardService(api: api, queue: queue, isOnline: { online }, conversationCreator: MockConversationCreator(),
                                        destinationGuard: .isolated(remembering: encrypted))
        return (sut, api, queue)
    }

    private static func packRef() throws -> StickerReference {
        .pack(try XCTUnwrap(PackStickerRef(pack: "mee", rev: 4, key: "salut", alt: "👋")))
    }

    /// Un message `sticker` tel que la passerelle le sert : la référence, l'emoji hérité projeté, le texte composé.
    private func referenceMessage() throws -> Message {
        var message = Message(id: "6a0ad86a6e21a483b4443d21", conversationId: sourceConvId, senderId: "sender-1",
                              content: "Salut", messageType: .sticker, createdAt: Date(), updatedAt: Date())
        message.sticker = MessageSticker(emoji: "👋", ref: try Self.packRef())
        return message
    }

    private func stubSendSuccess(_ api: MockAPIClientForApp) {
        let data = SendMessageResponseData(id: "new-1", clientMessageId: nil, conversationId: target,
                                           senderId: nil, content: nil, messageType: "sticker", createdAt: Date())
        api.stub("/conversations/\(target)/messages",
                 result: APIResponse<SendMessageResponseData>(success: true, data: data, error: nil))
    }

    private func postedBody(_ api: MockAPIClientForApp) throws -> [String: Any] {
        let body = try XCTUnwrap(api.lastPostBodies.first)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: Any])
    }

    func test_forward_aReferenceSticker_postsTheReferenceAlone() async throws {
        let (sut, api, _) = makeSUT()
        stubSendSuccess(api)

        let message = try referenceMessage()
        let outcome = await sut.forward(message: message, sourceConversationId: sourceConvId, to: target)

        XCTAssertEqual(outcome, .sent(conversationId: target))
        let body = try postedBody(api)
        XCTAssertEqual(body["messageType"] as? String, "sticker")
        let sticker = try XCTUnwrap(body["sticker"] as? [String: Any])
        XCTAssertEqual((sticker["ref"] as? [String: Any])?["key"] as? String, "salut")
        XCTAssertNil(sticker["emoji"], "la référence est tout le sticker")
        XCTAssertNil(body["attachmentIds"])
        XCTAssertNil(body["forwardedFromId"], "la passerelle ignorerait la référence d'un transfert")
        XCTAssertNil(body["content"], "le texte est recomposé par la passerelle")
    }

    func test_forward_aReferenceSticker_offline_queuesTheReference() async throws {
        let (sut, _, queue) = makeSUT(online: false)

        let message = try referenceMessage()
        let outcome = await sut.forward(message: message, sourceConversationId: sourceConvId, to: target)

        XCTAssertEqual(outcome, .queuedOffline(conversationId: target))
        let queued = await queue.enqueuedItems
        XCTAssertEqual(queued.count, 1)
        XCTAssertEqual(queued.first?.sticker?.ref, try Self.packRef())
        XCTAssertNil(queued.first?.forwardedFromId)
        XCTAssertNil(queued.first?.attachmentIds)
    }

    func test_forward_aReferenceSticker_toAnEncryptedConversation_sendsNothing() async throws {
        let (sut, api, queue) = makeSUT(encrypted: [target])

        let message = try referenceMessage()
        let outcome = await sut.forward(message: message, sourceConversationId: sourceConvId, to: target)

        XCTAssertEqual(outcome, .failed(reason: ForwardRefusalReason.encryptedDestination.explanation))
        XCTAssertTrue(api.lastPostBodies.isEmpty)
        let queued = await queue.enqueuedItems
        XCTAssertTrue(queued.isEmpty)
    }

    /// Le sticker d'une COPIE (image jointe) part sans sa référence d'emoji, que la passerelle refuse sur un transfert.
    func test_forward_aPictureSticker_copiesTheSource_withoutItsReference() throws {
        var message = try referenceMessage()
        message.sticker = .emoji("🎉")
        message.attachments = [MeeshyMessageAttachment(id: "att-1", fileName: "s.png", originalName: "s.png",
                                                       mimeType: "image/png", fileSize: 10, fileUrl: "https://x/s.png")]

        let copy = ForwardCopy(message: message, sourceConversationId: sourceConvId, pieces: nil)

        XCTAssertEqual(copy.forwardedFromId, message.id)
        XCTAssertEqual(copy.sticker?.emoji, "🎉")
        XCTAssertNil(copy.sticker?.ref)
    }
}

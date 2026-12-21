import XCTest
import MeeshySDK
@testable import Meeshy

/// #21950 — « Répondre » à une story envoie sur place : le message part vers l'auteur, le toast « Envoyé à … » est la
/// seule porte vers la conversation, et un échec ne perd rien.
@MainActor
final class StoryPrivateReplyDeliveryTests: XCTestCase {

    private struct Refused: Error {}

    private final class Log {
        var sent: [(text: String, reply: StoryPrivateReply)] = []
        var announced: [String] = []
        var failures: [String] = []
        var open: (() -> Void)?
        var opened: [String] = []
    }

    private let reply = StoryPrivateReply(storyId: "s-1", authorId: "u-awa", authorName: "Awa", preview: "Au marché")

    private func makeSUT(conversationId: String? = "c-1") -> (StoryPrivateReplyDelivery, Log) {
        let log = Log()
        let sut = StoryPrivateReplyDelivery(
            send: { text, reply in
                log.sent.append((text, reply))
                guard let conversationId else { throw Refused() }
                return conversationId
            },
            announceSent: { message, open in
                log.announced.append(message)
                log.open = open
            },
            announceFailure: { log.failures.append($0) }
        )
        return (sut, log)
    }

    func test_deliver_sendsTheTextToTheStoryAuthor_andSaysSo_withoutOpeningAnything() async {
        let (sut, log) = makeSUT()

        let sent = await sut.deliver("Trop beau", reply: reply) { log.opened.append($0) }

        XCTAssertTrue(sent)
        XCTAssertEqual(log.sent.map(\.text), ["Trop beau"])
        XCTAssertEqual(log.sent.first?.reply, reply)
        XCTAssertEqual(log.announced, [StoryPrivateReplyCopy.sent(to: "Awa")])
        XCTAssertTrue(log.opened.isEmpty, "le lecteur reste : seule la personne décide d'ouvrir la conversation")
    }

    func test_touchingTheToast_opensTheConversationTheMessageWentTo() async {
        let (sut, log) = makeSUT(conversationId: "c-42")
        await sut.deliver("Salut", reply: reply) { log.opened.append($0) }

        log.open?()

        XCTAssertEqual(log.opened, ["c-42"])
    }

    func test_deliver_refused_saysIt_andReportsNothingSent() async {
        let (sut, log) = makeSUT(conversationId: nil)

        let sent = await sut.deliver("Salut", reply: reply) { log.opened.append($0) }

        XCTAssertFalse(sent)
        XCTAssertEqual(log.failures, [StoryPrivateReplyCopy.failed])
        XCTAssertTrue(log.announced.isEmpty)
    }

    func test_reply_readsAStoryContext_andLeavesAMoodToItsOwnReply() {
        let story = ReplyContext.story(storyId: "s-1", authorId: "u-awa", authorName: "Awa", preview: "Au marché")
        let mood = ReplyContext.status(statusId: "m-1", authorId: "u-awa", authorName: "Awa", emoji: "🙂", content: nil)

        XCTAssertEqual(StoryPrivateReply(story), reply)
        XCTAssertNil(StoryPrivateReply(mood))
    }

    func test_banner_namesThePerson() {
        XCTAssertTrue(StoryPrivateReplyCopy.banner(to: "Awa").contains("Awa"))
        XCTAssertTrue(StoryPrivateReplyCopy.sent(to: "Awa").contains("Awa"))
    }

    func test_desk_offersTheReplyOnlyWhereTheHostAllowedIt() {
        XCTAssertNil(StoryPrivateReplyDesk().handler(allowedBy: nil))
    }

    func test_desk_theRailReply_setsTheStoryTheBarAnswers_withoutLeavingTheReader() {
        let desk = StoryPrivateReplyDesk()
        var hostCalls = 0
        let handler = desk.handler(allowedBy: { _ in hostCalls += 1 })

        handler?(.story(storyId: "s1", authorId: "u1", authorName: "Ada", preview: "Plage"))

        XCTAssertEqual(desk.reply, StoryPrivateReply(storyId: "s1", authorId: "u1", authorName: "Ada", preview: "Plage"))
        XCTAssertEqual(hostCalls, 0)
    }
}

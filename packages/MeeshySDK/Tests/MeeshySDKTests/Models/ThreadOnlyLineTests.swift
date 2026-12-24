import Foundation
import Testing
@testable import MeeshySDK

/// Ce qui reste au fil (#26335) : une trace et un avis de capture ne sont jamais
/// l'aperçu d'une ligne de liste ; une trace, en plus, ne compte pas en non-lue.
@Suite("ThreadOnlyLine — ce qui ne sort pas du fil (#26335)")
struct ThreadOnlyLineTests {

    private static let awa = CallActionNoticeMetadata.Actor(participantId: "p-awa", displayName: "Awa")

    private static func line(
        _ id: String, at seconds: TimeInterval = 0, source: MeeshyMessage.MessageSource = .system,
        notice: ThreadNotice? = nil, capture: CaptureNoticeMetadata? = nil
    ) -> MeeshyMessage {
        MeeshyMessage(id: id, conversationId: "c", senderId: "u-awa", content: "repli", messageSource: source,
                      createdAt: Date(timeIntervalSince1970: seconds), captureNotice: capture, threadNotice: notice)
    }

    private static let trace = ThreadNotice.trace(
        .init(actor: .init(participantId: "p-awa", displayName: "Awa", isAnonymous: false), action: .peek))
    private static let lifetime = ThreadNotice.lifetime(.init(actor: awa, seconds: 3_600))
    private static let background = ThreadNotice.background(.init(actor: awa, change: .set))

    private static func capture() throws -> CaptureNoticeMetadata {
        let json = """
        {"kind":"content-capture","actor":{"participantId":"p-awa","displayName":"Awa","isAnonymous":false},
         "capturedMessageId":"aaaaaaaaaaaaaaaaaaaaaaaa","nature":"timed-flame","outcome":"announced",
         "captureKind":"screenshot","sentAt":"2026-12-24T12:05:00.000Z"}
        """
        return try JSONDecoder().decode(CaptureNoticeMetadata.self, from: Data(json.utf8))
    }

    @Test("une trace reste au fil, un réglage de la conversation en sort")
    func whatStays() throws {
        #expect(Self.line("t", notice: Self.trace).isConversationTrace)
        #expect(Self.line("t", notice: Self.trace).staysInTheThread)
        #expect(!Self.line("l", notice: Self.lifetime).staysInTheThread)
        #expect(!Self.line("b", notice: Self.background).staysInTheThread)
        #expect(!Self.line("n").staysInTheThread)

        let captured = Self.line("c", capture: try Self.capture())
        #expect(captured.staysInTheThread)
        #expect(!captured.isConversationTrace, "un avis de capture compte encore en non-lu")
    }

    @Test("une métadonnée posée sur une PAROLE n'en fait pas une trace")
    func aSpokenMessageIsNeverATrace() throws {
        let spoken = Self.line("m", source: .user, notice: Self.trace, capture: try Self.capture())
        #expect(!spoken.isConversationTrace)
        #expect(!spoken.staysInTheThread)
    }

    @Test("les candidats au non-lu écartent les traces, et prennent l'id qu'on leur donne")
    func unreadCandidates() {
        let window = [
            Self.line("m1", at: 10, source: .user), Self.line("t1", at: 20, notice: Self.trace),
            Self.line("l1", at: 30, notice: Self.lifetime), Self.line("m2", at: 40, source: .user),
        ]
        #expect(FirstUnreadCandidateMessage.candidates(in: window).map(\.id) == ["m1", "l1", "m2"])
        #expect(FirstUnreadCandidateMessage.candidates(in: window) { "srv-\($0.id)" }.map(\.id) == ["srv-m1", "srv-l1", "srv-m2"])
    }

    @Test("la première non-lue n'est jamais une trace")
    func firstUnreadSkipsATrace() {
        let boundary = FirstUnreadBoundary.resolve(
            messages: FirstUnreadCandidateMessage.candidates(in: [
                Self.line("read", at: 10, source: .user), Self.line("t", at: 20, notice: Self.trace), Self.line("m", at: 30, source: .user),
            ]),
            lastReadMessageId: "read", lastReadAt: nil,
            lastReadMessageCreatedAt: Date(timeIntervalSince1970: 10), viewerId: "u-me"
        )
        #expect(boundary?.firstUnreadId == "m")
        #expect(boundary?.unreadCount == 1)
    }
}

import XCTest
import GRDB
@testable import Meeshy
@testable import MeeshySDK

/// #26333 — une trace (« Awa a épié la conversation »), une durée de vie réglée
/// et un fond posé pour tous se lisent au fil comme une ligne d'arrivée : même
/// phrase et même icône dans les quatre modes. Une trace, en plus, n'offre rien
/// et ne compte pas en non-lue (#26335).
@MainActor
final class ThreadNoticeLineTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    // MARK: - Fabriques

    private func trace(_ action: ConversationTraceMetadata.Action, count: Int? = nil) -> ThreadNotice {
        .trace(.init(actor: .init(participantId: "p-awa", displayName: "Awa", isAnonymous: false), action: action, count: count))
    }

    private var lifetime: ThreadNotice {
        .lifetime(.init(actor: .init(participantId: "p-awa", displayName: "Awa"), seconds: 3_600))
    }

    private var background: ThreadNotice {
        .background(.init(actor: .init(participantId: "p-awa", displayName: "Awa"), change: .set))
    }

    private func line(_ notice: ThreadNotice?, id: String = "6a0ad86a6e21a483b4443d11", source: Message.MessageSource = .system) -> Message {
        Message(id: id, conversationId: "6a0ad86a6e21a483b4443d99", senderId: "p-awa", content: "repli",
                messageSource: source,
                createdAt: now.addingTimeInterval(-60), threadNotice: notice)
    }

    private func content(of message: Message) -> BubbleContent {
        BubbleContent(message: message, translations: [], preferredTranslation: nil, currentUserId: "p-me", timeString: "12:06")
    }

    private var authority: ConversationMenuAuthority {
        ConversationMenuAuthority(
            viewer: ConversationViewerAuthority(
                id: "6a0ad86a6e21a483b4443d01", participantId: nil, hasAccount: true, isAnonymous: false,
                platformRoleRaw: "USER", conversationRoleRaw: "creator", isActiveMember: true,
                canSendMessages: true, isDeclaredMinor: false
            ),
            conversation: MessageActionPolicy.Conversation(type: "group", encryptionMode: nil)
        )
    }

    // MARK: - La même ligne partout

    /// Bulles, Focal et Script lisent `text.raw` et `noticeGlyph` du builder ; la
    /// Rivière appelle `systemNotice` : les quatre disent la phrase composée chez
    /// le lecteur, jamais le repli, avec la même icône.
    func test_everyNotice_allFourModes_renderTheComposedSentenceAndItsGlyph() throws {
        let cases: [(ThreadNotice, ThreadNoticeGlyph)] = [
            (trace(.peek, count: 3), .peek), (trace(.screenshot), .screenshot), (trace(.recording), .recording),
            (lifetime, .lifetime), (background, .background),
        ]
        for (notice, glyph) in cases {
            let message = line(notice)
            let expected = notice.text(ConversationPreviewCatalog.strings())
            XCTAssertFalse(expected.isEmpty)
            XCTAssertNotEqual(expected, "repli")

            let bubble = content(of: message)
            XCTAssertEqual(bubble.kind, .system)
            XCTAssertEqual(bubble.text?.raw, expected)
            XCTAssertEqual(bubble.noticeGlyph, glyph)

            let river = RiverConversationMapping.systemNotice(for: message, viewerId: "p-me", timeString: "12:06") { $0.content }
            XCTAssertEqual(river, .thread(glyph, expected))
        }
    }

    func test_anotherNotice_keepsItsOwnLine_withoutAGlyph() {
        var action = line(nil)
        action.callActionNotice = CallActionNoticeMetadata(
            actor: .init(participantId: "p-karim", displayName: "Karim"), action: .screenshot, callId: "call-1"
        )
        XCTAssertNil(content(of: action).noticeGlyph)
        XCTAssertNil(content(of: line(nil)).noticeGlyph)
        XCTAssertNil(BubbleContent.threadNoticeText(for: line(nil)), "un avis illisible retombe sur son `content`")
    }

    func test_aNoticeOnASpokenMessage_changesNothing() {
        let spoken = line(trace(.peek), source: .user)
        XCTAssertNil(content(of: spoken).noticeGlyph)
        XCTAssertEqual(content(of: spoken).text?.raw, "repli")
        XCTAssertTrue(MessageRowOffer.of(spoken, authority: authority, now: now).canReply)
    }

    func test_content_isNotEqual_whenOnlyTheGlyphDiffers() {
        var before = content(of: line(lifetime))
        let after = before
        before.noticeGlyph = .background
        XCTAssertNotEqual(before, after)
    }

    func test_glyph_everyNoticeHasASystemSymbol_exceptThePeek() {
        XCTAssertEqual(ThreadNoticeGlyph.allCases.filter { $0.symbol == nil }, [.peek], "l'épiage garde le caractère de la pastille")
        for symbol in ThreadNoticeGlyph.allCases.compactMap(\.symbol) {
            XCTAssertNotNil(UIImage(systemName: symbol), symbol)
        }
    }

    // MARK: - Une trace n'offre rien

    func test_trace_offersNothing_whateverTheReadersRole() {
        let peek = line(trace(.peek))
        XCTAssertEqual(
            MessageMenuContext.make(message: peek, facts: MessageMenuFacts(), authority: authority, now: now), .closed)
        XCTAssertEqual(MessageRowOffer.of(peek, authority: authority, now: now), .closed)
    }

    func test_aSettingNotice_isANotice_notATrace() {
        let menu = MessageMenuContext.make(message: line(lifetime), facts: MessageMenuFacts(), authority: authority, now: now)
        XCTAssertTrue(menu.isNotice)
        XCTAssertFalse(menu.canEdit)
        XCTAssertFalse(menu.canForward)
    }

    /// La rangée d'une trace ne s'arme pour aucun geste : ni appui long, ni double
    /// toucher, ni action de VoiceOver, ni case de sélection.
    func test_aTraceRow_armsNoGesture() throws {
        let rows = try source("Features/Main/Views/MessageListViewController+Rows.swift")
        XCTAssertTrue(rows.contains("opensMenu: !message.isConversationTrace"))
        XCTAssertTrue(rows.contains("selectionModeActive: isSelectionModeActive && !message.isConversationTrace"))
        let container = try source("Features/Main/Views/BubbleSwipeContainer.swift")
        XCTAssertTrue(container.contains("ConditionalBubbleLongPress(enabled: opensMenu &&"))
        XCTAssertTrue(container.contains("NativeMessageEditMenu(isEnabled: opensMenu &&"))
        XCTAssertTrue(container.contains("if opensMenu {"))
    }

    // MARK: - Une trace ne compte pas en non-lue

    func test_pendingBadge_countsEveryArrivalButATrace() throws {
        let store = MessageStore(conversationId: "c-1", persistence: MessagePersistenceActor(dbWriter: try DatabaseQueue()))
        let text = MessageStoreObservationHelper.makeRecord(localId: "m-1", conversationId: "c-1", content: "Bonjour")
        store.apply(records: [text, systemRecord("t-1", trace(.peek)), systemRecord("l-1", lifetime)])

        let counted = ["m-1", "t-1", "l-1"].filter { store.countsAsUnread(.message(localId: $0), viewerId: "u-me") }
        XCTAssertEqual(counted, ["m-1", "l-1"])
    }

    private func systemRecord(_ id: String, _ notice: ThreadNotice) -> MessageRecord {
        var record = MessageStoreObservationHelper.makeRecord(
            localId: id, conversationId: "c-1", content: "repli", messageSource: "system")
        record.joinNoticeJson = SystemNoticeColumn.encode(join: nil, capture: nil, thread: notice, encoder: JSONEncoder(), id: id)
        return record
    }

    private func source(_ path: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()  // .../Unit/Views/Bubble
            .deletingLastPathComponent()  // .../Unit/Views
            .deletingLastPathComponent()  // .../Unit
            .deletingLastPathComponent()  // .../MeeshyTests
            .deletingLastPathComponent()  // .../apps/ios
        return AppSourceGuard.stripComments(
            try String(contentsOf: root.appendingPathComponent("Meeshy/\(path)"), encoding: .utf8))
    }
}

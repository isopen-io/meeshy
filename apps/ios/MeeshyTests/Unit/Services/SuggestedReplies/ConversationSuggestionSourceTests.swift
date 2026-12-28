import Foundation
import XCTest
@testable import Meeshy
import MeeshySDK

/// #22908 — l'adaptateur du fil vers la loi des réponses suggérées. Un contenu protégé
/// n'entre dans le contexte qu'une fois ouvert, révélé, affiché ou déchiffré par CE
/// lecteur ; un contenu scellé ne se lit même pas ; le texte remis est celui que la
/// bulle sert. Les verdicts passent par la vraie loi du SDK.

private enum Ids {
    static let conversation = "64f0c0ffee0000000000c0de"
    static let me = "64f0c0ffee0000000000b002"
    static let peer = "64f0c0ffee0000000000b001"
    static let anchor = "64f0c0ffee0000000000a001"
    static let earlier = "64f0c0ffee0000000000a000"
}

private let invitation = "Tu viens ce soir ?"
private let now = Date(timeIntervalSince1970: 1_800_000_000)

private func makeMessage(
    id: String = Ids.anchor,
    from sender: String = Ids.peer,
    content: String = invitation,
    effects: MessageEffects = .none,
    expiresAt: Date? = nil,
    isEncrypted: Bool = false,
    messageSource: MeeshyMessage.MessageSource = .user,
    replyTo: ReplyReference? = nil,
    callSummary: CallSummaryMetadata? = nil
) -> MeeshyMessage {
    MeeshyMessage(
        id: id,
        conversationId: Ids.conversation,
        senderId: sender,
        content: content,
        originalLanguage: "fr",
        messageSource: messageSource,
        expiresAt: expiresAt,
        effects: effects,
        isEncrypted: isEncrypted,
        replyTo: replyTo,
        isMe: sender == Ids.me,
        callSummary: callSummary
    )
}

private func makeFrame(isGroup: Bool = false, suggestedRepliesEnabled: Bool = true) -> ConversationSuggestionFrame {
    ConversationSuggestionFrame(
        viewerId: Ids.me,
        readerLanguage: "fr",
        composerEmpty: true,
        anchorDisplayed: true,
        isGroup: isGroup,
        activeMembers: nil,
        suggestedRepliesEnabled: suggestedRepliesEnabled,
        now: now
    )
}

private func missedCall(from initiator: String) -> CallSummaryMetadata {
    CallSummaryMetadata(
        callId: "call-1",
        initiatorId: initiator,
        callType: .audio,
        outcome: .missed,
        durationSeconds: 0,
        bytesTotal: nil,
        bytesEstimated: false,
        networkQuality: nil
    )
}

@MainActor
final class ConversationSuggestionSourceTests: XCTestCase {

    /// Rejoue l'adaptateur et rend, à côté de l'entrée de la loi, les messages dont il a LU le texte servi.
    private func reading(
        _ messages: [MeeshyMessage],
        visit: ConversationSuggestionVisit = ConversationSuggestionVisit(),
        frame: ConversationSuggestionFrame = makeFrame()
    ) -> (input: SuggestedRepliesPlanInput, servedIds: [String]) {
        var servedIds: [String] = []
        let input = ConversationSuggestionSource.input(
            messages: messages,
            served: { message in
                servedIds.append(message.id)
                return SuggestedReplyServedText(text: message.content, language: message.originalLanguage)
            },
            visit: visit,
            frame: frame
        )
        return (input, servedIds)
    }

    private func input(
        _ messages: [MeeshyMessage],
        visit: ConversationSuggestionVisit = ConversationSuggestionVisit()
    ) -> SuggestedRepliesPlanInput {
        reading(messages, visit: visit).input
    }

    private func plan(_ messages: [MeeshyMessage], visit: ConversationSuggestionVisit = ConversationSuggestionVisit()) -> SuggestedRepliesPlan {
        SuggestedReplyPlanLaw.plan(input(messages, visit: visit))
    }

    private func suggestedEntries(_ plan: SuggestedRepliesPlan, file: StaticString = #filePath, line: UInt = #line) -> [String] {
        guard case .suggest(let suggestion) = plan else {
            XCTFail("la loi devait suggérer, elle a rendu \(plan)", file: file, line: line)
            return []
        }
        return suggestion.context.entries.map(\.text)
    }

    // MARK: - Le réglage de la personne (D4, #22886, #22911)

    func test_input_settingOn_passesTheLawEnabled() {
        XCTAssertTrue(input([makeMessage()]).enabled)
    }

    func test_input_settingOff_passesTheLawDisabled() {
        let read = reading([makeMessage()], frame: makeFrame(suggestedRepliesEnabled: false))

        XCTAssertFalse(read.input.enabled)
        XCTAssertEqual(SuggestedReplyPlanLaw.plan(read.input), .silent(.disabled))
    }

    /// Coupé, le fil ne se lit pas : aucun texte servi n'est demandé, aucun élément n'est remis à la loi.
    func test_input_settingOff_readsNothingOfTheThread() {
        let read = reading([makeMessage(id: Ids.earlier), makeMessage()], frame: makeFrame(suggestedRepliesEnabled: false))

        XCTAssertTrue(read.servedIds.isEmpty)
        XCTAssertTrue(read.input.items.isEmpty)
    }

    // MARK: - Vue unique

    func test_input_viewOnceNotOpened_isNeitherReadNorAdmitted() {
        let sealed = makeMessage(effects: MessageEffects(flags: [.viewOnce]))

        let verdict = plan([sealed])

        let read = reading([sealed])
        XCTAssertEqual(verdict, .silent(.lastUnopenedProtected))
        XCTAssertNil(read.input.items.last?.text)
        XCTAssertFalse(read.servedIds.contains(Ids.anchor))
    }

    func test_input_viewOnceOpenedInPlace_entersContext() {
        var opened = makeMessage(effects: MessageEffects(flags: [.viewOnce]))
        opened.isViewOnceRevealed = true

        XCTAssertEqual(suggestedEntries(plan([opened])), [invitation])
        XCTAssertEqual(input([opened]).witness.opened, [Ids.anchor])
    }

    func test_input_viewOnceAlreadyConsumed_isNeverReadAgain() {
        var consumed = makeMessage(effects: MessageEffects(flags: [.viewOnce]))
        consumed.viewOnceOpenedAt = now

        let read = reading([consumed])

        XCTAssertNil(read.input.items.last?.text)
        XCTAssertFalse(read.servedIds.contains(Ids.anchor))
        XCTAssertEqual(SuggestedReplyPlanLaw.plan(input([consumed])), .silent(.lastUnopenedProtected))
    }

    // MARK: - Flou, flammes, chiffrement

    func test_input_blurredNotRevealed_isNotAdmitted() {
        let blurred = makeMessage(effects: MessageEffects(flags: [.blurred]))

        XCTAssertEqual(plan([blurred]), .silent(.lastUnopenedProtected))
    }

    func test_input_blurredRevealedDuringVisit_entersContext() {
        let blurred = makeMessage(effects: MessageEffects(flags: [.blurred]))

        let verdict = plan([blurred], visit: ConversationSuggestionVisit(revealedBlurs: [Ids.anchor]))

        XCTAssertEqual(suggestedEntries(verdict), [invitation])
    }

    func test_input_afterReadFlameNotDisplayed_isNotAdmitted() {
        let flame = makeMessage(effects: MessageEffects(flags: [.ephemeral, .ephemeralAfterRead]))

        XCTAssertEqual(input([flame]).items.last?.nature, .afterReadFlame)
        XCTAssertEqual(plan([flame]), .silent(.lastUnopenedProtected))
    }

    func test_input_afterReadFlameDisplayedDuringVisit_entersContext() {
        let flame = makeMessage(effects: MessageEffects(flags: [.ephemeral, .ephemeralAfterRead]))

        let verdict = plan([flame], visit: ConversationSuggestionVisit(displayedFlames: [Ids.anchor]))

        XCTAssertEqual(suggestedEntries(verdict), [invitation])
    }

    func test_input_timedFlame_carriesItsDeadlineInMilliseconds() {
        let deadline = now.addingTimeInterval(60)
        let flame = makeMessage(effects: MessageEffects(flags: [.ephemeral], ephemeralDuration: 60), expiresAt: deadline)

        let item = input([flame]).items.last

        XCTAssertEqual(item?.nature, .timedFlame)
        XCTAssertEqual(item?.expiresAt, 1_800_000_060_000)
    }

    func test_input_endToEndNotDecryptedHere_isNeitherReadNorAdmitted() {
        let sealed = makeMessage(content: "Message chiffré", isEncrypted: true)

        let verdict = plan([sealed])

        let read = reading([sealed])
        XCTAssertEqual(verdict, .silent(.lastUnreadableE2EE))
        XCTAssertNil(read.input.items.last?.text)
        XCTAssertFalse(read.servedIds.contains(Ids.anchor))
    }

    func test_input_endToEndDecryptedOnThisDevice_entersContext() {
        var decrypted = makeMessage(content: "", isEncrypted: true)
        decrypted.adoptDecryptedContent(invitation)

        XCTAssertEqual(suggestedEntries(plan([decrypted])), [invitation])
        XCTAssertEqual(input([decrypted]).witness.decrypted, [Ids.anchor])
    }

    // MARK: - Ce que la bulle sert, qui parle, à qui

    func test_input_servedTextIsTheOneTheBubbleShows() {
        let message = makeMessage(content: "Are you coming tonight?")

        let items = ConversationSuggestionSource.input(
            messages: [message],
            served: { _ in SuggestedReplyServedText(text: invitation, language: "fr") },
            visit: ConversationSuggestionVisit(),
            frame: makeFrame()
        ).items

        XCTAssertEqual(items.last?.text, invitation)
        XCTAssertEqual(items.last?.language, "fr")
    }

    func test_input_lastMessageIsMine_isMine() {
        let mine = makeMessage(from: Ids.me, content: "Je regarde")

        XCTAssertEqual(input([makeMessage(id: Ids.earlier), mine]).items.last?.role, .me)
        XCTAssertEqual(plan([makeMessage(id: Ids.earlier), mine]), .silent(.lastIsMine))
    }

    func test_input_systemNotice_isSystem() {
        let notice = makeMessage(content: "Alice a rejoint", messageSource: .system)

        XCTAssertEqual(plan([notice]), .silent(.lastIsSystem))
    }

    func test_input_missedCallFromPeer_isAMissedCallFromThem() {
        let call = makeMessage(content: "", messageSource: .system, callSummary: missedCall(from: Ids.peer))

        let item = input([call]).items.last

        XCTAssertEqual(item?.role, .other)
        XCTAssertEqual(item?.kind, .missedCall)
        XCTAssertEqual(item?.speaker, Ids.peer)
    }

    func test_input_myOwnUnansweredCall_isSystem() {
        let call = makeMessage(content: "", messageSource: .system, callSummary: missedCall(from: Ids.me))

        XCTAssertEqual(input([call]).items.last?.role, .system)
    }

    func test_input_replyToMyMessage_addressesMe() {
        let reply = makeMessage(replyTo: ReplyReference(messageId: Ids.earlier, authorName: "Moi", previewText: "Ce soir ?", isMe: true))

        XCTAssertEqual(input([reply]).items.last?.addressesMe, true)
    }

    func test_input_longThread_keepsTheMostRecentWindow() {
        let thread = (0..<100).map { index in
            makeMessage(id: String(format: "64f0c0ffee0000000000%04x", index), content: "Message \(index)")
        }

        let items = input(thread).items

        XCTAssertEqual(items.count, ConversationSuggestionSource.windowSize)
        XCTAssertEqual(items.last?.id, thread.last?.id)
    }
}

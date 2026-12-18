import XCTest
import MeeshySDK
@testable import Meeshy

/// **Appui long sur (@) : les dix membres les plus actifs** (F1, F5, #24356) —
/// `docs/product/barre-de-saisie-une-ligne/README.md` § F.
final class ComposerMostActiveMentionTests: XCTestCase {

    private typealias Law = ComposerMostActiveMention

    private func person(_ id: String) -> MentionCandidate {
        MentionCandidate(id: id, username: "u\(id)", displayName: "Personne \(id)", avatarURL: nil)
    }

    private func senders(_ ids: [String]) -> [MentionCandidate] { ids.map(person) }

    // MARK: - Le classement

    func test_ranked_mostMessagesFirst() {
        let ranked = Law.ranked(senders: senders(["a", "b", "b", "c", "b", "c"]))
        XCTAssertEqual(ranked.map(\.id), ["b", "c", "a"])
    }

    func test_ranked_tie_theMostRecentSpeakerWins() {
        let ranked = Law.ranked(senders: senders(["a", "b", "a", "b"]))
        XCTAssertEqual(ranked.map(\.id), ["b", "a"], "à égalité, celui qui a parlé en dernier passe devant")
    }

    func test_ranked_keepsTenPeopleAtMost() {
        let crowd = (0..<14).map { String($0) }
        XCTAssertEqual(Law.limit, 10)
        XCTAssertEqual(Law.ranked(senders: senders(crowd)).count, 10, "F5 : les 10 membres les plus actifs")
    }

    func test_ranked_eachPersonOnce() {
        let ranked = Law.ranked(senders: senders(["a", "a", "a"]))
        XCTAssertEqual(ranked.map(\.id), ["a"])
    }

    func test_ranked_emptyThread_offersNobody() {
        XCTAssertTrue(Law.ranked(senders: []).isEmpty)
    }

    // MARK: - Où le menu existe

    func test_offered_directConversation_hasNoMenu() {
        XCTAssertFalse(Law.offered(conversationType: "direct"), "F5 : en 1:1, rien à départager")
    }

    func test_offered_groupAndPublic_haveTheMenu() {
        XCTAssertTrue(Law.offered(conversationType: "group"))
        XCTAssertTrue(Law.offered(conversationType: "public"))
    }

    func test_offered_unknownType_hasNoMenu() {
        XCTAssertFalse(Law.offered(conversationType: nil))
        XCTAssertFalse(Law.offered(conversationType: ""))
    }

    // MARK: - L'insertion au curseur

    func test_insertion_afterAWord_isSeparatedBySpaces() {
        XCTAssertEqual(Law.insertion(username: "alice", after: "o"), " @alice ")
    }

    func test_insertion_afterASpaceOrAtStart_addsNoLeadingSpace() {
        XCTAssertEqual(Law.insertion(username: "alice", after: " "), "@alice ")
        XCTAssertEqual(Law.insertion(username: "alice", after: nil), "@alice ")
    }

    func test_characterBefore_readsTheCaret_orTheEndWithoutOne() {
        XCTAssertEqual(Law.character(before: 3, in: "Salut"), "l")
        XCTAssertEqual(Law.character(before: nil, in: "Salut"), "t")
        XCTAssertNil(Law.character(before: 0, in: "Salut"))
        XCTAssertNil(Law.character(before: nil, in: ""))
    }

    func test_insertion_landsAtTheCaret_notAtTheEnd() {
        let text = "Salut ça va"
        let caret = (start: 5, end: 5)
        let inserted = Law.insertion(username: "bob", after: Law.character(before: caret.start, in: text))
        XCTAssertEqual(ComposerCaretInsertion.insert(inserted, into: text, replacing: caret).text, "Salut @bob  ça va")
    }

    @MainActor func test_noteMention_recordsTheMentionForTheSend() {
        let controller = MentionComposerController(context: .conversation(id: "c1"))
        controller.noteMention(person("a"))
        XCTAssertEqual(controller.draftMentions["ua"]?.id, "a", "le pseudo inséré par le menu est résolu à l'envoi")
    }

    // MARK: - Le câblage

    func test_mentionDoor_tapOpensTheRail_longPressOpensTheMenu() throws {
        let band = try source("ComposerMentionBand.swift")
        XCTAssertTrue(band.contains("primaryAction:"), "toucher (@) ouvre la liste, l'appui long le menu")
        XCTAssertTrue(band.contains("ComposerMostActiveMenuItems(mentions: mostActive)"))
        XCTAssertTrue(band.contains("ComposerMostActiveAccessibility(mentions: mostActive)"), "VoiceOver : une action nommée par membre")
    }

    func test_bothMentionDoors_receiveTheMostActiveMembers() throws {
        let field = try source("UniversalComposerBar+Recording.swift")
        let oneLine = try source("UniversalComposerBar+OneLine.swift")
        XCTAssertTrue(field.contains("mostActive: mostActiveMentions"), "le (@) du champ")
        XCTAssertTrue(oneLine.contains("ComposerMentionDoor(accent: servedAccent, mostActive: mostActiveMentions, onMenuPresentation: lineMenuPresented)"), "le (@) monté au-dessus de (+)")
        XCTAssertTrue(oneLine.contains("insertAtCaret(ComposerMostActiveMention.insertion("), "le pseudo s'écrit au curseur")
        XCTAssertTrue(oneLine.contains("source.controller.noteMention(candidate)"))
    }

    func test_conversationSource_offersTheMenuOnlyWhereTheLawAllows() throws {
        let band = try source("ComposerMentionBand.swift")
        XCTAssertTrue(band.contains("ComposerMostActiveMention.offered(conversationType: viewModel.mentionController.target?.conversationType)"))
        XCTAssertTrue(band.contains("ConversationMessageProjector.senders(of:"), "calculé sur l'appareil, depuis le fil chargé")
    }

    func test_emojiRow_endsWithAFixedPlus_openingTheLargeEmojis() throws {
        let band = try source("ComposerFieldBand.swift")
        let layout = try source("UniversalComposerBar+Layout.swift")
        XCTAssertTrue(band.contains("if let onMoreEmojis"), "F1 : un (+) fixe au bout de la rangée d'emojis")
        XCTAssertTrue(layout.contains("onMoreEmojis: openLargeEmojis"), "F1 : il ouvre les emojis en grand")
    }

    private func source(_ name: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Components/\(name)")
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }
}

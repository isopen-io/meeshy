import XCTest
import MeeshySDK
@testable import Meeshy

/// #26295 — toucher 👀 dit qui épie : les mots de la modale, le nom de chaque épieur, et les portes qui l'ouvrent.
@MainActor
final class ConversationPeekersSheetTests: XCTestCase {

    private func conversation(_ type: MeeshyConversation.ConversationType) -> MeeshyConversation {
        MeeshyConversation(identifier: "c", type: type, title: "Awa", participantUserId: "u1", participantAvatarURL: "awa.jpg")
    }

    private func person(_ name: String?, username: String? = nil) -> KnownPerson {
        KnownPerson(id: "u2", name: name, username: username, avatarURL: "kofi.jpg", ring: nil)
    }

    // MARK: - Qui

    func test_identity_ofADirectPeer_isTheConversationOne() {
        let identity = ConversationPeekIdentity.of("u1", in: conversation(.direct), known: { _ in self.person("Autre") })

        XCTAssertEqual(identity, ConversationPeekIdentity(name: "Awa", avatarURL: "awa.jpg", ring: nil))
    }

    func test_identity_inAGroup_isWhatTheClientKnows_elseSomeone() {
        let group = conversation(.group)

        XCTAssertEqual(ConversationPeekIdentity.of("u2", in: group, known: { _ in self.person("Kofi") }).displayName, "Kofi")
        XCTAssertEqual(ConversationPeekIdentity.of("u2", in: group, known: { _ in self.person(nil, username: "kofi") }).displayName, "kofi")

        let stranger = ConversationPeekIdentity.of("u9", in: group, known: { _ in nil })
        XCTAssertNil(stranger.name)
        XCTAssertEqual(stranger.displayName, ConversationPeekSheetWording.someone)
        XCTAssertFalse(stranger.displayName.contains("u9"))
    }

    // MARK: - Les mots

    func test_groupCount_splitsIntoABigNumberAndTheRestOfTheSentence() {
        let sentence = ConversationPeekSheetWording.groupCount(4)
        let number = ConversationPeekSheetWording.number(4)
        let caption = ConversationPeekSheetWording.groupCountCaption(4)

        XCTAssertTrue(sentence.contains(number))
        XCTAssertFalse(caption.isEmpty || caption.contains(number) || caption.contains("conversation.peek"))
        XCTAssertNotEqual(ConversationPeekSheetWording.groupCountCaption(1), caption, "le singulier s'accorde")
    }

    func test_privateTitle_saysWhetherThePeekLasts() {
        let now = ConversationPeekSheetWording.privateTitle(name: "Awa", isPeeking: true)
        let ended = ConversationPeekSheetWording.privateTitle(name: "Awa", isPeeking: false)

        XCTAssertTrue(now.contains("Awa") && ended.contains("Awa"))
        XCTAssertNotEqual(now, ended)
    }

    func test_clock_saysTheDay_onlyWhenItIsNotToday() throws {
        let now = Date(timeIntervalSince1970: 1_700_000_000)
        let yesterday = try XCTUnwrap(Calendar.current.date(byAdding: .day, value: -1, to: now))

        XCTAssertEqual(ConversationPeekSheetWording.clock(now, now: now), now.formatted(date: .omitted, time: .shortened))
        XCTAssertEqual(ConversationPeekSheetWording.clock(yesterday, now: now),
                       yesterday.formatted(date: .abbreviated, time: .shortened))
    }

    /// Où une liste est gardée se dit dans les conditions d'utilisation, jamais dans l'interface (#26346).
    func test_theSheet_neverSaysWhereTheListIsKept() throws {
        let path = try XCTUnwrap(Bundle.main.path(forResource: "fr", ofType: "lproj"))
        let french = try XCTUnwrap(Bundle(path: path))

        XCTAssertEqual(french.localizedString(forKey: "conversation.peek.sheet.footer", value: "absente", table: nil), "absente")
    }

    // MARK: - Les portes

    func test_theHeaderAndTheMainList_openTheSheet_selectionSurfacesDoNot() throws {
        let app = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().appendingPathComponent("Meeshy/Features")
        func code(_ path: String) throws -> String {
            AppSourceGuard.stripComments(try String(contentsOf: app.appendingPathComponent(path), encoding: .utf8))
        }
        func count(_ needle: String, in path: String) throws -> Int {
            try code(path).components(separatedBy: needle).count - 1
        }

        XCTAssertEqual(try count("ConversationHeaderPeekEyes(conversation:", in: "Main/Views/ConversationView+Header.swift"), 4,
                       "replié, déplié (direct et groupe), et pendant la frappe")
        XCTAssertEqual(try count("ConversationPeekHeaderLine(", in: "Main/Views/ConversationExpandedHeaderBand.swift"), 1)
        XCTAssertEqual(try count(".modifier(ConversationRowPeekDoor(", in: "Main/Views/ConversationListView+Rows.swift"), 2,
                       "les deux routes de menu de la ligne")
        XCTAssertTrue(try code("Main/Views/ConversationRowAvatar.swift").contains("ConversationPeekersPresenter.present(conversation)"))
        for selection in ["Share/ShareRecipientRow.swift", "Main/Components/MessageSearchResultRow.swift",
                          "Main/Views/ConversationListView+ShareLinkPicker.swift"] {
            XCTAssertFalse(try code(selection).contains("onOpen:"), selection)
        }
    }
}

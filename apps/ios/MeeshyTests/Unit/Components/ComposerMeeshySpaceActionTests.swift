import XCTest
@testable import Meeshy

/// L'action de création posée à droite de la recherche de l'onglet Meeshy (#23205) : une par catégorie,
/// absente quand l'hôte ne la permet pas, jamais grisée.
final class ComposerMeeshySpaceActionTests: XCTestCase {

    private let everything = Set(MeeshySpaceAction.allCases)

    func test_action_eachCreativeCategory_offersItsOwnAction() {
        XCTAssertEqual(MeeshySpaceAction.action(for: .media, permitted: everything), .takePhoto)
        XCTAssertEqual(MeeshySpaceAction.action(for: .audios, permitted: everything), .recordAudio)
        XCTAssertEqual(MeeshySpaceAction.action(for: .stories, permitted: everything), .createStory)
        XCTAssertEqual(MeeshySpaceAction.action(for: .reels, permitted: everything), .createReel)
        XCTAssertEqual(MeeshySpaceAction.action(for: .posts, permitted: everything), .createPost)
        XCTAssertEqual(MeeshySpaceAction.action(for: .conversations, permitted: everything), .createConversation)
    }

    func test_action_categoriesWithoutCreation_offerNothing() {
        XCTAssertNil(MeeshySpaceAction.action(for: .scenes, permitted: everything))
        XCTAssertNil(MeeshySpaceAction.action(for: .documents, permitted: everything))
        XCTAssertNil(MeeshySpaceAction.action(for: .links, permitted: everything))
    }

    func test_action_notPermittedByTheHost_isAbsent() {
        XCTAssertNil(MeeshySpaceAction.action(for: .media, permitted: []))
        XCTAssertNil(MeeshySpaceAction.action(for: .stories, permitted: [.takePhoto, .recordAudio]))
        XCTAssertEqual(MeeshySpaceAction.action(for: .audios, permitted: [.recordAudio]), .recordAudio)
    }

    /// Un invité ne publie ni ne crée de conversation ; la photo suit la porte des médias visuels de la
    /// conversation et l'audio celle de l'enregistrement vocal (fermées en E2EE sans pièce, ou par un lien restreint).
    func test_permitted_followsAccountAndTheConversationDoors() {
        XCTAssertEqual(MeeshySpaceAction.permitted(isRegistered: true, takesPhotos: true, recordsVoice: true), everything)
        XCTAssertEqual(MeeshySpaceAction.permitted(isRegistered: false, takesPhotos: true, recordsVoice: true),
                       [.takePhoto, .recordAudio])
        XCTAssertEqual(MeeshySpaceAction.permitted(isRegistered: true, takesPhotos: false, recordsVoice: false),
                       [.createStory, .createReel, .createPost, .createConversation])
        XCTAssertEqual(MeeshySpaceAction.permitted(isRegistered: false, takesPhotos: false, recordsVoice: true), [.recordAudio])
        XCTAssertTrue(MeeshySpaceAction.permitted(isRegistered: false, takesPhotos: false, recordsVoice: false).isEmpty)
    }

    func test_everyAction_hasASymbolAndANonEmptyLabel() {
        MeeshySpaceAction.allCases.forEach { action in
            XCTAssertFalse(action.symbol.isEmpty)
            XCTAssertFalse(action.label.isEmpty)
        }
        XCTAssertEqual(Set(MeeshySpaceAction.allCases.map(\.label)).count, MeeshySpaceAction.allCases.count)
    }

    /// Un lien de la puce Liens rejoint le message sans coller au mot précédent.
    func test_insertingLink_separatesFromTypedText() {
        XCTAssertEqual(ComposerConversationLinks.inserting("https://a.b", into: ""), "https://a.b")
        XCTAssertEqual(ComposerConversationLinks.inserting("https://a.b", into: "Regarde"), "Regarde https://a.b")
        XCTAssertEqual(ComposerConversationLinks.inserting("https://a.b", into: "Regarde "), "Regarde https://a.b")
        XCTAssertEqual(ComposerConversationLinks.inserting("https://a.b", into: "Vu\n"), "Vu\nhttps://a.b")
    }
}

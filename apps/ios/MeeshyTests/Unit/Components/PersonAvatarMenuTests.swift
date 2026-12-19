import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #24679, #24911 — ce que l'app ouvre pour une personne depuis son avatar, n'importe où : ses stories (déjà vues
/// comprises), sa photo, sa fiche, la conversation directe. Le menu lui-même est la loi du SDK
/// (`AvatarPersonMenuLawTests`) ; ici, les portes de l'app et les chemins qu'elles empruntent.
@MainActor
final class PersonAvatarMenuTests: XCTestCase {

    private func received(_ name: Notification.Name, in center: NotificationCenter,
                          while act: () -> Void) -> [Any?] {
        var objects: [Any?] = []
        let token = center.addObserver(forName: name, object: nil, queue: nil) { objects.append($0.object) }
        act()
        center.removeObserver(token)
        return objects
    }

    // MARK: - Écrire

    func test_write_postsTheSameRequestAsTheProfileMessageButton() {
        let center = NotificationCenter()
        let doors = PersonAvatarMenu.doors(openStories: nil, center: center, viewerId: { "me" })

        let objects = received(Notification.Name("sendMessageToUser"), in: center) { doors.write?("ama") }

        XCTAssertEqual(objects.compactMap { $0 as? String }, ["ama"],
                       "la racine ouvre la directe existante ou la crée (RootView.handleSendMessageToUser)")
    }

    // MARK: - Voir le profil

    func test_openProfile_asksTheRootForTheirSheet_withTheirName() {
        let center = NotificationCenter()
        let doors = PersonAvatarMenu.doors(openStories: nil, center: center, viewerId: { "me" })

        let objects = received(Notification.Name("openProfileSheet"), in: center) { doors.openProfile?("ama", "Ama K.") }

        XCTAssertEqual(objects.compactMap { $0 as? [String: String] }, [["userId": "ama", "displayName": "Ama K."]])
    }

    // MARK: - Ses stories

    func test_openStories_goesToTheRootViewer() {
        var opened: [String] = []
        let doors = PersonAvatarMenu.doors(openStories: { opened.append($0) }, viewerId: { "me" })

        doors.openStories?("ama")

        XCTAssertEqual(opened, ["ama"])
    }

    func test_storyRequest_showsOnlyTheirStories_fromTheFirstUnseen() {
        let request = PersonAvatarMenu.storyRequest(for: "ama")

        XCTAssertEqual(request.id, "ama")
        XCTAssertTrue(request.singleGroup)
        XCTAssertTrue(request.startAtFirstUnviewed)
    }

    func test_withoutStories_offersEveryDoorButTheStories() {
        let doors = PersonAvatarMenu.withoutStories

        XCTAssertNil(doors.openStories, "une cellule du fil reçoit ses stories de la bulle")
        XCTAssertNotNil(doors.openProfile)
        XCTAssertNotNil(doors.write)
        XCTAssertNotNil(doors.viewPhoto)
    }

    // MARK: - Soi

    func test_isViewer_onlyTheConnectedAccount() {
        let doors = PersonAvatarMenu.doors(openStories: nil, viewerId: { "me" })

        XCTAssertTrue(doors.isViewer("me"))
        XCTAssertFalse(doors.isViewer("ama"))
    }

    func test_isViewer_signedOut_isNobody() {
        XCTAssertFalse(PersonAvatarMenu.doors(openStories: nil, viewerId: { nil }).isViewer("ama"))
    }

    // MARK: - L'appui long de l'avatar du fil

    func test_claimsLongPress_knownPerson_alwaysClaims() {
        XCTAssertTrue(PersonAvatarMenu.claimsLongPress(personId: "ama", hasProfile: false, hasStory: false))
    }

    func test_claimsLongPress_visitorWithoutAccount_claimsOnlyForTheHostActions() {
        XCTAssertFalse(PersonAvatarMenu.claimsLongPress(personId: nil, hasProfile: false, hasStory: false))
        XCTAssertFalse(PersonAvatarMenu.claimsLongPress(personId: "", hasProfile: false, hasStory: false))
        XCTAssertTrue(PersonAvatarMenu.claimsLongPress(personId: nil, hasProfile: true, hasStory: false))
        XCTAssertTrue(PersonAvatarMenu.claimsLongPress(personId: nil, hasProfile: false, hasStory: true))
    }

    // MARK: - Le contexte voyage par l'environnement

    func test_conversationRoutes_declareTheDirectConversationTheyShow() throws {
        let sites = [
            ("Meeshy/Features/Main/Views/RootLayers/RootRouteDestination.swift", ".avatarPersonIn(conversation: conv)"),
            ("Meeshy/Features/Main/Views/iPadRootView.swift", ".avatarPersonIn(conversation: conversation)"),
            ("Meeshy/Features/Main/Views/AdaptiveRootView.swift", ".avatarPersonIn(conversation: conversation)"),
            ("Meeshy/Features/Main/Views/RootLayers/RootViewLayers.swift", ".avatarPersonIn(conversation: conversationOnScreen)"),
        ]
        for (path, declaration) in sites {
            XCTAssertTrue(try source(path).contains(declaration), "\(path) ne déclare pas la conversation ouverte")
        }
    }

    func test_rootSocialChrome_installsTheAppDoorsOnce() throws {
        let chrome = try source("Meeshy/Features/Navigation/SocialChromeEnvironment.swift")
        XCTAssertTrue(chrome.contains(".modifier(PersonAvatarDoorsEnvironment(storyViewer: storyViewer))"))
    }

    private func source(_ relativePath: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().appendingPathComponent(relativePath)
        return try String(contentsOf: url, encoding: .utf8)
    }
}

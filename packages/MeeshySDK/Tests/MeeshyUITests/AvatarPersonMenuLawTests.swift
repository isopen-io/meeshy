import XCTest
import MeeshySDK
@testable import MeeshyUI

/// #24911 — l'appui long sur l'avatar d'une personne offre, depuis n'importe où : ses stories (même déjà vues), sa
/// photo de profil, son profil, écrire. Rien de ce qui est déjà à l'écran, rien qui n'ouvrirait rien.
final class AvatarPersonMenuLawTests: XCTestCase {

    private func context(direct: Bool = false, profileShown: Bool = false, isViewer: Bool = false,
                         hasStories: Bool = true, hasPhoto: Bool = true) -> AvatarPersonContext {
        AvatarPersonContext(isDirectConversationWithThem: direct, isTheirProfileShown: profileShown,
                            isViewer: isViewer, hasStories: hasStories, hasPhoto: hasPhoto)
    }

    // MARK: - La loi du menu

    func test_doors_everythingAvailable_offersStoriesPhotoProfileThenWrite() {
        XCTAssertEqual(AvatarPersonMenuLaw.doors(for: context()), [.stories, .photo, .profile, .write])
    }

    func test_doors_inTheDirectConversationWithThem_offersNoWrite() {
        XCTAssertEqual(AvatarPersonMenuLaw.doors(for: context(direct: true)), [.stories, .photo, .profile])
    }

    func test_doors_theirProfileAlreadyShown_offersNoProfile() {
        XCTAssertEqual(AvatarPersonMenuLaw.doors(for: context(profileShown: true)), [.stories, .photo, .write])
    }

    func test_doors_theirProfileShownFromTheirConversation_offersOnlyStoriesAndPhoto() {
        XCTAssertEqual(AvatarPersonMenuLaw.doors(for: context(direct: true, profileShown: true)), [.stories, .photo])
    }

    func test_doors_noStory_offersNoStoriesEntry() {
        XCTAssertEqual(AvatarPersonMenuLaw.doors(for: context(hasStories: false)), [.photo, .profile, .write])
    }

    func test_doors_noPhoto_offersNoPhotoEntry() {
        XCTAssertEqual(AvatarPersonMenuLaw.doors(for: context(hasPhoto: false)), [.stories, .profile, .write])
    }

    func test_doors_myOwnAvatar_offersNoWrite() {
        XCTAssertEqual(AvatarPersonMenuLaw.doors(for: context(isViewer: true)), [.stories, .photo, .profile])
    }

    func test_doors_nothingToOpen_isEmpty() {
        let bare = context(direct: true, profileShown: true, hasStories: false, hasPhoto: false)
        XCTAssertEqual(AvatarPersonMenuLaw.doors(for: bare), [])
    }

    // MARK: - Le toucher

    func test_tapDoor_unseenStory_opensTheStories() {
        XCTAssertEqual(AvatarPersonMenuLaw.tapDoor(ring: .unread), .stories)
    }

    func test_tapDoor_storiesSeenOrNone_keepsTheHostTap() {
        XCTAssertNil(AvatarPersonMenuLaw.tapDoor(ring: .read))
        XCTAssertNil(AvatarPersonMenuLaw.tapDoor(ring: .none))
    }

    // MARK: - Le contexte voyage par l'environnement

    func test_scene_directConversation_namesItsPartner() {
        let scene = AvatarPersonScene.none.inDirectConversation(with: "ama")

        XCTAssertTrue(scene.context(for: "ama", isViewer: false, hasStories: false, hasPhoto: false)
            .isDirectConversationWithThem)
        XCTAssertFalse(scene.context(for: "kofi", isViewer: false, hasStories: false, hasPhoto: false)
            .isDirectConversationWithThem)
    }

    func test_scene_shownProfile_keepsTheConversationItCameFrom() {
        let scene = AvatarPersonScene.none.inDirectConversation(with: "ama").showingProfile(of: "ama")
        let ama = scene.context(for: "ama", isViewer: false, hasStories: true, hasPhoto: true)

        XCTAssertTrue(ama.isTheirProfileShown)
        XCTAssertTrue(ama.isDirectConversationWithThem)
        XCTAssertFalse(scene.context(for: "kofi", isViewer: false, hasStories: true, hasPhoto: true).isTheirProfileShown)
    }

    func test_scene_withoutIds_neverMatchesAnEmptyPerson() {
        let scene = AvatarPersonScene.none.inDirectConversation(with: nil).showingProfile(of: "")
        let anonymous = scene.context(for: "", isViewer: false, hasStories: false, hasPhoto: false)

        XCTAssertFalse(anonymous.isDirectConversationWithThem)
        XCTAssertFalse(anonymous.isTheirProfileShown)
    }

    func test_scene_ofConversation_onlyADirectNamesAPartner() {
        XCTAssertEqual(AvatarPersonScene.partner(type: .direct, participantUserId: "ama"), "ama")
        XCTAssertNil(AvatarPersonScene.partner(type: .group, participantUserId: "ama"))
        XCTAssertNil(AvatarPersonScene.partner(type: nil, participantUserId: "ama"))
    }

    // MARK: - Les mots

    @MainActor func test_labels_areDistinct_soTheAvatarKeepsEveryEntry() {
        let labels = AvatarPersonDoor.allCases.map(\.label)
        XCTAssertEqual(Set(labels).count, AvatarPersonDoor.allCases.count)
    }

    @MainActor func test_labels_reuseTheAvatarAndHeroWords_soOneGestureHasOneWord() {
        XCTAssertEqual(AvatarPersonDoor.stories.label,
                       String(localized: "avatar.menu.view_story", defaultValue: "Voir la story", bundle: .module))
        XCTAssertEqual(AvatarPersonDoor.profile.label,
                       String(localized: "avatar.menu.view_profile", defaultValue: "Voir le profil", bundle: .module))
        XCTAssertEqual(AvatarPersonDoor.photo.label, ProfileHeroAvatarGesture.photo.label)
    }

    func test_labels_areTranslatedInTheSevenCatalogLanguages() throws {
        let catalogURL = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Resources/Localizable.xcstrings")
        let catalog = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: catalogURL)) as? [String: Any])
        let strings = try XCTUnwrap(catalog["strings"] as? [String: Any])
        for key in AvatarPersonDoor.allCases.map(\.labelKey) {
            let entry = try XCTUnwrap(strings[key] as? [String: Any], "\(key) absente du catalogue")
            let localizations = try XCTUnwrap(entry["localizations"] as? [String: Any])
            XCTAssertEqual(Set(localizations.keys), ["fr", "en", "es", "de", "it", "pt-BR", "ar"], key)
        }
    }

    // MARK: - Ce qu'un avatar en fait

    @MainActor private final class Opened {
        var log: [String] = []
    }

    @MainActor private func doors(_ opened: Opened, viewer: String = "me", stories: Bool = true) -> AvatarPersonDoors {
        let isViewer: @MainActor (String) -> Bool = { userId in userId == viewer }
        let openStories: @MainActor (String) -> Void = { userId in opened.log.append("stories:" + userId) }
        let openProfile: @MainActor (String, String) -> Void = { userId, _ in opened.log.append("profile:" + userId) }
        let write: @MainActor (String) -> Void = { userId in opened.log.append("write:" + userId) }
        let viewPhoto: @MainActor (String, String, String) -> Void = { url, _, _ in opened.log.append("photo:" + url) }
        return AvatarPersonDoors(isViewer: isViewer, openStories: stories ? openStories : nil,
                                 openProfile: openProfile, write: write, viewPhoto: viewPhoto)
    }

    @MainActor private func gestures(person: String? = "ama", ring: StoryRingState = .read, drawn: StoryRingState? = nil,
                                     url: String? = "https://cdn/ama.jpg", scene: AvatarPersonScene = .none,
                                     doors: AvatarPersonDoors?, onViewStory: (() -> Void)? = nil,
                                     onViewProfile: (() -> Void)? = nil) -> AvatarPersonGestures {
        AvatarPersonGestures(personId: person, name: "Ama", accentHex: "6366F1", avatarURL: url, storyState: ring,
                             drawnRing: drawn ?? ring, scene: scene, doors: doors, onViewStory: onViewStory,
                             onViewProfile: onViewProfile)
    }

    @MainActor func test_menuItems_fromAnywhere_offersEveryDoorOfTheApp_andEachOpensItsOwn() {
        let opened = Opened()
        let items = gestures(doors: doors(opened)).menuItems

        XCTAssertEqual(items.map(\.label), AvatarPersonDoor.allCases.map(\.label))
        items.forEach { $0.action() }
        XCTAssertEqual(opened.log, ["stories:ama", "photo:https://cdn/ama.jpg", "profile:ama", "write:ama"])
    }

    @MainActor func test_menuItems_inTheirDirectConversation_offersNoWrite() {
        let scene = AvatarPersonScene.none.inDirectConversation(with: "ama")
        let labels = gestures(scene: scene, doors: doors(Opened())).menuItems.map(\.label)

        XCTAssertFalse(labels.contains(AvatarPersonDoor.write.label))
        XCTAssertTrue(labels.contains(AvatarPersonDoor.profile.label))
    }

    @MainActor func test_menuItems_onTheirProfile_offersNoProfile_evenWhenTheHostGivesOne() {
        let scene = AvatarPersonScene.none.showingProfile(of: "ama")
        let labels = gestures(scene: scene, doors: doors(Opened()), onViewProfile: {}).menuItems.map(\.label)

        XCTAssertFalse(labels.contains(AvatarPersonDoor.profile.label))
        XCTAssertTrue(labels.contains(AvatarPersonDoor.write.label))
    }

    @MainActor func test_menuItems_storiesAllSeen_stillOffersToSeeThemAgain() {
        let labels = gestures(ring: .read, doors: doors(Opened())).menuItems.map(\.label)
        XCTAssertEqual(labels.first, AvatarPersonDoor.stories.label)
    }

    @MainActor func test_menuItems_noStoryNoPhoto_offersOnlyProfileAndWrite() {
        let labels = gestures(ring: .none, url: "  ", doors: doors(Opened())).menuItems.map(\.label)
        XCTAssertEqual(labels, [AvatarPersonDoor.profile.label, AvatarPersonDoor.write.label])
    }

    @MainActor func test_menuItems_myOwnAvatar_offersNoWrite() {
        let labels = gestures(person: "me", doors: doors(Opened())).menuItems.map(\.label)
        XCTAssertFalse(labels.contains(AvatarPersonDoor.write.label))
    }

    @MainActor func test_menuItems_unknownPerson_offersNothing() {
        XCTAssertTrue(gestures(person: nil, doors: doors(Opened())).menuItems.isEmpty)
        XCTAssertTrue(gestures(person: "", doors: doors(Opened())).menuItems.isEmpty)
    }

    @MainActor func test_menuItems_withoutAppDoors_offersOnlyWhatTheHostGives() {
        let labels = gestures(doors: nil, onViewStory: {}, onViewProfile: {}).menuItems.map(\.label)
        XCTAssertEqual(labels, [AvatarPersonDoor.stories.label, AvatarPersonDoor.profile.label])
    }

    @MainActor func test_action_hostStoryAndProfile_winOverTheAppDoors() {
        let opened = Opened()
        let sut = gestures(doors: doors(opened), onViewStory: { opened.log.append("host-story") },
                           onViewProfile: { opened.log.append("host-profile") })

        sut.action(for: .stories)?()
        sut.action(for: .profile)?()

        XCTAssertEqual(opened.log, ["host-story", "host-profile"])
    }

    @MainActor func test_tapStory_unseenRingDrawn_opensTheirStoriesThroughTheApp() {
        let opened = Opened()
        gestures(ring: .unread, doors: doors(opened)).tapStory?()
        XCTAssertEqual(opened.log, ["stories:ama"])
    }

    @MainActor func test_tapStory_storiesSeen_keepsTheHostTap() {
        XCTAssertNil(gestures(ring: .read, doors: doors(Opened())).tapStory)
    }

    @MainActor func test_tapStory_ringNotDrawnHere_doesNotOpenThroughTheApp() {
        XCTAssertNil(gestures(ring: .unread, drawn: StoryRingState.none, doors: doors(Opened())).tapStory)
    }

    @MainActor func test_tapStory_hostStoryAction_keepsOpeningOnAnUnseenStory() {
        let opened = Opened()
        gestures(ring: .unread, drawn: StoryRingState.none, doors: nil, onViewStory: { opened.log.append("host") }).tapStory?()
        XCTAssertEqual(opened.log, ["host"])
    }
}

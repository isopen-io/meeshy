import XCTest
import MeeshySDK
@testable import MeeshyUI

/// #24679 — sur la fiche, toucher l'avatar ouvre d'abord ce qui reste à voir de ses stories ; la photo de profil ne
/// s'ouvre au toucher qu'une fois ses stories vues. L'appui long offre la photo et ses stories, jamais « Voir le
/// profil » : on y est déjà.
final class ProfileHeroAvatarGesturesTests: XCTestCase {

    private func gestures(hasPhoto: Bool = true, ring: StoryRingState = .none, hasStoryAction: Bool = true,
                          isMuted: Bool = false) -> ProfileHeroAvatarGestures {
        ProfileHeroAvatarGestures.resolve(hasPhoto: hasPhoto, ring: ring, hasStoryAction: hasStoryAction,
                                          isMuted: isMuted)
    }

    func test_tap_unseenStory_opensTheStory_evenWithAPhoto() {
        XCTAssertEqual(gestures(ring: .unread).tap, .story)
        XCTAssertEqual(gestures(hasPhoto: false, ring: .unread).tap, .story)
    }

    func test_tap_storiesAllSeen_opensThePhoto() {
        XCTAssertEqual(gestures(ring: .read).tap, .photo)
    }

    func test_tap_noStory_opensThePhoto() {
        XCTAssertEqual(gestures(ring: .none).tap, .photo)
    }

    func test_tap_storiesSeen_withoutPhoto_opensNothing() {
        XCTAssertNil(gestures(hasPhoto: false, ring: .read).tap)
        XCTAssertNil(gestures(hasPhoto: false, ring: .none).tap)
    }

    func test_tap_unseenRing_withoutStoryAction_fallsBackToThePhoto() {
        XCTAssertEqual(gestures(ring: .unread, hasStoryAction: false).tap, .photo)
        XCTAssertNil(gestures(hasPhoto: false, ring: .unread, hasStoryAction: false).tap)
    }

    func test_longPress_offersTheStoriesThenThePhoto_likeEveryAvatar() {
        XCTAssertEqual(gestures(ring: .unread).menu, [.story, .photo])
        XCTAssertEqual(gestures(ring: .read).menu, [.story, .photo])
    }

    func test_longPress_canWrite_offersWriteLast() {
        let menu = ProfileHeroAvatarGestures.resolve(hasPhoto: true, ring: .read, hasStoryAction: true, isMuted: false,
                                                     canWrite: true, userId: "ama").menu
        XCTAssertEqual(menu, [.story, .photo, .write])
    }

    func test_longPress_fromTheirDirectConversation_offersNoWrite() {
        let scene = AvatarPersonScene.none.inDirectConversation(with: "ama")
        let menu = ProfileHeroAvatarGestures.resolve(hasPhoto: true, ring: .none, hasStoryAction: true, isMuted: false,
                                                     canWrite: true, scene: scene, userId: "ama").menu
        XCTAssertEqual(menu, [.photo])
    }

    func test_longPress_fromAnotherConversation_stillOffersWrite() {
        let scene = AvatarPersonScene.none.inDirectConversation(with: "kofi")
        let menu = ProfileHeroAvatarGestures.resolve(hasPhoto: false, ring: .none, hasStoryAction: true, isMuted: false,
                                                     canWrite: true, scene: scene, userId: "ama").menu
        XCTAssertEqual(menu, [.write])
    }

    func test_longPress_withoutPhoto_offersOnlyTheStories() {
        XCTAssertEqual(gestures(hasPhoto: false, ring: .read).menu, [.story])
    }

    func test_longPress_withoutRingOrStoryAction_offersOnlyThePhoto() {
        XCTAssertEqual(gestures(ring: .none).menu, [.photo])
        XCTAssertEqual(gestures(ring: .read, hasStoryAction: false).menu, [.photo])
    }

    func test_longPress_nothingToShow_offersNoMenu() {
        XCTAssertEqual(gestures(hasPhoto: false, ring: .none).menu, [])
    }

    func test_mutedIdentity_opensNothing_andOffersNoMenu() {
        let muted = gestures(hasPhoto: true, ring: .unread, hasStoryAction: true, isMuted: true)
        XCTAssertNil(muted.tap)
        XCTAssertEqual(muted.menu, [])
    }

    @MainActor func test_menuNeverOffersTheStoryTwice() {
        let menu = gestures(ring: .unread).menu
        XCTAssertEqual(menu.filter { $0 == .story }.count, 1)
        XCTAssertEqual(Set(menu.map(\.label)).count, menu.count)
    }

    @MainActor func test_storyEntry_sharesTheAvatarStoryLabel_soOneGestureHasOneWord() {
        XCTAssertEqual(ProfileHeroAvatarGesture.story.label,
                       String(localized: "avatar.menu.view_story", defaultValue: "Voir la story", bundle: .module))
        XCTAssertNotEqual(ProfileHeroAvatarGesture.photo.label,
                          String(localized: "avatar.menu.view_profile", defaultValue: "Voir le profil", bundle: .module))
    }

    func test_newStrings_areTranslatedInTheSevenCatalogLanguages() throws {
        let catalogURL = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Resources/Localizable.xcstrings")
        let catalog = try XCTUnwrap(
            JSONSerialization.jsonObject(with: Data(contentsOf: catalogURL)) as? [String: Any])
        let strings = try XCTUnwrap(catalog["strings"] as? [String: Any])
        let languages = ["fr", "en", "es", "de", "it", "pt-BR", "ar"]
        for key in ["profile.avatar.menu.view_photo", "profile.avatar.viewStory.a11y"] {
            let entry = try XCTUnwrap(strings[key] as? [String: Any], "\(key) absente du catalogue")
            let localizations = try XCTUnwrap(entry["localizations"] as? [String: Any])
            for language in languages {
                let unit = (localizations[language] as? [String: Any])?["stringUnit"] as? [String: Any]
                let value = unit?["value"] as? String
                XCTAssertFalse(value?.isEmpty ?? true, "\(key) sans traduction \(language)")
            }
        }
        let photoFr = ((strings["profile.avatar.menu.view_photo"] as? [String: Any])?["localizations"]
                       as? [String: Any])?["fr"] as? [String: Any]
        XCTAssertEqual((photoFr?["stringUnit"] as? [String: Any])?["value"] as? String, "Voir la photo de profil")
    }

    /// Le câblage : l'avatar du héros prend son toucher et son menu de la règle, sans « Voir le profil » ni second
    /// geste extérieur qui avalerait le premier.
    func test_heroAvatar_takesItsTapAndMenuFromTheRule() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Profile/UserProfileSheet+Header.swift")
        let code = try String(contentsOf: url, encoding: .utf8)
        let start = try XCTUnwrap(code.range(of: "func heroAvatar(size: CGFloat"))
        let end = try XCTUnwrap(code.range(of: "private func heroVoiceHalo", range: start.upperBound..<code.endIndex))
        let hero = String(code[start.lowerBound..<end.lowerBound])

        XCTAssertTrue(hero.contains("ProfileHeroAvatarGestures.resolve("), "la règle décide du toucher et du menu")
        XCTAssertTrue(hero.contains("onTap: gestures.tap.map"), "le toucher vient de la règle")
        XCTAssertTrue(hero.contains("contextMenuItems: heroAvatarMenu(gestures.menu"), "le menu vient de la règle")
        XCTAssertFalse(hero.contains("onViewProfile:"), "on est sur son profil : jamais « Voir le profil »")
        XCTAssertFalse(hero.contains("onViewStory: ringState"),
                       "l'avatar ne reçoit plus l'action de story : la règle la porte, sans doublon de menu")
        XCTAssertFalse(hero.contains(".onTapGesture"), "aucun geste extérieur n'avale celui de l'avatar")
        XCTAssertTrue(hero.contains("ForEach(gestures.menu"), "VoiceOver atteint chaque entrée du menu")
    }
}

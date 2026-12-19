import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #24679 — l'appui long sur l'avatar d'une personne offre sa photo de profil,
/// ses stories et son profil, dans cet ordre, et rien de ce qui ne s'ouvrirait pas.
///
/// Le menu se compose ici une fois pour tous les avatars d'auteur du fil (bulles,
/// Focal, Script) : aucune rangée ne réécrit sa liste.
@MainActor
final class PersonAvatarMenuTests: XCTestCase {

    private func labels(_ items: [AvatarContextMenuItem]) -> [String] { items.map(\.label) }

    func test_items_everyDoorOpen_offersPhotoThenStoryThenProfile() {
        let items = PersonAvatarMenu.items(viewPhoto: {}, viewStory: {}, viewProfile: {})

        XCTAssertEqual(labels(items), [PersonAvatarMenu.viewPhotoLabel, PersonAvatarMenu.viewStoryLabel,
                                       PersonAvatarMenu.viewProfileLabel])
    }

    func test_items_alreadyOnTheirProfile_offersNoProfileEntry() {
        let items = PersonAvatarMenu.items(viewPhoto: {}, viewStory: {}, viewProfile: nil)

        XCTAssertEqual(labels(items), [PersonAvatarMenu.viewPhotoLabel, PersonAvatarMenu.viewStoryLabel])
    }

    func test_items_noStory_offersNoStoryEntry() {
        let items = PersonAvatarMenu.items(viewPhoto: {}, viewStory: nil, viewProfile: {})

        XCTAssertEqual(labels(items), [PersonAvatarMenu.viewPhotoLabel, PersonAvatarMenu.viewProfileLabel])
    }

    func test_items_noPhoto_offersNoPhotoEntry() {
        let items = PersonAvatarMenu.items(viewPhoto: nil, viewStory: {}, viewProfile: {})

        XCTAssertEqual(labels(items), [PersonAvatarMenu.viewStoryLabel, PersonAvatarMenu.viewProfileLabel])
    }

    func test_items_nothingOpens_isEmpty() {
        XCTAssertTrue(PersonAvatarMenu.items(viewPhoto: nil, viewStory: nil, viewProfile: nil).isEmpty)
    }

    func test_items_eachEntryReachesItsOwnDoor() {
        var opened: [String] = []
        let items = PersonAvatarMenu.items(viewPhoto: { opened.append("photo") },
                                           viewStory: { opened.append("story") },
                                           viewProfile: { opened.append("profile") })

        items.forEach { $0.action() }

        XCTAssertEqual(opened, ["photo", "story", "profile"])
    }

    func test_items_labelsAreDistinct_soTheAvatarKeepsEveryEntry() {
        let items = PersonAvatarMenu.items(viewPhoto: {}, viewStory: {}, viewProfile: {})

        XCTAssertEqual(Set(labels(items)).count, 3, "l'avatar déduplique par libellé : deux libellés égaux perdraient une entrée")
    }

    // MARK: - La photo ne s'offre que si elle existe

    func test_photoOpener_noImage_opensNothing() {
        XCTAssertNil(PersonAvatarMenu.photoOpener(url: nil, name: "Ama", accentHex: "6366F1"))
        XCTAssertNil(PersonAvatarMenu.photoOpener(url: "", name: "Ama", accentHex: "6366F1"))
        XCTAssertNil(PersonAvatarMenu.photoOpener(url: "   ", name: "Ama", accentHex: "6366F1"))
    }

    func test_photoOpener_servedImage_offersTheDoor() {
        XCTAssertNotNil(PersonAvatarMenu.photoOpener(url: "https://cdn/ama.jpg", name: "Ama", accentHex: "6366F1"))
    }

    // MARK: - Les libellés coïncident avec les entrées que l'avatar pose lui-même

    /// `MeeshyAvatar` pose d'office « Voir la story » (et « Voir le profil ») quand
    /// l'hôte lui remet `onViewStory` (`onViewProfile`), puis ajoute les entrées de
    /// l'hôte en dédupliquant par LIBELLÉ RENDU. Si les deux catalogues divergeaient
    /// dans une seule des sept langues, l'entrée paraîtrait deux fois dans cette langue.
    func test_storyAndProfileLabels_renderLikeTheAvatarOwnEntries_inEveryShippedLanguage() throws {
        let app = try Self.catalog("apps/ios/Meeshy/Localizable.xcstrings")
        let sdk = try Self.catalog("packages/MeeshySDK/Sources/MeeshyUI/Resources/Localizable.xcstrings")

        XCTAssertEqual(try Self.values(of: "bubble.avatar.viewStory", in: app),
                       try Self.values(of: "avatar.menu.view_story", in: sdk))
        XCTAssertEqual(try Self.values(of: "bubble.avatar.viewProfile", in: app),
                       try Self.values(of: "avatar.menu.view_profile", in: sdk))
    }

    func test_viewPhotoLabel_isTranslatedInTheSevenShippedLanguages() throws {
        let app = try Self.catalog("apps/ios/Meeshy/Localizable.xcstrings")
        let values = try Self.values(of: PersonAvatarMenu.viewPhotoKey, in: app)

        XCTAssertEqual(Set(values.keys), ["fr", "en", "es", "de", "it", "pt-BR", "ar"])
        XCTAssertEqual(values["fr"], "Voir la photo de profil")
        XCTAssertFalse(values.values.contains { $0.isEmpty })
    }

    // MARK: - Catalogues

    private static let repoRoot = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    private static func catalog(_ path: String) throws -> [String: Any] {
        let data = try Data(contentsOf: repoRoot.appendingPathComponent(path))
        let root = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        return try XCTUnwrap(root["strings"] as? [String: Any])
    }

    private static func values(of key: String, in catalog: [String: Any]) throws -> [String: String] {
        let entry = try XCTUnwrap(catalog[key] as? [String: Any], "clé absente : \(key)")
        let localizations = try XCTUnwrap(entry["localizations"] as? [String: Any])
        return localizations.reduce(into: [:]) { result, pair in
            let unit = (pair.value as? [String: Any])?["stringUnit"] as? [String: Any]
            result[pair.key] = unit?["value"] as? String
        }
    }
}

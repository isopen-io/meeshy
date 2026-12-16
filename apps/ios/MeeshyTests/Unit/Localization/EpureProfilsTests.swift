import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// L'épure des profils et des amis (#24049) : une icône et un mot à la place d'une phrase, la phrase gardée pour
/// VoiceOver ; la batterie montrée une seule fois ; et les repères propres à Meeshy (cercles, Sang, fantôme) qui
/// gardent leur phrase au repos.
@MainActor
final class EpureProfilsTests: XCTestCase {

    private typealias Catalog = [String: [String: String]]

    private static let languages = ["fr", "en", "ar", "de", "es", "it", "pt-BR"]

    private func catalog() throws -> Catalog {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Localizable.xcstrings")
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let strings = try XCTUnwrap(root["strings"] as? [String: Any])
        return strings.reduce(into: Catalog()) { result, entry in
            let localizations = ((entry.value as? [String: Any])?["localizations"] as? [String: Any]) ?? [:]
            result[entry.key] = localizations.reduce(into: [String: String]()) { values, locale in
                let unit = (locale.value as? [String: Any])?["stringUnit"] as? [String: Any]
                if let value = unit?["value"] as? String { values[locale.key] = value }
            }
        }
    }

    private func code(_ path: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
    }

    // MARK: - Le catalogue

    /// Ce qui s'écrit derrière une icône tient en deux mots au plus, dans les sept langues, sans tiret d'incise.
    func test_catalog_wordsBehindAGlyph_areShortInEveryLanguage() throws {
        let catalog = try catalog()
        let french = ["profile.actions.position.off": "Personne",
                      "profile.actions.position.ghost": "En pause",
                      "profile.city.seenBy.onlyMe": "Toi seul"]

        try french.forEach { key, expected in
            let entry = try XCTUnwrap(catalog[key], key)
            XCTAssertEqual(entry["fr"], expected, key)
            Self.languages.forEach { language in
                let value = entry[language] ?? ""
                XCTAssertFalse(value.isEmpty, "\(key) · \(language)")
                XCTAssertLessThanOrEqual(value.split(separator: " ").count, 2, "\(key) · \(language) : \(value)")
                XCTAssertFalse(value.contains("—"), "\(key) · \(language) : \(value)")
            }
        }
    }

    /// Aucun texte n'est perdu : les phrases que VoiceOver dit restent au catalogue, dans les sept langues.
    func test_catalog_spokenSentences_areKeptInEveryLanguage() throws {
        let catalog = try catalog()
        let spoken = ["locationMap.nearby.nobody", "locationMap.nearby.seenBy", "bloodLocation.ghost",
                      "profile.city.onlyMe", "profile.city.seenBy.circle", "contacts.list.last-seen", "bloodDistance.away"]

        try spoken.forEach { key in
            let entry = try XCTUnwrap(catalog[key], key)
            Self.languages.forEach { language in
                XCTAssertFalse((entry[language] ?? "").isEmpty, "\(key) · \(language)")
            }
        }
    }

    /// Règle 7 de l'épure : les repères propres à Meeshy gardent leur phrase au repos.
    func test_catalog_meeshyLandmarks_keepTheirSentence() throws {
        let catalog = try catalog()
        let landmarks = ["circles.intro", "circles.ours.lowest", "circles.ours.commonSince", "circles.ours.missing.both",
                         "circles.ours.missing.theirs", "circles.ours.silent", "circles.sheet.settings.title",
                         "profile.actions.ghost.subtitle", "profile.actions.sharing"]

        try landmarks.forEach { key in
            let value = try XCTUnwrap(catalog[key]?["fr"], key)
            XCTAssertGreaterThanOrEqual(value.split(separator: " ").count, 4, "\(key) : \(value)")
        }
    }

    // MARK: - Ma ville

    func test_city_showsWhoSeesItAsAGlyphAndAWord() {
        XCTAssertEqual(ProfileCityCopy.audienceGlyph(.friend), "eye")
        XCTAssertEqual(ProfileCityCopy.audience(.friend), CircleLevelNames.title(of: .friend))
        XCTAssertEqual(ProfileCityCopy.audienceGlyph(nil), "eye.slash")
        XCTAssertEqual(ProfileCityCopy.audience(nil),
                       Bundle.main.localizedString(forKey: "profile.city.seenBy.onlyMe", value: nil, table: nil))
    }

    func test_city_voiceOverKeepsTheSentence() {
        XCTAssertTrue(ProfileCityCopy.seenBy(.friend).contains(CircleLevelNames.title(of: .friend)))
        XCTAssertGreaterThan(ProfileCityCopy.seenBy(.friend).count, ProfileCityCopy.audience(.friend).count)
        XCTAssertEqual(ProfileCityCopy.seenBy(nil), ProfileCityCopy.onlyMe)
    }

    func test_city_restingRow_drawsTheTag_andSpeaksTheSentence() throws {
        let section = try code("Meeshy/Features/Profile/Views/ProfileIdentitySection.swift")
        XCTAssertTrue(section.contains("ProfileCityAudienceTag(systemImage: ProfileCityCopy.audienceGlyph(circle)"))
        XCTAssertFalse(section.contains("accessory: .value(ProfileCityCopy.seenBy(circle))"))
        XCTAssertTrue(section.contains("ProfileCityCopy.seenBy(circle))"), "la phrase reste dans le libellé VoiceOver")
    }

    // MARK: - La batterie, une seule fois

    /// Sur la Vitrine d'un autre, l'avatar de l'en-tête porte la batterie : « En direct » ne la redit pas. Sa jauge
    /// reste à « Son téléphone », face Actions.
    func test_vitrine_liveBoard_noLongerRepeatsTheBatteryTheAvatarCarries() throws {
        let vitrine = try code("Meeshy/Features/Contacts/ProfileLiveSource.swift")
        XCTAssertFalse(vitrine.contains("BatteryLiveState"), "la Vitrine ne s'abonne plus à la batterie")
        XCTAssertTrue(vitrine.contains("battery: nil,"))
        XCTAssertTrue(vitrine.contains("ProfileLiveBoardView("))

        let actions = try code("Meeshy/Features/Contacts/ProfileActionsPartContent.swift")
        XCTAssertTrue(actions.contains("ProfileLiveSourceRules.battery(battery, now: now)"),
                      "« Son téléphone » garde la tuile et sa jauge")
    }
}

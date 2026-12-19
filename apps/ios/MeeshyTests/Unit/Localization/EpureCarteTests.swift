import XCTest
@testable import Meeshy

/// L'épure de la carte et de la minicarte (#24045) dans le catalogue : les phrases retirées de l'écran n'y restent
/// pas, le bandeau hors ligne ne dit plus que son état, et le nom de Plans existe dans les sept langues.
@MainActor
final class EpureCarteTests: XCTestCase {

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

    func test_catalog_retiredSentences_areGone() throws {
        let catalog = try catalog()

        ["unifiedMap.zone.fromMe", "unifiedMap.zone.fromMeApprox", "profile.where.hero.lastKnown"].forEach { key in
            XCTAssertNil(catalog[key], "\(key) n'a plus d'appelant : il quitte le catalogue")
        }
    }

    func test_catalog_offlineNotice_saysItsStateAlone_inEveryLanguage() throws {
        let notice = try XCTUnwrap(try catalog()["unifiedMap.notice.offline"])

        XCTAssertEqual(notice["fr"], "Hors ligne")
        Self.languages.forEach { language in
            let value = notice[language] ?? ""
            XCTAssertFalse(value.isEmpty, language)
            XCTAssertFalse(value.contains("·"), "\(language) : les épingles datent déjà les positions")
        }
    }

    func test_catalog_appleMapsName_existsInTheSevenLanguages() throws {
        let name = try XCTUnwrap(try catalog()["locationMap.directions.appleMaps"])

        XCTAssertEqual(name["fr"], "Plans")
        Self.languages.forEach { language in
            XCTAssertFalse((name[language] ?? "").isEmpty, language)
        }
    }
}

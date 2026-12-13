import XCTest
import Foundation

/// L'épure des communautés (#17584) : une alerte d'échec montre son message et OK, sans titre « Erreur ».
/// Android l'a fait au lot #18083 (`EpureCommunityStringsTest`) ; iOS le rejoint (#23483).
final class CommunityFailureAlertEpureTests: XCTestCase {

    private static let removedKeys = ["community.create.error.title", "community.settings.error.title"]
    private static let keptKeys = ["community.create.error.default", "community.settings.error.default", "common.ok"]
    private static let languages = ["fr", "en", "es", "pt-BR", "de", "it", "ar"]

    private static var packageRoot: URL {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url
    }

    private static var communitySources: [String] {
        get throws {
            let dir = packageRoot.appendingPathComponent("Sources/MeeshyUI/Community")
            let files = try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)
            return try files.filter { $0.pathExtension == "swift" }.map { try String(contentsOf: $0, encoding: .utf8) }
        }
    }

    private static var catalogStrings: [String: Any] {
        get throws {
            let url = packageRoot.appendingPathComponent("Sources/MeeshyUI/Resources/Localizable.xcstrings")
            let root = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
            return try XCTUnwrap(root["strings"] as? [String: Any])
        }
    }

    func test_failureAlerts_haveNoErreurTitle() throws {
        let sources = try Self.communitySources.joined(separator: "\n")
        for key in Self.removedKeys {
            XCTAssertFalse(sources.contains("\"\(key)\""), "titre « Erreur » encore lu : \(key)")
        }
    }

    func test_removedTitles_leaveTheCatalog() throws {
        let strings = try Self.catalogStrings
        for key in Self.removedKeys {
            XCTAssertNil(strings[key], "clé sans lecteur encore au catalogue : \(key)")
        }
    }

    func test_failureMessagesAndOK_stayTranslatedInTheSevenLanguages() throws {
        let strings = try Self.catalogStrings
        for key in Self.keptKeys {
            let entry = try XCTUnwrap(strings[key] as? [String: Any], key)
            let localizations = try XCTUnwrap(entry["localizations"] as? [String: [String: Any]], key)
            for code in Self.languages {
                let value = (localizations[code]?["stringUnit"] as? [String: Any])?["value"] as? String
                XCTAssertFalse((value ?? "").isEmpty, "\(key) [\(code)]")
            }
        }
    }
}

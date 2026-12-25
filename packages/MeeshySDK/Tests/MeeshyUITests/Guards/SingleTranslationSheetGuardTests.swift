import XCTest

/// **UNE SEULE feuille de traduction (#26318).** Celle du kit (`MeeshyTranslationSheet`, K58) se monte en deux endroits,
/// le message et le contenu social, et toute demande passe par `TranslationRequestCenter`. La garde lit la SOURCE :
/// aucune ancienne feuille ne revient, aucun écran ne monte la sienne, aucun ne demande par un autre chemin.
final class SingleTranslationSheetGuardTests: XCTestCase {

    private static let hosts: Set<String> = ["MessageTranslationSheet.swift", "SocialTranslationView.swift"]
    private static let retired = [
        "PostTranslationSheet", "CommentTranslationSheet", "StoryLanguageQuickBar", "StoryLanguageDetailView",
        "CaptionTranslationOffer", "MediaCaptionTranslationRow",
        "requestTranslation(messageId:", "requestTranslation(postId:", "requestCommentTranslation(", "requestMediaCaptionTranslation(",
    ]

    private static var repoRoot: URL {
        (0..<6).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
    }

    private func appSources() throws -> [(name: String, code: String)] {
        let app = Self.repoRoot.appendingPathComponent("apps/ios/Meeshy")
        let enumerator = try XCTUnwrap(FileManager.default.enumerator(at: app, includingPropertiesForKeys: nil))
        return try enumerator.compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" }
            .map { url in
                let code = try String(contentsOf: url, encoding: .utf8).components(separatedBy: "\n")
                    .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
                    .joined(separator: "\n")
                return (url.lastPathComponent, code)
            }
    }

    func test_noFormerTranslationSheetNorRequest_comesBack() throws {
        let sources = try appSources()
        XCTAssertGreaterThan(sources.count, 500, "la garde ne voit plus les sources de l'app")
        let offenders = sources.flatMap { source in
            Self.retired.filter(source.code.contains).map { "\(source.name) : \($0)" }
        }
        XCTAssertEqual(offenders, [], "ancien parcours de traduction : passer par la feuille du kit et TranslationRequestCenter")
    }

    func test_theKitSheet_isMountedByItsTwoHostsOnly() throws {
        let mounting = try appSources().filter { $0.code.contains("MeeshyTranslationSheetActions(") }.map(\.name)
        XCTAssertEqual(Set(mounting), Self.hosts)
    }
}

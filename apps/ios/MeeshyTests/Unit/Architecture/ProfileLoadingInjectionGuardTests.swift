import XCTest

final class ProfileLoadingInjectionGuardTests: XCTestCase {

    private var repoRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
    }

    private func source(_ relativePath: String) throws -> String {
        try String(contentsOf: repoRoot.appendingPathComponent(relativePath), encoding: .utf8)
    }

    func test_laRacineInjecteLeChargeurDeProfil() throws {
        let app = try source("apps/ios/Meeshy/MeeshyApp.swift")

        let game = try XCTUnwrap(app.range(of: "environment(\\.profileGameSection"))
        let loading = try XCTUnwrap(app.range(of: ".environment(\\.profileLoading, LiveProfileLoading())"))
        XCTAssertLessThan(game.lowerBound, loading.lowerBound)
        let between = app[game.lowerBound..<loading.lowerBound]
        XCTAssertFalse(between.contains("} else if"), "le chargeur doit être posé sur la même chaîne que le jeu")
    }

    func test_liveProfileLoading_estLeSeulPorteurDuCacheProfil() throws {
        let folders = ["apps/ios/Meeshy/Features/Profile", "packages/MeeshySDK/Sources/MeeshyUI/Profile"]
        var carriers: [String] = []
        for folder in folders {
            let base = repoRoot.appendingPathComponent(folder)
            let walker = FileManager.default.enumerator(at: base, includingPropertiesForKeys: nil)
            let files = (walker?.allObjects as? [URL] ?? []).filter { $0.pathExtension == "swift" }
            XCTAssertFalse(files.isEmpty, folder)
            for url in files {
                let text = try String(contentsOf: url, encoding: .utf8)
                if text.contains("CacheCoordinator.shared.profiles") { carriers.append(url.lastPathComponent) }
            }
        }
        XCTAssertEqual(carriers, ["LiveProfileLoading.swift"])
    }

    /// #24850 — sans `postsContent`, la fiche retombe sur la liste minimale du SDK, qui attend le réseau derrière un
    /// squelette à chaque ouverture : toute fiche ouverte par l'app porte la liste de l'app, servie depuis le cache.
    func test_everyProfileSheetBuiltByTheApp_carriesTheCachedPostsList() throws {
        let base = repoRoot.appendingPathComponent("apps/ios/Meeshy")
        let walker = FileManager.default.enumerator(at: base, includingPropertiesForKeys: nil)
        let files = (walker?.allObjects as? [URL] ?? []).filter { $0.pathExtension == "swift" }
        var constructions = 0
        var withoutPosts: [String] = []
        for url in files {
            let text = try String(contentsOf: url, encoding: .utf8)
            for call in Self.calls(of: "UserProfileSheet(", in: text) {
                constructions += 1
                if !call.contains("postsContent:") { withoutPosts.append(url.lastPathComponent) }
            }
        }
        XCTAssertGreaterThan(constructions, 5, "le balayage voit bien les fiches de l'app")
        XCTAssertEqual(withoutPosts, [], "fiches sans la liste des publications de l'app")
    }

    /// Le texte de chaque appel, de la parenthèse ouvrante à celle qui la ferme.
    private static func calls(of opening: String, in text: String) -> [Substring] {
        var found: [Substring] = []
        var cursor = text.startIndex
        while let range = text.range(of: opening, range: cursor..<text.endIndex) {
            var depth = 1
            var index = range.upperBound
            while index < text.endIndex, depth > 0 {
                if text[index] == "(" { depth += 1 }
                if text[index] == ")" { depth -= 1 }
                index = text.index(after: index)
            }
            found.append(text[range.lowerBound..<index])
            cursor = index
        }
        return found
    }
}

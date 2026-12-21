import XCTest

/// #24213 — un lien vers un post, reçu pendant qu'un autre post est à l'écran, doit montrer le NOUVEAU post.
///
/// `PostDetailView` garde son `@StateObject` tant que SwiftUI garde son identité : la feuille ou le panneau
/// qui l'héberge reste au même endroit de l'arbre, donc le second post s'affichait avec le modèle du premier,
/// déjà chargé, et `openDetail` ne relisait rien (mesuré sur l'iPhone le 2026-12-17). Chaque site qui construit
/// le détail l'identifie donc par sa cible, et un nouveau post est une nouvelle vue.
final class PostDetailIdentityTests: XCTestCase {

    func test_everyPostDetailConstruction_isIdentifiedByItsTarget() throws {
        let sites = try constructionSites()

        XCTAssertGreaterThanOrEqual(sites.count, 3, "la feuille iPhone, la pile et le panneau iPad construisent le détail")
        for site in sites {
            XCTAssertTrue(site.followingText.hasPrefix(".id("),
                          "\(site.file) construit PostDetailView sans l'identifier par sa cible : un second post y garderait le modèle du premier")
        }
    }

    private struct Site {
        let file: String
        let followingText: String
    }

    private func constructionSites() throws -> [Site] {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Meeshy")
        let enumerator = try XCTUnwrap(FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil))
        var sites: [Site] = []
        for case let url as URL in enumerator where url.pathExtension == "swift" {
            let source = DeclarationBodyScanner.mask(try String(contentsOf: url, encoding: .utf8))
            sites += Self.sites(in: source, file: url.lastPathComponent)
        }
        return sites
    }

    private static func sites(in source: String, file: String) -> [Site] {
        let characters = Array(source)
        let needle = Array("PostDetailView(")
        var sites: [Site] = []
        var index = 0
        while index + needle.count <= characters.count {
            guard Array(characters[index..<index + needle.count]) == needle,
                  index == 0 || !(characters[index - 1].isLetter || characters[index - 1].isNumber) else {
                index += 1
                continue
            }
            guard let close = closingParenthesis(in: characters, openingAt: index + needle.count - 1) else { break }
            let following = String(characters[(close + 1)...].prefix(80)).drop { $0.isWhitespace }
            sites.append(Site(file: file, followingText: String(following)))
            index = close + 1
        }
        return sites
    }

    private static func closingParenthesis(in characters: [Character], openingAt start: Int) -> Int? {
        var depth = 0
        for position in start..<characters.count {
            switch characters[position] {
            case "(": depth += 1
            case ")":
                depth -= 1
                if depth == 0 { return position }
            default: break
            }
        }
        return nil
    }
}

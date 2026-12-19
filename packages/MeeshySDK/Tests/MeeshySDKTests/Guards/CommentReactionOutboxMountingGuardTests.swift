import XCTest
@testable import MeeshySDK

/// **Un genre d'outbox déclaré doit être ENFILÉ par un site de production**
/// (#24817) — c'est la règle 8 des effets de message (`apps/ios/CLAUDE.md`,
/// « un effet déclaré doit être MONTÉ ») portée à la file durable.
///
/// `OutboxKind.toggleLikeComment` a vécu déclaré, avec son payload et son
/// dispatcher, et **aucun site de production ne l'enfilait** : hors ligne
/// complet, la réaction d'un commentaire n'entrait nulle part, l'optimiste
/// était annulé sous le doigt, et le geste était perdu. Rien ne rougissait —
/// le genre compilait, son dispatcher était testé, et deux témoins
/// l'exerçaient depuis un enregistrement fabriqué à la main.
///
/// > Un genre sans enfileur est indiscernable d'un genre enfilé : les deux
/// > compilent, les deux ont des témoins, et seul le second fait quelque
/// > chose. La question n'est pas « le dispatcher est-il juste ? » mais
/// > **« qui ENFILE ce qu'il dispatche ? »**.
///
/// **Limite ÉCRITE** : ce témoin ne garde que CE genre. Le balayage de la
/// classe entière — chaque `OutboxKind` confronté à ses enfileurs de
/// production, avec un inventaire DÉCLARÉ pour les genres qu'un autre chemin
/// enfile — est un lot à lui seul : #24895.
final class CommentReactionOutboxMountingGuardTests: XCTestCase {

    /// Le site attendu, nommé : c'est le dernier repli du transport, après le
    /// socket et le REST (`CommentHeartTransport.enqueue`).
    private static let expectedHost = "apps/ios/Meeshy/Features/Main/Views/CommentHeartTransport.swift"

    func test_aProductionSiteEnqueuesTheCommentReactionKind() throws {
        let hosts = try productionEnqueuers(of: "toggleLikeComment")

        XCTAssertFalse(
            hosts.isEmpty,
            "`.toggleLikeComment` est déclaré, son payload et son dispatcher aussi — et personne ne l'enfile : hors ligne, la réaction est PERDUE"
        )
        XCTAssertTrue(
            hosts.contains(Self.expectedHost),
            "l'enfileur attendu est \(Self.expectedHost) ; trouvés : \(hosts.sorted())"
        )
    }

    /// Le balayage PROUVE d'abord qu'il voit quelque chose : une garde
    /// négative dont le corpus est vide reste verte, et « aucun site » aurait
    /// alors la forme d'un verdict (`scripts/ci/lot-libre.mjs`, même leçon).
    func test_theSweepSeesTheKindThatIsKnownToBeEnqueued() throws {
        XCTAssertFalse(
            try productionEnqueuers(of: "toggleLikePost").isEmpty,
            "`.toggleLikePost` a des enfileurs connus : si le balayage n'en voit aucun, c'est LUI qui est cassé"
        )
    }

    // MARK: - Balayage

    /// Les fichiers de PRODUCTION de l'app iOS qui passent `kind` à un
    /// `enqueue(`. Les commentaires sont dépouillés : un cycle précédent
    /// retrouvait les commentaires des cycles antérieurs au lieu des sites.
    private func productionEnqueuers(of kind: String) throws -> [String] {
        try swiftSources(in: "apps/ios/Meeshy")
            .filter { file in
                file.source
                    .split(separator: "\n", omittingEmptySubsequences: false)
                    .filter { line in
                        let trimmed = line.trimmingCharacters(in: .whitespaces)
                        return !trimmed.hasPrefix("//") && !trimmed.hasPrefix("*") && !trimmed.hasPrefix("///")
                    }
                    .joined(separator: "\n")
                    .range(of: "enqueue\\(\\s*\\.\(kind)\\b", options: .regularExpression) != nil
            }
            .map(\.relative)
    }

    private func repoRoot() -> URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
    }

    private func swiftSources(in tree: String) throws -> [(relative: String, source: String)] {
        let root = repoRoot()
        guard let walker = FileManager.default.enumerator(
            at: root.appendingPathComponent(tree),
            includingPropertiesForKeys: nil
        ) else { return [] }
        return try walker.compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" }
            .map { url in
                (url.path.replacingOccurrences(of: root.path + "/", with: ""),
                 try String(contentsOf: url, encoding: .utf8))
            }
    }
}

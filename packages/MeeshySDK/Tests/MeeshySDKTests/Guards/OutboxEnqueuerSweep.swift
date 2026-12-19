import Foundation

/// **Le balayage qui confronte un genre d'outbox à ses enfileurs de
/// PRODUCTION** (#24895), partagé par les gardes qui en dépendent.
///
/// Un seul site de balayage : `CommentReactionOutboxMountingGuardTests`
/// (#24817) en portait une copie privée, et deux copies d'un balayage
/// divergent dès que l'une apprend un motif que l'autre ignore.
///
/// ## Ce que « enfileur de production » veut dire ici
///
/// La file est le CALLEE, jamais l'appelant : ses propres fichiers
/// d'implémentation écrivent `OutboxRecord(kind: .editMessage)` sans que
/// personne n'ait rien demandé. Les compter ferait passer pour enfilé tout
/// genre que la file sait écrire — c'est-à-dire tous. Le corpus des appelants
/// EXCLUT donc les implémentations de file, et `queueImplementations(writing:)`
/// existe pour prouver que cette exclusion RETIENT quelque chose.
///
/// Construit UNE fois par témoin : il lit ~2 400 fichiers, et le relire par
/// genre ferait 26 balayages pour un seul verdict.
struct OutboxEnqueuerSweep {

    /// Les arbres où vit le code qui APPELLE la file.
    private static let productionTrees = [
        "apps/ios/Meeshy",
        "packages/MeeshySDK/Sources",
    ]

    /// Les implémentations de file, exclues du corpus des appelants.
    ///
    /// Chacune écrit des lignes d'outbox pour le compte d'un appelant : les
    /// garder rendrait le balayage aveugle à la question qu'il pose.
    private static let queueImplementationMarkers = [
        "Persistence/OfflineQueue",
        "Persistence/OfflineMessageQueueing",
        "Persistence/StoryOfflineQueue",
        "Persistence/StoryPublishQueue",
        "Persistence/StoryQueueMigrator",
        "Persistence/SettingsActionQueue",
        "Persistence/APIMessageUpsert",
    ]

    struct Source: Sendable {
        let relative: String
        /// Le corps SANS ses commentaires : un cycle précédent retrouvait les
        /// commentaires des cycles antérieurs au lieu des sites.
        let code: String
    }

    private let callers: [Source]
    private let queues: [Source]

    init() throws {
        let all = try Self.productionTrees.flatMap { try Self.swiftSources(in: $0) }
        callers = all.filter { !Self.isQueueImplementation($0.relative) }
        queues = all.filter { Self.isQueueImplementation($0.relative) }
    }

    // MARK: - Les deux signaux

    /// Les fichiers de production qui passent `.kind` à un `enqueue(`,
    /// directement ou en relayant un paramètre `kind: OutboxKind`.
    ///
    /// Le second cas n'est pas une commodité : `BlockActionCoordinator`
    /// factorise poser et retirer un blocage derrière UN `mutate(kind:…)`, et
    /// un balayage qui ne lit que le littéral déclarerait `.blockUser`
    /// orphelin alors qu'il part à chaque geste.
    func productionEnqueuers(of kind: String) throws -> [String] {
        let direct = try Self.regex("enqueue\\(\\s*\\.\(kind)\\b")
        let named = try Self.regex("(^|[^A-Za-z0-9_.])\\.\(kind)\\b")
        let forwards = try Self.regex("enqueue\\(\\s*kind\\b")
        let declaresKindParameter = try Self.regex("kind:\\s*OutboxKind")

        return callers.filter { file in
            if Self.matches(direct, file.code) { return true }
            return Self.matches(named, file.code)
                && Self.matches(forwards, file.code)
                && Self.matches(declaresKindParameter, file.code)
        }
        .map(\.relative)
    }

    /// Les fichiers de production qui appellent `symbol` — l'enfileur DÉDIÉ
    /// d'un genre qui n'entre pas par le `enqueue(_:payload:)` générique.
    ///
    /// Sert à VÉRIFIER l'inventaire « enfilé ailleurs » au lieu de le croire :
    /// « pas d'enfileur » et « enfilé ailleurs » ne sont pas la même phrase, et
    /// seule la seconde se prouve en nommant le chemin et en comptant ses
    /// appelants.
    func productionCallers(of symbol: String) -> [String] {
        callers.filter { $0.code.contains(symbol) }.map(\.relative)
    }

    /// Les implémentations de file qui écrivent ce genre, pour prouver que
    /// l'exclusion du corpus RETIENT quelque chose.
    func queueImplementations(writing kind: String) throws -> [String] {
        let writes = try Self.regex("(enqueue\\(\\s*\\.|kind:\\s*\\.)\(kind)\\b")
        return queues.filter { Self.matches(writes, $0.code) }.map(\.relative)
    }

    var callerFileCount: Int { callers.count }

    // MARK: - Corpus

    private static func isQueueImplementation(_ relative: String) -> Bool {
        queueImplementationMarkers.contains { relative.contains($0) }
    }

    private static func swiftSources(in tree: String) throws -> [Source] {
        let root = repoRoot()
        guard let walker = FileManager.default.enumerator(
            at: root.appendingPathComponent(tree),
            includingPropertiesForKeys: nil
        ) else { return [] }
        return try walker.compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" }
            .map { url in
                Source(
                    relative: url.path.replacingOccurrences(of: root.path + "/", with: ""),
                    code: stripComments(try String(contentsOf: url, encoding: .utf8))
                )
            }
    }

    private static func stripComments(_ text: String) -> String {
        text.split(separator: "\n", omittingEmptySubsequences: false)
            .filter { line in
                let trimmed = line.trimmingCharacters(in: .whitespaces)
                return !trimmed.hasPrefix("//") && !trimmed.hasPrefix("*") && !trimmed.hasPrefix("/*")
            }
            .joined(separator: "\n")
    }

    static func repoRoot() -> URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
    }

    // MARK: - Regex

    private static func regex(_ pattern: String) throws -> NSRegularExpression {
        try NSRegularExpression(pattern: pattern, options: [.anchorsMatchLines])
    }

    private static func matches(_ regex: NSRegularExpression, _ text: String) -> Bool {
        regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
    }
}

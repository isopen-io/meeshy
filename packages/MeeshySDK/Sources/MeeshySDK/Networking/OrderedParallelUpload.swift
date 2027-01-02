import Foundation

/// Téléverse un lot EN PARALLÈLE et rend les résultats dans l'ordre des
/// ENTRÉES, jamais dans l'ordre où les téléversements finissent (#9776).
///
/// L'ordre des entrées est l'ordre du composeur ; la passerelle en fait le
/// rang de chaque pièce (`attachmentIds`). `limit` pièces au plus sont en main
/// à la fois (#26988) : ce que chacune prépare avant de partir (la copie JPEG
/// d'un HEIC refusé) ne s'accumule pas avec la taille du lot. La première
/// erreur interrompt le lot et remonte.
public enum OrderedParallelUpload {
    /// Une de plus que les places de `TusUploadManager` : la suivante est prête quand une place se libère.
    public static let defaultLimit = 4

    public static func run<Item: Sendable, Output: Sendable>(
        _ items: [Item],
        limit: Int = defaultLimit,
        upload: @escaping @Sendable @concurrent (Item) async throws -> Output
    ) async throws -> [Output] {
        try await withThrowingTaskGroup(of: (Int, Output).self) { group in
            var waiting = items.enumerated().makeIterator()
            for _ in 0..<max(limit, 1) {
                guard let (index, item) = waiting.next() else { break }
                group.addTask { (index, try await upload(item)) }
            }
            var outputs = [Output?](repeating: nil, count: items.count)
            while let (index, output) = try await group.next() {
                outputs[index] = output
                guard let (following, item) = waiting.next() else { continue }
                group.addTask { (following, try await upload(item)) }
            }
            return outputs.compactMap { $0 }
        }
    }
}

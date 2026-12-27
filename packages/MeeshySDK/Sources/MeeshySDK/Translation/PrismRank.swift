import Foundation

/// **Un rang du Prisme, parfois BORNÉ à des langues d'origine (#26314).**
///
/// Quand personne n'a choisi son mode, le serveur ouvre des PAIRES : « traduire
/// vers le français, mais seulement depuis l'espagnol ». La liste de langues qui
/// descend jusqu'aux résolveurs ne sait dire que « vers le français ». Un rang
/// borné porte l'autre moitié avec lui — `fr<es+pt` — et traverse, sans rien
/// changer aux signatures, les écrans, le groupe d'app et la persistance.
///
/// Un résolveur lit `admissible(_:from:)` avant sa descente. Celui qui l'oublie
/// ne reconnaît aucune langue dans un rang borné : il sert l'ORIGINAL.
public enum PrismRank {
    private static let bound: Character = "<"
    private static let separator: Character = "+"

    /// `target`, servie aux seuls contenus écrits dans une langue de `sources`.
    public static func bounded(_ target: String, to sources: [String]) -> String {
        target + String(bound) + sources.joined(separator: String(separator))
    }

    /// Les langues que ces rangs ouvrent à un contenu écrit en `source`, dans l'ordre.
    /// Une origine inconnue n'ouvre aucun rang borné.
    public static func admissible(_ ranks: [String], from source: String?) -> [String] {
        guard ranks.contains(where: { $0.contains(bound) }) else { return ranks }
        let origin = source.flatMap { $0.isEmpty ? nil : MeeshyUser.normalizeLanguageForDedup($0) }
        return ranks.compactMap { rank in
            let parts = rank.split(separator: bound, maxSplits: 1, omittingEmptySubsequences: false)
            guard parts.count == 2, let target = parts.first.map(String.init) else { return rank }
            guard let origin else { return nil }
            // La langue d'origine garde son RANG : un contenu écrit dans une langue du lecteur arrête la descente.
            if MeeshyUser.normalizeLanguageForDedup(target) == origin { return target }
            return parts[1].split(separator: separator).contains { $0 == origin } ? target : nil
        }
    }
}

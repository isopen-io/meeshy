import Foundation

/// **L'adresse d'un fichier servi à SON lecteur** :
/// `…/attachments/signed/<pièce>.<lecteur>.<échéance>.<mac>/<clé>`.
///
/// Le jeton change à chaque pas d'heure et vaut quelques heures ; la clé de
/// stockage, elle, désigne toujours le même fichier. Jumelle de
/// `SignedMediaAddress` (Android) et de `fresh-address` (web).
struct SignedMediaAddress: Equatable, Sendable {
    private static let route = "/attachments/"
    private static let signed = "signed"
    private static let file = "file"
    /// `<pièce>.<lecteur>.<échéance>.<mac>`
    private static let tokenPartCount = 4

    private let origin: String
    private let storageKey: String
    private let suffix: String
    let pieceId: String

    /// `nil` : l'adresse n'est pas signée.
    init?(_ address: String) {
        guard let route = address.range(of: "\(Self.route)\(Self.signed)/") else { return nil }
        let tail = address[route.upperBound...]
        guard let slash = tail.firstIndex(of: "/") else { return nil }
        let token = tail[..<slash].split(separator: ".", omittingEmptySubsequences: false)
        guard token.count == Self.tokenPartCount, token.allSatisfy({ !$0.isEmpty }) else { return nil }
        let served = tail[tail.index(after: slash)...]
        let encodedKey = served.prefix { $0 != "?" && $0 != "#" }
        guard !encodedKey.isEmpty, let key = String(encodedKey).removingPercentEncoding else { return nil }
        origin = String(address[..<route.lowerBound])
        storageKey = key
        suffix = String(served.dropFirst(encodedKey.count))
        pieceId = String(token[0])
    }

    /// L'adresse que ce fichier aurait sans signature : son identité dans les caches.
    var stable: String? {
        storageKey.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed)
            .map { "\(origin)\(Self.route)\(Self.file)/\($0)\(suffix)" }
    }

    /// L'adresse de CE fichier dans la fiche de sa pièce, ou `nil` s'il n'y est
    /// plus. Le chemin seul en vient, jamais l'hôte : une fiche n'envoie pas le
    /// jeton du compte ailleurs.
    func served(in sheet: String) -> String? {
        sheet.components(separatedBy: Self.route).dropFirst().lazy
            .map { $0.prefix { $0 != "\"" && $0 != "?" && $0 != "#" } }
            .first { Self.key(of: $0) == storageKey }
            .map { "\(origin)\(Self.route)\($0)\(suffix)" }
    }

    /// `signed/<jeton>/<clé>` ou `file/<clé>`.
    private static func key(of served: Substring) -> String? {
        let steps = served.split(separator: "/", maxSplits: 1)
        guard steps.count == 2 else { return nil }
        guard steps[0] == signed else { return steps[0] == file ? String(steps[1]).removingPercentEncoding : nil }
        let parts = steps[1].split(separator: "/", maxSplits: 1)
        return parts.count == 2 ? String(parts[1]).removingPercentEncoding : nil
    }
}

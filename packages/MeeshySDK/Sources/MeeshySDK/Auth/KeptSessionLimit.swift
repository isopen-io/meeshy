import Foundation

/// Combien de sessions de PRODUCTION un appareil garde ouvertes (#21244).
///
/// Les comptes enregistrés sont illimités ; seules les sessions qui se
/// reprennent sans mot de passe sont comptées, et seulement en production — le
/// staging est un banc d'essai, il n'entre pas dans le compte. Au-delà de la
/// limite, la session gardée la moins récemment utilisée se ferme : son compte
/// reste listé, sa reprise demandera le mot de passe.
public enum KeptSessionLimit {
    public static let production = 7

    /// Les comptes dont la session doit se fermer pour que `incomingId`, qui
    /// vient de se connecter, tienne dans la limite. Jamais `incomingId`.
    public static func evictions(
        among accounts: [SavedAccount],
        incomingId: String,
        isKept: (String) -> Bool,
        limit: Int = production
    ) -> [String] {
        guard let incoming = accounts.first(where: { $0.id == incomingId }), incoming.isProduction else { return [] }
        let others = accounts
            .filter { $0.id != incomingId && $0.isProduction && isKept($0.id) }
            .sorted { $0.lastActiveAt != $1.lastActiveAt ? $0.lastActiveAt > $1.lastActiveAt : $0.id < $1.id }
        return others.dropFirst(max(limit - 1, 0)).map(\.id)
    }
}

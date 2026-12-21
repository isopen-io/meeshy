import Combine
import Foundation

/// L'humeur VIVANTE d'une personne, tenue par l'app (#24912) : la fiche ouverte la relit à chaque changement au lieu
/// de garder l'instantané remis à l'ouverture. Paramètre opaque — le SDK ne sait pas d'où viennent les humeurs.
@MainActor
public protocol ProfileMoodProviding: AnyObject {
    /// L'humeur en cours de `userId`, `nil` s'il n'en a pas (ou plus).
    func mood(of userId: String) -> String?
    /// Émet à chaque changement d'humeurs connues, jamais à l'abonnement : la fiche lit l'état présent elle-même.
    func moodChanges() -> AnyPublisher<Void, Never>
}

/// Ce que la fiche peint : l'humeur vivante dès qu'une source la connaît, l'instantané d'ouverture sinon.
public enum ProfileLiveMood {
    /// `nil` = aucune lecture vivante (pas de source, ou personne pas encore résolue) ; `.some(nil)` = la source dit
    /// qu'il n'y a pas d'humeur, ce qui efface l'instantané.
    public static func read(_ moods: (any ProfileMoodProviding)?, userId: String?) -> String?? {
        guard let moods, let userId, !userId.isEmpty else { return nil }
        return .some(moods.mood(of: userId))
    }

    public static func shown(live: String??, snapshot: String?) -> String? {
        live ?? snapshot
    }
}

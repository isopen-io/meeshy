import Foundation
import Combine
import MeeshySDK

// MARK: - « Faire connaissance » sur la fiche d'un inconnu (#19456, planche `Autre-Inconnu`)
//
// Sous Connaissance, écrire part en DEMANDE de message : le premier message arrive dans ses demandes. L'app dit si
// écrire part en demande ; sans elle, ou tant qu'elle ne sait pas, la fiche reste celle d'avant. Écrire se fait dans la
// zone d'écriture de l'app (part `.compose`, #21940), la même que sur la face Actions : un seul chemin d'envoi.

/// Ce que l'app juge pour un inconnu : écrire part-il en demande ?
@MainActor
public protocol ProfileAcquaintanceProviding: AnyObject, Sendable {
    /// `true` : le cercle commun est sous Connaissance, écrire part en demande ; `false` : on s'écrit déjà ;
    /// `nil` : on ne sait pas (réseau, passerelle) — la fiche ne pose alors rien.
    func writesARequest(to userId: String) async -> Bool?
}

/// L'état de « Faire connaissance » sur une fiche : le verdict de l'app.
@MainActor
final class ProfileAcquaintanceModel: ObservableObject {
    nonisolated deinit {}

    @Published private(set) var writesARequest = false

    private var judgedUserId: String?

    /// Une fois par personne : le verdict de l'app. Sans app ou sans verdict, rien ne change sur la fiche.
    func resolve(userId: String?, host: (any ProfileAcquaintanceProviding)?) async {
        guard let host, let userId, !userId.isEmpty, judgedUserId != userId else { return }
        guard let verdict = await host.writesARequest(to: userId) else { return }
        judgedUserId = userId
        writesARequest = verdict
    }
}

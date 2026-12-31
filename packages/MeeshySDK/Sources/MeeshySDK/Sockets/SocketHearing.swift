import Foundation

/// Le dernier signe de vie de la passerelle sur la socket de messages (#26646).
///
/// `isConnected` tombe quand la coupure est CONSTATÉE, pas quand elle commence. iOS peut suspendre l'app avec une socket
/// encore « connectée » (appel terminé en arrière-plan, mise en arrière-plan interrompue par le système) : elle n'est
/// démontée qu'au retour, parfois des heures après. Ce qu'une coupure a pu faire manquer se date donc d'ici.
struct SocketHearing: Sendable {
    /// La passerelle bat toutes les 25 s et ferme 20 s après un battement sans réponse. Passé ce silence, la connexion est
    /// morte : un battement qui arrive encore attendait dans le tampon du système et ne dit rien de l'instant présent.
    static let longestSilence: TimeInterval = 60

    private let last = Locked<Date?>(nil)
    private let now: @Sendable () -> Date

    init(now: @escaping @Sendable () -> Date = { Date() }) {
        self.now = now
    }

    var lastSign: Date? { last.read { $0 } }

    func connected() {
        let instant = now()
        last.mutate { $0 = instant }
    }

    /// Un battement de la passerelle.
    func heard() {
        let instant = now()
        last.mutate { known in
            guard let sign = known, instant.timeIntervalSince(sign) <= Self.longestSilence else { return }
            known = instant
        }
    }
}

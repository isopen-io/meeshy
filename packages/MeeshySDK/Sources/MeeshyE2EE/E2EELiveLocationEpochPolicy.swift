import Foundation

/// Ce que l'émetteur sait de l'époque qu'il scelle : son numéro, l'instant de sa distribution (horloge LOCALE, en
/// millisecondes depuis 1970) et le nombre de points scellés sous elle — l'itération de la chaîne Sender Key.
public struct E2EELiveLocationEpochUsage: Equatable, Sendable {
    public let epoch: UInt32
    public let distributedAt: Int64
    public let sealedPoints: Int

    public init(epoch: UInt32, distributedAt: Int64, sealedPoints: Int) {
        self.epoch = epoch
        self.distributedAt = distributedAt
        self.sealedPoints = sealedPoints
    }
}

public enum E2EELiveLocationRotationReason: String, Equatable, Sendable {
    /// Aucune époque encore : le premier point du partage.
    case firstPoint
    /// L'époque a vécu sa durée (ou l'horloge locale a reculé sous sa date de distribution).
    case aged
    /// L'époque a scellé son plafond d'itérations.
    case exhausted
    /// Les membres ou les appareils de la conversation ont changé : un appareil retiré ne lit pas la suite.
    case membersChanged
}

public enum E2EELiveLocationEpochDecision: Equatable, Sendable {
    /// Sceller sous l'époque courante.
    case seal
    /// Distribuer la clé de l'époque SUIVANTE maintenant, et sceller encore sous la courante : les destinataires la
    /// tiennent avant le premier point qu'elle scelle.
    case distributeNext
    /// Passer à l'époque suivante, déjà distribuée, et sceller sous elle.
    case promoteNext
    /// Une distribution neuve, tout de suite, et sceller sous elle.
    case rotate(E2EELiveLocationRotationReason)
}

/// LA POLITIQUE D'ÉPOQUES de la position en direct chiffrée (#24660, conception révisée après l'audit du lot 2) : une
/// règle PURE qui dit, avant chaque point, sous quelle Sender Key le sceller.
///
/// - Une époque vit au plus `maxAgeMs` (60 min) ou `maxIterations` (3 600 points) : la chaîne d'une distribution reste
///   loin du plafond de 25 000 sauts de libsignal, et une clé saisie ne lit qu'une heure de trajectoire.
/// - La clé suivante part `leadMs` (2 min) ou `leadIterations` points AVANT la bascule.
/// - Un changement de membres ou d'appareils (un 409 Sesame du relais des points, ou un événement de membre) fait
///   tourner TOUT DE SUITE, sans préavis et sans réutiliser une clé déjà distribuée à l'ancien ensemble (exigence 1
///   de l'audit du lot 2) : un ex-membre, ou une génération retirée, ne lit pas la suite.
///
/// Spécification : libsignal `group_cipher` (Sender Keys), conception révisée de #24660.
public enum E2EELiveLocationEpochPolicy {
    public static let maxAgeMs: Int64 = 60 * 60_000
    public static let maxIterations = 3_600
    public static let leadMs: Int64 = 2 * 60_000
    public static let leadIterations = 240
    /// Les numéros d'époque qu'un partage tire au plus, remises ratées et relances comprises (#25065). Ce plafond est la
    /// SEULE borne qui ne dépend ni de la mémoire de l'émetteur ni de son horloge : la marque du coffre compte chaque
    /// numéro, d'une instance à l'autre. Il borne ce qu'un partage laisse chez le destinataire (une clé, donc une marque
    /// de signal, par numéro), et le partage qui l'atteint s'arrête comme sous `stop()` (#25098).
    ///
    /// Ce que le délai entre deux distributions (`E2EELiveLocationDistributionBackoff`, #25097) en laisse : un usage
    /// honnête tire un numéro par heure et par changement de membres, plus un par remise ratée, au plus un toutes les 64 s
    /// (moins de 460 sur la plus longue fenêtre pour un réseau qui perd toutes les remises). Un relais hostile, qui accepte
    /// ou refuse chaque point et chaque remise à sa guise, en tire au plus deux par 64 s, soit environ 910. Le plafond
    /// n'est donc atteint que par ce qui fait oublier le délai : une app relancée en boucle, ou une horloge locale qui
    /// saute.
    public static let maxEpochsPerShare: UInt32 = 1_024

    public static func decide(
        current: E2EELiveLocationEpochUsage?,
        next: E2EELiveLocationEpochUsage?,
        membersChanged: Bool,
        now: Int64
    ) -> E2EELiveLocationEpochDecision {
        guard let current else { return .rotate(.firstPoint) }
        if membersChanged { return .rotate(.membersChanged) }
        if let reason = spent(current, now: now) {
            return next == nil ? .rotate(reason) : .promoteNext
        }
        return next == nil && isNearingItsEnd(current, now: now) ? .distributeNext : .seal
    }

    /// Une horloge qui recule sous la date de distribution compte comme une époque échue : jamais une époque prolongée.
    static func spent(_ usage: E2EELiveLocationEpochUsage, now: Int64) -> E2EELiveLocationRotationReason? {
        let age = now - usage.distributedAt
        if age < 0 || age >= maxAgeMs { return .aged }
        return usage.sealedPoints >= maxIterations ? .exhausted : nil
    }

    static func isNearingItsEnd(_ usage: E2EELiveLocationEpochUsage, now: Int64) -> Bool {
        now - usage.distributedAt >= maxAgeMs - leadMs || usage.sealedPoints >= maxIterations - leadIterations
    }

    // MARK: - La séquence d'un point (#25002)

    /// L'écart entre les `seq` de deux époques consécutives : au-dessus de `maxIterations`, donc aucune `seq` d'une époque
    /// n'atteint celles de la suivante.
    public static let sequenceStride: Int64 = 4_096

    /// La `seq` d'un point : son époque fois `sequenceStride`, plus le nombre de points déjà scellés sous elle. Un numéro
    /// d'époque ne servant qu'une fois et reprenant au-dessus de tout numéro consommé après une relance (#24992), la `seq`
    /// d'une instance relancée dépasse toute `seq` de la précédente, sans écriture de plus et sans dépendre de l'horloge.
    /// `nil` hors de `0..<sequenceStride` points scellés : le point ne part pas.
    public static func sequence(epoch: UInt32, sealedPoints: Int) -> Int64? {
        guard sealedPoints >= 0, Int64(sealedPoints) < sequenceStride else { return nil }
        return Int64(epoch) * sequenceStride + Int64(sealedPoints)
    }

    // MARK: - La rétention chez un destinataire (#25000)

    /// Les époques d'un partage qu'un destinataire garde au plus, au registre comme au coffre. Une époque plus ancienne
    /// ne s'efface qu'au premier point admis sous une époque plus récente : une clé suivante qui a atteint le destinataire
    /// alors que sa remise a échoué chez l'émetteur ne lui fait plus perdre les points qu'il scelle encore sous la
    /// courante. Trois couvrent l'époque scellée, une clé réputée perdue et la clé reprise.
    public static let receiverEpochsKept = 3

    /// Ce qu'une clé neuve évince parmi les époques PLUS ANCIENNES gardées (`older`, de la plus ancienne à la plus
    /// récente) quand il n'en reste de place que pour `room`. La plus ancienne reste : tant qu'aucun point n'est admis sous
    /// une plus récente, c'est celle que l'auteur scelle encore. Celles du milieu partent d'abord : l'émetteur ne scelle
    /// jamais sous une clé qu'il a remplacée avant de la promouvoir.
    static func evictedOnOverflow<Element>(_ older: [Element], room: Int) -> [Element] {
        guard older.count > room else { return [] }
        guard room > 0 else { return older }
        return Array(older[1..<(older.count - room + 1)])
    }

    /// Ce qu'une clé neuve évince parmi TOUTES les époques gardées de son partage (`kept`, de la plus ancienne à la plus
    /// récente, sans elle), quand il n'en reste de place que pour `room`. La borne est DURE (#25041, constat F4) : une clé
    /// qui arrive sous toutes les gardées (`arrivingFirst`, un auteur qui rejoue des numéros bas après la relance du
    /// registre) n'a aucune plus ancienne à protéger, et ce sont les plus basses des gardées qui partent. Sinon, la règle
    /// de `evictedOnOverflow`.
    static func evictedOnArrival<Element>(_ kept: [Element], arrivingFirst: Bool, room: Int) -> [Element] {
        guard arrivingFirst else { return evictedOnOverflow(kept, room: room) }
        return Array(kept.prefix(max(kept.count - max(room, 0), 0)))
    }
}

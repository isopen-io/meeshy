import Foundation

/// **Jusqu'à quand ce que l'appareil détient est sûr** (#26646) — la loi des lectures du rattrapage, sans réseau ni socket.
///
/// Tant que le socket écoute, une catégorie ou une préférence changée ailleurs arrive par son annonce, charge comprise :
/// l'âge de la lecture ne dit rien, il n'y a rien à relire. Seule une coupure peut en faire manquer une, et ni le delta ni
/// `/sync` ne la rejouent. La lecture est alors DUE, et une seule question reste, quand :
/// - tout de suite si rien n'a jamais répondu, si la coupure a duré, si sa durée est inconnue ou si une annonce dit que la
///   liste bouge ailleurs ;
/// - sinon `window` après le DÉBUT de la première coupure non rattrapée. Des coupures qui se suivent ne repoussent pas
///   l'échéance : au plus une lecture par fenêtre, et un changement manqué se voit cinq minutes après au plus.
struct ConversationCatchUpCoverage: Sendable {
    enum Reading: Equatable, Sendable {
        case now
        case later(Date)
        case none
    }

    private enum Holding: Equatable, Sendable {
        /// Rien n'a répondu, ou le trou est de durée inconnue.
        case unknown
        /// Lu, et le socket écoute sans interruption depuis le départ de la lecture.
        case live
        /// Sûr jusqu'à cet instant, muet ensuite.
        case missed(since: Date)
    }

    /// La fenêtre des autres lectures de reconnexion (`UserPreferencesManager.unannouncedFreshness`), du web
    /// (`LIVE_NET_MS`) et d'Android (`CachePolicy.Default`).
    static let window: TimeInterval = 5 * 60

    private var listeningSince: Date?
    private var holdings: [ConversationWindowCatchUp: Holding] = [:]

    /// Le socket écoute. S'il écoutait déjà, une coupure est passée sans être vue : sa durée est inconnue.
    mutating func listen(from instant: Date) {
        listeningSince = instant
        holdings = holdings.mapValues { $0 == .live ? .unknown : $0 }
    }

    /// `instant` : le dernier moment où le socket écoutait à coup sûr.
    mutating func cut(at instant: Date) {
        listeningSince = nil
        holdings = holdings.mapValues { $0 == .live ? .missed(since: instant) : $0 }
    }

    /// Coupé, rien ne se lit : une réponse que personne ne tient à jour serait à refaire à la connexion suivante.
    func reading(of gesture: ConversationWindowCatchUp, at instant: Date) -> Reading {
        guard listeningSince != nil else { return .none }
        switch holdings[gesture] ?? .unknown {
        case .unknown: return .now
        case .live: return .none
        case .missed(let since):
            let due = since.addingTimeInterval(Self.window)
            return instant >= due || instant < since ? .now : .later(due)
        }
    }

    /// Une réponse vaut pour l'instant de sa DEMANDE. Une coupure survenue pendant le vol laisse la suite à rattraper.
    mutating func answered(_ gesture: ConversationWindowCatchUp, askedAt instant: Date) {
        let heardSinceThen = listeningSince.map { $0 <= instant } ?? false
        holdings[gesture] = heardSinceThen ? .live : .missed(since: instant)
    }

    /// Une annonce de cette famille est arrivée. Rend `true` si elle rend due une lecture qui attendait ; sans coupure à
    /// rattraper, l'annonce porte sa ligne et se suffit.
    mutating func announce(_ gesture: ConversationWindowCatchUp) -> Bool {
        guard listeningSince != nil, case .missed = holdings[gesture] else { return false }
        holdings[gesture] = .unknown
        return true
    }
}

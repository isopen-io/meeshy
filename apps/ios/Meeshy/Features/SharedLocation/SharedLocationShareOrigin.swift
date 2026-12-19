import Foundation
import os
import MeeshySDK

/// D'OÙ VIENT LE GESTE DE PARTAGER (#24087, miroir de `preselectedSharedLocationPrecision`,
/// `packages/shared/types/shared-location-constants.ts`) : la réponse à une demande présélectionne la position exacte,
/// un partage spontané garde la ville. La personne voit le choix et valide elle-même ; rien ne part avant son geste.
nonisolated enum SharedLocationShareOrigin: Equatable, Sendable {
    case spontaneous
    case request

    var preselectedPrecision: SharedLocationPrecision {
        switch self {
        case .spontaneous: return .city
        case .request: return .exact
        }
    }

    /// La notification d'une demande de partage (« Redemander », « Demander à prolonger », #19204). « Tu es où ? » a sa
    /// propre feuille (`LocationAskSheet`), qui envoie déjà la position exacte.
    static let requestNotificationType = "location_share_requested"

    /// Qui demande, lu sur une notification ; `nil` pour tout autre type ou sans expéditeur.
    static func requester(type: String?, senderId: String?) -> String? {
        guard type == requestNotificationType, let senderId, !senderId.isEmpty else { return nil }
        return senderId
    }
}

/// CEUX QUI M'ONT DEMANDÉ MA POSITION, le temps de la fenêtre d'une demande (30 minutes, comme
/// `SHARED_LOCATION_REQUEST_WINDOW_MINUTES`) : la fiche du demandeur ouvre la feuille de partage une fois, sur la
/// position exacte. Mémoire de session, sans persistance ; la fenêtre écoulée l'efface.
nonisolated final class SharedLocationRequestInbox: Sendable {
    static let shared = SharedLocationRequestInbox()
    static let window: TimeInterval = 30 * 60

    private struct Entry: Sendable {
        let until: Date
        let opened: Bool
    }

    private let now: @Sendable () -> Date
    private let pending = OSAllocatedUnfairLock<[String: Entry]>(initialState: [:])

    init(now: @escaping @Sendable () -> Date = { Date() }) {
        self.now = now
    }

    func note(_ userId: String) {
        let entry = Entry(until: now().addingTimeInterval(Self.window), opened: false)
        pending.withLock { $0[userId.lowercased()] = entry }
    }

    func origin(for userId: String) -> SharedLocationShareOrigin {
        let instant = now()
        let key = userId.lowercased()
        return pending.withLock { ($0[key]?.until ?? .distantPast) > instant } ? .request : .spontaneous
    }

    /// La feuille s'ouvre-t-elle d'elle-même ? Une fois par demande.
    func takeOpening(for userId: String) -> Bool {
        let instant = now()
        let key = userId.lowercased()
        return pending.withLock { entries in
            guard let entry = entries[key], entry.until > instant, !entry.opened else { return false }
            entries[key] = Entry(until: entry.until, opened: true)
            return true
        }
    }
}

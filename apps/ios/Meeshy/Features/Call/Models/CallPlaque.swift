import Foundation

/// #24192 — LA PLAQUE : ce que l'appel dit ou demande, à un seul endroit, la barre du bas. Une annonce
/// (« Zoé a coupé votre micro ») part seule après quelques secondes ; une demande (« Autoriser ? ») attend
/// sa réponse. L'identifiant dédoublonne : la même plaque reposée remplace ses mots, sans file en plus.
nonisolated struct CallPlaque: Equatable, Identifiable, Sendable {
    nonisolated enum Kind: Equatable, Sendable {
        case announcement
        case request(accept: String, decline: String)
        /// #24255 — une attente qu'on peut seulement annuler (« En attente de l'accord de tous… »).
        case waiting(cancel: String)
    }

    static let announcementSeconds: TimeInterval = 4

    let id: String
    let text: String
    let symbol: String?
    let kind: Kind

    var isRequest: Bool {
        kind != .announcement
    }

    var autoDismissAfter: TimeInterval? {
        isRequest ? nil : Self.announcementSeconds
    }
}

/// Une plaque à la fois : la première de la file. Une demande passe devant les annonces qui attendent,
/// jamais devant la plaque déjà montrée.
nonisolated struct CallPlaqueQueue: Equatable, Sendable {
    private var items: [CallPlaque] = []

    var current: CallPlaque? { items.first }

    var count: Int { items.count }

    func enqueuing(_ plaque: CallPlaque) -> CallPlaqueQueue {
        var next = self
        if let index = items.firstIndex(where: { $0.id == plaque.id }) {
            next.items[index] = plaque
            return next
        }
        guard plaque.isRequest, !items.isEmpty else {
            next.items.append(plaque)
            return next
        }
        let firstWaitingAnnouncement = items.indices.dropFirst().first { !items[$0].isRequest } ?? items.endIndex
        next.items.insert(plaque, at: firstWaitingAnnouncement)
        return next
    }

    func dismissing(id: String) -> CallPlaqueQueue {
        var next = self
        next.items.removeAll { $0.id == id }
        return next
    }
}

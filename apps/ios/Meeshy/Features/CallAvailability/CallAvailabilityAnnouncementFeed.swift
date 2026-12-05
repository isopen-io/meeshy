import Combine
import Foundation
import MeeshySDK

/// Une annonce « Awa est dispo pour un appel » telle que la SyncPill la fait défiler (#18743). Un ÉVÉNEMENT, pas un
/// état : elle passe, disparaît à son échéance, ne se persiste jamais et n'est jamais un message de conversation. Le
/// statut durable vit ailleurs (en-tête, fiche, profil) ; « Plus dispo » n'annonce rien.
nonisolated struct CallAvailabilityPillAnnouncement: Equatable, Sendable {
    let userId: String
    let label: String
    let expiresAt: Date
}

/// Les annonces en cours de défilement. Une personne n'a qu'UNE annonce à la fois : la plus récente remplace la
/// précédente, et chacune s'éteint seule après `lifetime`.
@MainActor
final class CallAvailabilityAnnouncementFeed: ObservableObject {

    static let shared = CallAvailabilityAnnouncementFeed()
    /// Le temps de quelques tours de pastille : assez pour être lue, jamais assez pour devenir un état.
    static let lifetime: TimeInterval = 12

    @Published private(set) var current: [CallAvailabilityPillAnnouncement] = []

    private let now: () -> Date
    private var expiry: Task<Void, Never>?

    nonisolated deinit {}

    init(now: @escaping () -> Date = { Date() }) {
        self.now = now
    }

    func post(userId: String, label: String) {
        let announcement = CallAvailabilityPillAnnouncement(userId: userId, label: label, expiresAt: now().addingTimeInterval(Self.lifetime))
        current = current.filter { $0.userId != userId } + [announcement]
        scheduleExpiry()
    }

    /// L'annonce d'une personne qui n'est plus dispo ne reste pas à défiler.
    func withdraw(userId: String) {
        let kept = current.filter { $0.userId != userId }
        guard kept != current else { return }
        current = kept
        scheduleExpiry()
    }

    /// Ce qui a passé son échéance s'éteint — le minuteur l'appelle.
    func expireDue() {
        let instant = now()
        let kept = current.filter { $0.expiresAt > instant }
        if kept != current { current = kept }
        scheduleExpiry()
    }

    func reset() {
        expiry?.cancel()
        expiry = nil
        if !current.isEmpty { current = [] }
    }

    /// Les entrées de la SyncPill, une par annonce vivante.
    var entries: [SyncPillEntry] { current.map(Self.entry(for:)) }

    static func entry(for announcement: CallAvailabilityPillAnnouncement) -> SyncPillEntry {
        SyncPillEntry(
            id: "callAvailability.\(announcement.userId)",
            label: announcement.label,
            iconName: CallAvailabilityWording.iconName,
            dotStyle: .success,
            source: nil,
            showsActivityDots: false
        )
    }

    private func scheduleExpiry() {
        expiry?.cancel()
        guard let next = current.map(\.expiresAt).min() else {
            expiry = nil
            return
        }
        let delay = max(0, next.timeIntervalSince(now()))
        expiry = Task { [weak self] in
            do {
                try await Task.sleep(for: .seconds(delay))
            } catch {
                return
            }
            self?.expireDue()
        }
    }
}

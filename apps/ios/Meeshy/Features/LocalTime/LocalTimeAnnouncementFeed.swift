import Combine
import Foundation
import MeeshySDK

/// Une annonce d'heure locale telle que la SyncPill la fait défiler (#18739). Un ÉVÉNEMENT, pas un état : elle passe,
/// disparaît à son échéance, et ne revient qu'avec un nouvel événement. Jamais un message de conversation, jamais un push.
nonisolated struct LocalTimePillAnnouncement: Equatable, Sendable {
    let userId: String
    let label: String
    let expiresAt: Date
}

/// Les annonces d'heure locale en cours de défilement. Une personne n'a qu'UNE annonce à la fois : la plus récente
/// remplace la précédente, et chacune s'éteint seule après `lifetime`. La SyncPill ne persiste jamais.
@MainActor
final class LocalTimeAnnouncementFeed: ObservableObject {

    static let shared = LocalTimeAnnouncementFeed()
    /// Le temps de quelques tours de pastille : assez pour être lue, jamais assez pour devenir un état.
    static let lifetime: TimeInterval = 12

    @Published private(set) var current: [LocalTimePillAnnouncement] = []

    private let now: () -> Date
    private var expiry: Task<Void, Never>?

    nonisolated deinit {}

    init(now: @escaping () -> Date = { Date() }) {
        self.now = now
    }

    func post(userId: String, label: String) {
        let announcement = LocalTimePillAnnouncement(
            userId: userId, label: label, expiresAt: now().addingTimeInterval(Self.lifetime)
        )
        current = current.filter { $0.userId != userId } + [announcement]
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

    static func entry(for announcement: LocalTimePillAnnouncement) -> SyncPillEntry {
        SyncPillEntry(
            id: "localTime.\(announcement.userId)",
            label: announcement.label,
            iconName: LocalTimeWording.iconName,
            dotStyle: .brand,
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

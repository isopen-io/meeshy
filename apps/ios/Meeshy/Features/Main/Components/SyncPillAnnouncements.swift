import Combine
import Foundation
import MeeshySDK
import UIKit

/// Une annonce passagère portée par la pastille (#25336) : un proche (batterie,
/// appel en cours, sommeil, téléphone injoignable…), une alerte de sécurité ou
/// l'acte du Jeu qui avance. Un ÉVÉNEMENT, pas un état : il passe, et ne
/// revient qu'avec un nouvel événement.
nonisolated struct SyncPillAnnouncement: Equatable, Sendable {
    let id: String
    let category: SyncPillCategory
    let label: String
    let iconName: String?
    let dotStyle: SyncPillDotStyle

    init(id: String = UUID().uuidString, category: SyncPillCategory, label: String,
         iconName: String? = nil, dotStyle: SyncPillDotStyle = .brand) {
        self.id = id
        self.category = category
        self.label = label
        self.iconName = iconName
        self.dotStyle = dotStyle
    }

    /// Combien de temps l'annonce reste dans la rotation. Une alerte reste plus
    /// longtemps : elle demande qu'on la lise.
    var lifetime: TimeInterval {
        category == .safety ? SyncPillAnnouncements.alertLifetime : SyncPillAnnouncements.infoLifetime
    }

    @MainActor var entry: SyncPillEntry {
        SyncPillEntry(
            id: "announcement.\(id)",
            label: label,
            iconName: iconName,
            dotStyle: dotStyle,
            source: nil,
            showsActivityDots: false,
            category: category,
            announcementId: id
        )
    }
}

@MainActor
protocol SyncPillAnnouncing: AnyObject {
    /// Pose l'annonce dans la pastille, sauf si sa famille est réglée muette.
    /// `open` est ce que le doigt déclenche ; `nil` : l'annonce se lit seulement.
    func post(_ announcement: SyncPillAnnouncement, open: (@MainActor () -> Void)?)
}

/// **Les annonces que la pastille fait tourner** (#25336), tenues en un seul
/// endroit pour les deux racines (iPhone, iPad).
///
/// Une annonce entre si sa famille est visible au moment où elle arrive
/// (`SyncPillPreferencesStore`), reste `lifetime` secondes, puis sort. Une
/// annonce du même proche et de la même famille remplace la précédente : la
/// pastille dit l'état le plus récent, jamais un historique.
@MainActor
final class SyncPillAnnouncements: ObservableObject, SyncPillAnnouncing {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466) → double-free au démontage.
    // Garde : MainActorDeinitSourceGuardTests.
    nonisolated deinit {}

    static let shared = SyncPillAnnouncements()

    nonisolated static let infoLifetime: TimeInterval = 6
    nonisolated static let alertLifetime: TimeInterval = 12

    @Published private(set) var current: [SyncPillAnnouncement] = []

    private var openers: [String: @MainActor () -> Void] = [:]
    private var expiries: [String: Task<Void, Never>] = [:]
    private let preferences: @MainActor () -> SyncPillPreferences
    private let speak: @MainActor (String) -> Void
    private let sleep: @concurrent @Sendable (TimeInterval) async -> Bool

    init(preferences: @escaping @MainActor () -> SyncPillPreferences = { SyncPillPreferencesStore.shared.preferences },
         speak: @escaping @MainActor (String) -> Void = { UIAccessibility.post(notification: .announcement, argument: $0) },
         sleep: @escaping @concurrent @Sendable (TimeInterval) async -> Bool = { await cancellableSleep(for: .seconds($0)) }) {
        self.preferences = preferences
        self.speak = speak
        self.sleep = sleep
    }

    func post(_ announcement: SyncPillAnnouncement, open: (@MainActor () -> Void)? = nil) {
        guard preferences().shows(announcement.category) else { return }
        current.removeAll { $0.id == announcement.id }
        current.append(announcement)
        openers[announcement.id] = open
        speak(announcement.label)
        scheduleExpiry(of: announcement)
    }

    /// Le doigt sur l'annonce : elle s'ouvre et sort de la rotation. `false`
    /// quand elle ne mène nulle part.
    @discardableResult
    func open(id: String) -> Bool {
        guard let opener = openers[id] else { return false }
        dismiss(id: id)
        opener()
        return true
    }

    func dismiss(id: String) {
        expiries[id]?.cancel()
        expiries[id] = nil
        openers[id] = nil
        current.removeAll { $0.id == id }
    }

    private func scheduleExpiry(of announcement: SyncPillAnnouncement) {
        expiries[announcement.id]?.cancel()
        let id = announcement.id
        let sleep = sleep
        let lifetime = announcement.lifetime
        expiries[id] = Task { [weak self] in
            guard await sleep(lifetime), !Task.isCancelled else { return }
            self?.dismiss(id: id)
        }
    }
}

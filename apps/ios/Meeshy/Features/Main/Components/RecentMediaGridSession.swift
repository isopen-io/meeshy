import Foundation
import SwiftUI

/// Une demande de la bande de la Galerie que la grille exécute : `token`
/// rejoue la même option touchée deux fois.
nonisolated struct RecentMediaSelectionRequest: Equatable, Sendable {
    let option: RecentMediaSelectionOption
    let token: Int
}

/// **L'état partagé de la grille de la Galerie** (#25154, #25156) : la
/// sélection, la densité et la recherche. La grille des médias et la bande
/// posée au-dessus des puces du panneau le lisent toutes deux ; tenu par la
/// boîte de la barre (`RecentMediaStripModelHolder.grid`), il survit à
/// l'onglet quitté, et la grille le remet à zéro à chaque apparition.
@MainActor
final class RecentMediaGridSession: ObservableObject {
    @Published var selection = RecentMediaSelection()
    @Published var isBusy = false
    /// Les médias touchés que la zone n'a pas encore reçus (iCloud, copie) : l'envoi les attend. Ils survivent à l'onglet quitté.
    @Published var joiningIds: Set<String> = []
    @Published private(set) var columns: Int
    @Published var query = ""
    @Published private(set) var request: RecentMediaSelectionRequest?

    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        self.columns = RecentMediaDensity.stored(defaults.integer(forKey: RecentMediaDensity.storageKey))
    }

    nonisolated deinit {}

    /// La densité choisie, bornée de 1 à 8 et gardée d'une ouverture à l'autre.
    func setColumns(_ value: Int) {
        let next = RecentMediaDensity.clamped(value)
        guard next != columns else { return }
        columns = next
        defaults.set(next, forKey: RecentMediaDensity.storageKey)
    }

    /// « Plus d'images » : une colonne de plus, des tuiles plus petites.
    func showMoreImages() { setColumns(RecentMediaDensity.more(columns)) }

    /// « Moins d'images » : une colonne de moins, jusqu'à l'image par rangée.
    func showFewerImages() { setColumns(RecentMediaDensity.fewer(columns)) }

    /// « [ ] » : la densité d'origine, quatre par rangée.
    func showStandardImages() { setColumns(RecentMediaDensity.standard) }

    func ask(_ option: RecentMediaSelectionOption) {
        request = RecentMediaSelectionRequest(option: option, token: (request?.token ?? 0) + 1)
    }

    /// La grille paraît : la sélection repart de ce que l'hôte a déjà joint.
    func reset(cap: Int?, committed: [String], activated: Bool) {
        var fresh = RecentMediaSelection()
        fresh.cap = cap
        fresh.committed = committed
        if activated { fresh.activate() }
        selection = fresh
        isBusy = false
        query = ""
    }
}

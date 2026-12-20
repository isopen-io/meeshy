import Foundation

/// **Un saut demandé par la poignée de la Galerie** (#22445) : le mois tiré,
/// borné par ses deux dates (`start` inclus, `end` exclu) ; `token` rejoue un
/// même mois tiré deux fois. Le saut vise une DATE, jamais un rang : un rang
/// se décale dès que la photothèque change, une date non. La grille le pose
/// par dichotomie dans la pellicule (`RecentMediaRoll.landing(for:)`).
nonisolated struct RecentMediaJump: Equatable, Sendable {
    let start: Date
    let end: Date
    let token: Int
}

/// **Ce que la grille montre en haut** (#22445) : les cellules à l'écran et
/// leur date. La grille étant rangée du plus récent au plus ancien, la
/// première rangée visible est celle de la cellule visible la plus RÉCENTE —
/// c'est elle qui dit le mois du curseur de la poignée, jamais le dernier
/// mois tiré.
nonisolated struct RecentMediaVisibleWindow: Equatable, Sendable {
    private var dates: [String: Date] = [:]
    private(set) var top: Date?

    /// Rend `true` quand la date du haut a changé.
    @discardableResult
    mutating func appear(_ id: String, date: Date?) -> Bool {
        guard let date else { return false }
        dates[id] = date
        return settle()
    }

    @discardableResult
    mutating func disappear(_ id: String) -> Bool {
        guard dates.removeValue(forKey: id) != nil else { return false }
        return settle()
    }

    mutating func reset() {
        dates = [:]
        top = nil
    }

    private mutating func settle() -> Bool {
        let next = dates.values.max()
        guard next != top else { return false }
        top = next
        return true
    }
}

/// La boîte de la fenêtre visible : la grille la met à jour à chaque cellule
/// qui paraît sans se réévaluer elle-même ; seul un changement du HAUT sort.
@MainActor
final class RecentMediaVisibleWindowBox {
    private var window = RecentMediaVisibleWindow()

    nonisolated deinit {}

    var top: Date? { window.top }

    func appear(_ id: String, date: Date?) -> Bool { window.appear(id, date: date) }

    func disappear(_ id: String) -> Bool { window.disappear(id) }

    func reset() { window.reset() }
}

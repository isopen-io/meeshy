import Foundation

enum CallScreenPanel: String, CaseIterable, Sendable {
    case react
    case record
    case people
    case journal

    /// L'action du `(…)` qui ouvre l'option. #19670 — le journal n'en a pas : il n'a de
    /// sens qu'avec les sous-titres, et sa seule porte est le « Journal » au pied de leur bande.
    var action: CallAction? {
        switch self {
        case .react: return .react
        case .record: return .recording
        case .people: return .addPeople
        case .journal: return nil
        }
    }

    /// #17343 — Enregistrer, Réagir ET le Journal s'ouvrent dans la pilule ; Ajouter,
    /// qui présente la liste des amis, reste une feuille sous les rangées.
    var isDrawnInThePill: Bool {
        switch self {
        case .react, .record, .journal: return true
        case .people: return false
        }
    }

    /// #17964 — le journal se LIT au repos : ouvert, il ne déplie pas le (…) (P9b.3), et seul
    /// son propre « Journal », au pied, en disque blanc, le referme (P13.9) — le rouvrir le garde.
    var isReadAtRest: Bool {
        self == .journal
    }
}

enum CallScreenMode: String, CaseIterable, Sendable {
    case effects
    case montage

    var action: CallAction {
        switch self {
        case .effects: return .effects
        case .montage: return .capture
        }
    }
}

enum CallScreenLayer: Equatable, Sendable {
    case idle
    case menu
    /// #17343 — le (…) ouvert PAR-DESSUS un journal : le journal est rangé, pas fermé ;
    /// refermer les actions le rend.
    case menuOverJournal
    case panel(CallScreenPanel)
    case mode(CallScreenMode)

    var openPanel: CallScreenPanel? {
        guard case .panel(let panel) = self else { return nil }
        return panel
    }

    var activeMode: CallScreenMode? {
        guard case .mode(let mode) = self else { return nil }
        return mode
    }

    var isExpanded: Bool {
        switch self {
        case .menu, .menuOverJournal: return true
        case .panel(let panel): return !panel.isReadAtRest
        case .idle, .mode: return false
        }
    }

    var pillPanel: CallScreenPanel? {
        guard let panel = openPanel, panel.isDrawnInThePill else { return nil }
        return panel
    }

    /// G3.2 — la rangée de base ne reçoit de légendes qu'au (…) ou sous une feuille ; une option
    /// dessinée dans la pilule la laisse nue, comme la planche la montre.
    var captionsBaseRow: Bool {
        pillPanel == nil
    }

    /// #24197 — le bouton Sous-titres vit dans le (…) : au repos comme (…) ouvert, même par-dessus un
    /// journal rangé, la pilule garde la zone des sous-titres. Une option dessinée dans la pilule la remplace.
    var keepsCaptionsInThePill: Bool {
        switch self {
        case .idle, .menu, .menuOverJournal: return true
        case .panel, .mode: return false
        }
    }

    var showsFamilyRows: Bool {
        switch self {
        case .menu, .menuOverJournal: return true
        case .panel(let panel): return !panel.isDrawnInThePill
        case .idle, .mode: return false
        }
    }

    var freesTheScreen: Bool {
        activeMode != nil
    }

    var mayAutoHide: Bool {
        switch self {
        case .idle, .menu, .menuOverJournal: return true
        case .panel, .mode: return false
        }
    }

    func togglingMenu() -> CallScreenLayer {
        switch self {
        case .idle: return .menu
        case .menu: return .idle
        case .panel(.journal): return .menuOverJournal
        case .menuOverJournal: return .panel(.journal)
        case .panel: return .idle
        case .mode: return self
        }
    }

    func opening(_ panel: CallScreenPanel) -> CallScreenLayer {
        switch self {
        case .mode: return self
        case .panel(let current) where current == panel: return panel.isReadAtRest ? self : .menu
        case .idle, .menu, .menuOverJournal, .panel: return .panel(panel)
        }
    }

    func backToMenu() -> CallScreenLayer {
        guard openPanel != nil else { return self }
        return .menu
    }

    func closed() -> CallScreenLayer {
        .idle
    }

    func entering(_ mode: CallScreenMode) -> CallScreenLayer {
        .mode(mode)
    }

    func exitingMode() -> CallScreenLayer {
        activeMode == nil ? self : .idle
    }

    /// #19670 — couper les sous-titres referme le journal : il n'a de sens qu'avec eux. Le `(…)`
    /// ouvert par-dessus reste ouvert ; toute autre couche est intacte.
    func closingJournal() -> CallScreenLayer {
        switch self {
        case .panel(.journal): return .idle
        case .menuOverJournal: return .menu
        case .idle, .menu, .panel, .mode: return self
        }
    }

    func reconciled(with actions: CallActionSet) -> CallScreenLayer {
        switch self {
        case .panel(let panel) where panel.action.map({ !actions.contains($0) }) ?? false: return .menu
        case .mode(let mode) where !actions.contains(mode.action): return .idle
        case .idle, .menu, .menuOverJournal, .panel, .mode: return self
        }
    }
}

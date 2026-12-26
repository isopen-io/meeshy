import Foundation

/// **Un même réglage d'une conversation s'écrit une fois à la fois (#26428).** Deux bascules rapides partaient ensemble :
/// la passerelle pouvait finir sur la première, dont la réponse défaisait la seconde. Chaque geste prend son tour dès
/// qu'il se montre, part quand celui d'avant a sa réponse, et ne part pas s'il est déjà dépassé.
///
/// Même règle que `apps/web/src/lib/api/write-turns.ts`. `ConversationStore`, un acteur, est seul à y toucher.
struct ConversationWriteTurns {
    struct Turn: Equatable, Sendable {
        fileprivate let field: String
        fileprivate let number: Int
    }

    private struct Line {
        var latest = 0
        var holders = 0
        var isBusy = false
        var waiting: [CheckedContinuation<Void, Never>] = []
        var restorePoint: ConversationUserState?
    }

    private var lines: [String: Line] = [:]
    private var lastNumber = 0

    mutating func take(_ field: String) -> Turn {
        lastNumber += 1
        lines[field, default: Line()].latest = lastNumber
        lines[field]?.holders += 1
        return Turn(field: field, number: lastNumber)
    }

    /// Le champ est libre : ce tour l'occupe. Sinon il attend (`wait`).
    mutating func begins(_ turn: Turn) -> Bool {
        guard lines[turn.field]?.isBusy == false else { return false }
        lines[turn.field]?.isBusy = true
        return true
    }

    mutating func wait(_ continuation: CheckedContinuation<Void, Never>, for turn: Turn) {
        lines[turn.field]?.waiting.append(continuation)
    }

    /// Le champ passe au suivant.
    mutating func end(_ turn: Turn) {
        guard var line = lines[turn.field] else { return }
        line.holders -= 1
        let next = line.waiting.isEmpty ? nil : line.waiting.removeFirst()
        line.isBusy = next != nil
        lines[turn.field] = line.holders == 0 ? nil : line
        next?.resume()
    }

    /// Aucun geste plus récent n'a repris ce champ.
    func isLatest(_ turn: Turn) -> Bool {
        lines[turn.field]?.latest == turn.number
    }

    /// Déconnexion : ce qui attendait encore ne part pas sous le compte suivant.
    mutating func overtakeAll() {
        lastNumber += 1
        for field in lines.keys { lines[field]?.latest = lastNumber }
    }

    // MARK: - Où revenir quand le dernier geste est refusé

    /// L'état d'avant le premier geste que la passerelle n'a pas gardé.
    func restorePoint(for turn: Turn) -> ConversationUserState? {
        lines[turn.field]?.restorePoint
    }

    mutating func keepRestorePoint(_ state: ConversationUserState, for turn: Turn) {
        guard lines[turn.field]?.restorePoint == nil else { return }
        lines[turn.field]?.restorePoint = state
    }

    mutating func clearRestorePoint(for turn: Turn) {
        lines[turn.field]?.restorePoint = nil
    }
}

import Foundation
import CoreGraphics

/// **Le glissé vers le bas de la barre** : il ferme le clavier ou le panneau
/// du (+), et réduit la barre qui démarre réduite. Une loi pour ses deux
/// portes — le verre de la barre et la rangée, où la zone de maintien prend
/// le doigt la première (#21961).
nonisolated enum ComposerSwipeDownLaw {
    /// La distance d'un `DragGesture()` par défaut : en deçà, c'est un toucher.
    static let minimumDistance: CGFloat = 10
    static let dismissDistance: CGFloat = 80

    static func offset(for translation: CGSize) -> CGFloat {
        max(translation.height, 0) * 0.5
    }

    static func dismisses(_ translation: CGSize) -> Bool {
        translation.height > dismissDistance
    }
}

/// **Qui prend le doigt posé sur la rangée** (#21961) : un appui parti du
/// micro, hors prise, est un maintien ; tout autre doigt est le glissé vers le
/// bas de la barre. Le maître est élu au premier contact et le reste jusqu'au
/// relâcher.
nonisolated struct ComposerRowDragRoute: Equatable, Sendable {
    enum Step: Equatable, Sendable {
        case none
        case hold
        case swipe(CGSize)
    }

    private enum Owner: Equatable, Sendable {
        case hold
        case swipe
    }

    private var owner: Owner?
    private var swipeEngaged = false

    mutating func change(startsOnMic: Bool, isRecording: Bool, translation: CGSize) -> Step {
        let current = owner ?? ((startsOnMic && !isRecording) ? .hold : .swipe)
        owner = current
        guard current == .swipe else { return .hold }
        if !swipeEngaged {
            swipeEngaged = hypot(translation.width, translation.height) >= ComposerSwipeDownLaw.minimumDistance
        }
        return swipeEngaged ? .swipe(translation) : .none
    }

    mutating func end(translation: CGSize) -> Step {
        defer { self = ComposerRowDragRoute() }
        switch owner {
        case .hold: return .hold
        case .swipe: return swipeEngaged ? .swipe(translation) : .none
        case nil: return .none
        }
    }

    /// Le système a repris le doigt : un glissé engagé doit rendre la barre à
    /// sa place.
    mutating func interrupt() -> Bool {
        defer { self = ComposerRowDragRoute() }
        return owner == .swipe && swipeEngaged
    }
}

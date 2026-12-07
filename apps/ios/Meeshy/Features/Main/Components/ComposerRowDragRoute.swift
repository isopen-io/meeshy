import SwiftUI

/// **Le glissé vers le bas de la barre** : il ferme le clavier ou le panneau
/// du (+), et réduit la barre qui démarre réduite. Une loi pour ses deux
/// portes — le verre de la barre et la rangée, où la zone de maintien prend
/// le doigt la première (#21961).
///
/// Il doit être FRANC (retour porteur, #22767) : un doigt parti du champ —
/// sélectionner un mot, tirer une poignée, déplacer le curseur à la loupe —
/// ne réduit jamais la barre, ni un doigt qui part de travers ; seul un
/// glissé nettement vertical (|dy| > 2·|dx|) au-delà du seuil la réduit.
/// La direction se juge sur le CHEMIN : tant qu'elle ne s'est pas dégagée,
/// le geste attend, il n'est ni engagé ni condamné.
nonisolated enum ComposerSwipeDownLaw {
    enum Direction: Equatable, Sendable {
        /// Trop court, ou vers le bas sans être encore franc.
        case undecided
        /// Nettement vers le bas : le glissé s'engage.
        case down
        /// Plutôt horizontal, ou vers le haut : une sélection, un défilement.
        case other
    }

    /// La distance d'un `DragGesture()` par défaut : en deçà, c'est un toucher.
    static let minimumDistance: CGFloat = 10
    static let dismissDistance: CGFloat = 80
    /// Ce dont les poignées de sélection débordent du champ.
    static let fieldSlop: CGFloat = 16

    static func offset(for translation: CGSize) -> CGFloat {
        max(translation.height, 0) * 0.5
    }

    static func direction(_ translation: CGSize) -> Direction {
        guard hypot(translation.width, translation.height) >= minimumDistance else { return .undecided }
        if isDownward(translation) { return .down }
        return translation.height <= abs(translation.width) ? .other : .undecided
    }

    static func isDownward(_ translation: CGSize) -> Bool {
        translation.height > 0 && translation.height > 2 * abs(translation.width)
    }

    static func dismisses(_ translation: CGSize) -> Bool {
        translation.height > dismissDistance && isDownward(translation)
    }

    /// Le champ garde le doigt qui part de lui (ou de ses poignées), et tout
    /// doigt pendant qu'une sélection est posée.
    static func fieldOwnsTouch(start: CGPoint, field: CGRect?, selecting: Bool) -> Bool {
        selecting || field?.insetBy(dx: -fieldSlop, dy: -fieldSlop).contains(start) == true
    }
}

/// Le glissé vers le bas posé sur le verre de la barre, hors de la rangée :
/// la même route, donc le même seuil franc et la même direction.
/// Une sélection posée dans le champ garde tout doigt, même parti de la bande
/// ou des outils (#22767).
struct ComposerSwipeDownArea: ViewModifier {
    let fieldSelecting: Bool
    let onChanged: (CGSize) -> Void
    let onEnded: (CGSize) -> Void

    @State private var route = ComposerRowDragRoute()
    @State private var fieldFrame: CGRect?

    func body(content: Content) -> some View {
        content
            .onPreferenceChange(ComposerFieldHoldFrameKey.self) { fieldFrame = $0 }
            .gesture(swipe)
    }

    private var swipe: some Gesture {
        DragGesture(minimumDistance: ComposerSwipeDownLaw.minimumDistance, coordinateSpace: .global)
                .onChanged { value in
                    let startsInField = ComposerSwipeDownLaw.fieldOwnsTouch(start: value.startLocation, field: fieldFrame,
                                                                            selecting: fieldSelecting)
                    if case .swipe(let translation) = route.change(startsOnMic: false, startsInField: startsInField,
                                                                    isRecording: false, translation: value.translation) {
                        onChanged(translation)
                    }
                }
                .onEnded { value in
                    if case .swipe(let translation) = route.end(translation: value.translation) {
                        onEnded(translation)
                    }
                }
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
        /// Le champ, ou un geste parti de travers : la barre ne bouge pas
        /// jusqu'au relâcher.
        case ignored
    }

    private var owner: Owner?
    private var swipeEngaged = false

    mutating func change(startsOnMic: Bool, startsInField: Bool = false, isRecording: Bool,
                         translation: CGSize) -> Step {
        let current = owner ?? Self.firstOwner(startsOnMic: startsOnMic, startsInField: startsInField,
                                               isRecording: isRecording)
        owner = current
        switch current {
        case .hold: return .hold
        case .ignored: return .none
        case .swipe: break
        }
        if !swipeEngaged {
            switch ComposerSwipeDownLaw.direction(translation) {
            case .undecided: return .none
            case .other:
                owner = .ignored
                return .none
            case .down: swipeEngaged = true
            }
        }
        return .swipe(translation)
    }

    private static func firstOwner(startsOnMic: Bool, startsInField: Bool, isRecording: Bool) -> Owner {
        if startsOnMic && !isRecording { return .hold }
        return startsInField ? .ignored : .swipe
    }

    mutating func end(translation: CGSize) -> Step {
        defer { self = ComposerRowDragRoute() }
        switch owner {
        case .hold: return .hold
        case .swipe: return swipeEngaged ? .swipe(translation) : .none
        case .ignored, nil: return .none
        }
    }

    /// Le système a repris le doigt : un glissé engagé doit rendre la barre à
    /// sa place.
    mutating func interrupt() -> Bool {
        defer { self = ComposerRowDragRoute() }
        return owner == .swipe && swipeEngaged
    }
}

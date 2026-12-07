import CoreGraphics

/// Les trois hauteurs du panneau d'ajout (#22694, écran P de
/// `panneau-d-ajout-vue-finale.md`).
nonisolated enum ComposerPanelDetent: Int, CaseIterable, Comparable, Sendable {
    /// La hauteur du clavier : la rangée du champ ne bouge pas au va-et-vient.
    case compact
    case medium
    /// Le composeur reste visible au-dessus (`composerChromeReserve`).
    case large

    static func < (lhs: Self, rhs: Self) -> Bool { lhs.rawValue < rhs.rawValue }
}

/// Ce que décide le relâcher de la poignée.
nonisolated enum ComposerPanelSettle: Equatable, Sendable {
    case detent(ComposerPanelDetent)
    case close
}

/// Les hauteurs d'une fenêtre et la loi du relâcher — pure, testée dans
/// `ComposerPanelDetentsTests`. La vélocité projetée ne compte que dans le
/// sens du doigt, et un flick franc fait franchir une détente : même
/// grammaire que `MessageOverlayDragLaw`.
nonisolated struct ComposerPanelDetents: Equatable, Sendable {
    let compact: CGFloat
    private let largeHeight: CGFloat

    /// En deçà, la grande hauteur ne se distingue pas de la compacte : une
    /// seule détente reste (paysage, fenêtre courte).
    static let minimumSpan: CGFloat = 120
    /// Un flick dont la projection dépasse cette course franchit une détente.
    static let flickDistance: CGFloat = ComposerPanelHandleLaw.closeThreshold * 2

    init(compact: CGFloat, windowHeight: CGFloat, safeAreaTop: CGFloat, safeAreaBottom: CGFloat) {
        self.compact = compact
        let usable = windowHeight - safeAreaTop - safeAreaBottom - ComposerPanelHeightLaw.composerChromeReserve
        self.largeHeight = max(compact, usable)
    }

    var offered: [ComposerPanelDetent] {
        largeHeight - compact < Self.minimumSpan ? [.compact] : ComposerPanelDetent.allCases
    }

    func height(_ detent: ComposerPanelDetent) -> CGFloat {
        guard offered.contains(detent) else { return compact }
        switch detent {
        case .compact: return compact
        case .medium: return ((compact + largeHeight) / 2).rounded()
        case .large: return largeHeight
        }
    }

    func settle(from detent: ComposerPanelDetent, translation: CGFloat, predicted: CGFloat) -> ComposerPanelSettle {
        let sameSense = translation != 0 && (predicted > 0) == (translation > 0)
        let projection = sameSense ? predicted : translation
        let target = height(detent) - projection
        if translation > 0, target <= compact - ComposerPanelHandleLaw.closeThreshold {
            return .close
        }
        let nearest = offered.min { abs(height($0) - target) < abs(height($1) - target) } ?? .compact
        guard sameSense, abs(predicted) >= Self.flickDistance, nearest == detent else { return .detent(nearest) }
        if translation < 0 { return .detent(step(from: detent, up: true)) }
        return detent == .compact ? .close : .detent(step(from: detent, up: false))
    }

    func step(from detent: ComposerPanelDetent, up: Bool) -> ComposerPanelDetent {
        let ladder = offered
        guard let index = ladder.firstIndex(of: detent) else { return .compact }
        let next = up ? min(index + 1, ladder.count - 1) : max(index - 1, 0)
        return ladder[next]
    }
}

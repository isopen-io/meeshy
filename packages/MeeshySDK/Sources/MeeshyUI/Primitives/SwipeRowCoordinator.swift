import UIKit
import UIKit.UIGestureRecognizerSubclass

// MARK: - Rules

public nonisolated enum SwipeRowEdge: Equatable, Sendable {
    case leading, trailing
}

public nonisolated enum SwipeRowRules {
    /// Un côté balayé porte au plus trois actions (#10579).
    public static let maxActionsPerSide = 3

    public static func capped<Action>(_ actions: [Action]) -> [Action] {
        Array(actions.prefix(maxActionsPerSide))
    }

    /// Un toucher referme la ligne ouverte dès qu'il tombe hors d'elle. Un cadre
    /// pas encore mesuré (`.null`) ne contient aucun point : il referme.
    public static func closesOpenRow(touchAt point: CGPoint, openRowFrame: CGRect) -> Bool {
        !openRowFrame.contains(point)
    }

    /// Une cellule d'action grandit de 0,4 à 1 avec sa révélation ; sous
    /// « Réduire les animations », elle garde sa taille et seul son fondu dit
    /// la révélation.
    public static func cellScale(progress: CGFloat, reduceMotion: Bool) -> CGFloat {
        reduceMotion ? 1 : 0.4 + 0.6 * progress
    }

    // MARK: Résistance (#26778)

    /// Ce que la ligne cède au plus, passé ses boutons, si loin que tire le doigt.
    public static let stretchLimit: CGFloat = 48
    /// La part du doigt suivie au premier point passé les boutons ; elle ne fait que baisser ensuite.
    public static let stretchStiffness: CGFloat = 0.3

    /// La place de la ligne quand le doigt est à `position` (> 0 : début, < 0 : fin) : elle le suit
    /// jusqu'au dernier bouton, puis freine de plus en plus sans jamais atteindre `stretchLimit`.
    /// Un côté sans action freine dès le premier point.
    public static func resistedOffset(
        position: CGFloat, leadingZone: CGFloat, trailingZone: CGFloat
    ) -> CGFloat {
        let zone = position > 0 ? leadingZone : trailingZone
        let excess = abs(position) - zone
        guard excess > 0 else { return position }
        let stretch = stretchLimit * (1 - 1 / (excess * stretchStiffness / stretchLimit + 1))
        return position > 0 ? zone + stretch : -(zone + stretch)
    }

    // MARK: Balayage complet (#26085)

    public static let fullSwipeMargin: CGFloat = 56
    public static let fullSwipeFraction: CGFloat = 0.5
    public static let fullSwipeCap: CGFloat = 280

    /// La distance qui arme l'action du bord : la moitié de la ligne, plafonnée,
    /// et toujours nettement au-delà des boutons.
    public static func fullSwipeDistance(zone: CGFloat, rowWidth: CGFloat) -> CGFloat {
        max(zone + fullSwipeMargin, min(rowWidth * fullSwipeFraction, fullSwipeCap))
    }

    /// Le bord dont l'action partirait si le doigt se levait à `position`
    /// (> 0 : début, < 0 : fin). Seule la DISTANCE arme : un coup sec ne
    /// déclenche jamais, un côté sans action non plus.
    public static func armedEdge(
        position: CGFloat, leadingZone: CGFloat, trailingZone: CGFloat, rowWidth: CGFloat
    ) -> SwipeRowEdge? {
        let zone = position > 0 ? leadingZone : trailingZone
        guard zone > 0, abs(position) >= fullSwipeDistance(zone: zone, rowWidth: rowWidth) else { return nil }
        return position > 0 ? .leading : .trailing
    }

    /// Largeur de la cellule de rang `index` (0 = au bord). Au-delà de la zone,
    /// l'action du bord prend SEULE la largeur en plus ; armée, elle prend tout.
    public static func cellWidth(
        index: Int, count: Int, reveal: CGFloat, base: CGFloat, isArmed: Bool
    ) -> CGFloat {
        guard index == 0 else { return isArmed ? 0 : base }
        return isArmed ? reveal : base + max(0, reveal - CGFloat(count) * base)
    }
}

// MARK: - Coordinator

/// Une seule ligne balayée reste ouverte à la fois, et elle revient en place dès
/// qu'on touche ailleurs. État tenu HORS de SwiftUI : ouvrir ou refermer une ligne
/// ne ré-évalue aucune autre ligne de la liste.
public final class SwipeRowCoordinator {
    public static let shared = SwipeRowCoordinator()

    private var openRowID: UUID?
    private var closeOpenRowAction: (() -> Void)?
    private var openRowFrame: CGRect = .null
    private var touchObserver: OutsideTouchObserver?

    nonisolated deinit {}

    public var hasOpenRow: Bool { openRowID != nil }

    func rowDidOpen(_ id: UUID, close: @escaping () -> Void) {
        if let current = openRowID, current != id { closeOpenRowAction?() }
        openRowID = id
        closeOpenRowAction = close
        openRowFrame = .null
        installTouchObserver()
    }

    func rowFrameDidChange(_ id: UUID, frame: CGRect) {
        guard openRowID == id else { return }
        openRowFrame = frame
    }

    func rowDidClose(_ id: UUID) {
        guard openRowID == id else { return }
        forget()
    }

    public func closeOpenRow() {
        let close = closeOpenRowAction
        forget()
        close?()
    }

    func touchBegan(at point: CGPoint) {
        guard hasOpenRow, SwipeRowRules.closesOpenRow(touchAt: point, openRowFrame: openRowFrame) else { return }
        closeOpenRow()
    }

    private func forget() {
        openRowID = nil
        closeOpenRowAction = nil
        openRowFrame = .null
        removeTouchObserver()
    }

    private func installTouchObserver() {
        guard touchObserver == nil, let window = WindowMetrics.activeWindow else { return }
        let observer = OutsideTouchObserver { [weak self] point in self?.touchBegan(at: point) }
        window.addGestureRecognizer(observer)
        touchObserver = observer
    }

    private func removeTouchObserver() {
        guard let observer = touchObserver else { return }
        observer.view?.removeGestureRecognizer(observer)
        touchObserver = nil
    }
}

// MARK: - Touch observer

/// Observe le début de chaque toucher de la fenêtre puis échoue aussitôt : il ne
/// retient, n'annule ni ne retarde aucun toucher destiné aux vues.
private final class OutsideTouchObserver: UIGestureRecognizer {
    private let onTouch: (CGPoint) -> Void

    init(onTouch: @escaping (CGPoint) -> Void) {
        self.onTouch = onTouch
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
    }

    nonisolated deinit {}

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        if let touch = touches.first { onTouch(touch.location(in: nil)) }
        state = .failed
    }
}

import MapKit
import SwiftUI

/// **Le défilement d'une page tire le panneau qui la porte** (#26178). L'hôte dit ce que le panneau peut faire ; le
/// composant dit seulement quand le doigt cesse de faire défiler la liste pour tirer le panneau.
public struct MeeshyPanelScrollPull: Sendable {
    /// Le panneau posé peut s'étendre : faire défiler vers le haut l'étend.
    fileprivate let grows: Bool
    /// Le panneau étendu peut revenir : tirer vers le bas une liste déjà en haut le réduit.
    fileprivate let shrinks: Bool
    fileprivate let move: @MainActor (CGFloat) -> Void
    fileprivate let end: @MainActor () -> Void

    /// `end` suit CHAQUE fin de toucher, relâchée ou reprise par le système.
    public init(grows: Bool, shrinks: Bool, move: @escaping @MainActor (CGFloat) -> Void,
                end: @escaping @MainActor () -> Void) {
        self.grows = grows
        self.shrinks = shrinks
        self.move = move
        self.end = end
    }
}

nonisolated enum MeeshyPanelScrollPullRule {
    /// Une liste qui n'est pas en haut garde le doigt jusqu'au bout, élan compris : seul le toucher suivant décide.
    static func takes(velocity: CGSize, atTop: Bool, grows: Bool, shrinks: Bool) -> Bool {
        guard MeeshyPanelHandleRule.pulls(velocity) else { return false }
        return velocity.height < 0 ? grows : shrinks && atTop
    }
}

private struct MeeshyPanelScrollPullKey: EnvironmentKey {
    static let defaultValue: MeeshyPanelScrollPull? = nil
}

public extension EnvironmentValues {
    /// Ce que le défilement des pages fait au panneau ; `nil`, elles défilent sans le toucher.
    var meeshyPanelScrollPull: MeeshyPanelScrollPull? {
        get { self[MeeshyPanelScrollPullKey.self] }
        set { self[MeeshyPanelScrollPullKey.self] = newValue }
    }
}

extension View {
    /// Posé UNE fois sur la zone des pages : toute liste qu'elle contient tire le panneau, quel que soit son onglet.
    func meeshyPanelScrollPulls() -> some View { modifier(MeeshyPanelScrollPullSurface()) }
}

private struct MeeshyPanelScrollPullSurface: ViewModifier {
    @Environment(\.meeshyPanelScrollPull) private var pull

    func body(content: Content) -> some View {
        content.background { MeeshyPanelScrollPullAnchor(pull: pull).accessibilityHidden(true) }
    }
}

private struct MeeshyPanelScrollPullAnchor: UIViewRepresentable {
    let pull: MeeshyPanelScrollPull?

    func makeUIView(context: Context) -> MeeshyPanelScrollPullView { MeeshyPanelScrollPullView() }

    func updateUIView(_ view: MeeshyPanelScrollPullView, context: Context) { view.pull = pull }
}

/// Le repère de la zone des pages. Son glissé vit sur la fenêtre : une vue SwiftUI ne laisse pas un geste posé derrière
/// elle voir les touchers de ses listes.
final class MeeshyPanelScrollPullView: UIView, UIGestureRecognizerDelegate {
    var pull: MeeshyPanelScrollPull?
    private var isPulling = false
    private lazy var pan: UIPanGestureRecognizer = {
        let pan = UIPanGestureRecognizer(target: self, action: #selector(pulled))
        pan.delegate = self
        pan.maximumNumberOfTouches = 1
        return pan
    }()

    init() {
        super.init(frame: .zero)
        isUserInteractionEnabled = false
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    nonisolated deinit {}

    override func didMoveToWindow() {
        super.didMoveToWindow()
        pan.view?.removeGestureRecognizer(pan)
        window?.addGestureRecognizer(pan)
        if window == nil { finish() }
    }

    /// Les listes sous le doigt, de la plus proche à la zone des pages. Vide : le doigt n'est pas sur une page — une
    /// carte garde ses gestes, une rangée de puces tire déjà le panneau par la zone de titre.
    func pageScrolls(under hit: UIView?) -> [UIScrollView] {
        var scrolls: [UIScrollView] = []
        var node = hit
        while let view = node {
            if view is MKMapView { return [] }
            if let scroll = view as? UIScrollView, bounds.insetBy(dx: -8, dy: -8).contains(scroll.convert(scroll.bounds, to: self)) {
                scrolls.append(scroll)
            }
            node = view.superview
        }
        return scrolls.contains { $0.bounds.height >= bounds.height / 2 } ? scrolls : []
    }

    func takes(velocity: CGPoint, scrolls: [UIScrollView]) -> Bool {
        guard let pull, !scrolls.isEmpty else { return false }
        return MeeshyPanelScrollPullRule.takes(
            velocity: CGSize(width: velocity.x, height: velocity.y),
            atTop: scrolls.allSatisfy { $0.contentOffset.y <= 1 - $0.adjustedContentInset.top },
            grows: pull.grows, shrinks: pull.shrinks)
    }

    override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        guard let window else { return false }
        let scrolls = pageScrolls(under: window.hitTest(pan.location(in: window), with: nil))
        guard takes(velocity: pan.velocity(in: window), scrolls: scrolls) else { return false }
        scrolls.forEach { scroll in
            scroll.panGestureRecognizer.isEnabled = false
            scroll.panGestureRecognizer.isEnabled = true
        }
        return true
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard bounds.contains(touch.location(in: self)) else { return false }
        MeeshyPanelRowSwipe.goesFirst(in: pageScrolls(under: touch.view))
        return pull != nil
    }

    /// Avec une liste seulement : le geste d'une tuile ou d'un bouton s'arrête quand le panneau part.
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        other.view is UIScrollView
    }

    @objc private func pulled() {
        switch pan.state {
        case .began, .changed:
            isPulling = true
            pull?.move(pan.translation(in: window).y)
        case .ended, .cancelled, .failed:
            finish()
        default:
            break
        }
    }

    private func finish() {
        guard isPulling else { return }
        isPulling = false
        pull?.end()
    }
}

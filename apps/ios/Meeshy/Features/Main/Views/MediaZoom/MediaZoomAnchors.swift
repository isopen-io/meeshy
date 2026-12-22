import SwiftUI
import UIKit

/// **Où se trouvent, à cet instant, les vignettes qu'on peut agrandir.**
///
/// Une bulle vit dans une cellule recyclée, dont le graphe SwiftUI est séparé
/// de celui de la conversation : ni un `Namespace` ni une préférence ne la
/// relient à la galerie. Une vue UIKit muette, posée derrière chaque vignette,
/// en donne le cadre réel. Le registre ne retient rien : références faibles, et
/// une cellule recyclée se réinscrit sous sa nouvelle pièce.
@MainActor
final class MediaZoomAnchors {
    nonisolated deinit {}
    static let shared = MediaZoomAnchors()

    private var views: [String: NSHashTable<MediaZoomAnchorView>] = [:]

    func enroll(_ view: MediaZoomAnchorView, as id: String) {
        let table: NSHashTable<MediaZoomAnchorView> = views[id] ?? .weakObjects()
        table.add(view)
        views[id] = table
    }

    func withdraw(_ view: MediaZoomAnchorView, from id: String) {
        guard let table = views[id] else { return }
        table.remove(view)
        if table.allObjects.isEmpty { views[id] = nil }
    }

    /// La même pièce peut être montrée deux fois — l'aperçu d'un fil et sa feuille : seule compte la vignette de
    /// l'espace de noms où le zoom ira la chercher. `space` nul : une doublure la représentera, où qu'elle soit.
    func isOnScreen(_ id: String, in space: Namespace.ID?) -> Bool {
        views[id]?.allObjects.contains { (space == nil || $0.space == space) && $0.usableHost != nil } ?? false
    }

    /// La vignette utilisable pour cette pièce, s'il y en a une.
    func view(for id: String) -> MediaZoomAnchorView? {
        views[id]?.allObjects.first { $0.usableHost != nil }
    }

    /// Le cadre de la vignette dans la fenêtre. `behindReader` : le fil, éteint
    /// sous le lecteur de réels, se rallume dans le rendu qui le referme.
    func windowFrame(for id: String, behindReader: Bool = false) -> CGRect? {
        let found = views[id]?.allObjects.first { $0.window != nil && $0.host(evenDimmed: behindReader) != nil }
        return found.map { $0.convert($0.bounds, to: nil) }
    }
}

/// Le repère d'une vignette : aucun dessin, aucun toucher.
final class MediaZoomAnchorView: UIView {
    nonisolated deinit {}
    private(set) var zoomID: String?
    private(set) var space: Namespace.ID?
    var cornerRadius: CGFloat = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        backgroundColor = .clear
    }

    required init?(coder: NSCoder) { nil }

    func carry(_ id: String?, in space: Namespace.ID? = nil) {
        self.space = space
        guard id != zoomID else { return }
        if let zoomID { MediaZoomAnchors.shared.withdraw(self, from: zoomID) }
        zoomID = id
        if let id { MediaZoomAnchors.shared.enroll(self, as: id) }
    }

    /// La vue du contrôleur qui porte la vignette, si elle y est visible.
    ///
    /// Un plein écran retire de la fenêtre l'écran qu'il recouvre : `window` ne
    /// dit donc rien pendant l'ouverture. Une cellule rangée dans la réserve de
    /// recyclage, elle, n'atteint plus aucun contrôleur.
    var usableHost: UIView? { host(evenDimmed: false) }

    /// Le fil retenu sous un autre écran garde ses cartes, à opacité nulle.
    func host(evenDimmed: Bool) -> UIView? {
        var host: UIView?
        var current: UIView? = self
        while let view = current {
            if view.isHidden || !evenDimmed && view.alpha < 0.01 { return nil }
            if view.next is UIViewController { host = view }
            current = view.superview
        }
        guard let host, MediaZoomLaw.isUsable(frame: convert(bounds, to: host), in: host.bounds) else { return nil }
        return host
    }
}

private struct MediaZoomAnchorProbe: UIViewRepresentable {
    let id: String?
    let cornerRadius: CGFloat
    let space: Namespace.ID?

    func makeUIView(context: Context) -> MediaZoomAnchorView {
        let view = MediaZoomAnchorView()
        update(view)
        return view
    }

    func updateUIView(_ view: MediaZoomAnchorView, context: Context) { update(view) }

    static func dismantleUIView(_ view: MediaZoomAnchorView, coordinator: ()) { view.carry(nil) }

    private func update(_ view: MediaZoomAnchorView) {
        view.cornerRadius = cornerRadius
        view.carry(id, in: space)
    }
}

/// Une vignette que l'écran de la conversation (ou la racine) sait retrouver.
struct MediaZoomAnchor: ViewModifier {
    let id: String?
    var cornerRadius: CGFloat = 0
    /// Où cette vignette est une source du zoom ; `nil` : elle vit dans une cellule, sa doublure en tient lieu.
    var space: Namespace.ID?

    func body(content: Content) -> some View {
        content.background {
            MediaZoomAnchorProbe(id: id, cornerRadius: cornerRadius, space: space)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }
}

/// Le repère de l'écran qui présente : le cadre d'une vignette s'y exprime.
@MainActor
final class MediaZoomStandInProbe {
    nonisolated deinit {}
    weak var view: UIView?

    func spot(for id: String) -> (frame: CGRect, cornerRadius: CGFloat)? {
        guard let view, let anchor = MediaZoomAnchors.shared.view(for: id),
              root(of: view) === root(of: anchor) else { return nil }
        return (view.convert(anchor.bounds, from: anchor), anchor.cornerRadius)
    }

    private func root(of view: UIView) -> UIView {
        var top = view
        while let parent = top.superview { top = parent }
        return top
    }
}

private struct MediaZoomStandInGround: UIViewRepresentable {
    let probe: MediaZoomStandInProbe

    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.isUserInteractionEnabled = false
        probe.view = view
        return view
    }

    func updateUIView(_ view: UIView, context: Context) { probe.view = view }
}

/// **La doublure de la vignette**, dans le graphe de l'écran qui présente :
/// invisible, posée exactement sur elle, c'est elle que le zoom prend pour
/// source. Elle suit la pièce montrée pendant qu'on feuillette.
struct MediaZoomStandIn: View {
    static let sourceID = "zoom:stand-in"

    let opening: String?
    /// Relit le cadre de la vignette au moment de se refermer.
    let isOpen: Bool
    @ObservedObject var focus: MediaZoomFocus
    let namespace: Namespace.ID
    @State private var probe = MediaZoomStandInProbe()

    var body: some View {
        ZStack(alignment: .topLeading) {
            MediaZoomStandInGround(probe: probe)
            if let opening, let spot = probe.spot(for: focus.closing(opening: opening)) {
                Color.black.opacity(0.001)
                    .frame(width: spot.frame.width, height: spot.frame.height)
                    .zoomTransitionSource(id: Self.sourceID, in: namespace, cornerRadius: spot.cornerRadius)
                    .position(x: spot.frame.midX, y: spot.frame.midY)
            }
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

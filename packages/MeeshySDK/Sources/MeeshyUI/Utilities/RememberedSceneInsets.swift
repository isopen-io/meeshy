import SwiftUI
import UIKit

/// Les marges qu'une racine publiante a mesurées, hors de `body` (#12470), retenues PAR FENÊTRE (#16479). C'est le repli
/// des écrans qui ne reçoivent pas `\.sceneSafeAreaInsets` — `fullScreenCover`, présentés dans la fenêtre de leur hôte,
/// donc à ses marges. Un seul statique global servait la DERNIÈRE fenêtre mesurée : sur iPad avec une fenêtre détachée,
/// un plein écran ouvert depuis l'une prenait les marges de l'autre. Le repli sert désormais la fenêtre où l'on agit —
/// la fenêtre clé, celle de la scène active quand deux scènes en tiennent une — et `last` seulement quand aucune
/// fenêtre retenue n'est clé (transition, arrière-plan).
public enum RememberedSceneInsets {
    private struct Entry {
        weak var window: UIWindow?
        let insets: EdgeInsets
    }

    private static var entries: [ObjectIdentifier: Entry] = [:]

    /// La dernière mesure, toutes fenêtres confondues : le repli du repli.
    public internal(set) static var last: EdgeInsets?

    /// Les marges retenues de la fenêtre où l'on agit, sinon la dernière mesure.
    public static var current: EdgeInsets? {
        let living = entries.values.filter { $0.window != nil }
        let acting = elect(living,
                           isKey: { $0.window?.isKeyWindow == true },
                           isActive: { $0.window?.windowScene?.activationState == .foregroundActive })
        return acting?.insets ?? last
    }

    /// Les marges retenues pour CETTE fenêtre, `nil` si sa racine ne les a pas encore mesurées.
    public static func insets(of window: UIWindow) -> EdgeInsets? {
        entries[ObjectIdentifier(window)].flatMap { $0.window === window ? $0.insets : nil }
    }

    static func remember(_ insets: EdgeInsets, in window: UIWindow?) {
        if last != insets { last = insets }
        entries = entries.filter { $0.value.window != nil }
        guard let window else { return }
        entries[ObjectIdentifier(window)] = Entry(window: window, insets: insets)
    }

    /// La fenêtre clé de la scène active, sinon la seule fenêtre clé, sinon aucune : le repli décide.
    static func elect<E>(_ entries: [E], isKey: (E) -> Bool, isActive: (E) -> Bool) -> E? {
        entries.first { isKey($0) && isActive($0) } ?? entries.first(where: isKey)
    }
}

/// Le lien entre une racine publiante et sa fenêtre : la mesure peut précéder l'attachement, l'attachement peut suivre
/// un changement de fenêtre — chacun des deux retient la dernière paire connue. Sa libération ne saute pas sur l'acteur
/// principal (`nonisolated deinit`) : elle survient au démontage de la vue UIKit qui le porte.
final class SceneInsetsAnchor {
    nonisolated deinit {}
    private weak var window: UIWindow?
    private var insets: EdgeInsets?

    func remember(_ measured: EdgeInsets) {
        insets = measured
        RememberedSceneInsets.remember(measured, in: window)
    }

    func attach(to newWindow: UIWindow?) {
        guard window !== newWindow else { return }
        window = newWindow
        guard let insets, let newWindow else { return }
        RememberedSceneInsets.remember(insets, in: newWindow)
    }
}

/// Une vue UIKit vide qui apprend sa fenêtre par `didMoveToWindow` — hors de `body`, sans lire aucune marge.
struct SceneWindowAnchorView: UIViewRepresentable {
    let anchor: SceneInsetsAnchor

    func makeUIView(context: Context) -> AnchorView {
        let view = AnchorView()
        view.anchor = anchor
        view.isUserInteractionEnabled = false
        return view
    }

    func updateUIView(_ uiView: AnchorView, context: Context) {
        uiView.anchor = anchor
    }

    final class AnchorView: UIView {
        var anchor: SceneInsetsAnchor?

        // MeeshyUI compile sous isolation MainActor par défaut : la deinit synthétisée y est ISOLÉE et tue
        // xctest au démontage (iOS 18.4+/26, Swift #85663). Garde : MeeshyUIDeinitSourceGuardTests + passe binaire.
        nonisolated deinit {}

        override func didMoveToWindow() {
            super.didMoveToWindow()
            anchor?.attach(to: window)
        }
    }
}

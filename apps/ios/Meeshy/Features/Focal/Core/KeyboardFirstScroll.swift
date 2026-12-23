import UIKit

/// **Le clavier ne part que sur un LANCÉ FORT vers le bas** (#26167, directive
/// porteur 2026-12-23, qui remplace celle du 2026-09-26) — « le scroll vers le
/// bas ne cache pas le clavier par défaut ; il se cache UNIQUEMENT avec une
/// forte accélération ».
///
/// Deux lois pures, miroir de `apps/web/src/lib/view/keyboard-first.ts` et de
/// `KeyboardFirstScroll.kt` :
///
/// - `dismissesKeyboard` — clavier ouvert et doigt lâché vers les messages
///   ANCIENS à `strongFlick` ou plus ⇒ le clavier se ferme. Lent, normal ou vers
///   les récents, il reste.
/// - `chromeMayCollapse` — un geste COMMENCÉ clavier ouvert ne replie RIEN
///   d'autre (en-tête, composeur), même une fois le clavier parti.
nonisolated enum KeyboardFirstScroll {

    /// Points par seconde au lâcher. Le même sur les trois clients.
    static let strongFlick: CGFloat = 2_500

    static func dismissesKeyboard(keyboardOpen: Bool, velocityTowardOlder: CGFloat) -> Bool {
        keyboardOpen && velocityTowardOlder >= strongFlick
    }

    static func chromeMayCollapse(keyboardOpenAtGestureStart: Bool, keyboardOpen: Bool) -> Bool {
        !keyboardOpenAtGestureStart && !keyboardOpen
    }
}

/// L'état que les deux lois lisent, tenu pour le fil : le clavier est-il levé
/// (notifications système), et l'était-il au DÉBUT du geste.
///
/// Le fil est INVERSÉ (`MessageListViewController`, `transform` y = −1) : un
/// doigt qui tire vers les messages anciens fait CROÎTRE `contentOffset.y`.
///
/// Le mécanisme système est coupé (`keyboardDismissMode = .none`) : un doigt qui
/// atteint le clavier ne l'emmène pas. Cette porte est la seule à le fermer.
final class KeyboardFirstScrollGate: NSObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free au démontage hors d'une tâche.
    // Garde : MainActorDeinitSourceGuardTests.
    nonisolated deinit {}

    private(set) var isKeyboardVisible = false
    /// Le panneau d'ajout du (+) occupe la place du clavier : il part comme
    /// lui (barre-de-saisie-vue-finale, décision 15).
    private(set) var isAddPanelOpen = false
    private var keyboardOpenAtGestureStart = false
    private let dismissKeyboard: () -> Void
    private let closeAddPanel: () -> Void

    init(
        notificationCenter: NotificationCenter = .default,
        dismissKeyboard: @escaping () -> Void = {
            UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        },
        closeAddPanel: @escaping () -> Void = { ComposerAddPanelPresence.requestClose() }
    ) {
        self.dismissKeyboard = dismissKeyboard
        self.closeAddPanel = closeAddPanel
        super.init()
        notificationCenter.addObserver(self, selector: #selector(keyboardWillShow), name: UIResponder.keyboardWillShowNotification, object: nil)
        notificationCenter.addObserver(self, selector: #selector(keyboardWillHide), name: UIResponder.keyboardWillHideNotification, object: nil)
        notificationCenter.addObserver(self, selector: #selector(addPanelDidChange(_:)), name: ComposerAddPanelPresence.didChange, object: nil)
    }

    @objc private func keyboardWillShow() { isKeyboardVisible = true }
    @objc private func keyboardWillHide() { isKeyboardVisible = false }
    @objc private func addPanelDidChange(_ note: Notification) {
        isAddPanelOpen = note.userInfo?[ComposerAddPanelPresence.isOpenKey] as? Bool ?? false
    }

    /// Ce qui occupe le bas de l'écran : le clavier ou le panneau du (+).
    private var bottomSurfaceOpen: Bool { isKeyboardVisible || isAddPanelOpen }

    /// Le doigt se pose sur le fil (`scrollViewWillBeginDragging`).
    func gestureBegan() {
        keyboardOpenAtGestureStart = bottomSurfaceOpen
    }

    /// Le doigt se lève (`scrollViewWillEndDragging`). La vitesse d'UIKit est en points par MILLISECONDE ; sur le fil
    /// inversé, vers les anciens est positif.
    func gestureEnded(velocityY: CGFloat) {
        guard KeyboardFirstScroll.dismissesKeyboard(keyboardOpen: bottomSurfaceOpen, velocityTowardOlder: velocityY * 1_000) else { return }
        if isKeyboardVisible {
            isKeyboardVisible = false
            dismissKeyboard()
        }
        if isAddPanelOpen {
            isAddPanelOpen = false
            closeAddPanel()
        }
    }

    /// Le chrome peut-il se replier pour ce geste ?
    var chromeMayCollapse: Bool {
        KeyboardFirstScroll.chromeMayCollapse(
            keyboardOpenAtGestureStart: keyboardOpenAtGestureStart,
            keyboardOpen: bottomSurfaceOpen
        )
    }
}

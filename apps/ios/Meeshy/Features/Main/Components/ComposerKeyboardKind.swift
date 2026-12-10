import SwiftUI
import UIKit

/// **Le clavier que le champ présente, du point de vue de l'envoi** (#23151).
///
/// La touche Retour envoie (retour porteur 10) — mais seul un clavier à lettres
/// la porte. Le clavier emoji et la dictée n'en ont pas : sans bouton Envoyer,
/// le texte resterait bloqué dans le champ jusqu'au retour au clavier à lettres.
/// Un mode illisible (clavier matériel, clavier tiers sans langue déclarée)
/// garde sa touche Retour : c'est le cas le plus sûr à supposer.
nonisolated enum ComposerKeyboardKind: Equatable, Sendable {
    case hidden
    case alphabetic
    case withoutReturnKey

    /// Les modes d'entrée d'iOS qui n'ont pas de touche Retour
    /// (`UITextInputMode.primaryLanguage`).
    static let modesWithoutReturnKey: Set<String> = ["emoji", "dictation"]

    static func of(fieldFocused: Bool, primaryLanguage: String?) -> Self {
        guard fieldFocused else { return .hidden }
        guard let primaryLanguage, modesWithoutReturnKey.contains(primaryLanguage) else { return .alphabetic }
        return .withoutReturnKey
    }

    var hasReturnKey: Bool { self == .alphabetic }
}

/// **La vue de texte que SwiftUI monte pour un `TextField`**, retrouvée depuis
/// une sonde posée en `background` du champ : parmi les descendantes des
/// ancêtres proches, celle dont le cadre recouvre le plus la sonde.
enum ComposerFieldTextViewLocator {
    static func locate(from probe: UIView) -> UITextView? {
        guard let window = probe.window else { return nil }
        let probeFrame = probe.convert(probe.bounds, to: window)
        let overlap: (UITextView) -> CGFloat = { textView in
            let shared = textView.convert(textView.bounds, to: window).intersection(probeFrame)
            return shared.isNull ? 0 : shared.width * shared.height
        }
        var ancestor: UIView? = probe.superview
        for _ in 0..<8 {
            guard let current = ancestor else { return nil }
            if let best = textViews(in: current).filter({ overlap($0) > 0 }).max(by: { overlap($0) < overlap($1) }) {
                return best
            }
            ancestor = current.superview
        }
        return nil
    }

    private static func textViews(in root: UIView) -> [UITextView] {
        root.subviews.flatMap { child -> [UITextView] in
            if let textView = child as? UITextView { return [textView] }
            return textViews(in: child)
        }
    }
}

/// **Le mode d'entrée du champ** (#23151) : rapporte la langue du clavier
/// présenté (`"emoji"`, `"dictation"`, `"fr-FR"`…) à chaque changement de
/// clavier et à chaque prise de focus. Posé en `background` du champ.
struct ComposerInputModeReader: UIViewRepresentable {
    let onChange: (String?) -> Void

    func makeUIView(context: Context) -> ProbeView {
        let probe = ProbeView()
        probe.isUserInteractionEnabled = false
        probe.onChange = onChange
        return probe
    }

    func updateUIView(_ uiView: ProbeView, context: Context) {
        uiView.onChange = onChange
    }

    final class ProbeView: UIView {
        var onChange: (String?) -> Void = { _ in }
        private weak var textView: UITextView?
        private var observers: [NSObjectProtocol] = []

        nonisolated deinit {}

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil else { return stopObserving() }
            Task { @MainActor [weak self] in self?.install() }
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            if textView == nil { install() }
        }

        private func install() {
            guard textView == nil, let found = ComposerFieldTextViewLocator.locate(from: self) else { return }
            textView = found
            let center = NotificationCenter.default
            observers = [
                center.addObserver(forName: UITextInputMode.currentInputModeDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
                    MainActor.assumeIsolated { self?.report() }
                },
                center.addObserver(forName: UITextView.textDidBeginEditingNotification, object: found, queue: .main) { [weak self] _ in
                    MainActor.assumeIsolated { self?.report() }
                },
            ]
            report()
        }

        private func report() {
            guard let textView, textView.isFirstResponder else { return }
            onChange(textView.textInputMode?.primaryLanguage)
        }

        private func stopObserving() {
            observers.forEach(NotificationCenter.default.removeObserver)
            observers = []
            textView = nil
        }
    }
}

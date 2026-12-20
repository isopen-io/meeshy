import SwiftUI
import UIKit
import MeeshySDK

/// **Le menu horizontal de la sélection du champ du composer** (#25020).
///
/// Deux demandes du porteur, tenues ensemble :
/// - le menu s'ouvre SOUS la sélection, jamais au-dessus : posé en haut, il
///   masquait des éléments de la vue (`UIEditMenuConfiguration.preferredArrowDirection
///   = .up` : la flèche regarde vers le haut, donc le menu est dessous) ;
/// - Gras · Italique · Souligné · Barré y sont des entrées, à la suite de
///   Copier / Coller, sur iOS 16+ — la barre de format (#7849) ne lit la
///   sélection qu'à partir d'iOS 18.
///
/// Le système ne laisse pas choisir le côté du menu d'une vue de texte : le
/// délégué que SwiftUI y monte ne peut qu'en changer le CONTENU. Ce fichier
/// laisse donc le système DÉCLARER qu'il veut un menu (`editMenuForTextIn`),
/// rend `nil` pour que le sien ne paraisse pas, et présente à sa place le menu
/// du même contenu — ses actions suggérées plus les quatre emphases — par sa
/// propre interaction, côté bas. Une sélection vide (le curseur) garde le
/// menu du système.

/// La loi pure : ce que devient le texte quand une emphase est posée sur une
/// sélection de la vue de texte (positions UTF-16) — les marqueurs sont ceux
/// de `ComposerTextFormat`, donc ceux de la barre de format et du web.
nonisolated enum ComposerSelectionMenuLaw {

    /// Dans l'ordre où le menu les offre.
    static let styles: [ComposerTextFormat.Style] = ComposerTextFormat.Style.allCases

    /// Un champ dont le délégué est celui de Meeshy (texte de story, éditeur riche) gère son propre menu et ses
    /// propres styles : le relais n'y touche pas, pas plus qu'à un champ en lecture seule ou à texte attribué.
    static func accepts(isEditable: Bool, editsAttributes: Bool, delegateClassName: String?) -> Bool {
        isEditable && !editsAttributes && !(delegateClassName ?? "").contains("Meeshy")
    }

    /// `nil` si la sélection est vide ou ne désigne pas ce texte.
    static func applying(_ style: ComposerTextFormat.Style,
                         to text: String,
                         selection: NSRange) -> (text: String, selection: NSRange)? {
        guard selection.length > 0, let range = Range(selection, in: text) else { return nil }
        let start = text.distance(from: text.startIndex, to: range.lowerBound)
        let end = text.distance(from: text.startIndex, to: range.upperBound)
        let result = ComposerTextFormat.toggle(text: text, start: start, end: end, style: style)
        let next = result.text
        let lower = next.index(next.startIndex, offsetBy: result.start, limitedBy: next.endIndex) ?? next.endIndex
        let upper = next.index(next.startIndex, offsetBy: result.end, limitedBy: next.endIndex) ?? next.endIndex
        return (next, NSRange(lower..<upper, in: next))
    }
}

extension ComposerTextFormat.Style {

    var menuTitle: String {
        switch self {
        case .bold: return String(localized: "composer.format.bold", defaultValue: "Gras", bundle: .main)
        case .italic: return String(localized: "composer.format.italic", defaultValue: "Italique", bundle: .main)
        case .underline: return String(localized: "composer.format.underline", defaultValue: "Souligné", bundle: .main)
        case .strikethrough: return String(localized: "composer.format.strikethrough", defaultValue: "Barré", bundle: .main)
        }
    }

    var menuSymbol: String {
        switch self {
        case .bold: return "bold"
        case .italic: return "italic"
        case .underline: return "underline"
        case .strikethrough: return "strikethrough"
        }
    }
}

/// Posé en `background` du champ : retrouve sa vue de texte et y installe le
/// relais du menu. Sans vue trouvée, rien n'est installé et le menu reste celui
/// du système.
struct ComposerSelectionMenu: UIViewRepresentable {

    func makeUIView(context: Context) -> ProbeView {
        let probe = ProbeView()
        probe.isUserInteractionEnabled = false
        return probe
    }

    func updateUIView(_ uiView: ProbeView, context: Context) {}

    final class ProbeView: UIView {
        private var installed = false
        nonisolated deinit {}

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil else { return }
            Task { [weak self] in self?.install() }
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            if !installed { install() }
        }

        private func install() {
            guard !installed, let textView = ComposerFieldTextViewLocator.locate(from: self) else { return }
            installed = true
            ComposerSelectionMenuRelay.attach(to: textView, offersEmphasis: true)
        }
    }
}

/// Se glisse entre la vue de texte et le délégué de SwiftUI : tout ce qu'il ne
/// traite pas lui est transmis tel quel.
final class ComposerSelectionMenuRelay: NSObject, UITextViewDelegate, UIEditMenuInteractionDelegate {

    private weak var textView: UITextView?
    /// Gras · Italique · Souligné · Barré : seulement là où le texte se rend en markdown (le champ du composer).
    private var offersEmphasis = false
    private lazy var interaction = UIEditMenuInteraction(delegate: self)
    private var suggested: [UIMenuElement] = []
    private var targetRect: CGRect = .zero
    private var isPresenting = false

    private static var associationKey: UInt8 = 0
    /// Le délégué d'origine se lit hors de l'acteur principal (`responds(to:)`, `forwardingTarget(for:)`) : il vit
    /// dans une boîte à référence faible posée en objet associé, dont la lecture est atomique.
    nonisolated private static let originalKey = Selector(("composerSelectionMenuOriginalDelegate"))

    /// Pose le relais sur la vue de texte, une seule fois ; un second appel ne fait que mettre les emphases à jour.
    @discardableResult
    static func attach(to textView: UITextView, offersEmphasis: Bool) -> ComposerSelectionMenuRelay? {
        if let existing = objc_getAssociatedObject(textView, &associationKey) as? ComposerSelectionMenuRelay {
            existing.offersEmphasis = existing.offersEmphasis || offersEmphasis
            return existing
        }
        guard ComposerSelectionMenuLaw.accepts(isEditable: textView.isEditable,
                                               editsAttributes: textView.allowsEditingTextAttributes,
                                               delegateClassName: textView.delegate.map { NSStringFromClass(type(of: $0)) }) || offersEmphasis
        else { return nil }
        let relay = ComposerSelectionMenuRelay(textView: textView)
        relay.offersEmphasis = offersEmphasis
        objc_setAssociatedObject(textView, &associationKey, relay, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        return relay
    }

    private init(textView: UITextView) {
        self.textView = textView
        let existing = textView.delegate
        super.init()
        objc_setAssociatedObject(self, unsafeBitCast(Self.originalKey, to: UnsafeRawPointer.self),
                                 OriginalDelegateBox(existing is ComposerSelectionMenuRelay ? nil : existing),
                                 .OBJC_ASSOCIATION_RETAIN)
        textView.addInteraction(interaction)
        textView.delegate = self
    }

    nonisolated deinit {}

    // MARK: - Transmission au délégué d'origine

    nonisolated private var original: NSObjectProtocol? {
        let box = objc_getAssociatedObject(self, unsafeBitCast(Self.originalKey, to: UnsafeRawPointer.self))
        return (box as? OriginalDelegateBox)?.delegate
    }

    nonisolated override func responds(to aSelector: Selector!) -> Bool {
        super.responds(to: aSelector) || (original?.responds(to: aSelector) ?? false)
    }

    nonisolated override func forwardingTarget(for aSelector: Selector!) -> Any? {
        if let original, original.responds(to: aSelector) { return original }
        return super.forwardingTarget(for: aSelector)
    }

    // MARK: - Le menu

    func textView(_ textView: UITextView,
                  editMenuForTextIn range: NSRange,
                  suggestedActions: [UIMenuElement]) -> UIMenu? {
        guard range.length > 0 else { return UIMenu(children: suggestedActions) }
        guard !isPresenting else { return nil }
        suggested = suggestedActions
        Task { [weak self] in self?.present() }
        return nil
    }

    private func present() {
        guard !isPresenting, let textView, let range = textView.selectedTextRange, !range.isEmpty else { return }
        let rects = textView.selectionRects(for: range).map(\.rect).filter { !$0.isEmpty }
        guard let first = rects.first else { return }
        targetRect = rects.dropFirst().reduce(first) { $0.union($1) }
        isPresenting = true
        let configuration = UIEditMenuConfiguration(identifier: nil, sourcePoint: CGPoint(x: targetRect.midX, y: targetRect.maxY))
        configuration.preferredArrowDirection = .up
        interaction.presentEditMenu(with: configuration)
    }

    func editMenuInteraction(_ interaction: UIEditMenuInteraction,
                             menuFor configuration: UIEditMenuConfiguration,
                             suggestedActions: [UIMenuElement]) -> UIMenu? {
        guard offersEmphasis else { return UIMenu(children: suggested) }
        let emphases = ComposerSelectionMenuLaw.styles.map { style in
            UIAction(title: style.menuTitle, image: UIImage(systemName: style.menuSymbol)) { [weak self] _ in
                self?.apply(style)
            }
        }
        return UIMenu(children: suggested + [UIMenu(options: .displayInline, children: emphases)])
    }

    func editMenuInteraction(_ interaction: UIEditMenuInteraction,
                             targetRectFor configuration: UIEditMenuConfiguration) -> CGRect {
        targetRect
    }

    func editMenuInteraction(_ interaction: UIEditMenuInteraction,
                             willDismissMenuFor configuration: UIEditMenuConfiguration,
                             animator: UIEditMenuInteractionAnimating) {
        isPresenting = false
    }

    /// Le texte lié suit : le délégué de SwiftUI est prévenu comme pour une frappe.
    private func apply(_ style: ComposerTextFormat.Style) {
        guard let textView,
              let result = ComposerSelectionMenuLaw.applying(style, to: textView.text ?? "", selection: textView.selectedRange)
        else { return }
        textView.text = result.text
        textView.selectedRange = result.selection
        textView.delegate?.textViewDidChange?(textView)
        textView.delegate?.textViewDidChangeSelection?(textView)
    }
}

/// **Le menu sous la sélection vaut pour TOUT champ de texte de l'app** : le relais se pose au moment où un champ
/// prend le focus, sans que chaque écran ait à le déclarer. Les emphases, elles, restent celles du composer.
enum ComposerSelectionMenuInstaller {
    private static var observer: NSObjectProtocol?

    static func start() {
        guard observer == nil else { return }
        observer = NotificationCenter.default.addObserver(forName: UITextView.textDidBeginEditingNotification, object: nil, queue: .main) { note in
            guard let textView = note.object as? UITextView else { return }
            MainActor.assumeIsolated {
                ComposerSelectionMenuRelay.attach(to: textView, offersEmphasis: false)
            }
        }
    }
}

/// Le délégué que SwiftUI avait posé sur le champ, gardé faiblement : le relais lui transmet ce qu'il ne traite pas.
nonisolated final class OriginalDelegateBox: NSObject {
    weak var delegate: NSObjectProtocol?

    init(_ delegate: NSObjectProtocol?) {
        self.delegate = delegate
    }
}

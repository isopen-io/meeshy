import SwiftUI
import UIKit
import MeeshySDK

/// **Le menu de la sélection du champ du composer EST celui du système** (#25020, #25078).
///
/// Couper, Copier, Coller, Rechercher, Traduire, Partager, les outils
/// d'écriture : tout reste au système, à l'emplacement qu'il choisit (au-dessus
/// de la sélection, en dessous quand la place manque — UIKit n'offre aucun
/// moyen public de fixer ce côté pour une vue de texte). Le seul ajout passe par
/// le crochet documenté, `textView(_:editMenuForTextIn:suggestedActions:)` :
/// un sous-menu « Mise en forme » (Gras · Italique · Souligné · Barré), posé
/// juste après Couper / Copier / Coller, comme le « BIU » d'une vue de texte riche.
///
/// **Sous iOS 26, UIKit pose la question par la forme À PLAGES**,
/// `textView(_:editMenuForTextInRanges:suggestedActions:)` (#25145). Le relais
/// transmet à SwiftUI ce qu'il ne traite pas : s'il ne répondait qu'à la forme
/// à plage unique et que SwiftUI répondait à l'autre, « Mise en forme »
/// n'apparaissait jamais. Il répond donc aux deux.
///
/// **Ce qu'il ne faut pas refaire** : rendre `nil` depuis ce crochet ne retire
/// pas le menu système — `nil` EST « le menu standard » (WWDC22, *Adopt
/// desktop-class editing interactions*). Le premier relais le croyait, présentait
/// un second menu par sa propre `UIEditMenuInteraction` et relançait les
/// commandes privées du système (Rechercher…) depuis une interaction qui n'était
/// pas la leur : le champ se figeait (#25078).

/// La loi pure : ce que devient le texte quand une emphase est posée sur une
/// sélection de la vue de texte (positions UTF-16) — les marqueurs sont ceux
/// de `ComposerTextFormat`, donc ceux de la barre de format et du web.
nonisolated enum ComposerSelectionMenuLaw {

    /// Dans l'ordre où le menu les offre.
    static let styles: [ComposerTextFormat.Style] = ComposerTextFormat.Style.allCases

    /// L'index où le sous-menu « Mise en forme » s'insère : juste après le groupe Couper / Copier / Coller,
    /// sinon en fin de menu.
    static func formatInsertionIndex(groupIdentifiers: [String?], after anchor: String) -> Int {
        groupIdentifiers.firstIndex(of: anchor).map { $0 + 1 } ?? groupIdentifiers.count
    }

    /// « Mise en forme » ne s'offre que sur du texte sélectionné : le curseur seul garde le menu du système tel quel.
    /// Sous iOS 26, la question arrive avec PLUSIEURS plages (`editMenuForTextInRanges`, #25145).
    static func offersFormat(for ranges: [NSRange]) -> Bool {
        ranges.contains { $0.length > 0 }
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
/// du système, sans « Mise en forme ».
struct ComposerSelectionMenu: UIViewRepresentable {

    func makeUIView(context: Context) -> ProbeView {
        let probe = ProbeView()
        probe.isUserInteractionEnabled = false
        return probe
    }

    func updateUIView(_ uiView: ProbeView, context: Context) {}

    /// Le relais se repose à chaque mise en page : si SwiftUI a remis son propre délégué sur la vue de texte, le
    /// menu perdait « Mise en forme » sans que rien ne le dise (#25145).
    final class ProbeView: UIView {
        private weak var textView: UITextView?
        nonisolated deinit {}

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil else { return }
            Task { [weak self] in self?.install() }
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            install()
        }

        private func install() {
            guard let found = textView ?? ComposerFieldTextViewLocator.locate(from: self) else { return }
            textView = found
            ComposerSelectionMenuRelay.attach(to: found)
        }
    }
}

/// Se glisse entre la vue de texte et le délégué de SwiftUI : il ne traite qu'une
/// question — « quel menu pour cette sélection ? » — et transmet tout le reste
/// tel quel. Le menu rendu est celui que le délégué d'origine aurait rendu (ou
/// celui que le système suggère), plus « Mise en forme ».
final class ComposerSelectionMenuRelay: NSObject, UITextViewDelegate {

    private weak var textView: UITextView?

    private static var associationKey: UInt8 = 0
    /// Le délégué d'origine se lit hors de l'acteur principal (`responds(to:)`, `forwardingTarget(for:)`) : il vit
    /// dans une boîte à référence faible posée en objet associé, dont la lecture est atomique.
    nonisolated private static let originalKey = Selector(("composerSelectionMenuOriginalDelegate"))

    /// Pose le relais sur la vue de texte — un seul par vue — et le remet en place si un autre délégué l'a
    /// remplacé depuis.
    static func attach(to textView: UITextView) {
        if let relay = objc_getAssociatedObject(textView, &associationKey) as? ComposerSelectionMenuRelay {
            return relay.interpose()
        }
        let relay = ComposerSelectionMenuRelay(textView: textView)
        objc_setAssociatedObject(textView, &associationKey, relay, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
    }

    private init(textView: UITextView) {
        self.textView = textView
        super.init()
        interpose()
    }

    /// Le délégué en place devient celui à qui l'on transmet, et le relais prend sa place. Sans effet si le relais
    /// est déjà le délégué.
    private func interpose() {
        guard let textView, textView.delegate !== self else { return }
        let existing = textView.delegate
        objc_setAssociatedObject(self, unsafeBitCast(Self.originalKey, to: UnsafeRawPointer.self),
                                 OriginalDelegateBox(existing is ComposerSelectionMenuRelay ? nil : existing),
                                 .OBJC_ASSOCIATION_RETAIN)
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

    /// Le menu du système, enrichi — jamais remplacé, jamais doublé : sans sélection (le curseur seul), il est
    /// rendu tel quel.
    func textView(_ textView: UITextView,
                  editMenuForTextIn range: NSRange,
                  suggestedActions: [UIMenuElement]) -> UIMenu? {
        let base = (original as? UITextViewDelegate)?.textView?(textView, editMenuForTextIn: range, suggestedActions: suggestedActions)
        return enriched(base, suggestedActions: suggestedActions, ranges: [range])
    }

    /// La forme d'iOS 26 (#25145). Le délégué d'origine est consulté par la même forme s'il y répond, sinon par
    /// la forme à plage unique, sur la première plage.
    @available(iOS 26.0, *)
    func textView(_ textView: UITextView,
                  editMenuForTextInRanges ranges: [NSValue],
                  suggestedActions: [UIMenuElement]) -> UIMenu? {
        let delegate = original as? UITextViewDelegate
        let plain = ranges.map(\.rangeValue)
        let base = delegate?.textView?(textView, editMenuForTextInRanges: ranges, suggestedActions: suggestedActions)
            ?? plain.first.flatMap { delegate?.textView?(textView, editMenuForTextIn: $0, suggestedActions: suggestedActions) }
        return enriched(base, suggestedActions: suggestedActions, ranges: plain)
    }

    private func enriched(_ base: UIMenu?, suggestedActions: [UIMenuElement], ranges: [NSRange]) -> UIMenu? {
        guard ComposerSelectionMenuLaw.offersFormat(for: ranges) else { return base }
        var children = base?.children ?? suggestedActions
        let index = ComposerSelectionMenuLaw.formatInsertionIndex(groupIdentifiers: children.map { ($0 as? UIMenu)?.identifier.rawValue },
                                                                  after: UIMenu.Identifier.standardEdit.rawValue)
        children.insert(formatMenu, at: index)
        return UIMenu(children: children)
    }

    private var formatMenu: UIMenu {
        let emphases = ComposerSelectionMenuLaw.styles.map { style in
            UIAction(title: style.menuTitle, image: UIImage(systemName: style.menuSymbol)) { [weak self] _ in
                self?.apply(style)
            }
        }
        return UIMenu(title: String(localized: "composer.format.bar", defaultValue: "Mise en forme", bundle: .main),
                      image: UIImage(systemName: "textformat"),
                      children: emphases)
    }

    /// Une frappe comme une autre : le remplacement passe par `UITextInput`, donc il s'annule (⌘Z, secouer) et
    /// prévient le délégué de SwiftUI, qui fait suivre le texte lié.
    private func apply(_ style: ComposerTextFormat.Style) {
        guard let textView,
              let result = ComposerSelectionMenuLaw.applying(style, to: textView.text ?? "", selection: textView.selectedRange),
              let whole = textView.textRange(from: textView.beginningOfDocument, to: textView.endOfDocument)
        else { return }
        textView.replace(whole, withText: result.text)
        textView.selectedRange = result.selection
        textView.delegate?.textViewDidChangeSelection?(textView)
    }
}

/// Le délégué que SwiftUI avait posé sur le champ, gardé faiblement : le relais lui transmet ce qu'il ne traite pas.
nonisolated final class OriginalDelegateBox: NSObject {
    weak var delegate: NSObjectProtocol?

    init(_ delegate: NSObjectProtocol?) {
        self.delegate = delegate
    }
}

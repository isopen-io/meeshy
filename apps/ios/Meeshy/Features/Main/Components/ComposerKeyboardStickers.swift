import SwiftUI
import UIKit
import MeeshySDK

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

/// **Les Genmoji et stickers du clavier d'iOS 18** (#23150, `NSAdaptiveImageGlyph`), posé en `background` du
/// champ d'un hôte qui sait envoyer un sticker : le champ les accepte — c'est ce qui fait paraître Genmoji et
/// l'onglet des stickers du clavier emoji —, puis ils sortent du texte et deviennent des stickers.
struct ComposerKeyboardStickerReader: UIViewRepresentable {
    let acceptsKeyboardStickers: Bool
    let onKeyboardStickers: ([ComposerKeyboardSticker]) -> Void

    func makeUIView(context: Context) -> ProbeView {
        let probe = ProbeView()
        probe.isUserInteractionEnabled = false
        updateUIView(probe, context: context)
        return probe
    }

    func updateUIView(_ uiView: ProbeView, context: Context) {
        uiView.acceptsKeyboardStickers = acceptsKeyboardStickers
        uiView.onKeyboardStickers = onKeyboardStickers
    }

    final class ProbeView: UIView {
        var acceptsKeyboardStickers = false
        var onKeyboardStickers: ([ComposerKeyboardSticker]) -> Void = { _ in }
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
            guard acceptsKeyboardStickers, textView == nil, let found = ComposerFieldTextViewLocator.locate(from: self) else { return }
            textView = found
            if #available(iOS 18.0, *) { found.supportsAdaptiveImageGlyph = true }
            let center = NotificationCenter.default
            let onMain: (@escaping (ProbeView) -> Void) -> (Notification) -> Void = { act in
                { [weak self] _ in MainActor.assumeIsolated { if let self { act(self) } } }
            }
            observers = [
                center.addObserver(forName: UITextView.textDidChangeNotification, object: found, queue: .main, using: onMain { $0.takeKeyboardStickers() }),
            ]
        }

        /// Les glyphes sortent de la vue de texte, puis le délégué de SwiftUI est prévenu : le texte lié suit.
        private func takeKeyboardStickers() {
            guard #available(iOS 18.0, *), acceptsKeyboardStickers, let textView else { return }
            let scale = textView.traitCollection.displayScale
            let split = ComposerKeyboardStickers.split(textView.attributedText, key: .adaptiveImageGlyph) {
                ($0 as? NSAdaptiveImageGlyph).flatMap { ComposerKeyboardSticker(glyph: $0, scale: scale) }
            }
            guard !split.stickers.isEmpty else { return }
            textView.attributedText = split.remaining
            textView.delegate?.textViewDidChange?(textView)
            onKeyboardStickers(split.stickers)
        }

        private func stopObserving() {
            observers.forEach(NotificationCenter.default.removeObserver)
            observers = []
            textView = nil
        }
    }
}

/// **Les Genmoji et stickers du clavier** (#23150) : une loi pure qui les sépare du texte, et leur livraison.
enum ComposerKeyboardStickers {
    nonisolated struct Split<Sticker> {
        let remaining: NSAttributedString
        let stickers: [Sticker]
    }

    /// Sépare du texte chaque plage portée par `key`, dans l'ordre ; le texte autour reste tel quel.
    nonisolated static func split<Sticker>(_ attributed: NSAttributedString, key: NSAttributedString.Key,
                                           content: (Any) -> Sticker?) -> Split<Sticker> {
        var ranges: [NSRange] = []
        var stickers: [Sticker] = []
        attributed.enumerateAttribute(key, in: NSRange(location: 0, length: attributed.length)) { value, range, _ in
            guard let value, let data = content(value) else { return }
            ranges.append(range)
            stickers.append(data)
        }
        let remaining = NSMutableAttributedString(attributedString: attributed)
        ranges.reversed().forEach { remaining.deleteCharacters(in: $0) }
        return Split(remaining: remaining, stickers: stickers)
    }

    /// Chaque sticker entre dans « Mes stickers » sous son identité stable — renvoyé, il retrouve la même entrée —,
    /// et part en message À PART (#23156) par la porte du tiroir (`KeyboardStickerDelivery`) : PAR SA RÉFÉRENCE de
    /// bibliothèque (`UserStickerRef`, #23147) quand la destination la reçoit et l'autorise, sinon comme l'image
    /// d'hier. SI la destination l'autorise (jamais une conversation chiffrée de bout en bout), il rejoint la
    /// bibliothèque du serveur sous sa clé de source : résolu, téléversé une fois (#23150). Ce qui part est le PNG
    /// rendu du glyphe ; son HEIC reste sur l'appareil, et sa description ne voyage que comme texte de remplacement.
    static func deliver(_ stickers: [ComposerKeyboardSticker], to destination: StickerSheetDestination?) {
        guard let destination else { return }
        for sticker in stickers {
            Task { @MainActor in
                guard let item = await StickerLibraryPaste.keep(image: sticker.image, id: sticker.id) else { return }
                await KeyboardStickerDelivery.deliver(item, to: destination) { await Self.register(sticker, for: destination) }
            }
        }
    }

    /// Range le sticker dans la bibliothèque du serveur, au nom du compte actif, si la destination l'autorise À
    /// L'ENVOI ; rend sa référence, ou `nil` quand rien n'est parti.
    private static func register(_ sticker: ComposerKeyboardSticker, for destination: StickerSheetDestination) async -> UserStickerRef? {
        guard await destination.mayKeepInServerLibrary(), let png = sticker.image.pngData() else { return nil }
        return await StickerLibrarySync.register(localID: sticker.id, sourceKey: sticker.sourceKey, alt: sticker.alt,
                                                 origin: .paste, image: { StickerLibraryImage(bytes: png, mimeType: "image/png") })
    }
}

/// **Un Genmoji ou un sticker du clavier**, rendu DÉTOURÉ comme le clavier le montre, avec sa clé de source
/// (`genmoji:<contentIdentifier>`, #23150) calculée AVANT toute conversion : le même glyphe garde la même clé, donc
/// la même entrée de « Mes stickers » et le même sticker de bibliothèque, d'un envoi à l'autre.
struct ComposerKeyboardSticker {
    /// Le côté du rendu en points : la taille d'un sticker de bulle, au facteur de l'écran.
    static let side: CGFloat = 160

    let sourceKey: StickerSourceKey
    let image: UIImage
    /// La description que le système donne du glyphe (celle d'un Genmoji), ou `nil`.
    let alt: String?

    /// Le nom de fichier local : dérivé de la clé, jamais la clé elle-même — un identifiant du système n'est pas
    /// un nom de fichier.
    var id: String { sourceKey.localFileName }

    /// La clé d'un glyphe : son identifiant de contenu ; s'il sort des bornes admises, l'empreinte du rendu (son
    /// PNG, le HEIC reçu ne quittant jamais l'appareil). Le rendu n'est encodé que pour ce repli.
    nonisolated static func sourceKey(contentIdentifier: String, rendered: () -> Data?) -> StickerSourceKey? {
        StickerSourceKey.genmoji(contentIdentifier: contentIdentifier) ?? rendered().map(StickerSourceKey.bytes)
    }

    @available(iOS 18.0, *)
    init?(glyph: NSAdaptiveImageGlyph, scale: CGFloat) {
        var offset = CGPoint.zero
        var size = CGSize.zero
        guard let rendered = glyph.image(forProposedSize: CGSize(width: Self.side, height: Self.side), scaleFactor: scale,
                                         imageOffset: &offset, imageSize: &size) else { return nil }
        let image = UIImage(cgImage: rendered, scale: scale, orientation: .up)
        guard let key = Self.sourceKey(contentIdentifier: glyph.contentIdentifier, rendered: { image.pngData() }) else { return nil }
        sourceKey = key
        self.image = image
        let description = glyph.contentDescription.trimmingCharacters(in: .whitespacesAndNewlines)
        alt = description.isEmpty ? nil : description
    }
}

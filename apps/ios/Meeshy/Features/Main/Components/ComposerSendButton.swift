import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le bouton Envoyer, quand le clavier est caché** (retour porteur 26).
/// La touche Retour envoie (retour 10) — mais sans clavier, elle
/// n'existe pas : le champ qui porte du texte ou des pièces montre alors ce
/// bouton à la place du sticker suggéré (`ComposerTrailingSlot`).
struct ComposerSendButton: View {
    let tint: Color
    let isEnabled: Bool
    let action: () -> Void
    /// La cible suit l'icône aux grandes tailles de texte, jamais sous 44 pt.
    @ScaledMetric(relativeTo: .title) private var side: CGFloat = 44

    var body: some View {
        Button(action: action) {
            Image(systemName: "arrow.up.circle.fill")
                .font(MeeshyFont.relative(MeeshyIconSize.xxxl, weight: .semibold))
                .foregroundStyle(isEnabled ? tint : tint.opacity(0.4))
                .frame(width: max(44, side), height: max(44, side))
                .contentShape(Rectangle())
        }
        .buttonStyle(MeeshyGlassPressStyle())
        .disabled(!isEnabled)
        .transition(.composerTourbillon)
        .accessibilityLabel(String(localized: "composer.send.label", defaultValue: "Envoyer le message", bundle: .main))
        .accessibilityIdentifier("composer.send")
    }
}

/// **La place à droite du champ**, rendue d'après `ComposerTrailingSlot` : le
/// sticker suggéré, la coche d'une édition, ou Envoyer quand le clavier est caché.
struct ComposerTrailingActions: View {
    let items: [ComposerTrailingSlot.Item]
    let sticker: ComposerStickerSuggestion.Pick?
    let tint: Color
    let isEnabled: Bool
    let onOpenSticker: () -> Void
    let onTextStickers: (() -> Void)?
    let onSend: () -> Void

    var body: some View {
        if let sticker, items.contains(.sticker) {
            ComposerSuggestedStickerButton(pick: sticker, onOpen: onOpenSticker, onTextStickers: onTextStickers)
        }
        if items.contains(.send) {
            ComposerSendButton(tint: tint, isEnabled: isEnabled, action: onSend)
        }
        if items.contains(.saveEdit) {
            ComposerSaveEditButton(tint: tint, isEnabled: isEnabled, action: onSend)
        }
    }
}

import SwiftUI
import MeeshySDK
import MeeshyUI

/// **L'ancien bouton Envoyer** (#23151), dès que le champ a du contenu : un disque au dégradé de l'accent de la
/// conversation et l'avion en papier. Son geste est la loi `ComposerSendPress` : toucher envoie ; appui bref puis
/// glissé vertical règle la taille du texte, prévisualisée dans le champ, et lâcher envoie (#23152). L'appui long
/// immobile n'ouvre rien : il est réservé à la programmation des messages (#24574) ; les cadres à mots vivent dans
/// la feuille de l'appui long sur le sticker.
struct ComposerSendButton: View {
    let tint: Color
    let secondary: Color
    let isEnabled: Bool
    var scalesText = false
    var onScalePreview: (Int) -> Void = { _ in }
    let onSend: (Int?) -> Void

    @State private var press: ComposerSendPress?
    @State private var pressStart: Date?

    static let side: CGFloat = ComposerBarMetrics.controlSide

    var body: some View {
        disc
            .scaleEffect(press == nil ? 1 : 0.92)
            .meeshyMotion(.morph, value: press == nil)
            .contentShape(Circle())
            .gesture(DragGesture(minimumDistance: 0).onChanged(track).onEnded { _ in finish() },
                     including: isEnabled ? .all : .none)
            .accessibilityElement()
            .accessibilityAddTraits(.isButton)
            .accessibilityLabel(String(localized: "composer.send.label", defaultValue: "Envoyer le message", bundle: .main))
            .accessibilityAction { if isEnabled { onSend(nil) } }
            .modifier(ComposerSendScaleActions(isOn: scalesText && isEnabled, onSend: onSend))
            .transition(.composerTourbillon)
            .accessibilityIdentifier(MeeshyA11yID.composerSend)
    }

    private var disc: some View {
        ZStack {
            Circle()
                .fill(LinearGradient(colors: [tint, secondary], startPoint: .topLeading, endPoint: .bottomTrailing))
                .frame(width: Self.side, height: Self.side)
                .shadow(color: tint.opacity(0.4), radius: 8, x: 0, y: 4)
            Image(systemName: "paperplane.fill")
                .font(.callout.weight(.semibold))
                .foregroundStyle(Color.white)
                .rotationEffect(.degrees(45))
                .offset(x: -1, y: 1)
        }
        .opacity(isEnabled ? 1 : 0.4)
        .frame(width: Self.side, height: Self.side)
    }

    private func track(_ value: DragGesture.Value) {
        var current = press ?? ComposerSendPress(scales: scalesText)
        let start = pressStart ?? value.time
        let before = current.scalingStep
        current.move(elapsed: value.time.timeIntervalSince(start), translation: value.translation)
        press = current
        pressStart = start
        guard current.scalingStep != before else { return }
        HapticFeedback.soft()
        onScalePreview(current.scalingStep ?? 0)
    }

    private func finish() {
        let outcome = press?.end() ?? .send(step: nil)
        let wasScaling = press?.scalingStep != nil || press?.phase == .cancelled
        press = nil
        pressStart = nil
        switch outcome {
        case .send(let step): onSend(step)
        case .none: if wasScaling { onScalePreview(0) }
        }
    }
}

/// Les deux paliers au lecteur d'écran (#23152) : « Envoyer en plus grand », « Envoyer en plus petit ».
private struct ComposerSendScaleActions: ViewModifier {
    let isOn: Bool
    let onSend: (Int?) -> Void

    func body(content: Content) -> some View {
        if isOn {
            content
                .accessibilityAction(named: Text(String(localized: "composer.send.bigger", defaultValue: "Envoyer en plus grand", bundle: .main))) { onSend(2) }
                .accessibilityAction(named: Text(String(localized: "composer.send.smaller", defaultValue: "Envoyer en plus petit", bundle: .main))) { onSend(-1) }
        } else {
            content
        }
    }
}

/// **La place à droite du champ**, rendue d'après `ComposerTrailingSlot` : le
/// sticker suggéré, la coche d'une édition, ou Envoyer dès qu'il y a du contenu.
struct ComposerTrailingActions: View {
    let items: [ComposerTrailingSlot.Item]
    /// Une prise est en cours : Envoyer reste au-dessus du clavier (#24927).
    var isRecording = false
    /// Le clavier que la barre observe déjà : Envoyer ne paraît que sans clavier logiciel (#23181).
    @ObservedObject var keyboard: KeyboardObserver = .idle
    let sticker: ComposerStickerSuggestion.Pick?
    /// Le sticker générique quand l'emoji a quitté le champ (#24353, C1) : il cède à Envoyer comme le suggéré.
    var stickerDoor = false
    let tint: Color
    let secondary: Color
    let isEnabled: Bool
    let onOpenSticker: () -> Void
    /// L'appui long sur le sticker, suggéré ou générique : la feuille des stickers vivants (#24574) ; `nil` quand
    /// la barre ne sert pas l'onglet Stickers.
    var onLiveStickers: (() -> Void)?
    var onEmojiRail: () -> Void = {}
    var scalesText = false
    /// Le palier de taille du texte en attente (#23152) : le glissé le prévisualise, l'envoi le transmet.
    var textScale: Binding<Int> = .constant(0)
    let onSend: () -> Void

    var body: some View {
        let shown = ComposerSendVisibility.visible(
            items, softwareKeyboardShown: ComposerSendVisibility.softwareKeyboardShown(keyboardHeight: keyboard.height),
            hasSticker: sticker != nil || stickerDoor, emojiKeyboard: keyboard.isEmojiKeyboard, recording: isRecording)
        Group { actions(shown) }
            .meeshyMotion(.rise, value: shown)
    }

    @ViewBuilder
    private func actions(_ items: [ComposerTrailingSlot.Item]) -> some View {
        if let sticker, items.contains(.sticker) {
            ComposerSuggestedStickerButton(pick: sticker, onOpen: onOpenSticker, onLiveStickers: onLiveStickers)
        } else if stickerDoor, items.contains(.sticker) {
            // C3 : toucher pose la rangée d'emojis ; l'appui long ouvre les stickers vivants (#24574), à défaut
            // les emojis en grand.
            ComposerHoldButton(label: String(localized: "composer.attach.sticker", defaultValue: "Sticker", bundle: .main),
                               holdName: onLiveStickers == nil ? Self.largeEmojisName : ComposerSuggestedStickerButton.liveStickersActionName,
                               onTap: onEmojiRail, onHold: onLiveStickers ?? onOpenSticker) {
                ComposerStickerDisc(symbol: ComposerDrawerTab.stickers.systemImage, tint: tint)
            }
            .meeshyPopTransition()
        }
        if items.contains(.send) {
            ComposerSendButton(tint: tint, secondary: secondary, isEnabled: isEnabled, scalesText: scalesText,
                               onScalePreview: { textScale.wrappedValue = $0 }) { step in
                if let step { textScale.wrappedValue = step }
                onSend()
            }
        }
        if items.contains(.saveEdit) {
            ComposerSaveEditButton(tint: tint, isEnabled: isEnabled, action: onSend)
        }
    }

    private static var largeEmojisName: String {
        String(localized: "composer.emoji.large", defaultValue: "Ouvrir les emojis en grand", bundle: .main)
    }
}

/// **Le sticker, bouton rond de verre** (#25386) : le pendant de (+) à droite du champ. Au repos il flotte seul,
/// au focus il se pose sur la plaque ; sa cible reste de 44 pt.
struct ComposerStickerDisc: View {
    let symbol: String
    let tint: Color

    var body: some View {
        Image(systemName: symbol)
            .font(.callout.weight(ComposerGlassDoors.glyphWeight))
            .modifier(DiscGlyphScale())
            .foregroundStyle(tint)
            .frame(width: ComposerBarMetrics.controlSide, height: ComposerBarMetrics.controlSide)
            .meeshyGlass(in: Circle(), tone: .theme, isInteractive: true)
            .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
            .contentShape(Rectangle())
            .padding(.vertical, -(MeeshyControlSize.tapTarget - ComposerBarMetrics.controlSide) / 2)
    }
}

import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La barre de réaction rapide, posée sur le fil** — sortie de
/// `ConversationView` (#25117), qui ne lui remet que des valeurs et des gestes.
///
/// Deux façons de l'ouvrir, deux géographies :
/// - le « + » d'une bulle : la barre se pose SOUS la bulle et son fond couvre
///   tout l'écran — un toucher n'importe où la referme, et le fil ne défile
///   pas, donc l'ancre ne dérive pas ;
/// - l'appui long, bêta des gestes (`arming` présent) : la barre attend
///   AU-DESSUS de la bulle pendant que la réponse est armée, suit la bulle
///   quand le clavier monte, et son fond s'arrête au-dessus du composeur —
///   on écrit pendant qu'elle attend, et le premier caractère tapé la replie
///   (planche `AppuiLong.dc.html`, règles 3 à 5). Toucher le fil la referme
///   seule : la réponse et le clavier restent (D3).
///
/// Elle ne porte que ses emojis (#21691) : Répondre et Transférer restent aux
/// portes qui lisent le verdict de la loi.
struct ConversationQuickReactionLayer: View {
    struct Metrics: Equatable {
        let composerHeight: CGFloat
        let keyboardHeight: CGFloat
        let safeAreaBottom: CGFloat
    }

    let isMe: Bool?
    let anchor: CGRect?
    let arming: QuickReactionArming?
    let metrics: Metrics
    let emojis: [String]
    let isDark: Bool
    @ObservedObject var composerText: ConversationComposerTextModel
    let onReact: (String) -> Void
    let onExpandFullPicker: () -> Void
    let onClose: () -> Void
    /// Armée par l'appui long, la barre réclame au fil la place qui lui manque
    /// au-dessus de la bulle (#25182) ; le fil descend et l'ancre suit.
    var onRequestRoom: (CGFloat) -> Void = { _ in }

    @Environment(\.layoutDirection) private var layoutDirection

    var body: some View {
        let side = QuickReactionBarPlacement.horizontal(isMe: isMe, isRightToLeft: layoutDirection == .rightToLeft)
        GeometryReader { proxy in
            let container = proxy.frame(in: .global)
            ZStack(alignment: .top) {
                Color.clear
                    .contentShape(Rectangle())
                    .onTapGesture { onClose() }
                    .accessibilityAddTraits(.isButton)
                    .accessibilityLabel(String(localized: "common.close", bundle: .main))
                    .accessibilityAction { onClose() }
                    .padding(.bottom, backdropClearance)

                quickReactionEmojiStrip(width: MessageOverlayMenu.emojiBandWidth(available: container.width - 2 * QuickReactionBarPlacement.screenMargin))
                    .padding(.horizontal, QuickReactionBarPlacement.screenMargin)
                    .padding(.top, inset(in: container))
                    .frame(maxWidth: .infinity, alignment: side.side == .trailing ? .trailing : .leading)
            }
            .frame(width: container.width, height: container.height)
            .onAppear { requestRoom(in: container) }
            .adaptiveOnChange(of: metrics) { _, _ in requestRoom(in: container) }
        }
        .ignoresSafeArea()
        .meeshyMotion(.rise, value: metrics.keyboardHeight)
        .meeshyPopTransition(scale: 0.9, anchor: UnitPoint(x: side.scaleAnchorX, y: 0.5))
        .adaptiveOnChange(of: composerText.text) { _, text in
            guard arming != nil, !text.isEmpty else { return }
            onClose()
        }
    }

    /// Le `EmojiReactionPicker` partagé (MeeshyUI) — le même que la barre du
    /// menu, à la MÊME longueur (`MessageOverlayMenu.emojiBandWidth`, #25182),
    /// « + » en bout de rangée.
    private func quickReactionEmojiStrip(width: CGFloat) -> some View {
        EmojiReactionPicker(
            quickEmojis: emojis,
            style: isDark ? .dark : .light,
            scrollable: true,
            onReact: onReact,
            onExpandFullPicker: onExpandFullPicker
        )
        .frame(maxWidth: width)
    }

    /// La place qui manque à la barre ARMÉE au-dessus de la bulle, là où le
    /// clavier et le composeur l'ont emmenée (#25182). La barre du « + » se
    /// pose sous la bulle et ne réclame rien.
    private func requestRoom(in container: CGRect) {
        guard let arming else { return }
        let shortfall = QuickReactionBarPlacement.roomShortfall(
            anchor: arming.anchor(anchor, keyboardHeight: metrics.keyboardHeight, composerHeight: metrics.composerHeight),
            container: container,
            barHeight: QuickReactionBarPlacement.estimatedEmojiBarHeight,
            topLimit: QuickReactionBarPlacement.headerClearance,
            gap: QuickReactionBarPlacement.bubbleGap
        )
        guard shortfall > 0 else { return }
        onRequestRoom(shortfall)
    }

    private var backdropClearance: CGFloat {
        guard arming != nil else { return 0 }
        return QuickReactionArming.composerClearance(
            composerHeight: metrics.composerHeight,
            keyboardHeight: metrics.keyboardHeight,
            safeAreaBottom: metrics.safeAreaBottom
        )
    }

    private func inset(in container: CGRect) -> CGFloat {
        guard let arming else {
            return QuickReactionBarPlacement.compute(
                anchor: anchor,
                container: container,
                barHeight: QuickReactionBarPlacement.estimatedEmojiBarHeight,
                topLimit: QuickReactionBarPlacement.headerClearance,
                composerHeight: metrics.composerHeight,
                gap: QuickReactionBarPlacement.bubbleGap
            ).inset
        }
        return QuickReactionBarPlacement.computeArmed(
            anchor: arming.anchor(anchor, keyboardHeight: metrics.keyboardHeight, composerHeight: metrics.composerHeight),
            container: container,
            barHeight: QuickReactionBarPlacement.estimatedEmojiBarHeight,
            topLimit: QuickReactionBarPlacement.headerClearance,
            bottomClearance: backdropClearance,
            gap: QuickReactionBarPlacement.bubbleGap
        ).inset
    }
}

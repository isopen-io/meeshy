import SwiftUI
import MeeshySDK
import MeeshyUI

/// Sous les réponses prêtes, la barre de toute l'app et la porte de la conversation (#26050).
struct BringReplyComposer: View {
    @ObservedObject var model: BringReplyModel
    let accentHex: String
    let isDark: Bool
    let onWriting: (Bool) -> Void

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            if let failure = model.failure { notSent(failure) }
            QuickComposerBar(model: model.composer, accentHex: accentHex,
                             placeholder: ProfileQuickComposerCopy.placeholder, seed: .bringReply, host: .bringReply,
                             onWriting: onWriting,
                             onSticker: { sticker in Task { await model.send(sticker) } },
                             onSend: { text in Task { await model.send(text: text) } })
                .disabled(model.isBusy)
                .accessibilityIdentifier("bring.incoming.compose")
            MeeshyButton(BringRingWording.writeInConversation, kind: .text, size: .s36, width: .fill) { Task { await model.openConversation() } }
                .disabled(model.isBusy)
                .accessibilityIdentifier("bring.incoming.openConversation")
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .task { await model.composer.resolveRoute() }
    }

    private func notSent(_ reason: String) -> some View {
        HStack(spacing: MeeshySpacing.sm) {
            Text(reason)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(isDark ? MeeshyColors.error : MeeshyColors.errorInk)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            MeeshyButton(BringRingWording.retry, kind: .text, size: .s36) { Task { await model.retry() } }
                .disabled(model.isBusy)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("bring.incoming.compose.failure")
    }
}

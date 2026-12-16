import SwiftUI
import MeeshySDK
import MeeshyUI

extension CallPlaque {
    static let noticeId = "controls.notice"

    /// Le mot de retour des contrôles (micro coupé par l'hôte, invitation refusée…) : une annonce.
    @MainActor
    static func notice(_ notice: CallControlsNotice) -> CallPlaque {
        CallPlaque(id: noticeId, text: CallControlsCopy.notice(notice), symbol: nil, kind: .announcement)
    }
}

/// #24192 — la plaque, dessinée DANS le verre de la pilule, au-dessus de ses boutons : le verre grandit par
/// morphe, les mots y paraissent en fondu. Une annonce se ferme seule (ou par ✕) ; une demande offre ses deux
/// réponses en pilules et attend.
struct CallPlaqueRow: View, Equatable {
    let plaque: CallPlaque
    let onAnswer: (Bool) -> Void
    let onDismiss: () -> Void

    static func == (lhs: Self, rhs: Self) -> Bool { lhs.plaque == rhs.plaque }

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            HStack(alignment: .center, spacing: MeeshySpacing.sm) {
                if let symbol = plaque.symbol {
                    Image(systemName: symbol)
                        .font(.callout.weight(.semibold))
                        .foregroundStyle(Color.white)
                        .accessibilityHidden(true)
                }
                Text(plaque.text)
                    .font(.callout.weight(.medium))
                    .foregroundStyle(Color.white)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if !plaque.isRequest {
                    Button(action: onDismiss) {
                        Image(systemName: "xmark")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(MeeshyColors.mediaChromeSecondary)
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(CallEndedCopy.close)
                }
            }
            if case .request(let accept, let decline) = plaque.kind {
                HStack(spacing: MeeshySpacing.md) {
                    CallEndedPill(title: decline, icon: "xmark", tint: MeeshyColors.error) { onAnswer(false) }
                    CallEndedPill(title: accept, icon: "checkmark", tint: MeeshyColors.success) { onAnswer(true) }
                }
            }
        }
        .padding(.horizontal, MeeshySpacing.mdPlus)
        .padding(.vertical, MeeshySpacing.sm)
        .accessibilityElement(children: .contain)
        .task(id: plaque) {
            guard let delay = plaque.autoDismissAfter,
                  await cancellableSleep(for: .seconds(delay)), !Task.isCancelled else { return }
            onDismiss()
        }
        .onAppear {
            UIAccessibility.post(notification: .announcement, argument: plaque.text)
        }
    }
}

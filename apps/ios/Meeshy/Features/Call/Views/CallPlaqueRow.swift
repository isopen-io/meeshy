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

/// #24192 — la plaque, dessinée DANS le verre de la pilule : le verre grandit par morphe, les mots y paraissent en
/// fondu. #24255 — elle prend la ligne des informations secondaires, juste au-dessus des boutons (là où vit
/// « Journal »), aux marges de la bande des sous-titres, et ses actions sont des puces à la taille de « Journal ».
/// Une annonce se ferme seule (ou par ✕) ; une demande offre ses deux réponses et attend ; une attente n'offre
/// qu'« Annuler », sur la même ligne que ses mots.
struct CallPlaqueRow: View, Equatable {
    let plaque: CallPlaque
    let onAnswer: (Bool) -> Void
    let onDismiss: () -> Void

    static func == (lhs: Self, rhs: Self) -> Bool { lhs.plaque == rhs.plaque }

    var body: some View {
        VStack(alignment: .trailing, spacing: 0) {
            HStack(alignment: .center, spacing: MeeshySpacing.sm) {
                words
                trailingAction
            }
            if case .request(let accept, let decline) = plaque.kind {
                HStack(spacing: MeeshySpacing.sm) {
                    CallPlaqueChip(title: decline, style: .decline) { onAnswer(false) }
                    CallPlaqueChip(title: accept, style: .accept) { onAnswer(true) }
                }
            }
        }
        .padding(.leading, MeeshySpacing.mdPlus)
        .padding(.trailing, MeeshySpacing.sm)
        .padding(.vertical, MeeshySpacing.xsPlus)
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

    private var words: some View {
        HStack(alignment: .firstTextBaseline, spacing: MeeshySpacing.xsPlus) {
            if let symbol = plaque.symbol {
                Image(systemName: symbol)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Color.white)
                    .accessibilityHidden(true)
            }
            Text(plaque.text)
                .font(.footnote.weight(.medium))
                .foregroundStyle(Color.white)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, MeeshySpacing.xsPlus)
    }

    @ViewBuilder
    private var trailingAction: some View {
        if case .waiting(let cancel) = plaque.kind {
            CallPlaqueChip(title: cancel, style: .decline) { onAnswer(false) }
        } else if !plaque.isRequest {
            Button(action: onDismiss) {
                Image(systemName: "xmark")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(MeeshyColors.mediaChromeSecondary)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(CallEndedCopy.close)
        }
    }
}

/// #24255 — une action de la plaque : une puce à la taille du bouton « Journal » (26 pt visibles, 44 pt de cible).
struct CallPlaqueChip: View {
    enum Style { case decline, accept }

    let title: String
    let style: Style
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(style == .accept ? MeeshyColors.indigo950 : Color.white)
                .lineLimit(1)
                .padding(.horizontal, MeeshySpacing.md)
                .frame(height: CallJournalButtonMetrics.visualHeight)
                .callChipGlass(isActive: style == .accept, tint: .white)
                .padding(.vertical, CallJournalButtonMetrics.touchOutset)
                .contentShape(Rectangle())
        }
        .buttonStyle(CallPressButtonStyle(glassPressesItself: true))
        .accessibilityLabel(title)
    }
}

import SwiftUI
import MeeshySDK

/// Où en est la copie d'un document que l'hôte rapatrie avant de le montrer (#26860).
/// `detail` est le compte d'octets, écrit par l'hôte.
public nonisolated enum DocumentArrival: Equatable, Sendable {
    case arriving(fraction: Double?, detail: String?)
    case interrupted
}

/// **Un document qui arrive** : son avancée, ou l'arrêt et le geste qui le relance.
struct DocumentArrivalView: View {
    let arrival: DocumentArrival
    let accentColor: String
    let resume: () -> Void

    private static let ringDiameter: CGFloat = 88

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            switch arrival {
            case .arriving(let fraction, let detail): progress(fraction, detail)
            case .interrupted: interruption
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func progress(_ fraction: Double?, _ detail: String?) -> some View {
        VStack(spacing: MeeshySpacing.lg) {
            MeeshyProgressRing(
                progress: fraction,
                label: String(localized: "kit.media.transfer.downloading", defaultValue: "Téléchargement en cours", bundle: .module),
                diameter: Self.ringDiameter,
                tint: .solid(Color(hex: accentColor)),
                sweeps: fraction == nil
            )
            if let detail {
                Text(verbatim: detail)
                    .meeshyScaledFont(MeeshyFont.labelSize, weight: .medium)
                    .monospacedDigit()
                    .foregroundStyle(MeeshyColors.textSecondary(isDark: colorScheme == .dark))
            }
        }
    }

    private var interruption: some View {
        MeeshyStateBlock(
            kind: .error,
            title: String(localized: "media.document.interrupted", defaultValue: "Téléchargement interrompu", bundle: .module),
            primary: MeeshyStateBlockAction(
                title: String(localized: "common.retry", defaultValue: "Réessayer", bundle: .module),
                systemImage: "arrow.clockwise",
                perform: resume
            ),
            art: .none
        )
    }
}

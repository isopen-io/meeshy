import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La bannière d'erreur de la conversation
//
// Extraite de `ConversationView.swift` (cohésion) : elle ne lit que le message
// d'erreur, l'état plié / déplié de l'en-tête et la hauteur mesurée de sa bande
// (ce qu'elle doit dégager), et rend le rejet à l'hôte par `onDismiss`.

struct ConversationErrorBanner: View {
    let error: String?
    let showOptions: Bool
    let headerBand: CGFloat
    let onDismiss: () -> Void

    var body: some View {
        Group {
            if let error {
                VStack {
                    Color.clear.frame(height: ConversationHeaderClearance.top(for: .errorBanner, measuredBand: headerBand, isHeaderExpanded: showOptions))
                    HStack(spacing: MeeshySpacing.sm) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .foregroundStyle(MeeshyColors.warning)
                            .accessibilityHidden(true)
                        Text(error)
                            .font(.caption)
                            .lineLimit(2)
                        Spacer(minLength: 0)
                        MeeshyGlassButton(
                            systemImage: "xmark",
                            label: String(localized: "common.close", defaultValue: "Fermer", bundle: .main),
                            size: .s32,
                            tone: .theme,
                            action: onDismiss
                        )
                    }
                    .padding(.leading, MeeshySpacing.md)
                    .padding(.trailing, MeeshySpacing.xs)
                    .padding(.vertical, MeeshySpacing.xs)
                    .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg), tone: .theme)
                    .padding(.horizontal, MeeshySpacing.sm)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    Spacer()
                }
            }
        }
    }
}

/// **Ce qui flotte sous l'en-tête se pose sous sa bande MESURÉE** (#21691).
///
/// Repliée, la bande publie sa hauteur (#7998) : elle grandit avec Dynamic
/// Type, et une hauteur figée la laisserait chevaucher. Dépliée, elle ne la
/// publie pas : le dégagement de l'en-tête déplié reste. Le plancher garde la
/// place d'avant tant que rien n'est mesuré.
enum ConversationHeaderClearance {
    enum Overlay {
        case errorBanner
        case searchResults

        var collapsedFloor: CGFloat {
            switch self {
            case .errorBanner: return 56
            case .searchResults: return 100
            }
        }

        var expanded: CGFloat {
            switch self {
            case .errorBanner: return 72
            case .searchResults: return 140
            }
        }

        /// Ce qui s'intercale entre la bande et l'élément : la barre de
        /// recherche, pour le bandeau de résultats.
        var belowBand: CGFloat {
            switch self {
            case .errorBanner: return 0
            case .searchResults: return 44
            }
        }
    }

    static func top(for overlay: Overlay, measuredBand: CGFloat, isHeaderExpanded: Bool) -> CGFloat {
        guard !isHeaderExpanded else { return overlay.expanded }
        return max(overlay.collapsedFloor, measuredBand + overlay.belowBand)
    }
}

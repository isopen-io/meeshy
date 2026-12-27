import SwiftUI

// MARK: - FeedbackToast Type

public enum FeedbackToastType {
    case success
    case error
    /// Une limite ou un refus qui se corrige : ni une réussite, ni une panne (#26115).
    case warning
    case info

    public var color: Color {
        switch self {
        case .success: return MeeshyColors.success
        case .error: return MeeshyColors.error
        case .warning: return MeeshyColors.orange500
        case .info: return MeeshyColors.indigo400
        }
    }

    public var defaultIcon: String {
        switch self {
        case .success: return "checkmark.circle.fill"
        case .error: return "xmark.circle.fill"
        case .warning: return "exclamationmark.triangle.fill"
        case .info: return "info.circle.fill"
        }
    }
}

// MARK: - FeedbackToast Data

public struct FeedbackToast: Equatable {
    /// Où la pilule se pose : sortie du haut de l'écran, ou au-dessus de la barre du bas (#22979).
    public enum Placement: Equatable, Sendable { case top, aboveBar }

    public let id: UUID
    public let message: String
    public let type: FeedbackToastType
    public let icon: String
    public let isTappable: Bool
    /// Le verbe que le toucher accomplit, écrit dans le toast (« Ouvrir ») ;
    /// `nil`, un chevron suffit.
    public let actionLabel: String?
    public let placement: Placement

    public init(message: String, type: FeedbackToastType, icon: String? = nil, isTappable: Bool = false,
                actionLabel: String? = nil, placement: Placement = .top) {
        self.id = UUID()
        self.message = message
        self.type = type
        self.icon = icon ?? type.defaultIcon
        self.isTappable = isTappable || actionLabel != nil
        self.actionLabel = actionLabel
        self.placement = placement
    }

    /// Ce que VoiceOver lit : le message, puis le verbe du toucher s'il en a un.
    public var spokenLabel: String {
        actionLabel.map { "\(message), \($0)" } ?? message
    }

    public static func == (lhs: FeedbackToast, rhs: FeedbackToast) -> Bool {
        lhs.id == rhs.id
    }
}

// MARK: - FeedbackToast View

public struct FeedbackToastView: View {
    let toast: FeedbackToast
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    public init(toast: FeedbackToast) {
        self.toast = toast
    }

    /// Aux tailles d'accessibilité, le verbe passe SOUS le message : côte à côte, chacun coupait ses mots (#26542).
    private var stacksAction: Bool { toast.actionLabel != nil && dynamicTypeSize.isAccessibilitySize }

    /// Un toast qui porte un geste se lit en entier ; un message seul garde ses deux lignes, sauf au très grand texte.
    private var messageLines: Int? { toast.actionLabel != nil || dynamicTypeSize.isAccessibilitySize ? nil : 2 }

    private var wording: AnyLayout {
        stacksAction ? AnyLayout(VStackLayout(alignment: .leading, spacing: MeeshySpacing.xs))
            : AnyLayout(HStackLayout(spacing: MeeshySpacing.sm))
    }

    public var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(meeshySymbol: toast.icon)
                .meeshyScaledFont(MeeshyFont.headlineSize, weight: .semibold)
                .foregroundStyle(Color.white)

            wording {
                Text(toast.message)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                    .foregroundStyle(Color.white)
                    .lineLimit(messageLines)

                if let action = toast.actionLabel {
                    if !stacksAction { Spacer() }
                    Text(action)
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .bold))
                        .foregroundStyle(Color.white)
                }
            }

            if toast.actionLabel == nil, toast.isTappable {
                Spacer()
                Image(systemName: "chevron.forward")
                    .meeshyScaledFont(MeeshyIconSize.xxs, weight: .bold)
                    .foregroundStyle(.white.opacity(MeeshyOpacity.heavy))
            }
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .padding(.vertical, MeeshySpacing.md)
        .background(
            // Opaque : posée sur une barre de recherche ou un fil, la pilule en laissait lire les mots sous les siens (#26542).
            RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .circular)
                .fill(toast.type.color)
                .shadow(
                    color: toast.type.color.opacity(MeeshyOpacity.medium),
                    radius: MeeshyShadow.medium.radius,
                    y: MeeshyShadow.medium.y
                )
        )
        // Collapse the icon + message (+ chevron) into one VoiceOver element so
        // the toast reads as a single coherent string. The decorative status
        // icon and chevron are dropped via `.ignore`; the spoken announcement
        // itself is posted by `FeedbackToastManager` (see `AdaptiveAccessibility`).
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(toast.spokenLabel)
        .accessibilityAddTraits(toast.isTappable ? .isButton : [])
    }
}

// MARK: - Notch Reveal

/// Geometry of the "emerge from the notch" reveal used to present the in-app
/// FeedbackToast (action feedback: "post sent", "changes saved"…).
///
/// The toast starts collapsed and slightly pulled up toward the Dynamic Island
/// / notch, then grows down into its resting position; on dismissal it retracts
/// back up toward the notch and fades — a Dynamic-Island-style "pop".
///
/// Constants are `nonisolated` so the (non-`@MainActor`) tests and the
/// `AnyTransition` builder read them under MeeshyUI's MainActor default
/// isolation. `notchOffset` mirrors the toast's top padding (`MeeshySpacing.xxl`
/// = 24) so the collapsed origin lands at the top of the safe area — just under
/// the notch — on every device, with or without a physical notch.
public enum FeedbackToastReveal {
    /// Scale of the collapsed (entering / leaving) state. `< 1` so the toast grows.
    public nonisolated static let collapsedScale: CGFloat = 0.2
    /// Scale anchor: top-center, where the notch / Dynamic Island sits.
    public nonisolated static let anchor: UnitPoint = .top
    /// Upward pull (points), applied as `-notchOffset` on the Y axis, lifting the
    /// collapsed toast toward the notch. Mirrors the toast's top padding.
    public nonisolated static let notchOffset: CGFloat = 24
    /// Top edge of the Dynamic Island on every device that has one.
    nonisolated static let islandTop: CGFloat = 12
    /// Notched phones stop at 50 pt; a Dynamic Island insets the safe area by 59 pt or more.
    nonisolated static let islandSafeAreaTop: CGFloat = 59

    /// How far up the collapsed pill starts: INSIDE the Dynamic Island when the
    /// device has one, just under the notch otherwise (#25932).
    public nonisolated static func pull(safeAreaTop: CGFloat) -> CGFloat {
        guard safeAreaTop >= islandSafeAreaTop else { return notchOffset }
        return notchOffset + safeAreaTop - islandTop
    }
}

public extension AnyTransition {
    /// Dynamic-Island-style reveal for the in-app FeedbackToast: the toast
    /// emerges from under the notch, grows into place, then retracts back toward
    /// the notch on dismissal. Pair with `.meeshyAnimation(.springBouncy, value:)`
    /// at the call site so the motion is suppressed under Reduce Motion.
    nonisolated static var feedbackToastReveal: AnyTransition {
        feedbackToastReveal(pull: FeedbackToastReveal.notchOffset)
    }

    /// The same reveal, from `pull` points above the resting place — see
    /// `FeedbackToastReveal.pull(safeAreaTop:)`.
    nonisolated static func feedbackToastReveal(pull: CGFloat) -> AnyTransition {
        .scale(scale: FeedbackToastReveal.collapsedScale, anchor: FeedbackToastReveal.anchor)
            .combined(with: .opacity)
            .combined(with: .offset(y: -pull))
    }
}

import SwiftUI
import MeeshySDK
import MeeshyUI

/// Une personne proposée, dans la section « Suggestions » de la vue Amis (#21317) : sa raison la plus forte,
/// « Écrire », « Ajouter » (qui devient « En attente », `ConnectionActionView`) et une croix pour l'écarter.
/// Toucher l'identité ouvre le profil.
struct FriendSuggestionRow: View, Equatable {
    private static let dismissSide: CGFloat = 28

    let suggestion: FriendSuggestion
    let isDark: Bool
    var onOpen: () -> Void = {}
    var onWrite: () -> Void = {}
    var onDismiss: () -> Void = {}

    static func == (lhs: FriendSuggestionRow, rhs: FriendSuggestionRow) -> Bool {
        lhs.suggestion == rhs.suggestion && lhs.isDark == rhs.isDark
    }

    private var reason: String? { FriendSuggestionReasonLabel.text(for: suggestion) }

    var body: some View {
        HStack(spacing: MeeshySpacing.lg) {
            identity
            Spacer(minLength: MeeshySpacing.xs)
            writeButton
            ConnectionActionView(
                userId: suggestion.id,
                userName: suggestion.name,
                accentColor: MeeshyColors.indigo500,
                onError: { FeedbackToastManager.shared.showError($0) },
                onSuccess: { FeedbackToastManager.shared.showSuccess($0) }
            )
            dismissButton
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .padding(.vertical, MeeshySpacing.md)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("friends.suggestion.row.\(suggestion.id)")
    }

    private var identity: some View {
        Button(action: onOpen) {
            HStack(spacing: MeeshySpacing.mdPlus) {
                FriendSuggestionAvatar(suggestion: suggestion, context: .userListItem, isDark: isDark)
                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    Text(suggestion.name)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                        .lineLimit(1)
                    Text(reason ?? "@\(suggestion.username)")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
                        .lineLimit(2)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(reason.map { "\(suggestion.name), \($0)" } ?? suggestion.name)
        .accessibilityHint(String(localized: "bubble.avatar.viewProfile", defaultValue: "Voir le profil", bundle: .main))
    }

    private var writeButton: some View {
        Button(action: onWrite) {
            Image(systemName: "bubble.left.fill")
                .font(.caption.weight(.bold))
                .foregroundStyle(MeeshyColors.indigo500)
                .frame(width: MeeshyControlSize.small, height: MeeshyControlSize.small)
                .background(Circle().fill(MeeshyColors.indigo500.opacity(MeeshyOpacity.light)))
                .meeshyTapTarget()
                .padding(-MeeshyTapTarget.inset(forVisualSide: MeeshyControlSize.small))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(String(localized: "friends.suggestion.write.a11y", defaultValue: "Écrire à \(suggestion.name)", bundle: .main))
    }

    private var dismissButton: some View {
        Button(action: onDismiss) {
            Image(systemName: "xmark")
                .font(.caption2.weight(.bold))
                .foregroundStyle(MeeshyColors.textMuted(isDark: isDark))
                .frame(width: Self.dismissSide, height: Self.dismissSide)
                .meeshyTapTarget()
                .padding(-MeeshyTapTarget.inset(forVisualSide: Self.dismissSide))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(String(localized: "friends.suggestion.dismiss.a11y", defaultValue: "Écarter \(suggestion.name)", bundle: .main))
    }
}

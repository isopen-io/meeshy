import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - L'avatar d'une personne proposée

/// L'avatar d'une suggestion (#21315) — sans point de présence ni contour : le contrat n'en sert aucun (#21314).
struct FriendSuggestionAvatar: View {
    let suggestion: FriendSuggestion
    let context: AvatarContext
    let isDark: Bool

    var body: some View {
        MeeshyAvatar(
            name: suggestion.name,
            context: context,
            accentColor: DynamicColorGenerator.colorForName(suggestion.name),
            avatarURL: suggestion.avatarUrl,
            isDark: isDark
        )
        .accessibilityHidden(true)
    }
}

// MARK: - La carte d'une suggestion

/// Une personne proposée, dans la bande de la liste de conversations (#21315) : avatar, nom, raison la plus forte,
/// « Ajouter » (qui devient « En attente », `ConnectionActionView`) et une croix pour l'écarter.
/// Toucher la carte ouvre le profil. `Equatable` sur ses valeurs : une carte ne se réévalue que si sa personne change.
struct FriendSuggestionCard: View, Equatable {
    static let width: CGFloat = 148
    private static let dismissSide: CGFloat = 24

    let suggestion: FriendSuggestion
    let isDark: Bool
    var onOpen: () -> Void = {}
    var onDismiss: () -> Void = {}

    static func == (lhs: FriendSuggestionCard, rhs: FriendSuggestionCard) -> Bool {
        lhs.suggestion == rhs.suggestion && lhs.isDark == rhs.isDark
    }

    private var reason: String? { FriendSuggestionReasonLabel.text(for: suggestion) }

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            identity
            ConnectionActionView(
                userId: suggestion.id,
                userName: suggestion.name,
                accentColor: MeeshyColors.indigo500,
                onError: { FeedbackToastManager.shared.showError($0) },
                onSuccess: { FeedbackToastManager.shared.showSuccess($0) }
            )
        }
        .padding(MeeshySpacing.md)
        .frame(width: Self.width)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(FriendSuggestionCardSurface(isDark: isDark))
        .overlay(alignment: .topTrailing) { dismissButton }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("friends.suggestion.card.\(suggestion.id)")
    }

    private var identity: some View {
        Button(action: onOpen) {
            VStack(spacing: MeeshySpacing.xs) {
                FriendSuggestionAvatar(suggestion: suggestion, context: .conversationList, isDark: isDark)
                Text(suggestion.name)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                    .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                    .lineLimit(1)
                Text(reason ?? "@\(suggestion.username)")
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .medium))
                    .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .minimumScaleFactor(0.85)
                    .frame(maxWidth: .infinity)
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(reason.map { "\(suggestion.name), \($0)" } ?? suggestion.name)
        .accessibilityHint(String(localized: "bubble.avatar.viewProfile", defaultValue: "Voir le profil", bundle: .main))
    }

    private var dismissButton: some View {
        Button(action: onDismiss) {
            Image(systemName: "xmark")
                .font(MeeshyFont.relative(MeeshyIconSize.xxs, weight: .bold))
                .foregroundStyle(MeeshyColors.textMuted(isDark: isDark))
                .frame(width: Self.dismissSide, height: Self.dismissSide)
                .meeshyTapTarget()
                .padding(-MeeshyTapTarget.inset(forVisualSide: Self.dismissSide))
        }
        .buttonStyle(.plain)
        .padding(MeeshySpacing.xs)
        .accessibilityLabel(String(localized: "friends.suggestion.dismiss.a11y", defaultValue: "Écarter \(suggestion.name)", bundle: .main))
    }
}

// MARK: - La surface d'une carte

/// Le fond d'une carte de la bande : la surface secondaire et son liseré de verre, comme les tuiles d'accès rapide.
struct FriendSuggestionCardSurface: View {
    let isDark: Bool

    var body: some View {
        RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous)
            .fill(MeeshyColors.backgroundSecondary(isDark: isDark))
            .overlay(
                RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous)
                    .stroke(MeeshyColors.glassBorderGradient(isDark: isDark), lineWidth: 1)
            )
    }
}

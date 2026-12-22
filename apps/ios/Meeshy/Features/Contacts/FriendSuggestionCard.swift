import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - L'avatar d'une personne proposée

/// L'avatar d'une suggestion (#21315) : sa photo, à sa teinte, sous le contour qu'elle a équipé (#21354).
/// Sans point de présence : le contrat n'en sert aucun (#21314).
struct FriendSuggestionAvatar: View {
    let suggestion: FriendSuggestion
    let context: AvatarContext
    let accentColor: String
    let isDark: Bool

    var body: some View {
        MeeshyAvatar(
            name: suggestion.name,
            context: context,
            accentColor: accentColor,
            avatarURL: suggestion.avatarUrl,
            ring: suggestion.profileDecor.avatarRing,
            isDark: isDark
        )
        .accessibilityHidden(true)
    }
}

// MARK: - La carte d'une suggestion

/// Une personne proposée, dans la bande de la liste de conversations (#21315) : une carte de verre à sa teinte,
/// sa bannière en en-tête, sa photo sous son contour, son nom, sa raison la plus forte, ses langues et son pays
/// (#21354), puis « Ajouter » (qui devient « En attente », `ConnectionActionView`) et une croix pour l'écarter.
/// Toucher la carte ouvre le profil. `Equatable` sur ses valeurs : une carte ne se réévalue que si sa personne change.
struct FriendSuggestionCard: View, Equatable {
    static let width: CGFloat = 164
    /// L'en-tête d'une petite carte d'entité (`strip`), à la largeur connue de la carte (#22624).
    private static let bannerHeight = EntityBannerLayout.height(.strip, width: width)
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
        let dressing = FriendSuggestionDressing(suggestion: suggestion)
        VStack(spacing: MeeshySpacing.sm) {
            identity(dressing)
            ConnectionActionView(
                userId: suggestion.id,
                userName: suggestion.name,
                accentColor: Color(hex: dressing.accentColor),
                onError: { FeedbackToastManager.shared.showError($0) },
                onSuccess: { UIAccessibility.post(notification: .announcement, argument: $0) }
            )
            .padding(.horizontal, MeeshySpacing.md)
        }
        .padding(.bottom, MeeshySpacing.md)
        .frame(width: Self.width)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(alignment: .top) { banner(dressing) }
        .modifier(FriendsGlass(tint: Color(hex: dressing.accentColor)))
        .overlay(alignment: .topTrailing) { dismissButton }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("friends.suggestion.card.\(suggestion.id)")
    }

    private func banner(_ dressing: FriendSuggestionDressing) -> some View {
        FriendSuggestionBanner(
            bannerUrl: suggestion.bannerUrl,
            decor: suggestion.profileDecor,
            accentColor: dressing.accentColor,
            isDark: isDark,
            height: Self.bannerHeight
        )
        .equatable()
    }

    private func identity(_ dressing: FriendSuggestionDressing) -> some View {
        Button(action: onOpen) {
            VStack(spacing: MeeshySpacing.xs) {
                FriendSuggestionAvatar(
                    suggestion: suggestion,
                    context: .conversationList,
                    accentColor: dressing.accentColor,
                    isDark: isDark
                )
                .padding(.top, Self.bannerHeight - EntityBannerLayout.avatarOverlap(footprint: AvatarContext.conversationList.size))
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
                if dressing.hasChips {
                    FriendSuggestionChips(dressing: dressing)
                        .equatable()
                }
            }
            .padding(.horizontal, MeeshySpacing.md)
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(dressing.spokenSummary(name: suggestion.name, reason: reason))
        .accessibilityHint(String(localized: "bubble.avatar.viewProfile", defaultValue: "Voir le profil", bundle: .main))
    }

    /// La croix se pose sur la bannière : un disque sombre la garde lisible sur une photo claire.
    private var dismissButton: some View {
        Button(action: onDismiss) {
            Image(systemName: "xmark")
                .font(MeeshyFont.relative(MeeshyIconSize.xxs, weight: .bold))
                .foregroundStyle(Color.white)
                .frame(width: Self.dismissSide, height: Self.dismissSide)
                .background(Circle().fill(MeeshyColors.mediaChromeFill))
                .meeshyTapTarget()
                .padding(-MeeshyTapTarget.inset(forVisualSide: Self.dismissSide))
        }
        .buttonStyle(.plain)
        .padding(MeeshySpacing.xs)
        .accessibilityLabel(String(localized: "friends.suggestion.dismiss.a11y", defaultValue: "Écarter \(suggestion.name)", bundle: .main))
    }
}

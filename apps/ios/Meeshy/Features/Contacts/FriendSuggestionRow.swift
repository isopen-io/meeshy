import SwiftUI
import MeeshySDK
import MeeshyUI

/// Une personne proposée, dans la section « Suggestions » de la vue Amis (#21317) : une ligne de verre à sa
/// teinte, sa photo sous son contour, sa raison la plus forte, ses langues et son pays (#21354), puis « Écrire »,
/// « Ajouter » (qui devient « En attente », `ConnectionActionView`) et une croix pour l'écarter.
/// Toucher l'identité ouvre le profil ; un appui long, où que le doigt se pose, ouvre son aperçu — sa bannière, son
/// jeu — et le menu de ce qu'on peut faire avec elle (vue Amis v3, K1).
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
        let dressing = FriendSuggestionDressing(suggestion: suggestion)
        HStack(spacing: MeeshySpacing.md) {
            identity(dressing)
            Spacer(minLength: MeeshySpacing.xs)
            writeButton(tint: Color(hex: dressing.accentColor))
            ConnectionActionView(
                userId: suggestion.id,
                userName: suggestion.name,
                accentColor: Color(hex: dressing.accentColor),
                onError: { FeedbackToastManager.shared.showError($0) },
                onSuccess: { FeedbackToastManager.shared.showSuccess($0) }
            )
            dismissButton
        }
        .padding(MeeshySpacing.md)
        .modifier(FriendsGlass(tint: Color(hex: dressing.accentColor)))
        .modifier(PersonPreview(PersonPreviewMenu(
            person: FriendRequestUser(previewing: suggestion), relation: .stranger,
            bannerURL: suggestion.bannerUrl, accentHex: dressing.accentColor,
            onOpen: onOpen, onWrite: onWrite
        )))
        .padding(.horizontal, MeeshySpacing.lg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("friends.suggestion.row.\(suggestion.id)")
    }

    private func identity(_ dressing: FriendSuggestionDressing) -> some View {
        Button(action: onOpen) {
            HStack(spacing: MeeshySpacing.mdPlus) {
                FriendSuggestionAvatar(
                    suggestion: suggestion,
                    context: .userListItem,
                    accentColor: dressing.accentColor,
                    isDark: isDark
                )
                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    Text(suggestion.name)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                        .lineLimit(1)
                    Text(reason ?? "@\(suggestion.username)")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
                        .lineLimit(2)
                    if dressing.hasChips {
                        FriendSuggestionChips(dressing: dressing)
                            .equatable()
                            .padding(.top, MeeshySpacing.xxs)
                    }
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(dressing.spokenSummary(name: suggestion.name, reason: reason))
        .accessibilityHint(String(localized: "bubble.avatar.viewProfile", defaultValue: "Voir le profil", bundle: .main))
    }

    private func writeButton(tint: Color) -> some View {
        Button(action: onWrite) {
            Image(systemName: "bubble.left.fill")
                .font(.caption.weight(.bold))
                .foregroundStyle(tint)
                .frame(width: MeeshyControlSize.small, height: MeeshyControlSize.small)
                .background(Circle().fill(tint.opacity(MeeshyOpacity.light)))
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

import SwiftUI
import MeeshySDK

/// #23697 — « Bannis » dans les réglages de la conversation : la liste que
/// sert `GET …/participants/banned`, chaque ligne levable quand la passerelle
/// le dit (`canLift`). Sans elle, une personne bannie disparaissait de toute
/// lecture et la levée n'était joignable que dans la seconde qui suivait le ban.
///
/// Rien ne s'affiche à qui n'est pas modérateur, ni quand personne n'est banni :
/// une section vide n'apprend rien et prend de la place.
struct ConversationBannedMembersSection: View {
    @ObservedObject var viewModel: ConversationSettingsViewModel
    let theme: ThemePalette

    var body: some View {
        if viewModel.canListBans && !viewModel.bannedParticipants.isEmpty {
            VStack(spacing: MeeshySpacing.lg) {
                Text(String(format: String(localized: "conversation.settings.section.banned", defaultValue: "Bannis (%d)", bundle: .module), viewModel.bannedParticipants.count))
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .bold, design: .rounded))
                    .foregroundStyle(theme.textMuted)
                    .textCase(.uppercase)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityAddTraits(.isHeader)

                VStack(spacing: 0) {
                    ForEach(Array(viewModel.bannedParticipants.enumerated()), id: \.element.id) { index, banned in
                        row(banned)
                        if index < viewModel.bannedParticipants.count - 1 {
                            Divider().padding(.leading, 60).opacity(0.4)
                        }
                    }
                }
                .background(theme.backgroundSecondary.opacity(0.5))
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
            }
            .transition(.opacity)
        }
    }

    private func row(_ banned: BannedParticipant) -> some View {
        HStack(spacing: MeeshySpacing.md) {
            MeeshyAvatar(
                name: banned.displayName,
                context: .userListItem,
                accentColor: DynamicColorGenerator.colorForName(banned.displayName),
                avatarURL: banned.avatar
            )
            .frame(width: MeeshyControlSize.regular, height: MeeshyControlSize.regular)
            .clipShape(Circle())
            .accessibilityHidden(true)

            Text(banned.displayName)
                .meeshyScaledFont(MeeshyFont.labelSize, weight: .semibold, design: .rounded)
                .foregroundStyle(theme.textSecondary)
                .lineLimit(1)

            Spacer()

            if banned.canLift {
                Button { Task { await viewModel.liftBan(banned) } } label: {
                    Image(systemName: "hand.raised.slash.fill")
                        .meeshyScaledFont(MeeshyIconSize.xs, weight: .semibold)
                        .foregroundStyle(theme.textMuted)
                        .frame(width: MeeshyControlSize.compact, height: MeeshyControlSize.compact)
                        .contentShape(Circle())
                        .meeshyTapTarget()
                        .padding(-MeeshyTapTarget.inset(forVisualSide: MeeshyControlSize.compact))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(String(localized: "conversation.settings.member.unban", defaultValue: "Lever le bannissement", bundle: .module))
                .accessibilityValue(banned.displayName)
            }
        }
        .padding(.horizontal, MeeshySpacing.mdPlus)
        .padding(.vertical, MeeshySpacing.smPlus)
        .accessibilityElement(children: .contain)
    }
}

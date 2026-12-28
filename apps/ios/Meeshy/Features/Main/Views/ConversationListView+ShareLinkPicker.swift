import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Share Link Picker Sheet

/// Le choix de la conversation dont on crée un lien de partage. Elle se ferme
/// par le même ✕ de verre, en haut à gauche, que les autres feuilles de la
/// liste (#14646, #21692) ; chaque rangée dit son type UNE fois, traduit, et
/// prend la couleur d'accent de sa conversation.
struct ShareLinkPickerSheet: View {
    let conversations: [Conversation]
    let onSelect: (Conversation) -> Void
    @Environment(\.dismiss) private var dismiss

    private var theme: ThemeManager { .shared }

    var body: some View {
        VStack(spacing: 0) {
            header
            if conversations.isEmpty {
                VStack(spacing: MeeshySpacing.lg) {
                    Image(systemName: "link.badge.plus")
                        .font(MeeshyFont.relative(MeeshyIconSize.hero))
                        .foregroundStyle(MeeshyColors.indigo300)
                        .accessibilityHidden(true)
                    Text(String(localized: "conversation.list.no_eligible_conversation", bundle: .main))
                        .font(MeeshyFont.relative(MeeshyFont.calloutSize, weight: .medium))
                        .foregroundStyle(theme.textSecondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                List(conversations) { conversation in
                    row(conversation)
                }
                .listStyle(.plain)
            }
        }
        .presentationDetents([.medium, .large])
    }

    private var header: some View {
        HStack {
            MeeshyGlassButton(systemImage: "xmark", label: String(localized: "common.close", defaultValue: "Fermer", bundle: .main),
                              size: .s32, tone: .theme, action: { dismiss() })
            Spacer()
        }
        .frame(minHeight: MeeshyControlSize.tapTarget)
        .overlay {
            Text(String(localized: "conversation.list.create_share_link.title", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .bold))
                .foregroundStyle(theme.textPrimary)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .padding(.horizontal, MeeshyControlSize.buttonHeight)
                .accessibilityAddTraits(.isHeader)
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.sm)
    }

    private func row(_ conversation: Conversation) -> some View {
        let accent = Color(hex: conversation.accentColor)
        return Button {
            onSelect(conversation)
        } label: {
            HStack(spacing: MeeshySpacing.md) {
                Image(systemName: conversation.type == .group ? "person.3.fill" : "globe")
                    .font(MeeshyFont.relative(MeeshyIconSize.md))
                    .foregroundStyle(accent)
                    .frame(width: MeeshyControlSize.compact, height: MeeshyControlSize.compact)
                    .background(Circle().fill(accent.opacity(MeeshyOpacity.light)))
                    .accessibilityHidden(true)
                    .overlay { ConversationPeekOverlay(conversationId: conversation.id, avatarSize: MeeshyControlSize.compact) }

                Text(conversation.name)
                    .font(MeeshyFont.relative(MeeshyFont.calloutSize, weight: .medium))
                    .foregroundStyle(theme.textPrimary)
                    .lineLimit(1)

                Spacer()
            }
            .padding(.vertical, MeeshySpacing.xs)
            .contentShape(Rectangle())
        }
        .accessibilityLabel("\(conversation.name), \(conversation.type.displayName)")
        .conversationPeekSpeech(conversationId: conversation.id)
    }
}

import MeeshySDK
import MeeshyUI
import SwiftUI

/// « Généré par IA » (#24282, décision du porteur du 2026-12-17) : posée au-dessus de tout message écrit par une
/// intelligence artificielle, les anciens compris, dans les trois modes de lecture. Elle dit QUOI, jamais qui.
struct AgentGeneratedLabel: View, Equatable {
    let isDark: Bool

    nonisolated static func applies(to message: MeeshyMessage) -> Bool {
        message.messageSource == .agent && !message.isDeleted
    }

    var body: some View {
        HStack(spacing: MeeshySpacing.xs) {
            Image(systemName: AgentWording.iconName)
                .font(.caption2.weight(.medium))
            Text(AgentWording.generated)
                .font(.caption2)
                .lineLimit(1)
        }
        .foregroundStyle(MeeshyColors.textMuted(isDark: isDark))
        .padding(.horizontal, MeeshySpacing.xs)
        .padding(.bottom, MeeshySpacing.xxs)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(AgentWording.generated)
    }
}

/// D'où vient un message, au-dessus de son texte : un Bring, une intelligence artificielle. Les trois modes de lecture
/// montent cette vue, donc une origine s'affiche partout ou nulle part.
struct MessageOriginLabels: View, Equatable {
    let isBring: Bool
    let isAgentGenerated: Bool
    let isDark: Bool

    var body: some View {
        if isBring { BubbleBringIndicator(isDark: isDark).equatable() }
        if isAgentGenerated { AgentGeneratedLabel(isDark: isDark).equatable() }
    }

    nonisolated static func spoken(isBring: Bool, isAgentGenerated: Bool) -> [String] {
        [isBring ? BringMarkPresentation.word : nil, isAgentGenerated ? AgentWording.generated : nil].compactMap { $0 }
    }
}

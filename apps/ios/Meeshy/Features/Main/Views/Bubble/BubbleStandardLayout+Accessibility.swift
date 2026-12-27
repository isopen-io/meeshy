// MARK: - BubbleStandardLayout — libellé VoiceOver de la bulle
//
// Extrait de `BubbleStandardLayout.swift`, hors budget de taille : le lot
// #8892 ajoute « est dans la conversation » à l'avatar de l'auteur, on
// extrait d'abord le libellé combiné, on ajoute ensuite.

import SwiftUI
import MeeshySDK
import MeeshyUI

extension BubbleStandardLayout {

    var messageAccessibilityLabel: AttributedString {
        var parts = SpokenLabel()
        if !content.isMe, let senderName = content.senderName {
            parts.append(senderName)
        } else if !content.isMe {
            parts.append(String(localized: "a11y.message.unknown_sender", bundle: .main))
        }
        if let replyLabel = replyAccessibilityLabel {
            parts.append(replyLabel)
        }
        if let spokenText = MessageAccessibilityLabelComposer.spokenText(of: content, locale: .current) {
            parts.append(spokenText)
        }
        parts.append(contentsOf: MessageAccessibilityLabelComposer.mediaAccessibilityParts(visual: visualAttachments, audio: audioAttachments))
        parts.append(contentsOf: Self.nonMediaAccessibilityParts(
            hasSharedPlace: content.location != nil,
            nonMedia: nonMediaAttachments,
            isVeiled: MessageAccessibilityLabelComposer.isVeiled(content)
        ))
        parts.append(content.meta.timeString)
        if content.isMe {
            parts.append(MessageAccessibilityLabelComposer.deliveryStatusAccessibilityLabel(content.meta.deliveryStatus))
        }
        if content.editedAt != nil {
            parts.append(BubbleEditMark.accessibilityLabel(byModerator: content.editedByModerator))
        }
        parts.append(contentsOf: MessageOriginLabels.spoken(isBring: content.isBring, isAgentGenerated: content.isAgentGenerated))
        if content.isPinned {
            parts.append(String(localized: "a11y.message.pinned", bundle: .main))
        }
        parts.append(contentsOf: MessageProtectionChrome.accessibilityLabels(for: content.protection) + [BubbleDeviceLayerMark.spokenLabel(for: content.deviceLayerIntegrity), content.isExternal ? ExternalOriginMark.spokenLabel : nil].compactMap { $0 })
        let summaries = content.reactions
        if !summaries.isEmpty {
            let reactionText = summaries.map { "\($0.emoji) \($0.count)" }.joined(separator: ", ")
            parts.append(String(format: String(localized: "a11y.message.reactions", bundle: .main), reactionText))
        }
        return parts.text
    }
}

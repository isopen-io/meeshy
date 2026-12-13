//
//  ConversationBackgroundConfig.swift
//  Meeshy
//
//  Configuration du fond animé de conversation. Découpé de
//  ConversationAnimatedBackground (#23082).
//

import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Configuration

struct ConversationBackgroundConfig: nonisolated Equatable {
    let conversationType: Conversation.ConversationType
    let isEncrypted: Bool
    let isE2EEncrypted: Bool
    let memberCount: Int
    let topLanguages: [String]
    let accentHex: String
    let secondaryHex: String
    let isDarkMode: Bool
    let groupEndHex: String
    let groupColorFadeDuration: Double

    var accentColor: Color { Color(hex: accentHex) }
    var secondaryColor: Color { Color(hex: secondaryHex) }
    var groupStartColor: Color { Color(hex: accentHex) }
    var groupEndColor: Color { Color(hex: groupEndHex) }

    init(
        conversationType: Conversation.ConversationType = .direct,
        isEncrypted: Bool = false,
        isE2EEncrypted: Bool = false,
        memberCount: Int = 2,
        topLanguages: [String] = [],
        accentHex: String = MeeshyColors.brandPrimaryHex,
        secondaryHex: String = MeeshyColors.indigo400Hex,
        isDarkMode: Bool = ThemeManager.shared.mode.isDark,
        groupEndHex: String? = nil,
        groupColorFadeDuration: Double = 10.0
    ) {
        self.conversationType = conversationType
        self.isEncrypted = isEncrypted
        self.isE2EEncrypted = isE2EEncrypted
        self.memberCount = memberCount
        self.topLanguages = topLanguages
        self.accentHex = accentHex
        self.secondaryHex = secondaryHex
        self.isDarkMode = isDarkMode
        self.groupEndHex = groupEndHex ?? "9933CC"
        self.groupColorFadeDuration = groupColorFadeDuration
    }

    /// Create config from a v2 Conversation model
    init(from conversation: Conversation, isDarkMode: Bool = ThemeManager.shared.mode.isDark, topLanguages: [String] = []) {
        self.conversationType = conversation.type
        self.isEncrypted = conversation.encryptionMode != nil
        self.isE2EEncrypted = conversation.encryptionMode == "e2ee"
        self.memberCount = conversation.memberCount
        self.topLanguages = topLanguages
        let palette = conversation.displayPalette(isDark: isDarkMode)
        self.accentHex = palette.primary
        self.secondaryHex = palette.secondary
        self.isDarkMode = isDarkMode
        self.groupEndHex = palette.accent
        self.groupColorFadeDuration = 10.0
    }

    // MARK: - Computed

    var baseAnimationStyle: BaseAnimationStyle {
        switch conversationType {
        case .direct:
            return .intimate
        case .group:
            return .group
        case .community:
            return .community
        case .public, .global, .channel, .broadcast:
            return .global
        case .bot:
            return .intimate
        }
    }

    var showEncryptionOverlay: Bool {
        isEncrypted || isE2EEncrypted
    }

    var showMultilingualOverlay: Bool {
        topLanguages.count >= 3
    }

    enum BaseAnimationStyle {
        case intimate
        case group
        case community
        case global
    }

    /// Master switch for the conversation background's continuous animations.
    /// Disabled by product decision (battery): the parent's four `repeatForever`
    /// animations PLUS each decorative sub-component's own pulse/orbit
    /// re-evaluated SwiftUI bodies at up to 120 Hz (ProMotion) the entire time a
    /// conversation was open — pegging the main thread and heating the device
    /// (`ConversationAnimatedBackground.body` was the
    /// hottest app symbol). When `false`, every animation kickoff early-returns
    /// and the background renders its STATIC resting composition (gradient +
    /// overlays at phase 0). Flip to `true` — or drive it from a scroll/typing
    /// signal — to re-arm motion.
    static let animationsEnabled = false
}

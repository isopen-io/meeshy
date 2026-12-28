import MeeshySDK
import MeeshyUI
import SwiftUI

/// Ce que cette conversation montre par défaut (#26315) : comme le réglage général, toujours traduire, ou toujours
/// l'original. Miroir de `apps/web/src/components/conversation-options-section.tsx`.
nonisolated enum ConversationTranslationChoice: String, CaseIterable, Identifiable, Sendable {
    case inherit, translated, original

    var id: Self { self }

    /// Le choix tel que la loi le lit : absent, celui du compte ; illisible, l'original.
    init(served: String?) {
        self = served.map { Self(rawValue: $0) ?? .original } ?? .inherit
    }

    static var title: String {
        String(localized: "conversation.prefs.translation", defaultValue: "Traduction", bundle: .main)
    }

    var label: String {
        switch self {
        case .inherit:
            String(localized: "conversation.prefs.translation.inherit", defaultValue: "Comme le réglage général", bundle: .main)
        case .translated:
            String(localized: "conversation.prefs.translation.translated", defaultValue: "Toujours traduire", bundle: .main)
        case .original:
            String(localized: "conversation.prefs.translation.original", defaultValue: "Toujours l’original", bundle: .main)
        }
    }
}

struct ConversationTranslationDisplayMenu: View {
    let choice: ConversationTranslationChoice
    let onSelect: (ConversationTranslationChoice) -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        Menu {
            Picker(ConversationTranslationChoice.title, selection: Binding(get: { choice }, set: { onSelect($0) })) {
                ForEach(ConversationTranslationChoice.allCases) { Text(verbatim: $0.label).tag($0) }
            }
        } label: {
            HStack(spacing: MeeshySpacing.xs) {
                Text(verbatim: choice.label)
                    .font(MeeshyFont.relative(MeeshyFont.labelSize))
                    .multilineTextAlignment(.trailing)
                Image(systemName: "chevron.up.chevron.down")
                    .font(MeeshyFont.relative(MeeshyIconSize.xxs, weight: .semibold))
            }
            .foregroundStyle(theme.textMuted)
            .meeshyTapTarget()
        }
        .accessibilityLabel(Text(verbatim: ConversationTranslationChoice.title))
        .accessibilityValue(Text(verbatim: choice.label))
        .accessibilityIdentifier("conversation-prefs-translation")
    }
}

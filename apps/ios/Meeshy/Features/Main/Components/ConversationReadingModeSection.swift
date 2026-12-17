import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - L'affichage du fil, réglé avec le fond (#24154)
//
// Le mode d'affichage (Bulles, Script, Focal, Résumé, Rivière) a quitté
// l'en-tête du fil (#24154) : c'est un réglage de la conversation, il vit
// à côté de son fond. La section lit le MÊME contrôleur que le fil
// (`ReadingModeController`, même magasin, mêmes capacités via
// `LentilleReadingModeContext.threadCapabilities`) ; choisir écrit la
// préférence collante et le fil ouvert dessous la relit aussitôt
// (`ReadingModeSelectionChange`).

/// La section s'offre-t-elle ? Modes de lecture coupés, la loi ne rend que
/// Bulles et rien n'est à choisir — même règle que l'ancienne puce d'en-tête.
enum ConversationReadingModeOffer {
    static func isOffered(_ capabilities: ReadingModeOrchestrator.ReadingModeCapabilities) -> Bool {
        capabilities.availableModes.contains { $0 != .bubbles }
    }
}

struct ConversationReadingModeSection: View {
    @ObservedObject var controller: ReadingModeController
    let capabilities: ReadingModeOrchestrator.ReadingModeCapabilities
    let accentColor: String

    @Environment(\.colorScheme) private var colorScheme
    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        VStack(spacing: 0) {
            row(
                title: String(localized: "reading_mode.menu.auto", defaultValue: "Automatique", bundle: .main),
                subtitle: nil,
                systemImage: "wand.and.stars",
                isSelected: controller.isAuto,
                isAvailable: true
            ) { controller.resetToAuto() }
            ForEach(ReadingModeLensCatalog.rows(capabilities: capabilities, currentMode: controller.mode)) { lens in
                Divider().opacity(MeeshyOpacity.medium)
                row(
                    title: ReadingModeLensCatalog.title(for: lens.mode),
                    subtitle: ReadingModeLensCatalog.subtitle(for: lens),
                    systemImage: nil,
                    isSelected: !controller.isAuto && lens.isCurrent,
                    isAvailable: lens.isAvailable
                ) { controller.select(lens.mode) }
            }
        }
    }

    private func row(
        title: String,
        subtitle: String?,
        systemImage: String?,
        isSelected: Bool,
        isAvailable: Bool,
        action: @escaping () -> Void
    ) -> some View {
        Button {
            HapticFeedback.light()
            action()
        } label: {
            HStack(spacing: MeeshySpacing.md) {
                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    if let systemImage {
                        Label(title, systemImage: systemImage)
                            .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                    } else {
                        Text(title)
                            .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                    }
                    if let subtitle {
                        Text(subtitle)
                            .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                            .foregroundStyle(theme.textMuted)
                    }
                }
                .foregroundStyle(theme.textPrimary)
                Spacer(minLength: MeeshySpacing.sm)
                if isSelected {
                    Image(systemName: "checkmark.circle.fill")
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                        .foregroundStyle(Color(hex: accentColor))
                        .accessibilityHidden(true)
                }
            }
            .frame(minHeight: 44)
            .padding(.vertical, MeeshySpacing.xs)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!isAvailable || isSelected)
        .opacity(isAvailable ? 1 : MeeshyOpacity.strong)
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
    }
}

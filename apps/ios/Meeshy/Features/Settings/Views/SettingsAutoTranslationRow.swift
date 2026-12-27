import MeeshySDK
import MeeshyUI
import SwiftUI

/// « Traduire automatiquement en français » (#26315) : un choix volontaire, éteint tant que la personne ne l'a pas
/// fait, et gardé par son compte. Miroir de `apps/web/src/routes/settings-auto-translation.tsx`.
nonisolated struct AutoTranslationSetting: Equatable, Sendable {
    let isOn: Bool
    let title: String

    init(preferences: ApplicationPreferences, interfaceLanguage: String) {
        isOn = TranslationDisplay.Setting(rawValue: preferences.translationDisplay) == .translated
        title = String(format: String(localized: "settings.auto_translation", defaultValue: "Traduire automatiquement en %@",
                                      bundle: .main),
                       Locale(identifier: interfaceLanguage).localizedString(forLanguageCode: interfaceLanguage) ?? interfaceLanguage)
    }

    static var note: String {
        String(localized: "settings.auto_translation.info",
               defaultValue: "Une traduction peut contenir des erreurs. L’original reste à un geste.",
               bundle: .main)
    }

    static func apply(_ isOn: Bool, language: String, to preferences: inout ApplicationPreferences) {
        apply(display: isOn ? "translated" : "original", language: language, to: &preferences)
    }

    /// Le choix part avec la langue vers laquelle traduire : le serveur s'en sert pour ce qu'il écrit lui-même.
    static func apply(display: String, language: String, to preferences: inout ApplicationPreferences) {
        preferences.translationDisplay = display
        preferences.translationLanguage = language
    }
}

struct SettingsAutoTranslationRow: View {
    @ObservedObject var preferences: UserPreferencesManager
    let tint: Color

    private var theme: ThemeManager { ThemeManager.shared }
    private var language: String { AppGroupInterfaceLanguageStore().publishedCode ?? "fr" }

    var body: some View {
        let setting = AutoTranslationSetting(preferences: preferences.application, interfaceLanguage: language)
        HStack(spacing: MeeshySpacing.md) {
            Image(systemName: "translate")
                .font(MeeshyFont.relative(MeeshyIconSize.sm, weight: .medium))
                .foregroundStyle(tint)
                .frame(minWidth: 28, minHeight: 28)
                .background(RoundedRectangle(cornerRadius: MeeshyRadius.xs).fill(tint.opacity(MeeshyOpacity.light)))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(verbatim: setting.title)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                    .foregroundStyle(theme.textPrimary)
                Text(verbatim: AutoTranslationSetting.note)
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                    .foregroundStyle(theme.textMuted)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityHidden(true)
            Toggle("", isOn: Binding(
                get: { setting.isOn },
                set: { isOn in
                    let language = language
                    preferences.updateApplication { AutoTranslationSetting.apply(isOn, language: language, to: &$0) }
                }
            ))
            .labelsHidden()
            .tint(tint)
            .accessibilityLabel(Text(verbatim: setting.title))
            .accessibilityHint(Text(verbatim: AutoTranslationSetting.note))
            .accessibilityIdentifier("settings.auto-translation")
        }
        .padding(.horizontal, MeeshySpacing.mdPlus)
        .padding(.vertical, MeeshySpacing.smPlus)
        .frame(minHeight: MeeshyControlSize.tapTarget)
    }
}

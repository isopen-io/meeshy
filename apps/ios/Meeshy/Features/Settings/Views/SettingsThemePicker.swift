import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Les segments de thème des Réglages** — Auto, Clair, Sombre, en
/// `MeeshySegmented` du kit, posés SOUS la rangée Thème. La vue ne
/// touche pas au `ThemeManager` : elle montre la sélection reçue et rend le
/// choix à l'écran, qui l'applique et le synchronise au compte.
struct SettingsThemePicker: View {
    let selection: ThemePreference
    let onSelect: (ThemePreference) -> Void

    var body: some View {
        MeeshySegmented(
            String(localized: "settings.theme", bundle: .main),
            selection: Binding(get: { selection }, set: { onSelect($0) }),
            options: Self.options,
            tone: .theme
        )
    }

    /// Les trois choix du kit : le glyphe et le titre de chaque préférence. La
    /// pastille voyage d'un segment à l'autre sous le ressort `morph` de K26.
    static var options: [MeeshySegmentedOption<ThemePreference>] {
        ThemePreference.allCases.map { MeeshySegmentedOption(id: $0, title: label(for: $0), systemImage: $0.icon) }
    }

    /// `ThemePreference.label` (SDK) rend du français en dur, qui fuyait tel
    /// quel dans les six autres langues de l'interface.
    static func label(for pref: ThemePreference) -> String {
        switch pref {
        case .system: return String(localized: "settings.theme.auto", defaultValue: "Auto", bundle: .main)
        case .light: return String(localized: "settings.theme.light", defaultValue: "Clair", bundle: .main)
        case .dark: return String(localized: "settings.theme.dark", defaultValue: "Sombre", bundle: .main)
        }
    }
}

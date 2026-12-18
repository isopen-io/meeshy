import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Les deux feuilles que la barre monte elle-même** : le choix de la langue
/// d'envoi (Prisme Linguistique) et les dix cadres à mots ouverts par un
/// appui long sur l'envoi (#5326). Elles sont montées sur la barre, pas chez
/// l'hôte : le texte qu'elles rendent est celui du champ, qui vit dans la
/// barre — chez l'hôte, il aurait été relu un tour de run loop trop tard.
struct ComposerBarSheets: ViewModifier {
    let languagePicker: Binding<Bool>
    let textStickers: Binding<Bool>
    let isDark: Bool
    let text: String
    let accentColor: String
    let onSendTextSticker: (StickerTemplate) -> Void
    let onLanguage: (DetectedLanguage) -> Void

    func body(content: Content) -> some View {
        content
            .sheet(isPresented: languagePicker) {
                LanguagePickerSheet(
                    style: isDark ? .dark : .light,
                    onSelect: { lang in
                        onLanguage(DetectedLanguage.find(code: lang.id)
                                   ?? DetectedLanguage(id: lang.id, code: lang.id, flag: lang.flag, name: lang.name))
                    },
                    onDismiss: { languagePicker.wrappedValue = false }
                )
            }
            .sheet(isPresented: textStickers) {
                ComposerTextStickerSheet(
                    text: text.trimmingCharacters(in: .whitespacesAndNewlines),
                    accentColor: accentColor,
                    onPick: onSendTextSticker
                )
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
            }
    }
}

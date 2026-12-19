import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Les deux feuilles que la barre monte elle-même** : le choix de la langue
/// d'envoi (Prisme Linguistique) et la feuille de l'appui long sur le sticker —
/// les stickers vivants, et les cadres à mots du champ (#24574, #5326). Elles
/// sont montées sur la barre, pas chez l'hôte : le texte qu'elles rendent est
/// celui du champ, qui vit dans la barre — chez l'hôte, il aurait été relu un
/// tour de run loop trop tard.
struct ComposerBarSheets: ViewModifier {
    let languagePicker: Binding<Bool>
    /// La demande de la feuille de l'appui long sur le sticker ; `nil` : fermée.
    let liveStickers: Binding<ComposerLiveStickerRequest?>
    let isDark: Bool
    let text: String
    let accentColor: String
    let onSendTextSticker: (StickerTemplate) -> Void
    let onLanguage: (DetectedLanguage) -> Void

    /// Ce qui suit la fermeture de la feuille des stickers : « Tous les stickers » ouvre le panneau après son départ,
    /// quand le champ a fini de reprendre le focus.
    @State private var afterDismiss: (() -> Void)?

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
            .sheet(item: liveStickers, onDismiss: { afterDismiss?(); afterDismiss = nil }) { request in
                ComposerLiveStickerSheet(request: request, text: text, accentColor: accentColor,
                                         onSendTextSticker: onSendTextSticker,
                                         onAllStickers: { afterDismiss = request.onAllStickers })
            }
    }
}

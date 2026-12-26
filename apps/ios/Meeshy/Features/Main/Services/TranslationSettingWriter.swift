import Foundation
import MeeshySDK
import MeeshyUI

/// **Régler la traduction automatique sans quitter ce qu'on lit** (#26427, #26428) : la feuille de traduction et l'offre
/// au-dessus du champ écrivent par les mêmes chemins que l'onglet Options et que l'écran des réglages. Ce que la loi rend
/// s'écrit tel quel ; un refus défait l'écran et se dit.
@MainActor
struct TranslationSettingWriter {
    var store: ConversationStore = .shared
    /// L'écran des réglages : immédiat, gardé hors ligne, envoyé une fois les bascules posées.
    var updateAccount: @MainActor ((inout ApplicationPreferences) -> Void) -> Void = { UserPreferencesManager.shared.updateApplication($0) }
    var sayRefused: @MainActor () -> Void = { FeedbackToastManager.shared.showError(TranslationSettingWriter.refusal) }

    static var refusal: String {
        String(localized: "translation.setting.refused", defaultValue: "Le réglage n’a pas pu être enregistré.", bundle: .main)
    }

    /// - Parameter known: la conversation telle que le fil la tient, pour un magasin qui ne la connaît pas encore.
    /// - Returns: `false` quand la passerelle a refusé et que l'écran est revenu.
    @discardableResult
    func write(_ mutation: UserStateMutation, in conversationId: String, known: MeeshyConversation?) async -> Bool {
        if let known, await store.conversation(id: conversationId) == nil { await store.hydrateMetadata([known]) }
        do {
            try await store.apply(mutation, for: conversationId)
            return true
        } catch {
            sayRefused()
            return false
        }
    }

    func writeAccount(_ display: String, language: String) {
        updateAccount { AutoTranslationSetting.apply(display: display, language: language, to: &$0) }
    }
}

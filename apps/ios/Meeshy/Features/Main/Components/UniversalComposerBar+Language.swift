import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La langue de ce qu'on écrit** (#26317) — celle de l'interface, celle choisie par la pastille, ou celle que
/// l'auteur confirme à l'envoi. Un choix fait à la main tient tant que la barre reste ouverte ; une réponse à la
/// question ne vaut que pour le texte sur lequel elle portait.
extension UniversalComposerBar {

    func declareLanguage(_ code: String) {
        languageGate = ComposeLanguageGate()
        currentLanguage = code
        onLanguageChange?(code)
    }

    /// Vrai : l'envoi attend une réponse, rien ne part et le texte reste.
    func holdsForLanguage() -> Bool {
        // Un hôte qui n'emporte pas la langue ne la demande pas.
        guard !isEditMode, onLanguageChange != nil else { return false }
        return languageGate.holds(text: text, declared: currentLanguage,
                                  isDeclaredByHand: textAnalyzer.languageOverride != nil,
                                  wording: mode == .comment ? .comment : .message)
    }

    /// L'hôte relit SA langue, puis l'envoi reprend.
    func answerLanguage(_ language: String) {
        languageGate.answer(declared: currentLanguage)
        currentLanguage = language
        onLanguageChange?(language)
        handleSend()
    }

    func restoreDeclaredLanguage() {
        guard let declared = languageGate.finish(), declared != currentLanguage else { return }
        currentLanguage = declared
        onLanguageChange?(declared)
    }
}

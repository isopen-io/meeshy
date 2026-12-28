import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La langue de ce qu'on écrit** (#26317, #26727) — celle que l'hôte remet à la barre (l'interface ; dans une
/// conversation, le brouillon repris ou la dernière langue écrite là), celle choisie par la pastille, ou celle que
/// l'auteur confirme à l'envoi. Un choix fait à la main tient tant que la barre reste ouverte. Une réponse à la
/// question ne vaut que pour le texte sur lequel elle portait, sauf là où l'hôte garde la langue envoyée
/// (`languageAfterSend`) : une conversation la retient, et le message suivant s'écrit dedans sans la redemander.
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
        return languageGate.holds(text: text, declared: currentLanguage, isDeclaredByHand: textAnalyzer.languageOverride != nil,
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
        guard let declared = languageGate.finish(languageAfterSend), declared != currentLanguage else { return }
        currentLanguage = declared
        onLanguageChange?(declared)
    }
}

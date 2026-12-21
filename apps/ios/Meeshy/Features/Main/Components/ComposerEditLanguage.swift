import Foundation

/// **La langue d'un message se change EN LE MODIFIANT (#24359, H2).** Passé dix
/// mots, la langue est figée et sa pastille quitte la barre (A4) : l'édition est
/// alors le seul chemin pour la corriger. Cette loi dit sur quelle langue
/// l'édition s'ouvre, ce qu'elle déclare au serveur, et quand elle part.
enum ComposerEditLanguage {
    /// La pastille s'ouvre sur la langue du MESSAGE, jamais sur celle du brouillon.
    static func opening(messageLanguage: String?, current: String) -> String {
        DefaultComposerLanguage.resolve(editing: messageLanguage, current: current)
    }

    /// Ce que l'édition déclare : la langue choisie si l'auteur l'a changée,
    /// rien sinon — une édition de texte seul ne réécrit pas la langue.
    static func declared(chosen: String, opened: String?) -> String? {
        guard let opened, chosen != opened else { return nil }
        return chosen
    }

    /// L'édition part si le texte a changé OU si la langue a changé : corriger
    /// la langue seule est une édition à part entière.
    static func submits(content: String, originalContent: String?, declaredLanguage: String?) -> Bool {
        let trimmed = content.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        return trimmed != originalContent || declaredLanguage != nil
    }
}

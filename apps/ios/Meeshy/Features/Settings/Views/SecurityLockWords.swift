import Foundation

/// Les mots PLURIELS de la section des conversations verrouillées. Hors de
/// `SecurityConversationLockSection.swift` parce qu'une clé plurielle n'a pas
/// de valeur plate que le cliquet des écrans épinglés puisse comparer à son
/// `defaultValue` (même exclusion que `ProfileCirclesSection`).
enum SecurityLockWords {
    /// Le compte ne s'écrit qu'une fois, sur la pastille, au pluriel du
    /// catalogue (« 1 verrou », « 3 verrous ») ; « Configuré » se dit sans
    /// bouclier qui le redouble.
    static func locksText(count: Int) -> String {
        let format = String(localized: "settings.security.locks.count", defaultValue: "%lld verrous", bundle: .main)
        return String.localizedStringWithFormat(format, count)
    }

    /// Le code tapé dans la recherche, oublié : le code PIN principal le retire (#26798).
    static var removeSearchCode: String {
        String(localized: "settings.security.protectedCode.remove", defaultValue: "Retirer le code des chats protégés", bundle: .main)
    }
}

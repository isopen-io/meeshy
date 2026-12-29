import Foundation

/// Les mots PLURIELS des conversations verrouillées. Hors de
/// `ConversationProtectionSheet.swift` parce qu'une clé plurielle n'a pas
/// de valeur plate que le cliquet des écrans épinglés puisse comparer à son
/// `defaultValue` (même exclusion que `ProfileCirclesSection`).
enum SecurityLockWords {
    /// Le compte ne s'écrit qu'une fois, sous « Déverrouiller tout », au pluriel du
    /// catalogue (« 1 verrou », « 3 verrous »).
    static func locksText(count: Int) -> String {
        let format = String(localized: "settings.security.locks.count", defaultValue: "%lld verrous", bundle: .main)
        return String.localizedStringWithFormat(format, count)
    }
}

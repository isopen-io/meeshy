import Foundation

/// **Le code qui fait paraître « Chats protégés »** (#26798) : un mot ou des chiffres au choix, tapés dans la recherche
/// des chats. Il cache l'entrée, il n'ouvre aucun chat : chacun garde son propre code.
nonisolated enum ProtectedChatsCode {
    /// Plus court, une recherche ordinaire le taperait par hasard.
    static let minimumLength = 4
    /// Vérifié pendant la frappe : la dérivation reste brève. La barrière est le trousseau de cet appareil, pas elle.
    static let iterations = 2_000

    /// Ce que le clavier ajoute de lui-même (majuscule, espace de fin) ne fait pas un autre code.
    static func normalized(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines).precomposedStringWithCompatibilityMapping.lowercased()
    }

    static func isLongEnough(_ text: String) -> Bool { normalized(text).count >= minimumLength }

    /// Ce que le trousseau en garde. `nil` : trop court, ou non dérivé.
    static func credential(for text: String) -> ConversationPinCredential? {
        guard isLongEnough(text) else { return nil }
        return ConversationPinCredential.derive(pin: normalized(text), iterations: iterations)
    }

    static func matches(_ text: String, _ credential: ConversationPinCredential) -> Bool {
        isLongEnough(text) && credential.matches(normalized(text))
    }

    /// Ce texte est le code posé sur cet appareil : aucun champ ne le cherche ni ne le retient.
    @MainActor static func isInUse(_ text: String) -> Bool { ConversationLockManager.shared.isProtectedCode(text) }
}

/// Le code choisi, tapé deux fois.
nonisolated struct ProtectedChatsCodeDraft: Equatable, Sendable {
    var first = ""
    var second = ""

    var isReady: Bool {
        ProtectedChatsCode.isLongEnough(first) && ProtectedChatsCode.normalized(first) == ProtectedChatsCode.normalized(second)
    }

    /// La seconde saisie s'écarte de la première. Encore incomplète, elle ne s'en écarte pas.
    var diverges: Bool {
        !ProtectedChatsCode.normalized(first).hasPrefix(ProtectedChatsCode.normalized(second))
    }
}

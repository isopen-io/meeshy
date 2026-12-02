import Foundation

/// La clé d'idempotence d'un texte COMPOSÉ (#6915).
///
/// Un échec qui rend le texte au composeur ne défait pas la composition : le
/// nouvel appui renvoie le même message, que le serveur a peut-être déjà reçu.
/// Il porte donc la même `clientMessageId`, et la déduplication
/// `(conversationId, clientMessageId)` le reconnaît. Un texte modifié est une
/// composition nouvelle, avec sa propre clé.
public struct ComposedMessageKey: Equatable, Sendable {
    public let text: String
    public let clientMessageId: String

    public init(text: String, clientMessageId: String) {
        self.text = text
        self.clientMessageId = clientMessageId
    }

    public static func resolve(
        for text: String,
        retained: ComposedMessageKey?,
        mint: () -> String = ClientMessageId.generate
    ) -> ComposedMessageKey {
        if let retained, retained.text == text { return retained }
        return ComposedMessageKey(text: text, clientMessageId: mint())
    }
}

/// L'envoi d'un texte composé, appui après appui (#6915).
///
/// Un appui pendant l'envoi ne compose rien. Un échec retient la composition :
/// le réappui sur le même texte la renvoie sous sa clé, que le serveur
/// reconnaît s'il avait déjà reçu la première copie. Un envoi abouti la libère :
/// le même texte retapé ensuite est un second message.
@MainActor
public final class ComposedMessageSubmitter {
    public private(set) var isInFlight = false
    private var retained: ComposedMessageKey?

    nonisolated deinit {}

    public init() {}

    /// `nil` quand un envoi est déjà en vol ; l'erreur de `deliver` remonte.
    public func submit<Delivered>(
        _ text: String,
        deliver: (String) async throws -> Delivered
    ) async throws -> Delivered? {
        guard !isInFlight else { return nil }
        let composed = ComposedMessageKey.resolve(for: text, retained: retained)
        retained = nil
        isInFlight = true
        defer { isInFlight = false }
        do {
            return try await deliver(composed.clientMessageId)
        } catch {
            retained = composed
            throw error
        }
    }
}

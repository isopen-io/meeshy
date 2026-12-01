import Foundation

extension CacheCoordinator {
    /// Retire d'un message tout ce que les caches de cet acteur gardent de son
    /// contenu : sa copie dans le cache de fil (`cache.messages`) et ses
    /// traductions du cache de 24 h (mémoire ET table `translation_cache`).
    ///
    /// Appelé aux mêmes événements que la base canonique : ouverture d'une vue
    /// unique, ici ou sur un autre appareil du lecteur ; suppression ; échéance
    /// (#19305). Un message ordinaire n'y passe jamais : ses traductions restent
    /// et servent le Prisme hors ligne.
    public func eraseMessageContent(_ erasure: MessageCacheErasure, messageId: String, conversationId: String) async {
        await messages.upsertPatch(for: conversationId, itemId: messageId) { message in
            message = erasure.applied(to: message)
        }
        invalidateTranslations(for: messageId)
    }
}

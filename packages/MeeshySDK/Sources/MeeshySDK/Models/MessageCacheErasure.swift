import Foundation

/// Ce qu'un message garde dans le cache de fil (`cache.messages`) quand son
/// contenu cesse d'exister pour ce lecteur (#19305).
///
/// La base canonique scelle déjà la ligne : `MessageRecord.sealAsOpenedViewOnce`
/// pour une vue unique ouverte, `markDeleted` pour un message supprimé ou échu.
/// Le cache de fil en est une seconde copie sur le disque. Sans la même purge,
/// une vue unique ouverte sur un autre appareil y gardait son texte et ses
/// pièces, et une pierre tombale y gardait ses transcriptions.
public enum MessageCacheErasure: Sendable, Equatable {
    /// Supprimé ou échu : la bulle dit « Message supprimé », rien d'autre.
    case tombstone(at: Date)
    /// Vue unique ouverte par ce lecteur : la bulle dit `(1) · Déjà ouvert`.
    case openedViewOnce(at: Date)

    /// Le message tel que le cache doit le garder : l'enveloppe seule.
    public func applied(to message: MeeshyMessage) -> MeeshyMessage {
        var erased = message
        erased.content = ""
        erased.attachments = []
        erased.location = nil
        erased.sticker = nil
        erased.trackedLinkMap = [:]
        switch self {
        case .tombstone(let date):
            erased.deletedAt = date
        case .openedViewOnce(let date):
            erased.viewOnceOpenedAt = message.viewOnceOpenedAt ?? date
            erased.isViewOnce = true
        }
        return erased
    }
}

import Foundation

/// **Ce qui disparaît ne laisse pas de copie** (#25229). Une vue unique et un
/// éphémère ont une fin : l'appareil de l'expéditeur ne garde pas leur fichier
/// au-delà. Le flou, lui, cache sans jamais finir : sa copie est ordinaire.
public enum MediaCopyRetention {

    private static let vanishing: MessageEffectFlags = [.ephemeral, .ephemeralAfterRead, .viewOnce]

    /// L'envoi `protection` laisse-t-il une copie sur l'appareil ?
    public static func keepsCopy(sentUnder protection: MessageProtectionIntent) -> Bool {
        !protection.isViewOnce && !protection.ephemeralAfterRead && protection.ephemeralDurationSeconds == nil
    }

    /// `piece`, portée par un message aux drapeaux `messageFlags`, laisse-t-elle
    /// une copie sur l'appareil ?
    static func keepsCopy(of piece: MeeshyMessageAttachment, messageFlags: UInt32) -> Bool {
        let flags = MessageEffectFlags(rawValue: messageFlags | (piece.effectFlags ?? 0))
        return !piece.isViewOnce && flags.isDisjoint(with: vanishing)
    }
}

extension OfflineQueueItem {
    /// Le rejeu suit la même loi que l'envoi direct.
    public var keepsLocalCopies: Bool { MediaCopyRetention.keepsCopy(sentUnder: replayProtection) }
}

// apps/ios/Meeshy/Features/Main/Views/StickerHalfOpenings.swift

import Foundation
import MeeshySDK

/// **Ce que CE lecteur a déjà ouvert des moitiés de stickers à deux (#22947, `docs/product/stickers-a-deux.md`).**
///
/// Une moitié protégée s'apparie comme une autre : la loi (`StickerPairingLaw`) ne lit pas les protections. Ce type
/// dit ce que le fil en FAIT pour un lecteur, et c'est la règle du web (`sticker-duos.ts`, `openedBy`) : la fusion
/// ne paraît qu'une fois LES DEUX moitiés ouvertes par lui, et une moitié qu'il n'a pas ouverte ne fait rien
/// proposer dans la feuille. Avant, chaque moitié reste à sa place, sous sa protection.
///
/// | la moitié | ouverte par ce lecteur |
/// |---|---|
/// | supprimée | jamais : elle ne s'apparie même pas |
/// | à vue unique, elle ou une de ses pièces | jamais ici : elle s'ouvre en plein écran puis son contenu est purgé, il ne reste rien à réunir |
/// | la sienne | toujours |
/// | floutée, elle ou une de ses pièces | dès qu'il a levé le flou une fois dans la session (`BlurRevealMemory`) |
/// | éphémère encore vivante, ou sans protection | oui |
///
/// Un éphémère échu n'arrive ni au fil ni à la feuille (`ExpiredEphemeralRow`) : cette règle n'a pas à le relire.
///
/// **Une moitié protégée GARDE SA LIGNE** (`MessageRecord.keepsItsRowWhenFused`). La fusion vit dans la ligne de
/// celui qui complète, sous les protections de cette ligne ; absorber une moitié protégée lui ôterait les siennes
/// (son flou qui revient, sa flamme, sa capture noire et déclarée, son accusé de lecture), que seule sa ligne porte.
nonisolated struct StickerHalfOpenings: Hashable, Sendable {

    /// Le lecteur. `nil` : personne n'est l'auteur de rien.
    let viewerId: String?
    /// Les messages dont ce lecteur a levé le flou au moins une fois dans la session.
    let revealedOnce: Set<String>

    /// Personne, rien de révélé : seules les moitiés sans voile sont ouvertes.
    static let closed = StickerHalfOpenings(viewerId: nil, revealedOnce: [])

    /// Ce que la règle lit d'un message, quel que soit le modèle qui le porte.
    nonisolated struct Half: Equatable, Sendable {
        /// Les identifiants sous lesquels un flou levé a pu être noté : celui du serveur, et le local.
        let ids: [String]
        let senderId: String
        let isDeleted: Bool
        let holdsViewOnce: Bool
        let isBlurred: Bool
    }

    func hasOpened(_ half: Half) -> Bool {
        guard !half.isDeleted, !half.holdsViewOnce else { return false }
        if let viewerId, !viewerId.isEmpty, half.senderId == viewerId { return true }
        guard half.isBlurred else { return true }
        return hasRevealed(half.ids)
    }

    /// Le flou d'un message connu sous ces identifiants a-t-il été levé une fois ?
    func hasRevealed(_ ids: [String]) -> Bool {
        ids.contains(where: revealedOnce.contains)
    }
}

nonisolated extension StickerHalfOpenings.Half {

    /// Une ligne du fil.
    init(record: MessageRecord) {
        let protections = record.declaredProtections
        self.init(
            ids: Self.ids(serverId: record.serverId, localId: record.localId),
            senderId: record.senderId,
            isDeleted: record.deletedAt != nil,
            holdsViewOnce: protections.contains(.viewOnce),
            isBlurred: protections.contains(.blurred)
        )
    }

    /// Un message tel que la conversation le tient pour sa feuille.
    init(message: MeeshyMessage) {
        self.init(
            ids: [message.id],
            senderId: message.senderId,
            isDeleted: message.deletedAt != nil,
            holdsViewOnce: message.holdsViewOnce,
            isBlurred: message.holdsBlur
        )
    }

    static func ids(serverId: String?, localId: String) -> [String] {
        [serverId ?? "", localId].filter { !$0.isEmpty }
    }
}

nonisolated extension MessageRecord {

    /// La ligne porte-t-elle une protection que seule SA ligne sait tenir ? Alors elle n'est jamais absorbée par
    /// la fusion qu'elle compose : elle reste à sa place, comme une moitié complétée de loin. Un message peut
    /// porter une échéance sans porter le drapeau : les trois entrées concourent.
    var keepsItsRowWhenFused: Bool {
        !declaredProtections.isEmpty || expiresAt != nil || (ephemeralDuration ?? 0) > 0
    }

    /// Les protections que la ligne déclare : celles du message, une vue unique déjà ouverte, et celles de chaque
    /// pièce, par son champ OU par ses seuls drapeaux (une charge qui ne pose que les drapeaux reste protégée).
    /// Lu sur la ligne sans la décoder ; le même verdict que `MeeshyMessage.holdsViewOnce` et `holdsBlur`.
    var declaredProtections: MessageEffectFlags {
        let opened: MessageEffectFlags = viewOnceOpenedAt == nil ? [] : .viewOnce
        let ofMessage = MessageEffectFlags(rawValue: effectFlags).intersection(.lifecycleMask).union(opened)
        guard let attachmentsJson,
              let pieces = try? JSONSerialization.jsonObject(with: attachmentsJson) as? [[String: Any]]
        else { return ofMessage }
        return pieces.reduce(ofMessage) { found, piece in
            let flags = MessageEffectFlags(rawValue: (piece["effectFlags"] as? NSNumber)?.uint32Value ?? 0)
            let viewOnce: MessageEffectFlags = (piece["isViewOnce"] as? Bool) == true ? .viewOnce : []
            let blurred: MessageEffectFlags = (piece["isBlurred"] as? Bool) == true ? .blurred : []
            return found.union(flags.intersection(.lifecycleMask)).union(viewOnce).union(blurred)
        }
    }
}

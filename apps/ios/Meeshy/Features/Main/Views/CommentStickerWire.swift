import Foundation
import MeeshySDK

/// **Ce qu'un commentaire envoie de son sticker** (#23513, contrat passerelle
/// #23325) — site unique des trois composeurs de commentaire (fil, détail,
/// story).
///
/// La porte sticker pose dans la zone une image qui SAIT ce qu'elle représente
/// (`ComposerAttachment.sticker`). À l'envoi, une seule règle :
/// - une RÉFÉRENCE voyage seule, sans son image : la passerelle refuse une
///   référence posée à côté d'une pièce, d'un lieu ou d'un média cité, parce
///   que l'ancien lecteur dessinerait la pièce et le nouveau la référence ;
/// - à côté d'autre chose, elle perd sa référence et part comme un descripteur
///   hérité avec son image, en tête des pièces — l'image que le rendu lit ;
/// - un descripteur hérité part toujours avec son image ;
/// - une image qui ne représente rien qu'on sache dessiner part comme une
///   image ordinaire.
enum CommentStickerWire {

    struct Plan {
        let sticker: MessageSticker?
        /// Les pièces qui partent, dans l'ordre d'envoi.
        let pieces: [ComposerAttachment]
    }

    static func plan(zone: [ComposerAttachment], carriesPlaceOrCitation: Bool) -> Plan {
        guard let index = zone.firstIndex(where: { $0.sticker?.ifWireWorthy != nil }),
              let sticker = zone[index].sticker?.ifWireWorthy else {
            return Plan(sticker: nil, pieces: zone)
        }
        let image = zone[index]
        var others = zone
        others.remove(at: index)
        guard sticker.ref != nil else { return Plan(sticker: sticker, pieces: [image] + others) }
        if others.isEmpty && !carriesPlaceOrCitation { return Plan(sticker: sticker, pieces: []) }
        return Plan(sticker: withoutReference(sticker), pieces: [image] + others)
    }

    /// Ce que l'hôte envoie : les médias en partance et le sticker. Un hôte
    /// qui ne porte qu'un média (la story) prend le premier — l'image du
    /// sticker, quand elle voyage.
    static func outgoing(zone: [ComposerAttachment], carriesPlaceOrCitation: Bool)
        -> (media: [PendingCommentMedia], sticker: MessageSticker?) {
        let plan = plan(zone: zone, carriesPlaceOrCitation: carriesPlaceOrCitation)
        return (CommentComposerStaging.pendingMedia(in: plan.pieces), plan.sticker)
    }

    private static func withoutReference(_ sticker: MessageSticker) -> MessageSticker? {
        MessageSticker(templateId: sticker.templateId, slots: sticker.slots, animation: sticker.animation,
                       emoji: sticker.displayedEmoji, stickerId: sticker.stickerId).ifWireWorthy
    }
}

extension CommentStickerPiece {

    /// Ce que le choix de la feuille REPRÉSENTE — le descripteur qu'une bulle
    /// porterait pour le même choix.
    static func descriptor(for choice: StickerSheetChoice) -> MessageSticker? {
        switch choice {
        case .emoji(let emoji): return .emoji(emoji)
        case .library(let item): return MessageSticker.library(item.id)
        case .template(let gabarit, let slots): return .template(gabarit, slots: slots)
        case .locationTemplate(let lieu, let gabarit):
            return .template(gabarit, slots: ConversationStickerRendering.locationSlots(for: lieu))
        case .mee(let mee): return mee.messageSticker
        case .instant(let instant, let slots, let live): return instant.messageSticker(slots: slots, live: live)
        case .vivant(let vivant, let slots): return vivant.messageSticker(slots: slots)
        case .packItem(let pack, let item): return pack.messageSticker(for: item)
        case .catalogue(let pick): return pick.messageSticker
        case .reference(let pick): return .byReference(pick.reference)
        case .mention: return nil
        }
    }
}

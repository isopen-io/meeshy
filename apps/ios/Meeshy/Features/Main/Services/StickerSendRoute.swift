import Foundation
import MeeshySDK

/// Le chemin d'envoi d'un sticker (#23147).
///
/// Un sticker que TOUT lecteur dessine depuis son descripteur part par sa
/// RÉFÉRENCE, sans aucun octet téléversé : aujourd'hui l'emoji, dont la
/// passerelle prouve la clé et projette le glyphe pour les anciens lecteurs
/// (#23142). Le reste garde l'image rendue jusqu'à ce que la passerelle sache
/// prouver sa référence (manifeste de pack, identifiant opaque de « Mes
/// stickers », média KLIPY).
///
/// Une conversation chiffrée ne reçoit jamais la référence en clair : elle
/// suit le chemin de l'image, dont la garde E2EE refuse l'envoi (#11379).
nonisolated enum StickerSendRoute: Equatable {
    case reference(MessageSticker)
    case picture

    static func route(for sticker: MessageSticker?, endToEnd: Bool) -> StickerSendRoute {
        guard !endToEnd, let sticker, case .emoji = sticker.ref else { return .picture }
        guard sticker.templateId?.isEmpty ?? true, sticker.slots.isEmpty, sticker.stickerId == nil else { return .picture }
        return .reference(sticker)
    }

    /// L'envoi d'un sticker par sa référence : ni texte, ni pièce jointe.
    static func outgoing(
        sticker: MessageSticker,
        conversationId: ConversationID,
        relation: MessageRelation,
        protection: MessageProtectionIntent?,
        originalLanguage: String
    ) -> OutgoingMessage {
        OutgoingMessage(
            conversationId: conversationId,
            content: "",
            relation: relation,
            attachments: OutgoingAttachments(ids: nil, previews: nil),
            protection: protection,
            originalLanguage: originalLanguage,
            sticker: sticker
        )
    }

    /// Envoie un sticker par sa référence quand la loi le permet (#23147), sinon
    /// passe la main au chemin de l'image (`picture`). Par référence, la bulle
    /// optimiste le dessine depuis son descripteur, et l'envoi suit le chemin
    /// d'un texte (socket d'abord, REST, file hors ligne), protection armée comprise.
    @MainActor
    static func dispatch(_ pending: PendingSticker, route: OutgoingReplyRoute, composer: inout ConversationComposerState,
                         viewModel: ConversationViewModel, picture: (PendingSticker) -> Void) {
        guard case .reference(let sticker) = self.route(for: pending.sticker, endToEnd: viewModel.endToEndPieceRefusal != nil) else {
            return picture(pending)
        }
        let language = composer.selectedLanguage
        let outgoing = outgoing(
            sticker: sticker, conversationId: ConversationID(viewModel.conversationId),
            relation: ComposerSendRelation.of(route, citing: nil),
            protection: viewModel.captureArmedProtection(replyingTo: route.replyToId), originalLanguage: language
        )
        ReplyContextCleaner(conversationId: viewModel.conversationId).clear(pendingReplyReference: &composer.pendingReplyReference)
        viewModel.stopTypingEmission()
        HapticFeedback.light()
        Task { _ = await viewModel.send(outgoing) }
    }
}

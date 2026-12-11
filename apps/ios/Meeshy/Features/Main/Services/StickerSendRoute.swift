import Foundation
import MeeshySDK

/// Le chemin d'envoi d'un sticker (#23147).
///
/// Un sticker que TOUT lecteur dessine depuis sa RÉFÉRENCE part par elle, sans
/// aucun octet téléversé : l'emoji, dont la passerelle prouve la clé et projette
/// le glyphe pour les anciens lecteurs (#23142), et la référence de pack, de
/// bibliothèque ou de fournisseur, que la passerelle prouve et réécrit (G4) —
/// un message `sticker`, une référence, zéro pièce jointe. Le reste (gabarit,
/// Mee, image d'un pack d'hier) garde l'image rendue.
///
/// Une conversation chiffrée ne reçoit jamais la référence en clair : elle
/// suit le chemin de l'image, dont la garde E2EE refuse l'envoi (#11379), et
/// une référence choisie y est refusée avant tout transport, avec la même phrase.
nonisolated enum StickerSendRoute: Equatable {
    case reference(MessageSticker)
    case picture

    static func route(for sticker: MessageSticker?, endToEnd: Bool) -> StickerSendRoute {
        guard !endToEnd, let sticker, let ref = sticker.ref else { return .picture }
        guard sticker.templateId?.isEmpty ?? true, sticker.slots.isEmpty, sticker.stickerId == nil else { return .picture }
        if case .emoji = ref { return .reference(sticker) }
        // Une référence prouvée par la passerelle est TOUT le sticker : aucun emoji hérité à côté (G4).
        return (sticker.emoji ?? "").isEmpty ? .reference(sticker) : .picture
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
        send(sticker, route: route, composer: &composer, viewModel: viewModel)
    }

    /// Un sticker choisi PAR SA RÉFÉRENCE dans la feuille (#23147) : il n'a pas d'image à rendre. Hors chiffrement
    /// il part aussitôt ; dans une conversation que cet appareil sait chiffrée (mode servi ou mémoire « vue e2ee
    /// reste e2ee »), rien ne part — `refused` reçoit la phrase que le chemin de l'image y dit déjà.
    @MainActor
    static func dispatch(_ reference: StickerReference, route: OutgoingReplyRoute, composer: inout ConversationComposerState,
                         viewModel: ConversationViewModel, refused: (String) -> Void) {
        let refusal = viewModel.endToEndPieceRefusal
        guard case .reference(let sticker) = self.route(for: MessageSticker.byReference(reference), endToEnd: refusal != nil) else {
            return refused((refusal ?? .contentUnsealable).userMessage)
        }
        send(sticker, route: route, composer: &composer, viewModel: viewModel)
    }

    @MainActor
    private static func send(_ sticker: MessageSticker, route: OutgoingReplyRoute, composer: inout ConversationComposerState,
                             viewModel: ConversationViewModel) {
        let language = composer.selectedLanguage
        let message = Self.outgoing(
            sticker: sticker, conversationId: ConversationID(viewModel.conversationId),
            relation: ComposerSendRelation.of(route, citing: nil),
            protection: viewModel.captureArmedProtection(replyingTo: route.replyToId), originalLanguage: language
        )
        ReplyContextCleaner(conversationId: viewModel.conversationId).clear(pendingReplyReference: &composer.pendingReplyReference)
        viewModel.stopTypingEmission()
        HapticFeedback.light()
        Task { _ = await viewModel.send(message) }
    }
}

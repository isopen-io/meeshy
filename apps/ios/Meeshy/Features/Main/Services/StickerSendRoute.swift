import Foundation
import MeeshySDK
import SwiftUI

/// Le chemin d'envoi d'un sticker (#23147).
///
/// Un sticker que TOUT lecteur dessine depuis sa RÉFÉRENCE part par elle, sans
/// aucun octet téléversé : l'emoji, dont la passerelle prouve la clé et projette
/// le glyphe pour les anciens lecteurs (#23142), et la référence de pack, de
/// bibliothèque ou de fournisseur, que la passerelle prouve et réécrit (G4) —
/// un message `sticker`, une référence, zéro pièce jointe. Le reste (gabarit,
/// Mee, image d'un pack d'hier) garde l'image rendue.
///
/// Une conversation chiffrée ne reçoit jamais la référence en clair. Un sticker
/// de pack, un emoji ou un média de fournisseur y part SCELLÉ (#23431, décision
/// #23141 § 6) : la référence voyage dans le contenu chiffré, avec l'empreinte du
/// manifeste cité pour un pack, sous un texte de repli ; le type extérieur reste
/// `text` et aucun octet n'est téléversé. Un sticker de bibliothèque garde le
/// chemin de l'image, dont la garde E2EE refuse l'envoi (#11379), jusqu'à #10789.
nonisolated enum StickerSendRoute: Equatable {
    case reference(MessageSticker)
    /// La référence part scellée dans le contenu chiffré.
    case sealed(StickerReference)
    case picture

    static func route(for sticker: MessageSticker?, endToEnd: Bool) -> StickerSendRoute {
        guard let sticker, let ref = sticker.ref else { return .picture }
        guard sticker.templateId?.isEmpty ?? true, sticker.slots.isEmpty, sticker.stickerId == nil else { return .picture }
        if endToEnd { return sticker.animation == nil ? sealedRoute(of: ref, legacyEmoji: sticker.emoji) : .picture }
        if case .emoji = ref { return .reference(sticker) }
        // Une référence prouvée par la passerelle est TOUT le sticker : aucun emoji hérité à côté (G4).
        return (sticker.emoji ?? "").isEmpty ? .reference(sticker) : .picture
    }

    private static func sealedRoute(of ref: StickerReference, legacyEmoji: String?) -> StickerSendRoute {
        switch ref {
        case .emoji: .sealed(ref)
        case .pack, .provider: (legacyEmoji ?? "").isEmpty ? .sealed(ref) : .picture
        case .user: .picture
        }
    }

    /// Ce qui se scelle pour `ref` : un pack se prouve contre SON manifeste, lu dans le cache par empreinte et
    /// jamais téléchargé ici — sans lui, rien ne part (`nil`), plutôt qu'un pack sans empreinte que le
    /// destinataire ne pourrait pas juger. Le genre `user` ne se scelle pas.
    static func seal(_ ref: StickerReference, manifests: any StickerPackManifestProviding,
                     prism: [String]) async -> SealedSticker? {
        guard case .pack(let pack) = ref else { return SealedStickerProof.sealing(ref, manifest: nil, prism: prism) }
        guard let key = StickerPackRevisionKey(citedBy: pack), let manifest = await manifests.storedManifest(key) else {
            return nil
        }
        return SealedStickerProof.sealing(ref, manifest: manifest, prism: prism)
    }

    /// L'envoi d'un sticker scellé : son texte de repli, sa référence PROUVÉE (l'`alt` du manifeste) pour la bulle
    /// optimiste, l'empreinte du manifeste pour le contenu chiffré ; aucune pièce jointe.
    static func sealedOutgoing(
        _ sealed: SealedSticker,
        conversationId: ConversationID,
        relation: MessageRelation,
        protection: MessageProtectionIntent?,
        originalLanguage: String
    ) -> OutgoingMessage {
        OutgoingMessage(
            conversationId: conversationId,
            content: sealed.fallbackText,
            relation: relation,
            attachments: OutgoingAttachments(ids: nil, previews: nil),
            protection: protection,
            originalLanguage: originalLanguage,
            sticker: .byReference(sealed.claim.ref),
            stickerRevision: sealed.claim.revision
        )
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
    static func dispatch(_ pending: PendingSticker, route: OutgoingReplyRoute, composer: Binding<ConversationComposerState>,
                         viewModel: ConversationViewModel,
                         manifests: any StickerPackManifestProviding = StickerPackRevisionStore.shared,
                         picture: (PendingSticker) -> Void) {
        switch self.route(for: pending.sticker, endToEnd: viewModel.endToEndPieceRefusal != nil) {
        case .reference(let sticker): send(sticker, route: route, composer: composer, viewModel: viewModel)
        case .sealed(let ref):
            sendSealed(ref, route: route, composer: composer, viewModel: viewModel, manifests: manifests) {
                FeedbackToastManager.shared.showError($0)
            }
        case .picture: picture(pending)
        }
    }

    /// Un sticker choisi PAR SA RÉFÉRENCE dans la feuille (#23147) : il n'a pas d'image à rendre. Hors chiffrement
    /// il part aussitôt ; dans une conversation que cet appareil sait chiffrée (mode servi ou mémoire « vue e2ee
    /// reste e2ee »), il part scellé (#23431), sauf un sticker de bibliothèque — `refused` reçoit alors la phrase
    /// que le chemin de l'image y dit déjà, comme un pack dont le manifeste n'est pas sur l'appareil.
    @MainActor
    static func dispatch(_ reference: StickerReference, route: OutgoingReplyRoute, composer: Binding<ConversationComposerState>,
                         viewModel: ConversationViewModel,
                         manifests: any StickerPackManifestProviding = StickerPackRevisionStore.shared,
                         refused: @escaping @MainActor (String) -> Void) {
        let refusal = viewModel.endToEndPieceRefusal
        switch self.route(for: MessageSticker.byReference(reference), endToEnd: refusal != nil) {
        case .reference(let sticker): send(sticker, route: route, composer: composer, viewModel: viewModel)
        case .sealed(let ref): sendSealed(ref, route: route, composer: composer, viewModel: viewModel, manifests: manifests, refused: refused)
        case .picture: refused((refusal ?? .contentUnsealable).userMessage)
        }
    }

    @MainActor
    private static func send(_ sticker: MessageSticker, route: OutgoingReplyRoute, composer: Binding<ConversationComposerState>,
                             viewModel: ConversationViewModel) {
        let language = composer.wrappedValue.selectedLanguage
        let message = Self.outgoing(
            sticker: sticker, conversationId: ConversationID(viewModel.conversationId),
            relation: ComposerSendRelation.of(route, citing: nil),
            protection: viewModel.captureArmedProtection(replyingTo: route.replyToId), originalLanguage: language
        )
        departs(viewModel: viewModel, composer: composer)
        Task { _ = await viewModel.send(message) }
    }

    /// Le sticker scellé (#23431) : le manifeste se lit dans le cache, la référence se prouve, puis l'envoi suit
    /// le chemin chiffré d'un texte. Le contexte de réponse et la frappe ne tombent qu'une fois le scellement
    /// réussi ; sans manifeste sur l'appareil, rien ne part, la réponse reste armée et `refused` le dit.
    @MainActor
    private static func sendSealed(_ ref: StickerReference, route: OutgoingReplyRoute, composer: Binding<ConversationComposerState>,
                                   viewModel: ConversationViewModel, manifests: any StickerPackManifestProviding,
                                   refused: @escaping @MainActor (String) -> Void) {
        let language = composer.wrappedValue.selectedLanguage
        let conversationId = ConversationID(viewModel.conversationId)
        let relation = ComposerSendRelation.of(route, citing: nil)
        let protection = viewModel.captureArmedProtection(replyingTo: route.replyToId)
        let prism = ReaderPrism.resolve(for: AuthManager.shared.currentUser)
        Task {
            guard let sealed = await seal(ref, manifests: manifests, prism: prism) else {
                return refused(EndToEndSendRefusal.contentUnsealable.userMessage)
            }
            departs(viewModel: viewModel, composer: composer)
            _ = await viewModel.send(sealedOutgoing(sealed, conversationId: conversationId, relation: relation,
                                                    protection: protection, originalLanguage: language))
        }
    }

    /// Ce qu'un départ efface : le contexte de réponse, la frappe émise.
    @MainActor
    private static func departs(viewModel: ConversationViewModel, composer: Binding<ConversationComposerState>) {
        ReplyContextCleaner(conversationId: viewModel.conversationId).clear(pendingReplyReference: &composer.wrappedValue.pendingReplyReference)
        viewModel.stopTypingEmission()
        HapticFeedback.light()
    }
}

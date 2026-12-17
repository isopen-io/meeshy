import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Tout ce que la barre de saisie de la conversation MONTRE, en une valeur comparable** (#24328).
///
/// La barre reçoit une trentaine de fermetures neuves à chaque passe de la conversation : SwiftUI ne
/// pouvait jamais la juger inchangée, et la reconstruisait à chacune (vingt à trente-quatre fois par
/// ouverture, mesuré sur iPhone). `ConversationComposerCore` se compare désormais par
/// cette clé : la barre ne se reconstruit que si l'une de ces valeurs change.
///
/// **Une valeur affichée qui manque ici laisse la barre périmée.** Les fermetures gardées lisent
/// l'état (`@State`, le modèle de vue) à jour ; ce sont les VALEURS calculées au moment de la passe
/// — teinte, portes offertes, bandeaux, tuiles — qui doivent toutes y figurer. Le texte, le vumètre
/// et l'enregistrement n'y sont pas : leurs hôtes (`ComposerTextHost`, `ComposerAudioHost`) les
/// observent eux-mêmes.
struct ConversationComposerBarKey: Equatable {
    struct Piece: Equatable {
        let id: String
        let fileUrl: String
        let originalName: String
    }

    /// Un objet comparé par son identité et TENU par la clé : un `ObjectIdentifier` seul est une adresse,
    /// qu'une miniature remplacée peut reprendre à celle qu'on vient de libérer.
    struct Held<Object: AnyObject>: Equatable {
        let object: Object

        init(_ object: Object) { self.object = object }

        static func == (lhs: Self, rhs: Self) -> Bool { lhs.object === rhs.object }
    }

    let accentColor: String
    let secondaryColor: String
    let isDark: Bool
    let reduceMotion: Bool
    let previewMode: Bool
    let isGuest: Bool
    let isRegistered: Bool
    let allowance: GuestAttachmentAllowance
    let pieceRefusal: EndToEndSendRefusal?
    let encryptionMode: String?
    let conversationId: String
    let selectedLanguage: String
    let editingMessageId: String?
    let editingOriginalContent: String?
    let pendingReply: ReplyReference?
    let replyShieldsCapture: Bool
    let pieces: [Piece]
    let stickerIds: [String]
    let preparing: [Held<PreparingAttachment>]
    let isLoadingMedia: Bool
    let pendingPlace: SharedPlace?
    let thumbnails: [String: Held<UIImage>]
    let mediaFiles: [String: URL]
    let attachedLibraryAssetIds: [String]
    let zonePieceCount: Int
    let focusRequested: Bool
    let attachmentsRequested: Bool
    let ephemeral: EphemeralChoice?
    let blur: Bool
    let viewOnce: Bool
    let pendingEffects: MessageEffects
    let imposedProtection: ReplyProtectionContagion.Imposed
    let kernelKeepFiles: [KernelLocalFile]?
}

extension ConversationComposerBarKey {
    /// La clé de la passe en cours, lue sur l'écran de conversation qui construit la barre.
    init(_ host: ConversationView) {
        let state = host.composerState
        let viewModel = host.viewModel
        let reply = state.pendingReplyReference
        self.init(
            accentColor: host.accentColor, secondaryColor: host.secondaryColor, isDark: host.isDark,
            reduceMotion: host.reduceMotion, previewMode: host.previewMode, isGuest: host.anonymousSession != nil,
            isRegistered: host.menuAuthority.viewer.isRegistered, allowance: host.guestAttachmentAllowance,
            pieceRefusal: viewModel.endToEndPieceRefusal, encryptionMode: host.liveConversation?.encryptionMode,
            conversationId: viewModel.conversationId, selectedLanguage: state.selectedLanguage,
            editingMessageId: state.editingMessageId, editingOriginalContent: state.editingOriginalContent,
            pendingReply: reply,
            replyShieldsCapture: reply.map { reply in
                reply.quotedCapture(quotedMessage: viewModel.messages.first { $0.id == reply.messageId }).shieldsCapture()
            } ?? false,
            pieces: state.pendingAttachments.map { Piece(id: $0.id, fileUrl: $0.fileUrl, originalName: $0.originalName) },
            stickerIds: state.pendingStickers.map(\.id), preparing: state.preparingAttachments.map { Held($0) },
            isLoadingMedia: state.isLoadingMedia, pendingPlace: state.pendingPlace,
            thumbnails: state.pendingThumbnails.mapValues { Held($0) }, mediaFiles: state.pendingMediaFiles,
            attachedLibraryAssetIds: state.attachedLibraryAssetIds, zonePieceCount: state.zonePieceCount,
            focusRequested: state.focusRequested, attachmentsRequested: state.attachmentsRequested,
            ephemeral: viewModel.composerEphemeralChoice, blur: viewModel.composerBlurEnabled,
            viewOnce: viewModel.composerViewOnceEnabled, pendingEffects: viewModel.pendingEffects,
            imposedProtection: viewModel.replyImposedProtection, kernelKeepFiles: host.kernelKeepFiles)
    }
}

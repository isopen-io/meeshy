// apps/ios/Meeshy/Features/Main/Views/ConversationStickerCatalogue.swift

import Foundation
import MeeshySDK

/// **Ce que la conversation sait des stickers à deux, pour sa feuille et pour son envoi (#22810,
/// `docs/product/stickers-a-deux.md`).**
///
/// Deux gestes, et ils vont ensemble : dire au catalogue de la feuille quelle moitié attend son complément, puis
/// faire partir ce complément en RÉPONSE à elle. La conversation n'y ajoute que deux appels.
enum ConversationStickerCatalogue {

    /// Ce que le catalogue lit, à l'ouverture de la feuille seulement : le message en cours d'écriture, et la
    /// moitié la plus récente qu'une autre personne a laissée ouverte.
    static func context(text: ConversationComposerTextModel, viewModel: ConversationViewModel) -> StickerCatalogueContext {
        StickerCatalogueContext(
            draft: { text.text },
            invitation: {
                StickerComplementInvitation.awaited(
                    in: viewModel.messages,
                    combinations: StickerCombinationCenter.shared.table.value,
                    viewerId: viewModel.currentUserId
                )
            }
        )
    }

    /// Pose la citation d'un complément juste avant son envoi (`StickerComplementReply`) : l'envoi la lit, puis
    /// la retire comme toute réponse. La loi du menu décide, comme pour un geste de réponse.
    static func armReply(
        of pending: PendingSticker,
        in composerState: inout ConversationComposerState,
        viewModel: ConversationViewModel,
        authority: ConversationMenuAuthority
    ) {
        guard let half = StickerComplementReply.target(
            completing: pending.completes,
            hasPendingReply: composerState.pendingReplyReference != nil,
            among: viewModel.messages
        ), MessageRowOffer.of(half, authority: authority).canReply else { return }
        composerState.pendingReplyReference = viewModel.optimisticReplyReference(quoting: half)
        composerState.pendingReplyPieceId = nil
    }
}

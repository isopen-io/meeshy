// apps/ios/Meeshy/Features/Main/Views/ConversationStickerCatalogue.swift

import Foundation
import MeeshySDK

/// **Ce que la conversation sait des stickers à deux, pour sa feuille et pour son envoi (#22810,
/// `docs/product/stickers-a-deux.md`).**
///
/// Deux gestes, et ils vont ensemble : dire à la feuille quelle moitié attend son complément, puis faire partir ce
/// complément en RÉPONSE à elle. La conversation n'y ajoute que deux appels, et les deux lisent la MÊME invitation :
/// la feuille à son ouverture, pour ranger ses pages ; l'envoi au moment où le sticker part, pour décider (#23048).
enum ConversationStickerCatalogue {

    /// Ce que la feuille lit, à son ouverture seulement : le message en cours d'écriture, et la moitié la plus
    /// récente qu'une autre personne a laissée ouverte.
    static func context(text: ConversationComposerTextModel, viewModel: ConversationViewModel) -> StickerCatalogueContext {
        StickerCatalogueContext(
            draft: { text.text },
            invitation: { invitation(in: viewModel) },
            endToEnd: viewModel.endToEndSealer.requiresSeal
        )
    }

    /// La moitié qui attend, pour ce lecteur, à cet instant.
    static func invitation(in viewModel: ConversationViewModel) -> StickerComplementInvitation? {
        StickerComplementInvitation.awaited(
            in: living(viewModel.messages),
            combinations: StickerCombinationCenter.shared.table.value,
            viewerId: viewModel.currentUserId,
            revealedOnce: BlurRevealMemory.shared.lifted(by: viewModel.currentUserId)
        )
    }

    /// Les messages que le fil montre : un éphémère échu n'y est plus (`ExpiredEphemeralRow`), donc il n'invite à
    /// rien et ne compte pas comme le message d'avant.
    static func living(
        _ messages: [MeeshyMessage],
        ledger: EphemeralReceiptRecording = EphemeralReceiptLedger.shared,
        now: Date = Date()
    ) -> [MeeshyMessage] {
        messages.filter { message in
            !ExpiredEphemeralRow.isGone(
                id: message.id,
                flags: message.protectionFlags,
                expiresAt: message.expiresAt,
                ephemeralDuration: message.effects.ephemeralDuration,
                ledger: ledger,
                now: now
            )
        }
    }

    /// Pose la citation d'un complément juste avant son envoi (`StickerComplementReply`) : l'envoi la lit, puis
    /// la retire comme toute réponse. La loi du menu décide, comme pour un geste de réponse.
    ///
    /// Ce que le sticker complète se lit ICI, dans l'invitation de cet instant : la page où il a été pris n'a
    /// rien à déclarer, donc un complément pris dans l'onglet d'un pack de créateur répond comme celui du
    /// catalogue, et une moitié réunie pendant que la feuille était ouverte ne reçoit plus de réponse.
    static func armReply(
        of pending: PendingSticker,
        in composerState: inout ConversationComposerState,
        viewModel: ConversationViewModel,
        authority: ConversationMenuAuthority
    ) {
        let hasPendingReply = composerState.pendingReplyReference != nil
        guard !hasPendingReply, pending.sticker?.templateId != nil else { return }
        guard let half = StickerComplementReply.target(
            completing: StickerComplementReply.completedMessage(by: pending.sticker, invitation: invitation(in: viewModel)),
            hasPendingReply: hasPendingReply,
            among: viewModel.messages
        ), MessageRowOffer.of(half, authority: authority).canReply else { return }
        composerState.pendingReplyReference = viewModel.optimisticReplyReference(quoting: half)
        composerState.pendingReplyPieceId = nil
    }
}

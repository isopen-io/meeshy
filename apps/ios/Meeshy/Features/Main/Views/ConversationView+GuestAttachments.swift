import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Pièces jointes d'un INVITÉ restreint (#10006)
//
// Les termes du lien (#10001) disent ce qu'un invité peut joindre. Un compte,
// ou un invité dont le lien ne restreint rien, garde le composeur habituel ;
// un invité restreint (World Wide : texte .txt et audio) ne voit QUE les portes
// dont la famille est ouverte, et la porte « Fichier » ouvre la feuille qui
// dit ce qui passe et pourquoi le reste ne passe pas. Le serveur reste juge
// du contenu réel ; son refus éventuel est expliqué à l'envoi
// (`GuestAttachmentRefusal`, `ConversationView+AttachmentHandlers`).
extension ConversationView {

    /// Ce que CET écrivain peut joindre — sans restriction pour un compte ; en E2EE, ce que l'appareil scelle (#10789).
    var guestAttachmentAllowance: GuestAttachmentAllowance { guestAttachmentAllowance(sealing: viewModel.endToEndPieceRefusal) }

    /// La même loi pour un hôte qui a déjà lu le refus : le composeur le lit une fois par rendu (#22105).
    func guestAttachmentAllowance(sealing refusal: EndToEndSendRefusal?) -> GuestAttachmentAllowance {
        (anonymousSession?.attachmentAllowance ?? .unrestricted).sealing(refusal)
    }

    /// Une porte n'existe que si la famille qu'elle produit est ouverte : `nil` retire l'onglet (`ComposerAttachmentOffer`).
    func guestDoor(_ isOffered: Bool, _ open: @escaping () -> Void) -> (() -> Void)? {
        isOffered ? open : nil
    }

    // Les portes VISUELLES (photothèque, bande des médias récents, stickers)
    // produisent une image : nommées et typées ici, pour que l'appel du
    // composeur reste une liste d'identifiants que le compilateur résout vite.

    func recentMediaPickDoor(_ allowance: GuestAttachmentAllowance) -> ((RecentMediaPick) -> Void)? {
        allowance.offersVisualMedia ? { ingestRecentMediaPick($0) } : nil
    }

    /// « Éditer » sur un média de la grille. Déjà dans la zone, il s'y retouche SUR PLACE : jamais l'originale à côté de
    /// la retouchée.
    func recentMediaEditDoor(_ allowance: GuestAttachmentAllowance) -> ((RecentMediaPick, String) -> Void)? {
        allowance.offersVisualMedia ? { scrollState.openRecentEdit($0, from: $1, staged: composerState.retouchablePiece(ofAsset: $1)) } : nil
    }

    func recentLibraryAssetDoor(_ allowance: GuestAttachmentAllowance) -> ((RecentMediaAsset) -> Void)? {
        allowance.offersVisualMedia ? { ingestRecentLibraryAsset($0) } : nil
    }

    func photoLibraryPreselectingDoor(_ allowance: GuestAttachmentAllowance) -> (([String]) -> Void)? {
        allowance.offersVisualMedia ? { openPhotoLibraryPreselecting($0) } : nil
    }

    /// Cadre à mots (#5326) : il part comme une image de sticker.
    func textStickerDoor(_ allowance: GuestAttachmentAllowance) -> ((StickerTemplate, String) -> Void)? {
        allowance.offersStickers ? { sendTemplateSticker($0, slots: [StickerSlotFiller.textSlot: $1]) } : nil
    }

    /// La porte « Fichier » : le sélecteur du système en UN geste, ou la feuille de l'invité (#22001).
    func openFileDoor() {
        composerState.openFileDoor(allowance: guestAttachmentAllowance)
    }

    /// Dépôt et collage suivent la MÊME loi que la feuille : un fichier hors
    /// des familles ouvertes ne rejoint pas le composeur, et le refus se dit.
    func ingestRespectingGuestAllowance(_ items: [ComposerIngest], origin: ContentOrigin = .imported) {
        let screened = GuestAttachmentScreening.screenIngest(
            items,
            allowance: guestAttachmentAllowance,
            byteCount: { url in Int64(getFileSize(url)) }
        )
        for item in items where !screened.kept.contains(item) {
            if case .file(let url, _, _) = item {
                try? FileManager.default.removeItem(at: url)
            }
        }
        if let refusal = screened.refusals.first {
            FeedbackToastManager.shared.showError(
                viewModel.endToEndPieceRefusal?.userMessage ?? GuestAttachmentCopy.refusal(
                    fileName: refusal.fileName,
                    reason: refusal.reason,
                    kinds: guestAttachmentAllowance.kinds ?? []
                )
            )
        }
        guard !screened.kept.isEmpty else { return }
        handleComposerIngest(screened.kept, origin: origin)
    }
}

/// Où mène la tuile « Fichier » de la conversation (#22001) : le sélecteur du système pour un compte ou un
/// invité sans restriction, la feuille qui dit ce qui passe pour un invité restreint.
nonisolated enum ConversationFileDoor: Equatable {
    case systemPicker
    case guestSheet

    static func target(allowance: GuestAttachmentAllowance) -> ConversationFileDoor {
        allowance.isRestricted ? .guestSheet : .systemPicker
    }

    /// Scènes, Conversations et Kernel sont ceux d'un COMPTE : ni un invité, ni des pièces scellées (E2EE).
    static func offersSources(allowance: GuestAttachmentAllowance, isGuest: Bool) -> Bool {
        !isGuest && !allowance.isRestricted && !allowance.sealsEndToEnd
    }
}

/// La feuille de l'invité restreint : un maillon NOMINAL de la chaîne du
/// composer (`ConversationComposerLayers`).
struct ConversationComposerGuestSheet: ViewModifier {
    @Binding var composerState: ConversationComposerState
    let conversationTitle: String
    let allowance: GuestAttachmentAllowance
    let onAccepted: ([URL]) -> Void

    func body(content: Content) -> some View {
        content.sheet(isPresented: $composerState.showGuestAttachmentSheet,
                      onDismiss: { composerState.attachmentSheetOnScreen = false }) {
            GuestAttachmentSheet(
                conversationTitle: conversationTitle,
                allowance: allowance,
                onAccepted: onAccepted
            )
            .onAppear { composerState.attachmentSheetOnScreen = true }
            .modifier(FileImportIssueAlert(composerState: $composerState, host: .attachmentSheet, allowance: allowance))
        }
    }
}

import SwiftUI
import PhotosUI
import MeeshySDK
import MeeshyUI

// MARK: - La photothèque des commentaires, une porte pour les deux hôtes (#23055)
//
// Le fil (`CommentsSheetView`) et le détail d'une publication (`PostDetailView`) ouvrent la photothèque système par
// CETTE porte : ce qui est déjà joint ET la sélection de la grille y arrivent cochés, décocher une pièce jointe la
// retire de la zone, et ce qui revient de neuf y entre lié à son asset (la tuile de la grille se marque). Le détail
// n'avait ni présélection ni `.shared()` : ouvrir « Toute la photothèque » y perdait la sélection de la grille.
//
// L'hôte ne garde qu'une DEMANDE : `opening` passe à la liste des assets choisis dans la grille (vide : rien de plus
// que ce qui est joint) ; la porte la consomme et présente le sélecteur.

/// La porte photothèque d'un composeur de commentaire, posée par `.modifier(CommentLibraryDoor(…))` : `opening` la
/// demande, la zone et son lien aux assets suivent.
struct CommentLibraryDoor: ViewModifier {
    @Binding var opening: [String]?
    @Binding var attachments: [ComposerAttachment]
    @Binding var library: CommentLibraryLink

    @State private var isPresented = false
    @State private var items: [PhotosPickerItem] = []
    /// Vrai pendant que `items` est amorcé par la présélection : l'écho de cet amorçage n'est pas une confirmation.
    @State private var priming = false
    @State private var inlineLibrary = ComposerInlineLibrary()

    func body(content: Content) -> some View {
        content
            .environment(\.composerInlineLibrary, inlineLibrary.serving(limit: MAX_POST_MEDIA, prepare: preselection, receive: ingest))
            // `photoLibrary: .shared()` est requis pour la présélection : un `PhotosPickerItem(itemIdentifier:)` ne
            // retrouve son asset que sur la photothèque partagée. Le plafond du choix est celui de l'envoi (#6578).
            .photosPicker(isPresented: $isPresented, selection: $items, maxSelectionCount: MAX_POST_MEDIA,
                          matching: .any(of: [.images, .videos]), preferredItemEncoding: .current,
                          photoLibrary: .shared())
            .adaptiveOnChange(of: opening) { _, assetIds in
                guard let assetIds else { return }
                opening = nil
                open(preselecting: assetIds)
            }
            .adaptiveOnChange(of: items) { _, picked in receive(picked) }
    }

    private var attachedAssetIds: [String] {
        library.attachedAssetIds(liveAttachmentIds: attachments.map(\.id))
    }

    /// Ouvre la photothèque, ce qui est joint puis la sélection de la grille cochés. Sans rien à cocher, une
    /// sélection amorcée restée d'un passage annulé est abandonnée.
    private func open(preselecting assetIds: [String]) {
        let primed = preselection(assetIds).map { PhotosPickerItem(itemIdentifier: $0) }
        // L'écho ne s'arme que si l'amorçage CHANGE la liaison : une liaison inchangée ne déclenche rien, et un écho
        // armé pour rien avalerait la vraie confirmation.
        priming = !primed.isEmpty && primed != items
        items = primed
        isPresented = true
    }

    /// Ce que la photothèque montre coché : les pièces jointes, puis la sélection de la grille.
    private func preselection(_ assetIds: [String]) -> [String] {
        let attached = attachedAssetIds
        let preselection = RecentMediaAttachmentLink.pickerPreselection(
            attached: attached, selection: assetIds, limit: MAX_POST_MEDIA)
        library.pickerPreselection = RecentMediaAttachmentLink.preselectedAttached(
            attached: attached, preselection: preselection)
        return preselection
    }

    private func receive(_ picked: [PhotosPickerItem]) {
        // Une sélection VIDE n'est une confirmation que si le sélecteur s'est ouvert avec des pièces jointes
        // cochées : tout décocher les retire.
        guard !picked.isEmpty || !library.pickerPreselection.isEmpty else { return }
        if priming, !picked.isEmpty {
            priming = false
            return
        }
        ingest(picked)
    }

    /// Le choix confirmé, par la feuille ou par la photothèque montée dans le panneau.
    private func ingest(_ picked: [PhotosPickerItem]) {
        let identifiers = picked.map(\.itemIdentifier)
        let deselected = library.deselected(returned: identifiers, liveAttachmentIds: attachments.map(\.id))
        library.pickerPreselection = []
        items = []
        CommentAttachmentIntake.remove(ids: deselected, from: &attachments)
        let fresh = RecentMediaAttachmentLink.ingestibleIndices(
            of: identifiers, excluding: Set(attachedAssetIds)
        ).map { picked[$0] }
        guard !fresh.isEmpty else { return }
        CommentAttachmentIntake.stage(fresh, into: $attachments) { assetId, attachmentId in
            library.link(assetId, to: attachmentId, liveAttachmentIds: attachments.map(\.id))
        }
    }
}

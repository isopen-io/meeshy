// apps/ios/Meeshy/Features/Main/Views/MessageListStickerFusions.swift

import Combine
import Foundation
import MeeshySDK

/// **Ce que la liste d'une conversation sait de ses stickers à deux (#22858, `docs/product/stickers-a-deux.md`).**
///
/// Trois choses, et elles vont ensemble : la table des combinaisons que la préparation applique, les lignes dont
/// la fusion vient de changer, et la fusion qu'une ligne pose sur son message au moment de se dessiner.
///
/// Une fusion ne tient pas à la version de SA ligne : elle se forme ou se défait quand c'est l'AUTRE moitié qui
/// bouge (supprimée, protégée) ou quand la table arrive. Le reconfigure ciblé de la liste ne lit que des versions ;
/// ce type lui dit donc quelles lignes redessiner en plus, et garde leur liste tant qu'une pose est différée par
/// un geste, pour que la pose suivante les retrouve.
@MainActor
final class MessageListStickerFusions {

    /// La table que la préparation applique. Vide : aucun sticker ne se réunit, et la liste ne paie rien.
    private(set) var combinations: StickerCombinationTable = .empty
    /// Les lignes dont la fusion a changé depuis la dernière pose qui a redessiné.
    private(set) var pendingRows: Set<String> = []
    private var subscription: AnyCancellable?

    /// Une `deinit` isolée au MainActor tue xctest au démontage (Swift #85663) : celle-ci ne l'est pas.
    nonisolated deinit {}

    /// Lit la table tout de suite, puis la suit : `onChange` est appelé après chaque table DIFFÉRENTE, une fois
    /// adoptée, pour que l'hôte repose sa liste.
    func follow(_ center: StickerCombinationCenter = .shared, onChange: @escaping () -> Void) {
        combinations = center.table.value
        subscription = center.table
            .dropFirst()
            .sink { [weak self] table in
                guard let self, self.adopt(table) else { return }
                onChange()
            }
    }

    /// Adopte une table. `true` quand elle diffère de la précédente : il y a alors une pose à refaire.
    @discardableResult
    func adopt(_ table: StickerCombinationTable) -> Bool {
        guard table != combinations else { return false }
        combinations = table
        return true
    }

    /// Une préparation vient d'être refaite : les lignes dont la fusion s'est formée, défaite ou a changé
    /// rejoignent celles qui attendent d'être redessinées.
    func note(from old: [String: StickerFusionPlacement.Fusion], to new: [String: StickerFusionPlacement.Fusion]) {
        pendingRows.formUnion(StickerFusionPlacement.changedRows(from: old, to: new))
    }

    /// Les items à reconfigurer, augmentés des lignes en attente. Comme tout reconfigure, seulement celles qui sont
    /// déjà dans le snapshot appliqué : une ligne que la pose INSÈRE se dessine neuve, avec sa fusion.
    func rows(addedTo items: [MessageListItem], previousItems: Set<MessageListItem>) -> [MessageListItem] {
        guard !pendingRows.isEmpty else { return items }
        let known = Set(items)
        let rows = pendingRows
            .sorted()
            .map { MessageListItem.message(localId: $0) }
            .filter { previousItems.contains($0) && !known.contains($0) }
        return items + rows
    }

    /// La pose a redessiné : plus rien n'attend. Jamais appelé pendant un report.
    func settle() {
        pendingRows = []
    }

    /// Pose sur le message d'une ligne ce que sa fusion change : le sticker entier et ses deux auteurs, et plus
    /// de citation quand elle désignait la moitié absorbée (`StickerFusionPlacement.quotesItsOwnRow`).
    func pose(
        on message: inout MeeshyMessage,
        localId: String,
        prep: MessageListSnapshotPrep?,
        store: MessageStore,
        viewerId: String
    ) {
        message.stickerFusion = fusion(of: message, localId: localId, prep: prep, store: store, viewerId: viewerId)
        guard message.stickerFusion != nil,
              StickerFusionPlacement.quotesItsOwnRow(
                replyToId: message.replyToId,
                rowLocalId: localId,
                rowOfServerId: prep?.serverIdToLocalId ?? [:]
              ) else { return }
        message.replyTo = nil
    }

    /// La fusion que la préparation a trouvée pour cette ligne, avec ses deux auteurs nommés pour ce lecteur.
    /// Lue sur le MÉMO de la préparation : une cellule ne la refait jamais.
    func fusion(
        of message: MeeshyMessage,
        localId: String,
        prep: MessageListSnapshotPrep?,
        store: MessageStore,
        viewerId: String
    ) -> StickerFusion? {
        guard let fusion = prep?.fusions[localId] else { return nil }
        return StickerFusionPlacement.fusion(
            fusion,
            rowSenderId: message.senderId,
            rowSenderName: message.senderName,
            partnerName: store.message(for: fusion.partnerLocalId)?.senderName,
            viewerId: viewerId,
            viewerName: String(localized: "message.author.self", bundle: .main)
        )
    }
}

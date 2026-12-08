// apps/ios/Meeshy/Features/Main/Views/MessageListStickerFusions.swift

import Combine
import Foundation
import MeeshySDK

/// **Ce que la liste d'une conversation sait de ses stickers à deux (#22858, `docs/product/stickers-a-deux.md`).**
///
/// Quatre choses, et elles vont ensemble : la table des combinaisons que la préparation applique, ce que ce lecteur
/// a ouvert des moitiés protégées (#22947), les lignes dont la fusion vient de changer, et la fusion qu'une ligne
/// pose sur son message au moment de se dessiner.
///
/// Une fusion ne tient pas à la version de SA ligne : elle se forme ou se défait quand c'est l'AUTRE moitié qui
/// bouge (supprimée, flou levé) ou quand la table arrive. Le reconfigure ciblé de la liste ne lit que des versions ;
/// ce type lui dit donc quelles lignes redessiner en plus, et garde leur liste tant qu'une pose est différée par
/// un geste, pour que la pose suivante les retrouve.
///
/// Une moitié absorbée n'a plus de ligne : c'est celle de sa fusion qui la montre. Ce type tient donc aussi ce que
/// sa ligne lui devait : être comptée comme vue (`seen`) et, éphémère, commencer à compter sa durée
/// (`noteReception`).
@MainActor
final class MessageListStickerFusions {

    /// La table que la préparation applique. Vide : aucun sticker ne se réunit, et la liste ne paie rien.
    private(set) var combinations: StickerCombinationTable = .empty
    /// Les flous que ce lecteur a levés au moins une fois dans la session (`BlurRevealMemory`).
    private(set) var revealedOnce: Set<String> = []
    /// Les lignes dont la fusion a changé depuis la dernière pose qui a redessiné.
    private(set) var pendingRows: Set<String> = []
    private var subscriptions: Set<AnyCancellable> = []

    /// Une `deinit` isolée au MainActor tue xctest au démontage (Swift #85663) : celle-ci ne l'est pas.
    nonisolated deinit {}

    /// Lit la table et les flous levés tout de suite, puis les suit : `onChange` est appelé après chaque table
    /// DIFFÉRENTE et après chaque flou levé pour la première fois, une fois adoptés, pour que l'hôte repose sa liste.
    func follow(
        _ center: StickerCombinationCenter = .shared,
        reveals: BlurRevealMemory = .shared,
        onChange: @escaping () -> Void
    ) {
        combinations = center.table.value
        revealedOnce = reveals.revealed.value
        subscriptions = [
            center.table
                .dropFirst()
                .sink { [weak self] table in
                    guard let self, self.adopt(table) else { return }
                    onChange()
                },
            reveals.revealed
                .dropFirst()
                .sink { [weak self] revealed in
                    guard let self, self.adopt(revealed: revealed) else { return }
                    onChange()
                },
        ]
    }

    /// Adopte les flous levés. `true` quand l'ensemble diffère du précédent : il y a alors une pose à refaire.
    @discardableResult
    func adopt(revealed: Set<String>) -> Bool {
        guard revealed != revealedOnce else { return false }
        revealedOnce = revealed
        return true
    }

    /// Ce que ce lecteur a ouvert, tel que la préparation le lit : lui-même, et les flous qu'il a levés.
    func openings(viewerId: String) -> StickerHalfOpenings {
        StickerHalfOpenings(viewerId: viewerId, revealedOnce: revealedOnce)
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
        noteReception(ofHalf: fusion.partnerLocalId, store: store, viewerId: viewerId)
        return StickerFusionPlacement.fusion(
            fusion,
            rowSenderId: message.senderId,
            rowSenderName: message.senderName,
            partnerName: store.message(for: fusion.partnerLocalId)?.senderName,
            viewerId: viewerId,
            viewerName: String(localized: "message.author.self", bundle: .main)
        )
    }

    /// **Une moitié éphémère absorbée compte sa durée dès que sa fusion se dessine.**
    ///
    /// Un éphémère compte depuis sa première réception sur l'appareil, et cette réception se note quand son message
    /// est projeté pour s'afficher (`MeeshyMessage.protection`). Absorbée, la moitié ne s'affiche plus : la ligne de
    /// sa fusion la montre à sa place, et la projette donc à sa place. Sans ceci, une moitié éphémère absorbée dès
    /// l'ouverture de la conversation ne partirait jamais de cet appareil.
    func noteReception(
        ofHalf localId: String,
        store: MessageStore,
        viewerId: String,
        ledger: EphemeralReceiptRecording = EphemeralReceiptLedger.shared,
        now: Date = Date()
    ) {
        guard let half = store.domainMessage(for: localId, currentUserId: viewerId) else { return }
        _ = half.protection(ledger: ledger, now: now)
    }

    /// **Voir la ligne d'une fusion, c'est voir aussi la moitié qu'elle a absorbée.**
    ///
    /// La preuve d'affichage se compte par ligne, et la moitié absorbée n'en a plus. Sans ceci son accusé de lecture
    /// ne partirait pas, et une flamme-œil absorbée, qui ne quitte un lecteur qu'après avoir été vue, ne le
    /// quitterait jamais. Les identifiants sont ceux du serveur, dans l'ordre reçu, les moitiés absorbées à la suite.
    func seen(_ serverIds: [String], prep: MessageListSnapshotPrep?) -> [String] {
        guard let prep, !prep.absorbedServerIds.isEmpty, !serverIds.isEmpty else { return serverIds }
        let rows = Set(serverIds.compactMap { prep.serverIdToLocalId[$0] })
        let known = Set(serverIds)
        let absorbed = prep.absorbedServerIds
            .filter { rows.contains($0.value) && !known.contains($0.key) }
            .map(\.key)
            .sorted()
        return serverIds + absorbed
    }
}

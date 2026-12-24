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
/// sa ligne lui devait : être comptée comme vue (`seen`). Une moitié protégée n'est jamais absorbée
/// (`MessageRecord.keepsItsRowWhenFused`) : tout ce que sa protection demande reste porté par sa ligne.
@MainActor
final class MessageListStickerFusions {

    /// La table que la préparation applique. Vide : aucun sticker ne se réunit, et la liste ne paie rien.
    private(set) var combinations: StickerCombinationTable = .empty
    /// Les flous que ce lecteur a levés au moins une fois dans la session (`BlurRevealMemory`).
    private(set) var revealedOnce: Set<String> = []
    /// Les lignes dont la fusion a changé depuis la dernière pose qui a redessiné.
    private(set) var pendingRows: Set<String> = []
    /// Les manifestes de pack que citent les stickers de la fenêtre et que l'appareil GARDE (#23147) : un duo par
    /// référence se lit dans la version qu'il cite. Lus sur le magasin local, jamais sur le réseau.
    private(set) var revisions: [StickerPackRevision] = []
    /// Le magasin des manifestes, remplaçable pour les témoins.
    var revisionStore: any StickerPackRevisionStoreProviding = StickerPackRevisionStore.shared
    /// Les versions déjà demandées au magasin : une version absente n'est pas redemandée à chaque pose.
    private var requestedRevisions: Set<StickerPackRevisionKey> = []
    /// Ce que l'hôte rejoue quand ce qui décide des fusions change (`follow`).
    private var onChange: (() -> Void)?
    private var subscriptions: Set<AnyCancellable> = []

    /// Une `deinit` isolée au MainActor tue xctest au démontage (Swift #85663) : celle-ci ne l'est pas.
    nonisolated deinit {}

    /// Lit la table et les flous levés par ce lecteur tout de suite, puis les suit : `onChange` est appelé après
    /// chaque table DIFFÉRENTE et après chaque flou qu'IL lève pour la première fois, une fois adoptés, pour que
    /// l'hôte repose sa liste.
    func follow(
        _ center: StickerCombinationCenter = .shared,
        reveals: BlurRevealMemory = .shared,
        viewerId: String,
        onChange: @escaping () -> Void
    ) {
        combinations = center.table.value
        revealedOnce = reveals.lifted(by: viewerId)
        self.onChange = onChange
        subscriptions = [
            center.table
                .dropFirst()
                .sink { [weak self] table in
                    guard let self, self.adopt(table) else { return }
                    onChange()
                },
            reveals.revealed
                .dropFirst()
                .sink { [weak self] byAccount in
                    guard let self, self.adopt(revealed: byAccount[viewerId] ?? []) else { return }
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
    /// `citedBy` : la fenêtre posée — les versions de pack qu'elle cite et qui manquent encore se lisent sur le
    /// magasin local, puis la pose se rejoue si l'une d'elles y était. Ses stickers par référence se lisent
    /// d'avance, pour que leurs lignes les trouvent à leur première image (`StickerRefWarmUp`).
    func note(from old: [String: StickerFusionPlacement.Fusion], to new: [String: StickerFusionPlacement.Fusion],
              citedBy records: [MessageRecord] = []) {
        pendingRows.formUnion(StickerFusionPlacement.changedRows(from: old, to: new))
        requestStoredRevisions(citedBy: records)
        StickerRefWarmUp.warm(citedBy: records)
    }

    /// Lit sur le magasin local, hors du fil principal, les versions citées qu'on n'a pas encore demandées.
    /// Rend la tâche, pour les témoins ; `nil` quand rien n'est à lire.
    @discardableResult
    func requestStoredRevisions(citedBy records: [MessageRecord]) -> Task<Void, Never>? {
        let missing = StickerFusionPlacement.citedRevisionKeys(in: records).subtracting(requestedRevisions)
        guard !missing.isEmpty else { return nil }
        requestedRevisions.formUnion(missing)
        let store = revisionStore
        return Task { [weak self] in
            let found = await Self.storedRevisions(missing, in: store)
            guard let self, self.adopt(revisions: found) else { return }
            self.onChange?()
        }
    }

    /// Les manifestes que le magasin GARDE pour ces versions, sans réseau, dans un ordre stable.
    nonisolated static func storedRevisions(
        _ keys: Set<StickerPackRevisionKey>, in store: any StickerPackRevisionStoreProviding
    ) async -> [StickerPackRevision] {
        var found: [StickerPackRevision] = []
        for key in keys.sorted(by: { $0.description < $1.description }) {
            if let revision = await store.storedRevision(key) { found.append(revision) }
        }
        return found
    }

    /// Ajoute des manifestes lus. `true` quand l'un d'eux est neuf : il y a alors une pose à refaire.
    @discardableResult
    func adopt(revisions found: [StickerPackRevision]) -> Bool {
        let fresh = found.filter { candidate in
            !revisions.contains { $0.pack == candidate.pack && $0.rev == candidate.rev }
        }
        guard !fresh.isEmpty else { return false }
        revisions += fresh
        return true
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

    /// **Voir la ligne d'une fusion, c'est voir aussi la moitié qu'elle a absorbée.**
    ///
    /// La preuve d'affichage se compte par ligne, et la moitié absorbée n'en a plus : sans ceci son accusé de
    /// lecture ne partirait jamais. Les identifiants sont ceux du serveur, dans l'ordre reçu, les moitiés absorbées
    /// à la suite.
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

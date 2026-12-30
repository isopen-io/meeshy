import Combine
import Foundation
import MeeshyE2EE
import MeeshySDK

/// Ce que le fil sait d'un message chiffré dont il n'a pas encore posé le
/// clair : l'entrée du coffre (le clair adopté, ou ce qui le retient), ou,
/// sans rien au coffre, qu'il a été écrit avant l'enrôlement de cet appareil
/// et qu'aucune enveloppe ne lui a jamais été adressée (R-3, #12781).
nonisolated enum EndToEndThreadEntry: Equatable {
    case vault(E2EEPlaintextEntry)
    case beforeThisDevice
}

/// **Le clair que CET appareil a posé sur le fil, jusqu'au pixel** (#12916).
///
/// La cellule ne rend pas `ConversationViewModel.messages` : elle rend la
/// ligne de `MessageStore`, où un message `e2ee` ne porte que le littéral servi
/// (`[Encrypted]`) — le clair reste dans la base scellée de libsignal, jamais
/// dans la base des messages. Le fil posait le clair dans `messages` seulement,
/// et la bulle affichait le littéral. Ce registre retient ce que la relecture
/// a adopté (déjà jugé à SA place par `EndToEndThreadPlaintexts`) et le repose
/// sur la ligne que la cellule rend, au même titre que l'état de la visite.
/// Une instance par conversation ouverte (`ConversationDependencies`).
final class EndToEndThreadClear {
    /// Ce que le coffre sait des messages du fil — le clair adopté, ou ce qui
    /// le retient (IOS-04) — et ceux qu'il ne recevra jamais (R-3). La liste
    /// reconfigure la cellule de chaque message dont l'entrée change.
    @Published private(set) var adopted: [String: EndToEndThreadEntry] = [:]
    /// Le verdict de la couche appareil des messages hybrides (#14369), lu au même coffre.
    let hybrid = HybridThreadIntegrity()
    /// La preuve des stickers scellés (#23431), jugés contre le manifeste de leur version.
    let stickers: SealedStickerProofs
    /// Par message, le nombre de fichiers clairs de ses pièces chiffrées sur
    /// l'appareil déjà là (#10789) : la cellule se redessine quand une pièce
    /// arrive, et passe de son ThumbHash à l'image, au son, au document.
    @Published private(set) var materialized: [String: Int] = [:]
    private var requested: Set<String> = []
    private var discarded: Set<String> = []
    private var loads: [String: Task<Void, Never>] = [:]
    private var deadlines: [String: (at: Date, task: Task<Void, Never>)] = [:]
    private let media: any EndToEndAttachmentMaterializing
    /// Ce qui chiffre une pièce que « Réessayer » renvoie ; `nil` sans session.
    let pieces: @MainActor () -> (any EndToEndPieceSealing)?
    private var stagings: [String: Task<Void, Never>] = [:]
    private var lastStaging: Task<Void, Never>?

    init(
        stickers: SealedStickerProofs = SealedStickerProofs(),
        media: any EndToEndAttachmentMaterializing = EndToEndAttachmentVault.shared,
        pieces: @escaping @MainActor () -> (any EndToEndPieceSealing)? = { EndToEndPieceSealer.live() }
    ) {
        self.stickers = stickers
        self.media = media
        self.pieces = pieces
    }

    var mediaPaths: EndToEndMediaPaths { media.paths }
    /// Les fichiers clairs des envois pas encore partis.
    var pendingPieces: EndToEndPendingPieces { EndToEndPendingPieces(paths: media.paths) }

    /// Pose la bulle d'un média. Dans une conversation chiffrée, le clair se
    /// range d'abord au coffre, la ligne (le littéral) ensuite : la bulle montre
    /// sa légende dès sa pose, et la base ne la voit jamais.
    func pose(_ draft: OptimisticMediaDraft, in thread: ConversationViewModel) {
        let author = thread.optimisticAuthor, stager = thread.collaborators.stager, sealer = thread.endToEndSealer
        guard author.writesEndToEnd else {
            stager.stageMedia(draft, author: author)
            return
        }
        stage(draft.tempId) {
            _ = await sealer.keep(draft)
            await stager.stageMedia(draft, author: author).value
        }
    }

    /// La pose d'une bulle de pièce chiffrée attend le coffre (sa légende s'y
    /// range d'abord) : l'une après l'autre, dans l'ordre du tap.
    private func stage(_ tempId: String, _ pose: @escaping @MainActor () async -> Void) {
        let previous = lastStaging
        let task = Task { @MainActor in
            await previous?.value
            await pose()
        }
        stagings[tempId] = task
        lastStaging = task
    }

    /// Rend la main une fois la bulle posée : un échec ou un scellement qui la
    /// précéderait n'écrirait sur aucune ligne.
    func staged(_ tempId: String) async {
        await stagings.removeValue(forKey: tempId)?.value
    }

    // Isolé au MainActor : une deinit isolée tue xctest au démontage hors
    // d'une tâche (iOS 18.4+/26, Swift #85663).
    // Garde : MainActorDeinitSourceGuardTests / check-ios-isolated-deinits.sh.
    nonisolated deinit {}

    /// Lit puis pose le clair de tout message scellé du lot, et le retient.
    func resolve(_ messages: inout [MeeshyMessage], from endToEnd: any EndToEndMessagingProviding, conversationId: String, account: String) async {
        let served = Dictionary(messages.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        await hybrid.resolve(messages, from: endToEnd, conversationId: conversationId, account: account)
        let found = await EndToEndThreadPlaintexts.resolve(&messages, from: endToEnd, conversationId: conversationId, account: account,
                                                           stickers: stickers, media: media.paths)
        for (messageId, entry) in found {
            guard let row = served[messageId] else { continue }
            settlePieces(of: entry, on: row)
        }
        let older = await predating(messages, found: found, from: endToEnd, account: account)
        let known = found.mapValues(EndToEndThreadEntry.vault).merging(older) { vault, _ in vault }
        guard known.contains(where: { adopted[$0.key] != $0.value }) else { return }
        adopted.merge(known) { _, fresh in fresh }
    }

    /// Les messages chiffrés sans rien au coffre, datés (horloge du serveur)
    /// d'avant l'enrôlement de cet appareil : ni « en attente » ni « en attente
    /// d'approbation » ne leur convient, ce serait promettre ce qui n'arrivera pas.
    private func predating(
        _ messages: [MeeshyMessage], found: [String: E2EEPlaintextEntry], from endToEnd: any EndToEndMessagingProviding, account: String
    ) async -> [String: EndToEndThreadEntry] {
        guard messages.contains(where: EndToEndThreadPlaintexts.awaitsPlaintext),
              let enrolledAt = await endToEnd.enrolledAt(as: account) else { return [:] }
        let older = messages.filter { message in
            EndToEndThreadPlaintexts.awaitsPlaintext(message) && found[message.id] == nil && message.createdAt < enrolledAt
        }
        return Dictionary(older.map { ($0.id, EndToEndThreadEntry.beforeThisDevice) }) { first, _ in first }
    }

    /// Une relecture du magasin doit-elle passer par le coffre ? Un message
    /// chiffré sans son clair, ou un message hybride d'un autre membre pas
    /// encore lu au coffre (#14369).
    func needsVaultRead(_ message: MeeshyMessage) -> Bool {
        EndToEndThreadPlaintexts.awaitsPlaintext(message) || hybrid.needsRead(message)
    }

    /// Les pièces d'un message adopté se téléchargent, se vérifient et se
    /// déchiffrent une fois par visite, et seulement celles que la ligne servie
    /// autorise (`EndToEndAttachmentOverlay.materializable`) ; un échec se
    /// retente à la suivante. Une vue unique consommée ou un éphémère échu ne
    /// télécharge rien et vide le coffre de ses pièces ; un éphémère encore en
    /// vie le videra à son échéance, y compris celle qui ne naît qu'à la
    /// lecture (#12957). Rejugé à chaque relecture et à chaque rendu de la ligne.
    private func settlePieces(of entry: E2EEPlaintextEntry, on row: MeeshyMessage, now: Date = Date()) {
        guard case .readable(let content, _) = entry, let pointers = content.attachments, !pointers.isEmpty else { return }
        guard !EndToEndAttachmentOverlay.isSpent(row, now: now) else { return discardPieces(pointers, of: row.id) }
        if let expiresAt = row.expiresAt { armDeadline(expiresAt, for: pointers, of: row.id) }
        guard !requested.contains(row.id) else { return }
        let wanted = EndToEndAttachmentOverlay.materializable(pointers, for: row, now: now)
        guard !wanted.isEmpty else { return }
        requested.insert(row.id)
        let messageId = row.id
        loads[messageId] = Task { [weak self, media] in
            let present = await media.materialize(wanted)
            guard let self, !self.discarded.contains(messageId) else { return }
            self.materialized[messageId] = present
        }
    }

    /// L'échéance se compte sur l'horloge CONTINUE (la veille de l'appareil
    /// compte), par paliers d'un jour au plus : une échéance lointaine servie par
    /// le serveur ne déborde pas la conversion en nanosecondes.
    private func armDeadline(_ deadline: Date, for pointers: [E2EEAttachmentPointer], of messageId: String) {
        guard !discarded.contains(messageId), deadlines[messageId]?.at != deadline else { return }
        deadlines[messageId]?.task.cancel()
        let task = Task { [weak self, media] in
            var remaining = deadline.timeIntervalSinceNow
            while remaining > 0 {
                guard await cancellableSleep(for: .seconds(min(remaining, 86_400))) else { return }
                remaining = deadline.timeIntervalSinceNow
            }
            guard let self else {
                await media.discard(pointers)
                return
            }
            self.discardPieces(pointers, of: messageId)
        }
        deadlines[messageId] = (deadline, task)
    }

    private func discardPieces(_ pointers: [E2EEAttachmentPointer], of messageId: String) {
        guard !discarded.contains(messageId) else { return }
        discarded.insert(messageId)
        deadlines.removeValue(forKey: messageId)?.task.cancel()
        loads.removeValue(forKey: messageId)?.cancel()
        if materialized[messageId] != nil { materialized.removeValue(forKey: messageId) }
        Task { [media] in await media.discard(pointers) }
    }

    /// Repose sur une ligne du magasin le clair adopté pour elle, rejugé à SA
    /// place sur la ligne telle qu'elle est maintenant. Une ligne chiffrée sans
    /// clair recevable dit POURQUOI (IOS-04, #18947) — en attente, en attente
    /// d'approbation, à mettre à jour, illisible, écrite avant cet appareil —,
    /// jamais le texte que le serveur y a écrit (audit #12916) ni le littéral
    /// `[Encrypted]` qui confondait tout ; rien ne change pour un message en clair. Le sticker d'une telle
    /// ligne ne vient que de son contenu scellé, PROUVÉ (#23431) : celui que le serveur y aurait posé tombe.
    func apply(to message: inout MeeshyMessage, conversationId: String) {
        guard EndToEndThreadPlaintexts.awaitsPlaintext(message) else { return }
        message.sticker = nil
        if case .vault(let entry)? = adopted[message.id] { settlePieces(of: entry, on: message) }
        switch adopted[message.id] {
        case .beforeThisDevice?:
            message.content = EndToEndWithheldNotice.beforeThisDevice.text
        case .vault(let entry)?:
            guard let readable = EndToEndThreadPlaintexts.adoption(of: entry, by: message, conversationId: conversationId,
                                                                    stickers: stickers.known, media: media.paths) else {
                message.content = EndToEndWithheldNotice.of(message, entry: entry).text
                return
            }
            message = readable
            stickers.annotate(&message, entry: entry)
        case nil:
            message.content = EndToEndAttachmentOverlay.awaitsSealing(message) ? "" : EndToEndWithheldNotice.of(message, entry: nil).text
        }
    }
}
